import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createThreadEvents } from "@rakazo/db";
import { afterEach, expect, it, vi } from "vitest";
import { createRunExecutor } from "../../../packages/adapters/src/executor.js";
import { FakeSandboxProvider } from "../../../packages/adapters/src/fake-sandbox.js";
import { LocalAgentHomeStore } from "../../../packages/adapters/src/home.js";
import { resetModelCooldowns } from "../../../packages/adapters/src/model-resilience.js";
import { PiAgentRuntime } from "../../../packages/adapters/src/pi-runtime.js";
import { EncryptedSecretStore } from "../../../packages/adapters/src/secrets.js";
import { InMemoryJobQueue } from "../../../packages/adapters/src/wakeup.js";
import {
  DEFAULT_MODEL_BACKUP,
  MODEL_BACKUP_SOURCE,
  type ModelBackupSettings,
} from "../../../packages/core/src/index.js";
import { MarkdownMemoryStore } from "../../../packages/memory/src/index.js";
import { createTestDatabase } from "./test-db.js";

const scope = { workspaceId: "backup-ws", userId: "backup-user" };
const KEYS = { openrouter: "sk-test-openrouter-primary", venice: "venice-test-backup-key" };

const ON: ModelBackupSettings = { ...DEFAULT_MODEL_BACKUP, enabled: true };

type Call = { host: string; authorization: string | null; messages: number; tools: string[] };

/** Only the providers' HTTP endpoints are stood in for; the runtime, SDK, executor and database are real. */
function fakeProviders(answer: (call: Call, index: number) => Response) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const body = JSON.parse(await request.text()) as {
      messages: unknown[];
      tools?: Array<{ function: { name: string } }>;
    };
    const call = {
      host: new URL(request.url).host,
      authorization: request.headers.get("authorization"),
      messages: body.messages.length,
      tools: (body.tools ?? []).map((tool) => tool.function.name),
    };
    calls.push(call);
    return answer(call, calls.length - 1);
  });
  return calls;
}

const fail = (status: number, message: string) =>
  Response.json({ error: { message, code: status } }, { status });

function sse(...deltas: Array<Record<string, unknown>>) {
  const toolCall = deltas.some((delta) => "tool_calls" in delta);
  const chunks = [
    ...deltas.map((delta) => ({ choices: [{ index: 0, delta, finish_reason: null }] })),
    { choices: [{ index: 0, delta: {}, finish_reason: toolCall ? "tool_calls" : "stop" }] },
  ].map((chunk) => ({
    id: "c",
    object: "chat.completion.chunk",
    created: 1,
    model: "m",
    ...chunk,
  }));
  return new Response(
    `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("")}data: [DONE]\n\n`,
    { headers: { "content-type": "text/event-stream" } },
  );
}

