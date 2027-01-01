import { describe, expect, test } from "vitest";
import { runtimeDiagnosticsText } from "./runtime-diagnostics.js";

const base = {
  appVersion: "0.1.0",
  electronVersion: "37.3.1",
  platform: "darwin arm64",
  profile: null,
  lastError: "",
  reconnecting: false,
};

describe("desktop diagnostics", () => {
  test("describes a server that can't be reached, one fact to a line", () => {
    const text = runtimeDiagnosticsText({
      ...base,
      profile: { mode: "remote", serverUrl: "https://example.com" },
      lastError: "Could not\nreach it",
      health: { ok: false, error: "No answer" },
      reconnecting: true,
    });
    expect(text.split("\n")).toEqual([
      "FlowBots desktop diagnostics",
      "App: 0.1.0",
      "Electron: 37.3.1",
      "Platform: darwin arm64",
      "Mode: remote",
      "Server: https://example.com",
      "Server check: No answer",
      "Last error: Could not reach it",
      "Auto-reconnect: on",
    ]);
  });

  test("works before a mode is chosen and in Lite", () => {
    expect(runtimeDiagnosticsText(base)).toContain("Mode: not chosen\nServer: none");
    expect(runtimeDiagnosticsText({ ...base, profile: { mode: "lite" } })).toContain(
      "Server check: not applicable",
    );
  });
});
