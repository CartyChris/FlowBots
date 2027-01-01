import { describe, expect, it } from "vitest";
import {
  backupModelsFor,
  classifyModelFailure,
  describeModelFailure,
  isModelFailureText,
  offersModelBackup,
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

  it("spends nothing with another provider until the person turns it on", () => {
    const off = { enabled: false, localToCloud: false };
    const primary = { id: "1", provider: "openrouter" };
    const rows = [row("1", "openrouter"), row("2", "venice")];
    expect(backupModelsFor(primary, rows, off)).toEqual([]);
    // A model on this computer is free, but Ollama's own paid service is not.
    expect(backupModelsFor(primary, [...rows, row("3", "ollama", "qwen3:8b")], off)).toHaveLength(
      1,
    );
    expect(backupModelsFor(primary, [...rows, row("3", "ollama", "big:120b-cloud")], off)).toEqual(
      [],
    );
    expect(parseModelBackupSettings(null)).toEqual(off);
    expect(parseModelBackupSettings({ enabled: "yes", localToCloud: "yes" })).toEqual(off);
    expect(parseModelBackupSettings({ enabled: true })).toEqual(on);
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

it("offers a paid backup in words, except when the model declined the request", () => {
  const failure = {
    kind: "limit" as const,
    model: "openrouter/some-model",
    detail: "402",
    offer: { providers: ["Venice"], leavesComputer: false },
  };
  const text = describeModelFailure(failure);
  expect(text).toContain("You also connected Venice.");
  expect(text).toContain("It uses that provider's credit.");
  expect(offersModelBackup(text)).toBe(true);
  expect(offersModelBackup(describeModelFailure({ ...failure, kind: "refused" }))).toBe(false);
  expect(offersModelBackup(describeModelFailure({ ...failure, offer: undefined }))).toBe(false);
  expect(
    describeModelFailure({ ...failure, offer: { ...failure.offer, leavesComputer: true } }),
  ).toContain("the chat leaves this computer");
});
