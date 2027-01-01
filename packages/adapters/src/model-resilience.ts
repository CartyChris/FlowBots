import {
  type Api,
  type AssistantMessage,
  type AssistantMessageEvent,
  type AssistantMessageEventStream,
  type Context,
  createAssistantMessageEventStream,
  type Model,
  type SimpleStreamOptions,
} from "@earendil-works/pi-ai";
import { classifyModelFailure, type ModelFailureKind } from "@rakazo/core";

export interface ModelRoute {
  /** Stable identity of the credential and model, used to remember a provider that is down. */
  key: string;
  label: string;
  model: Model<Api>;
  stream(context: Context, options: SimpleStreamOptions): AssistantMessageEventStream;
}

export interface ModelRouteSource {
  key: string;
  label: string;
  /** Resolved only when needed, so an unused backup never has its key decrypted or refreshed. */
  open(): Promise<ModelRoute>;
}

export interface ModelSwitch {
  from: string;
  to: string;
  kind: ModelFailureKind;
  route: ModelRoute;
}

export interface ResilienceOptions {
  onSwitch?(change: ModelSwitch): void;
  onRetry?(input: { label: string; attempt: number; delayMs: number }): void;
  retryDelaysMs?: readonly number[];
  now?(): number;
}

const DEFAULT_RETRY_DELAYS_MS = [800, 2_500] as const;
const COOLDOWN_MS: Partial<Record<ModelFailureKind, number>> = {
  busy: 45_000,
  limit: 5 * 60_000,
};
const cooling = new Map<string, number>();

/** Forget remembered outages. Used by tests, and harmless at any time. */
export function resetModelCooldowns() {
  cooling.clear();
}

/**
 * Runs model calls against an ordered list of connected models.
 *
 * A call is only ever repeated while nothing it produced has been used: the events of an attempt
 * are held back until the first text or tool call arrives, and after that the attempt is final.
 * Tool calls that already ran are part of the context every attempt receives, so moving to another
 * model in the middle of a task neither repeats nor loses work.
 */
export class ModelRouter {
  private index = 0;
  private readonly opened = new Map<number, Promise<ModelRoute>>();
  private readonly failures: string[] = [];
  private lastFailureKind: ModelFailureKind = "other";
  private lastFailureLabel = "";

  private readonly sources: readonly ModelRouteSource[];
  private readonly primary: ModelRouteSource;

  constructor(
    sources: readonly ModelRouteSource[],
    private readonly options: ResilienceOptions = {},
  ) {
    const primary = sources[0];
    if (!primary) throw new Error("ModelRouter needs at least one model");
    const now = this.now();
    const isCooling = (source: ModelRouteSource) => (cooling.get(source.key) ?? 0) > now;
    this.primary = primary;
    // A model that just failed is asked last, not skipped: it may be the only one that works.
    this.sources = [
      ...sources.filter((source) => !isCooling(source)),
      ...sources.filter((source) => isCooling(source)),
    ];
  }

  /** Labels of every model that failed during this run. */
  get tried(): readonly string[] {
    return this.failures;
  }

  get failure(): { kind: ModelFailureKind; label: string } {
    return { kind: this.lastFailureKind, label: this.lastFailureLabel || this.currentLabel };
  }

  get currentLabel(): string {
    return this.sources[this.index]?.label ?? "";
  }

  /** True when a remembered outage made this run start on a backup. */
  get startsOnBackup(): boolean {
    return this.sources[0] !== this.primary;
  }

  primaryLabel(): string {
    return this.primary.label;
  }

  /** The first model that can be opened at all, for building the agent. */
  async current(): Promise<ModelRoute> {
    for (;;) {
      try {
        return await this.open(this.index);
      } catch (error) {
        const kind = classifyModelFailure(errorText(error));
        this.note(this.index, kind === "other" ? "missing" : kind);
        if (!this.advance(kind)) throw error;
      }
    }
  }

  stream(context: Context, options: SimpleStreamOptions = {}): AssistantMessageEventStream {
    const output = createAssistantMessageEventStream();
    void this.pump(context, options, output).catch((error) => {
      const message = failureMessage(this.sources[this.index]!.label, errorText(error));
      output.push({ type: "error", reason: "error", error: message });
    });
    return output;
  }

