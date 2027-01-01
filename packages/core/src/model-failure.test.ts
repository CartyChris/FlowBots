import { describe, expect, it } from "vitest";
import {
  backupModelsFor,
  classifyModelFailure,
  describeModelFailure,
  isModelFailureText,
  parseModelBackupSettings,
} from "./model-failure.js";

describe("classifyModelFailure", () => {
  it.each([
    ["429 Too Many Requests", "busy"],
    ["529 overloaded_error", "busy"],
    ["fetch failed", "busy"],
    ["connect ECONNREFUSED 127.0.0.1:11434", "busy"],
    ["Request timed out.", "busy"],
    ["429 You exceeded your current quota, check your plan and billing details", "limit"],
    ["402 Payment Required: insufficient credits", "limit"],
    ["401 Incorrect API key provided", "auth"],
    ["No API key for provider: anthropic", "auth"],
    ["404 No endpoints found for vendor/model", "missing"],
    ["model 'llama9' not found, try pulling it first", "missing"],
    ["This model's maximum context length is 32768 tokens", "context"],
    ["400 rejected by our content policy", "refused"],
    ["400 Invalid schema for function", "other"],
    ["", "other"],
  ])("%s is %s", (message, kind) => {
    expect(classifyModelFailure(message)).toBe(kind);
  });
});

describe("backupModelsFor", () => {
  const row = (id: string, provider: string, defaultModel: string | null = "m") => ({
    id,
    provider,
    defaultModel,
  });
  const on = { enabled: true, localToCloud: false };

  it("offers one model per other provider, hosted ones first", () => {
    expect(
      backupModelsFor(
        { id: "1", provider: "openrouter" },
        [
          row("1", "openrouter"),
          row("2", "openrouter"),
          row("3", "ollama"),
          row("4", "venice"),
          row("5", "venice"),
          row("6", "anthropic", null),
          row("7", "g0dm0d3"),
        ],
        on,
      ).map((item) => item.id),
    ).toEqual(["4", "3"]);
  });

  it("never sends a local conversation to a hosted model unless the person allowed it", () => {
    const rows = [row("1", "ollama"), row("2", "openrouter")];
    expect(backupModelsFor({ id: "1", provider: "ollama" }, rows, on)).toEqual([]);
    expect(
      backupModelsFor({ id: "1", provider: "ollama" }, rows, { enabled: true, localToCloud: true }),
    ).toHaveLength(1);
  });

  it("can be switched off, and reads unknown stored settings safely", () => {
    const rows = [row("1", "openrouter"), row("2", "venice")];
    expect(
      backupModelsFor({ id: "1", provider: "openrouter" }, rows, { ...on, enabled: false }),
    ).toEqual([]);
    expect(parseModelBackupSettings(null)).toEqual(on);
    expect(parseModelBackupSettings({ enabled: "no", localToCloud: "yes" })).toEqual(on);
    expect(parseModelBackupSettings({ enabled: false })).toEqual({ ...on, enabled: false });
  });
});

it("writes a failure a person can act on, and keeps it recognisable", () => {
  const text = describeModelFailure({
    kind: "limit",
    model: "openrouter/some-model",
    detail: "402   insufficient credits",
    tried: ["openrouter/some-model", "venice/other"],
  });
  expect(text).toBe(
    "I hit a problem: openrouter/some-model has reached its usage limit. I also tried venice/other. Add credit with that provider, or pick another model in Models.\n\n> 402 insufficient credits",
  );
  expect(isModelFailureText(text)).toBe(true);
  expect(isModelFailureText("All done.")).toBe(false);
});
