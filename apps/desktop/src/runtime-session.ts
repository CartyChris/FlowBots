import type { RuntimeHealthResult, RuntimeHealthTarget } from "./runtime-health.js";
import type { RuntimeMode, RuntimeProfile } from "./runtime-profile.js";

export interface ActiveRuntime {
  mode: RuntimeMode;
  origin: string;
  stop?: () => Promise<void>;
}

export interface DesktopRuntimeSessionDeps {
  activate(profile: RuntimeProfile): Promise<ActiveRuntime>;
  probe(target: RuntimeHealthTarget): Promise<RuntimeHealthResult>;
  navigate(origin: string): Promise<void>;
  persist(profile: RuntimeProfile): Promise<void>;
  showLauncher(error: string): Promise<void>;
}

export type RuntimeSelectionResult = { ok: true } | { ok: false; error: string };

/** A newer choice, the launcher or a close overtook this attempt, so it must not touch the window. */
const REPLACED: RuntimeSelectionResult = {
  ok: false,
  error: "A newer runtime choice replaced this one.",
};

export class DesktopRuntimeSession {
  private active?: ActiveRuntime;
  private attempt = 0;
  private pending?: RuntimeProfile;

  constructor(private readonly deps: DesktopRuntimeSessionDeps) {}

  async start(profile: RuntimeProfile | null): Promise<RuntimeSelectionResult | undefined> {
    if (!profile) {
      await this.deps.showLauncher("");
      return;
    }
    return this.choose(profile);
  }

  async choose(profile: RuntimeProfile): Promise<RuntimeSelectionResult> {
    const attempt = ++this.attempt;
    const replaced = () => attempt !== this.attempt;
    this.pending = profile;
    await this.releaseActive();

    let next: ActiveRuntime | undefined;
    try {
      if (replaced()) return REPLACED;
      next = await this.deps.activate(profile);
      if (replaced()) return await this.discard(next);
      const health = await this.deps.probe({ mode: next.mode, origin: next.origin });
      if (replaced()) return await this.discard(next);
      if (!health.ok) {
        await next.stop?.().catch(() => undefined);
        await this.deps.showLauncher(health.error);
        return health;
      }

      await this.deps.persist(profile);
      if (replaced()) return await this.discard(next);
      const destination =
        next.mode === "lite" ? `${next.origin.replace(/\/+$/, "")}/local-bootstrap` : next.origin;
      await this.deps.navigate(destination);
      if (replaced()) return await this.discard(next);
      this.active = next;
      return { ok: true };
    } catch (error) {
      await next?.stop?.().catch(() => undefined);
      if (replaced()) return REPLACED;
      const message = runtimeErrorMessage(error);
      await this.deps.showLauncher(message);
      return { ok: false, error: message };
    } finally {
      if (!replaced()) this.pending = undefined;
    }
  }

  /** Drops this exact attempt if it is still connecting. A different choice is left alone. */
  cancel(profile: RuntimeProfile): boolean {
    if (this.pending !== profile) return false;
    this.attempt += 1;
    this.pending = undefined;
    return true;
  }

  async showLauncher(): Promise<void> {
    this.attempt += 1;
    await this.releaseActive();
    await this.deps.showLauncher("");
  }

  async stop(): Promise<void> {
    this.attempt += 1;
    await this.releaseActive();
  }

  private async discard(runtime: ActiveRuntime): Promise<RuntimeSelectionResult> {
    await runtime.stop?.().catch(() => undefined);
    return REPLACED;
  }

  private async releaseActive(): Promise<void> {
    const current = this.active;
    this.active = undefined;
    await current?.stop?.().catch(() => undefined);
  }
}

function runtimeErrorMessage(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error || "unknown error");
  return `Could not load the selected FlowBots runtime: ${detail}`;
}