  private async pump(
    context: Context,
    options: SimpleStreamOptions,
    output: AssistantMessageEventStream,
  ) {
    const delays = this.options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
    let attempt = 0;
    for (;;) {
      // Helpers share this router and run side by side, so remember which model this call used.
      const index = this.index;
      const source = this.sources[index]!;
      const outcome = await this.attempt(index, context, options, output);
      if (outcome.settled) {
        if (!outcome.failed) cooling.delete(source.key);
        else if (outcome.failed.stopReason !== "aborted")
          this.note(index, classifyModelFailure(outcome.failed.errorMessage));
        return;
      }
      const failed = outcome.error;
      if (options.signal?.aborted || failed.stopReason === "aborted") {
        output.push({ type: "error", reason: "aborted", error: failed });
        return;
      }
      const kind = classifyModelFailure(failed.errorMessage);
      if (kind !== "refused" && this.index !== index) {
        // Another helper already moved on from this model: join it instead of skipping one.
        attempt = 0;
        continue;
      }
      const delayMs = delays[attempt];
      if (kind === "busy" && delayMs !== undefined) {
        attempt += 1;
        this.options.onRetry?.({ label: source.label, attempt, delayMs });
        if (await sleep(delayMs, options.signal)) continue;
        output.push({
          type: "error",
          reason: "aborted",
          error: { ...failed, stopReason: "aborted", errorMessage: undefined },
        });
        return;
      }
      this.note(index, kind);
      // A provider that declines the content is an answer, not an outage: it is never rerouted.
      if (kind === "refused" || !this.advance(kind)) {
        output.push({ type: "error", reason: "error", error: failed });
        return;
      }
      attempt = 0;
    }
  }

  private async attempt(
    index: number,
    context: Context,
    options: SimpleStreamOptions,
    output: AssistantMessageEventStream,
  ): Promise<
    { settled: true; failed?: AssistantMessage } | { settled: false; error: AssistantMessage }
  > {
    const held: AssistantMessageEvent[] = [];
    let committed = false;
    const label = this.sources[index]!.label;
    let failed: AssistantMessage | undefined;
    try {
      const route = await this.open(index);
      for await (const event of route.stream(context, options)) {
        if (event.type === "error" && !committed) return { settled: false, error: event.error };
        if (!committed) {
          held.push(event);
          if (!commits(event)) continue;
          committed = true;
          for (const earlier of held) output.push(earlier);
          continue;
        }
        if (event.type === "error") failed = event.error;
        output.push(event);
      }
      if (committed) return { settled: true, failed };
      return {
        settled: false,
        error: failureMessage(label, "stream ended without a response"),
      };
    } catch (error) {
      const message = failureMessage(
        label,
        errorText(error),
        options.signal?.aborted ? "aborted" : "error",
      );
      if (!committed) return { settled: false, error: message };
      output.push({
        type: "error",
        reason: message.stopReason === "aborted" ? "aborted" : "error",
        error: message,
      });
      return { settled: true, failed: message };
    }
  }

  private open(index: number): Promise<ModelRoute> {
    const existing = this.opened.get(index);
    if (existing) return existing;
    const opening = this.sources[index]!.open();
    this.opened.set(index, opening);
    // A failed open (for example an expired sign-in) may succeed on a later call.
    opening.catch(() => this.opened.delete(index));
    return opening;
  }

  private note(index: number, kind: ModelFailureKind) {
    const source = this.sources[index]!;
    if (!this.failures.includes(source.label)) this.failures.push(source.label);
    this.lastFailureKind = kind;
    this.lastFailureLabel = source.label;
    const cooldown = COOLDOWN_MS[kind];
    if (cooldown && this.sources.length > 1) cooling.set(source.key, this.now() + cooldown);
  }

  private advance(kind: ModelFailureKind): boolean {
    const next = this.index + 1;
    if (next >= this.sources.length) return false;
    const from = this.currentLabel;
    this.index = next;
    void this.open(next)
      .then((route) =>
        this.options.onSwitch?.({ from, to: this.sources[next]!.label, kind, route }),
      )
      .catch(() => undefined);
    return true;
  }

  private now() {
    return this.options.now?.() ?? Date.now();
  }
}

function commits(event: AssistantMessageEvent): boolean {
  return (
    (event.type === "text_delta" && event.delta.length > 0) ||
    event.type === "toolcall_start" ||
    event.type === "done"
  );
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function failureMessage(
  label: string,
  errorMessage: string,
  stopReason: "error" | "aborted" = "error",
): AssistantMessage {
  return {
    role: "assistant",
    content: [],
    api: "unknown" as Api,
    provider: label.split("/")[0] ?? label,
    model: label,
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason,
    errorMessage,
    timestamp: Date.now(),
  } as AssistantMessage;
}

/** Resolves true after the delay, or false as soon as the run is stopped. */
function sleep(ms: number, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(false);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
