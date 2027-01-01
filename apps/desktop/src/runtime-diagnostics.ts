import type { RuntimeHealthResult } from "./runtime-health.js";
import type { RuntimeProfile } from "./runtime-profile.js";

export interface RuntimeDiagnostics {
  appVersion: string;
  electronVersion: string;
  platform: string;
  profile: RuntimeProfile | null;
  lastError: string;
  /** Left out for Lite, which has no server to reach. */
  health?: RuntimeHealthResult;
  reconnecting: boolean;
}

function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Plain text for a bug report. Saved addresses never hold credentials, and none are added here. */
export function runtimeDiagnosticsText(input: RuntimeDiagnostics): string {
  const { profile, health } = input;
  const server = profile && profile.mode !== "lite" ? profile.serverUrl : "none";
  return [
    "FlowBots desktop diagnostics",
    `App: ${oneLine(input.appVersion)}`,
    `Electron: ${oneLine(input.electronVersion)}`,
    `Platform: ${oneLine(input.platform)}`,
    `Mode: ${profile?.mode ?? "not chosen"}`,
    `Server: ${oneLine(server)}`,
    `Server check: ${!health ? "not applicable" : health.ok ? "reachable" : oneLine(health.error)}`,
    `Last error: ${oneLine(input.lastError) || "none"}`,
    `Auto-reconnect: ${input.reconnecting ? "on" : "off"}`,
  ].join("\n");
}
