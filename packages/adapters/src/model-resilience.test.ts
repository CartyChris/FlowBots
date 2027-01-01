import {
  type AssistantMessage,
  type AssistantMessageEvent,
  createAssistantMessageEventStream,
  type Model,
} from "@earendil-works/pi-ai";
import { beforeEach, describe, expect, it } from "vitest";
import {
  ModelRouter,
  type ModelRouteSource,
  type ModelSwitch,
  resetModelCooldowns,
} from "./model-resilience.js";

type Step = { fail: string; afterText?: string } | { say: string } | { aborted: true };

const context = { systemPrompt: "", messages: [], tools: [] };

function message(extra: Partial<AssistantMessage>): AssistantMessage {
  return { role: "assistant", content: [], stopReason: "stop", ...extra } as AssistantMessage;
}

/** A provider that plays one scripted step per call, like a real stream would. */
function provider(label: string, steps: Step[], calls: string[] = []): ModelRouteSource {
  let call = 0;
  return {
    key: label,
    label,
    open: async () => ({
      key: label,
      label,
      model: { id: label, provider: label } as Model<never>,
      stream: () => {
        calls.push(label);
        const step = steps[Math.min(call++, steps.length - 1)]!;
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          stream.push({ type: "start", partial: message({}) });
          const say = "say" in step ? step.say : "fail" in step ? step.afterText : undefined;
          if (say) {
            stream.push({ type: "text_delta", contentIndex: 0, delta: say, partial: message({}) });
          }
          if ("say" in step) {
            stream.push({
              type: "done",
              reason: "stop",
              message: message({ content: [{ type: "text", text: step.say }] }),
            });
          } else {
            const aborted = "aborted" in step;
            stream.push({
              type: "error",
              reason: aborted ? "aborted" : "error",
              error: message({
                stopReason: aborted ? "aborted" : "error",
                errorMessage: aborted ? undefined : step.fail,
              }),
            });
          }
        });
        return stream;
      },
    }),
  };
}

async function play(router: ModelRouter, signal?: AbortSignal) {
  const events: AssistantMessageEvent[] = [];
  for await (const event of router.stream(context, { signal })) events.push(event);
  const text = events
    .flatMap((event) => (event.type === "text_delta" ? [event.delta] : []))
    .join("");
  return { events, text, last: events.at(-1)! };
}

const quick = { retryDelaysMs: [1, 1] };

