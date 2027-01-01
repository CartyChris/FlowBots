import type { RuntimeHealthResult, RuntimeHealthTarget } from "./runtime-health.js";
import type { ServerRuntimeProfile } from "./runtime-profile.js";

export const RECONNECT_INTERVAL_MS = 5000;

export interface RuntimeReconnectorDeps {
  /** A plain reachability check. It opens no session and starts no agent work. */
  probe(target: RuntimeHealthTarget): Promise<RuntimeHealthResult>;
  /** Opens the server the same way a click on its card does. */
  reconnect(profile: ServerRuntimeProfile): Promise<unknown>;
  intervalMs?: number;
}

/**
 * Waits for an unreachable Full Local or Remote server to answer, then opens it once.
 * Lite is never started from here: it runs agents inside the app, so starting it stays a choice.
 */
export class RuntimeReconnector {
  private timer?: ReturnType<typeof setTimeout>;
  private waitingFor?: ServerRuntimeProfile;
  private generation = 0;

  constructor(private readonly deps: RuntimeReconnectorDeps) {}

  get target(): ServerRuntimeProfile | undefined {
    return this.waitingFor;
  }

  start(profile: ServerRuntimeProfile): void {
    this.stop();
    this.waitingFor = profile;
    this.schedule(this.generation);
  }

  stop(): void {
    this.generation += 1;
    this.waitingFor = undefined;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule(generation: number): void {
    this.timer = setTimeout(() => {
      void this.tick(generation);
    }, this.deps.intervalMs ?? RECONNECT_INTERVAL_MS);
  }

  private async tick(generation: number): Promise<void> {
    const profile = this.waitingFor;
    if (!profile) return;
    const health = await this.deps
      .probe({ mode: profile.mode, origin: profile.serverUrl })
      .catch(() => ({ ok: false as const, error: "" }));
    if (generation !== this.generation) return;
    if (!health.ok) {
      this.schedule(generation);
      return;
    }
    this.stop();
    await this.deps.reconnect(profile).catch(() => undefined);
  }
}