async function runWith(
  primary: "openrouter" | "ollama",
  settings?: ModelBackupSettings,
  setup: { brokenSignIn?: boolean; localModel?: boolean } = {},
) {
  const database = await createTestDatabase();
  const { prisma } = database;
  const dataDir = await mkdtemp(path.join(tmpdir(), "flowbots-model-backup-"));
  const jobs = new InMemoryJobQueue();
  const secretStore = new EncryptedSecretStore("backup-test-encryption-key-32-chars!!");
  try {
    await prisma.organization.create({
      data: { id: scope.workspaceId, name: "B", slug: scope.workspaceId, createdAt: new Date() },
    });
    await prisma.user.create({
      data: {
        id: scope.userId,
        name: "B",
        email: "backup@example.test",
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    for (const provider of ["openrouter", "venice"] as const) {
      const broken = setup.brokenSignIn && provider === primary;
      const stored = await secretStore.put(KEYS[provider], {
        ...scope,
        operationId: "t",
        traceId: "t",
        signal: new AbortController().signal,
      });
      await prisma.secret.create({
        data: { ...scope, ...stored, ...(broken && { ciphertext: "unreadable" }), kind: "model" },
      });
      await prisma.userModelCredential.create({
        data: {
          ...scope,
          provider,
          label: provider,
          secretId: stored.id,
          isDefault: provider === primary,
          defaultModel:
            provider === "venice" ? "venice-uncensored-1-2" : "deepseek/deepseek-v4-flash-0731",
        },
      });
    }
    if (primary === "ollama" || setup.localModel) {
      await prisma.userModelCredential.create({
        data: {
          ...scope,
          provider: "ollama",
          label: "Ollama",
          isDefault: primary === "ollama",
          defaultModel: "qwen3:8b",
        },
      });
    }
    if (settings) {
      await prisma.capabilityInstall.create({
        data: {
          ...scope,
          kind: "plugin",
          name: "Backup models",
          source: MODEL_BACKUP_SOURCE,
          config: { ...settings },
        },
      });
    }
    await prisma.bot.create({
      data: {
        ...scope,
        id: "backup-bot",
        name: "Alex",
        color: "blue",
        notifyOnFinish: false,
        thread: { create: { ...scope, id: "backup-thread" } },
        computer: { create: { ...scope, kind: "fake" } },
      },
    });
    const target = { ...scope, botId: "backup-bot", threadId: "backup-thread", status: "queued" };
    await prisma.task.create({
      data: { ...target, id: "backup-task", prompt: "Write the notes file" },
    });
    await prisma.run.create({
      data: { ...target, id: "backup-run", taskId: "backup-task", trigger: "user" },
    });
    const sandbox = new FakeSandboxProvider();
    await createRunExecutor({
      prisma,
      events: createThreadEvents(prisma),
      runtime: new PiAgentRuntime(),
      sandbox,
      memory: new MarkdownMemoryStore(prisma, dataDir),
      home: new LocalAgentHomeStore(dataDir),
      secrets: [],
      secretStore,
      jobs,
      dataDir,
    } as never).continueRun("backup-run", "worker");
    const [run, message, usage, effects, events] = [
      await prisma.run.findUniqueOrThrow({ where: { id: "backup-run" } }),
      await prisma.message.findFirst({ orderBy: { seq: "desc" } }),
      await prisma.usageRecord.findMany(),
      await prisma.externalEffect.findMany(),
      await prisma.event.findMany(),
    ];
    return {
      run,
      blocks: message?.blocks as Array<{ kind: string; text?: string }>,
      usage,
      effects,
      events,
    };
  } finally {
    await jobs.close();
    await database.close();
    await rm(dataDir, { recursive: true, force: true });
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetModelCooldowns();
});

it("finishes a task on a backup model when the first one runs out of credit halfway", async () => {
  const calls = fakeProviders((call, index) => {
    if (call.host === "openrouter.ai") {
      if (index > 0) return fail(402, "Insufficient credits");
      return sse({
        role: "assistant",
        tool_calls: [
          {
            index: 0,
            id: "call_notes",
            type: "function",
            function: {
              name: "write_file",
              arguments: JSON.stringify({ path: "notes.txt", content: "kept" }),
            },
          },
        ],
      });
    }
    return sse({ role: "assistant", content: `The notes are saved. ${KEYS.venice}` });
  });
  const { run, blocks, effects, events } = await runWith("openrouter", ON);

  expect(calls.map((call) => call.host)).toEqual([
    "openrouter.ai",
    "openrouter.ai",
    "api.venice.ai",
  ]);
  // The second model sees the finished tool call, so the file is written once.
  expect(calls[2]!.messages).toBe(calls[1]!.messages);
  expect(effects).toHaveLength(1);
  expect(calls[0]!.authorization).toBe(`Bearer ${KEYS.openrouter}`);
  expect(calls[2]!.authorization).toBe(`Bearer ${KEYS.venice}`);
  expect(run).toMatchObject({
    status: "completed",
    modelProvider: "venice",
    modelId: "venice-uncensored-1-2",
  });
  expect(blocks[0]).toEqual({ kind: "text", text: "The notes are saved. [redacted]" });
  expect(blocks.at(-1)).toEqual({
    kind: "meta",
    text: "Answered by venice/venice-uncensored-1-2 because openrouter/deepseek/deepseek-v4-flash-0731 has reached its usage limit",
  });
  expect(JSON.stringify(events)).not.toContain(KEYS.venice);
});

it("keeps a local conversation on this computer unless the person allows a hosted backup", async () => {
  const calls = fakeProviders((call) =>
    call.host.startsWith("127.0.0.1") || call.host.startsWith("localhost")
      ? fail(404, "model 'qwen3:8b' not found, try pulling it first")
      : sse({ role: "assistant", content: "Hosted answer" }),
  );
  const local = await runWith("ollama");
  expect(new Set(calls.map((call) => call.host))).toEqual(new Set(["127.0.0.1:11434"]));
  expect(local.blocks[0]!.text).toMatch(/^I hit a problem: ollama\/qwen3:8b is not available/);

  const allowed = await runWith("ollama", { ...ON, localToCloud: true });
  expect(allowed.blocks[0]!.text).toBe("Hosted answer");
});

it("offers, but never uses, another provider until the person turns backups on", async () => {
  const calls = fakeProviders(() => fail(401, "Invalid API key"));
  const { run, blocks } = await runWith("openrouter");
  expect(new Set(calls.map((call) => call.host))).toEqual(new Set(["openrouter.ai"]));
  expect(run.modelProvider).toBe("openrouter");
  expect(blocks).toHaveLength(1);
  expect(blocks[0]!.text).toContain("did not accept its key");
  expect(blocks[0]!.text).toContain("Open Models and connect that provider again.");
  expect(blocks[0]!.text).toContain("You also connected venice. Turn on backup models");
});

it("uses a free model on this computer without asking", async () => {
  const calls = fakeProviders((call) =>
    call.host === "openrouter.ai"
      ? fail(402, "Insufficient credits")
      : sse({ role: "assistant", content: "Local answer" }),
  );
  const { blocks } = await runWith("openrouter", undefined, { localModel: true });
  expect(calls.map((call) => call.host)).toEqual(["openrouter.ai", "127.0.0.1:11434"]);
  expect(blocks[0]!.text).toBe("Local answer");
});

it("moves on when the first model's credential cannot be prepared", async () => {
  const calls = fakeProviders(() => sse({ role: "assistant", content: "Still answered" }));
  const { run, blocks } = await runWith("openrouter", ON, { brokenSignIn: true });
  expect(new Set(calls.map((call) => call.host))).toEqual(new Set(["api.venice.ai"]));
  expect(run).toMatchObject({ status: "completed", modelProvider: "venice" });
  expect(blocks[0]!.text).toBe("Still answered");
});