describe("ModelRouter", () => {
  beforeEach(resetModelCooldowns);

  it("retries a busy provider and shows one clean answer", async () => {
    const calls: string[] = [];
    const router = new ModelRouter(
      [provider("a/one", [{ fail: "503 overloaded" }, { say: "hello" }], calls)],
      quick,
    );
    const { text, events } = await play(router);
    expect(text).toBe("hello");
    expect(calls).toEqual(["a/one", "a/one"]);
    expect(events.filter((event) => event.type === "start")).toHaveLength(1);
    expect(router.tried).toEqual([]);
  });

  it("moves to the next model at once when a key or quota is the problem, and stays there", async () => {
    const calls: string[] = [];
    const switches: ModelSwitch[] = [];
    const router = new ModelRouter(
      [
        provider("a/one", [{ fail: "402 insufficient credits" }], calls),
        provider("b/two", [{ say: "from b" }], calls),
      ],
      { ...quick, onSwitch: (change) => switches.push(change) },
    );
    expect((await play(router)).text).toBe("from b");
    expect((await play(router)).text).toBe("from b");
    expect(calls).toEqual(["a/one", "b/two", "b/two"]);
    expect(switches).toMatchObject([{ from: "a/one", to: "b/two", kind: "limit" }]);
  });

  it("never repeats a call once its text has been shown", async () => {
    const calls: string[] = [];
    const router = new ModelRouter(
      [
        provider("a/one", [{ fail: "503 overloaded", afterText: "half an " }], calls),
        provider("b/two", [{ say: "other" }], calls),
      ],
      quick,
    );
    const { text, last } = await play(router);
    expect(text).toBe("half an ");
    expect(last.type).toBe("error");
    expect(calls).toEqual(["a/one"]);
  });

  it("does not shop a declined request around", async () => {
    const calls: string[] = [];
    const router = new ModelRouter(
      [
        provider("a/one", [{ fail: "400 blocked by content policy" }], calls),
        provider("b/two", [{ say: "other" }], calls),
      ],
      quick,
    );
    expect((await play(router)).last.type).toBe("error");
    expect(calls).toEqual(["a/one"]);
    expect(router.failure.kind).toBe("refused");
  });

  it("stops at once when the person stops the run", async () => {
    const calls: string[] = [];
    const stop = new AbortController();
    const router = new ModelRouter(
      [provider("a/one", [{ fail: "503" }], calls), provider("b/two", [{ say: "other" }], calls)],
      { retryDelaysMs: [60_000] },
    );
    setTimeout(() => stop.abort(), 5);
    const { last } = await play(router, stop.signal);
    expect(last).toMatchObject({ type: "error", reason: "aborted" });
    expect(calls).toEqual(["a/one"]);

    const cancelled: string[] = [];
    await play(
      new ModelRouter(
        [
          provider("c/three", [{ aborted: true }], cancelled),
          provider("d/four", [{ say: "x" }], cancelled),
        ],
        quick,
      ),
    );
    expect(cancelled).toEqual(["c/three"]);
  });

  it("starts the next run on a healthy model, and still reaches the first one if it must", async () => {
    let now = 1_000;
    const options = { ...quick, retryDelaysMs: [], now: () => now };
    const first = new ModelRouter(
      [provider("a/one", [{ fail: "429" }]), provider("b/two", [{ say: "b" }])],
      options,
    );
    await play(first);

    const calls: string[] = [];
    const next = () =>
      new ModelRouter(
        [
          provider("a/one", [{ say: "a is back" }], calls),
          provider("b/two", [{ fail: "401" }], calls),
        ],
        options,
      );
    const second = next();
    expect(second.startsOnBackup).toBe(true);
    expect(second.primaryLabel()).toBe("a/one");
    expect((await play(second)).text).toBe("a is back");
    expect(calls).toEqual(["b/two", "a/one"]);

    now += 60_000;
    expect(next().startsOnBackup).toBe(false);
  });

  it("skips a model that cannot be opened", async () => {
    const broken: ModelRouteSource = {
      key: "x",
      label: "x/gone",
      open: async () => {
        throw new Error("Unknown model x/gone");
      },
    };
    const router = new ModelRouter([broken, provider("b/two", [{ say: "b" }])], quick);
    expect((await router.current()).label).toBe("b/two");
    await expect(new ModelRouter([broken], quick).current()).rejects.toThrow("Unknown model");
  });

  it("reports the last error when nothing answers", async () => {
    const router = new ModelRouter(
      [provider("a/one", [{ fail: "401 bad key" }]), provider("b/two", [{ fail: "404 no model" }])],
      quick,
    );
    const { last } = await play(router);
    expect(last.type).toBe("error");
    expect(router.tried).toEqual(["a/one", "b/two"]);
    expect(router.failure).toEqual({ kind: "missing", label: "b/two" });
  });

  it("keeps helpers that fail side by side on the next model instead of skipping one", async () => {
    const calls: string[] = [];
    const switches: ModelSwitch[] = [];
    const router = new ModelRouter(
      [
        provider("main/a", [{ fail: "402 insufficient credits" }], calls),
        provider("second/b", [{ say: "done" }], calls),
        provider("third/c", [{ say: "never needed" }], calls),
      ],
      { onSwitch: (change) => switches.push(change) },
    );

    const results = await Promise.all([play(router), play(router), play(router)]);

    expect(results.map((result) => result.text)).toEqual(["done", "done", "done"]);
    expect(calls).not.toContain("third/c");
    expect(switches.map((change) => change.to)).toEqual(["second/b"]);
    expect(router.tried).toEqual(["main/a"]);
  });
});
