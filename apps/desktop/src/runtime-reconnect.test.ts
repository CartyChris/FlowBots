import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { RuntimeHealthResult } from "./runtime-health.js";
import { RECONNECT_INTERVAL_MS, RuntimeReconnector } from "./runtime-reconnect.js";

const server = { mode: "remote" as const, serverUrl: "https://example.com" };
const down: RuntimeHealthResult = { ok: false, error: "down" };

describe("desktop auto-reconnect", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function harness() {
    const probe = vi.fn(async (): Promise<RuntimeHealthResult> => down);
    const reconnect = vi.fn(async () => undefined);
    return { probe, reconnect, reconnector: new RuntimeReconnector({ probe, reconnect }) };
  }

  test("only checks the server while it is down, then opens it exactly once", async () => {
    const h = harness();
    h.reconnector.start(server);
    await vi.advanceTimersByTimeAsync(RECONNECT_INTERVAL_MS * 3);
    expect(h.probe).toHaveBeenCalledTimes(3);
    expect(h.probe).toHaveBeenCalledWith({ mode: "remote", origin: "https://example.com" });
    expect(h.reconnect).not.toHaveBeenCalled();

    h.probe.mockResolvedValue({ ok: true });
    await vi.advanceTimersByTimeAsync(RECONNECT_INTERVAL_MS * 4);
    expect(h.reconnect).toHaveBeenCalledTimes(1);
    expect(h.reconnect).toHaveBeenCalledWith(server);
    expect(h.probe).toHaveBeenCalledTimes(4);
    expect(h.reconnector.target).toBeUndefined();
  });

  test("stopping during a check keeps a late answer from opening the server", async () => {
    const h = harness();
    let answer: (value: RuntimeHealthResult) => void = () => undefined;
    h.probe.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    h.reconnector.start(server);
    await vi.advanceTimersByTimeAsync(RECONNECT_INTERVAL_MS);
    h.reconnector.stop();
    answer({ ok: true });
    await vi.advanceTimersByTimeAsync(RECONNECT_INTERVAL_MS * 3);
    expect(h.reconnect).not.toHaveBeenCalled();
    expect(h.probe).toHaveBeenCalledTimes(1);
  });

  test("a check that throws counts as down, and a new server replaces the old one", async () => {
    const h = harness();
    h.probe.mockRejectedValueOnce(new Error("boom"));
    h.reconnector.start(server);
    await vi.advanceTimersByTimeAsync(RECONNECT_INTERVAL_MS);
    h.reconnector.start({ mode: "full-local", serverUrl: "http://127.0.0.1:5173" });
    await vi.advanceTimersByTimeAsync(RECONNECT_INTERVAL_MS);
    expect(h.probe).toHaveBeenCalledTimes(2);
    expect(h.probe).toHaveBeenLastCalledWith({
      mode: "full-local",
      origin: "http://127.0.0.1:5173",
    });
    h.reconnector.stop();
  });
});
