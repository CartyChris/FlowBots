import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRouterClient } from "@orpc/server";
import type { AgentRunRequest, AgentRuntime } from "@rakazo/adapter-kit";
import {
  createRunExecutor,
  EncryptedSecretStore,
  FakeSandboxProvider,
  InMemoryJobQueue,
  LocalAgentHomeStore,
  PiAgentRuntime,
  ScriptedAgentRuntime,
} from "@rakazo/adapters";
import { normalizePersona, personaSystemPrompt } from "@rakazo/core";
import { createThreadEvents } from "@rakazo/db";
import { MarkdownMemoryStore } from "@rakazo/memory";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDatabase } from "../../local-runtime/src/test-db.js";
import { createRouter } from "./router.js";

const WORKSPACE = "social-ws";
const KEY = "sk-test-openrouter-primary";
type Database = Awaited<ReturnType<typeof createTestDatabase>>;
let database: Database;

beforeEach(async () => {
  database = await createTestDatabase();
  const { prisma } = database;
  await prisma.organization.create({
    data: { id: WORKSPACE, name: "S", slug: WORKSPACE, createdAt: new Date() },
  });
  for (const id of ["ann", "ben"])
    await prisma.user.create({
      data: {
        id,
        name: id,
        email: `${id}@example.test`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await database.close();
});

function client(
  userId: string,
  options: { runtime?: AgentRuntime; owner?: boolean; local?: boolean } = {},
) {
  const router = createRouter({
    prisma: database.prisma,
    events: createThreadEvents(database.prisma),
    runtime: options.runtime ?? new ScriptedAgentRuntime(),
    secrets: new EncryptedSecretStore("social-test-encryption-key-32-chars!!"),
    env: {
      hostHarnessesEnabled: options.local ?? true,
      defaultProvider: "openrouter",
      defaultModel: "fallback/model",
    },
  } as never);
  return createRouterClient(router, {
    context: {
      actor: { userId, workspaceId: WORKSPACE, isDeploymentOwner: options.owner ?? true },
    } as never,
  });
}

/** Stands in for the provider's HTTP endpoint only. */
function fakeProvider(answer: (index: number) => Response) {
  const calls: Array<{ authorization: string | null; tools: unknown; text: string }> = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const text = await request.text();
    calls.push({
      authorization: request.headers.get("authorization"),
      tools: JSON.parse(text).tools,
      text,
    });
    return answer(calls.length - 1);
  });
  return calls;
}

function says(content: string) {
  const chunk = (choice: object, extra = {}) =>
    `data: ${JSON.stringify({
      id: "c",
      object: "chat.completion.chunk",
      created: 1,
      model: "m",
      choices: [{ index: 0, ...choice }],
      ...extra,
    })}\n\n`;
  return new Response(
    chunk({ delta: { role: "assistant", content }, finish_reason: null }) +
      chunk(
        { delta: {}, finish_reason: "stop" },
        { usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 } },
      ) +
      "data: [DONE]\n\n",
    { headers: { "content-type": "text/event-stream" } },
  );
}

describe("personalities", () => {
  it("keeps bots without one at null, and saves, keeps and clears a chosen one", async () => {
    const rpc = client("ann");
    expect(await rpc.personas.list()).toHaveLength(8);
    const plain = await rpc.bots.create({ name: "Plain" });
    expect(plain.persona).toBeNull();
    expect(
      await database.prisma.bot.findUnique({ where: { id: plain.id }, select: { persona: true } }),
    ).toEqual({ persona: null });

    const zen = normalizePersona("zen");
    const bot = await rpc.bots.create({ name: "Moss", persona: zen });
    expect(bot.persona).toEqual(zen);
    expect((await rpc.bots.update({ botId: bot.id, title: "Gardener" })).persona).toEqual(zen);
    expect((await rpc.bots.update({ botId: bot.id, persona: null })).persona).toBeNull();
  });

  it("adds the voice to the instructions only for bots that have one", async () => {
    const zen = normalizePersona("zen");
    const plain = await instructionsFor("say hello", null);
    const voiced = await instructionsFor("say hello", zen);
    const voice = personaSystemPrompt(zen, "Moss");
    expect(plain.instructions).not.toMatch(/Personality|Tone sliders|Steering for this reply/);
    expect(voiced.instructions).toBe(
      plain.instructions.replace("Be useful.\n\n", `Be useful.\n\n${voice}\n\n`),
    );

    const brief = await instructionsFor("/brief say hello", null);
    expect(brief.prompt).toBe("say hello");
    expect(brief.history.at(-1)).toEqual({ role: "user", content: "say hello" });
    expect(brief.instructions).toContain("the user asked for a brief reply");
    expect((await instructionsFor("/unknown say hello", null)).prompt).toBe("/unknown say hello");
  });
});

describe("Buzz and the Lounge", () => {
  it("posts a nudge to the chat and to the owner's feed only", async () => {
    const ann = client("ann");
    const ben = client("ben");
    const bot = await ann.bots.create({ name: "Plain" });
    const { text } = await ann.social.nudge({ botId: bot.id });
    expect(await ann.social.buzz({})).toMatchObject([
      { botName: "Plain", personaId: "none", personaEmoji: "🤖", kind: "nudge", text },
    ]);
    const message = await database.prisma.message.findFirstOrThrow();
    expect(message.blocks).toEqual([{ kind: "nudge", emoji: "🤖", text: `Plain: ${text}` }]);
    expect(await ann.social.presence()).toMatchObject([{ botId: bot.id, state: "online" }]);

    expect(await ben.social.buzz({})).toEqual([]);
    expect(await ben.social.presence()).toEqual([]);
    await expect(ben.social.nudge({ botId: bot.id })).rejects.toThrow();
  });

  it("lets two bots talk, posts the talk once, and refuses someone else's bot", async () => {
    const ann = client("ann");
    const ben = client("ben");
    const moss = await ann.bots.create({ name: "Moss", persona: normalizePersona("zen") });
    const plain = await ann.bots.create({ name: "Plain" });
    const session = await ann.lounge.start({
      topicId: "take",
      botIds: [moss.id, plain.id],
    });
    expect(session.lines.map((line) => [line.name, line.emoji])).toEqual([
      ["Moss", "🧘"],
      ["Plain", "🤖"],
    ]);
    expect(await ann.lounge.list({})).toEqual([session]);
    expect(await database.prisma.message.count()).toBe(1);

    const other = await ben.bots.create({ name: "Ben's" });
    await expect(
      ann.lounge.start({ topicId: "take", botIds: [moss.id, other.id] }),
    ).rejects.toThrow();
    expect(await ben.lounge.list({})).toEqual([]);
  });

  it("uses the saved key without tools, records usage, and posts nothing when a model fails", async () => {
    const { prisma } = database;
    const ann = client("ann", { runtime: new PiAgentRuntime() });
    await ann.models.connect({
      provider: "openrouter",
      apiKey: KEY,
      modelId: "deepseek/deepseek-v4-flash-0731",
    });
    const botIds = [
      (await ann.bots.create({ name: "Moss", persona: normalizePersona("zen") })).id,
      (await ann.bots.create({ name: "Plain" })).id,
    ];
    let calls = fakeProvider((index) => says(index ? `second ${KEY}` : "first"));
    const session = await ann.lounge.start({ topicId: "take", botIds });
    expect(session.lines.map((line) => line.reply)).toEqual(["first", "second [redacted]"]);
    expect(calls.map((call) => call.authorization)).toEqual([`Bearer ${KEY}`, `Bearer ${KEY}`]);
    expect(calls.every((call) => call.tools === undefined)).toBe(true);
    expect(calls[1]!.text).toContain("first");
    expect(calls[1]!.text).not.toContain("Personality:");
    expect(await prisma.usageRecord.findMany({ select: { botId: true, userId: true } })).toEqual(
      botIds.map((botId) => ({ botId, userId: "ann" })),
    );

    calls = fakeProvider(() =>
      Response.json({ error: { message: "Insufficient credits", code: 402 } }, { status: 402 }),
    );
    await expect(ann.lounge.start({ topicId: "take", botIds })).rejects.toThrow(
      /Moss could not answer.*usage limit/,
    );
    expect(calls).toHaveLength(1);
    expect(await ann.lounge.list({})).toHaveLength(1);
  });
});

describe("keys found in the environment", () => {
  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-test-abcdefghij");
    vi.stubEnv("XAI_API_KEY", "xai-test-abcdefghijk");
  });

  it("offers them by name and saves only the chosen ones, encrypted", async () => {
    const { prisma } = database;
    const ann = client("ann");
    const scan = await ann.sync.scan();
    expect(scan.envKeys.map((key) => key.envVar)).toEqual(
      expect.arrayContaining(["ANTHROPIC_API_KEY", "XAI_API_KEY"]),
    );
    expect(JSON.stringify(scan)).not.toContain("abcdefghij");
    expect(await prisma.secret.count()).toBe(0);

    const first = await ann.sync.importEnv({ envVars: ["ANTHROPIC_API_KEY", "DATABASE_URL"] });
    expect(first.imported).toEqual([{ provider: "anthropic", label: "Anthropic (env)" }]);
    // A later key never replaces the model in use, and a second press adds nothing.
    await ann.sync.importEnv({ envVars: ["ANTHROPIC_API_KEY", "XAI_API_KEY"] });
    expect(
      await prisma.userModelCredential.findMany({
        select: { provider: true, isDefault: true },
        orderBy: { createdAt: "asc" },
      }),
    ).toEqual([
      { provider: "anthropic", isDefault: true },
      { provider: "xai", isDefault: false },
    ]);
    expect((await prisma.secret.findFirstOrThrow()).ciphertext).not.toContain("sk-ant");
  });

  it("is closed on a shared server and to anyone but its owner", async () => {
    for (const rpc of [client("ann", { local: false }), client("ben", { owner: false })]) {
      expect(await rpc.sync.scan()).toEqual({ envKeys: [] });
      await expect(rpc.sync.importEnv({ envVars: ["ANTHROPIC_API_KEY"] })).rejects.toThrow(
        /your own local FlowBots/,
      );
    }
    expect(await database.prisma.secret.count()).toBe(0);
  });
});

/** Runs the real executor and returns what the runtime was asked to do. */
async function instructionsFor(
  prompt: string,
  persona: ReturnType<typeof normalizePersona> | null,
) {
  const { prisma } = database;
  const dataDir = await mkdtemp(path.join(tmpdir(), "flowbots-persona-"));
  const jobs = new InMemoryJobQueue();
  let request: AgentRunRequest | undefined;
  const runtime: AgentRuntime = {
    describe: () => ({
      id: "capture",
      contractVersion: "1",
      adapterVersion: "1",
      capabilities: { streaming: true, compaction: false, tools: true, scripted: false },
    }),
    abort: async () => undefined,
    async *run(next) {
      request = next;
      yield { type: "text", text: "ok" };
      yield { type: "done", text: "ok", finishReason: "stop" };
    },
  };
  const scope = { workspaceId: WORKSPACE, userId: "ann" };
  try {
    await prisma.bot.deleteMany();
    await prisma.bot.create({
      data: {
        ...scope,
        id: "moss",
        name: "Moss",
        color: "blue",
        instructions: "Be useful.",
        notifyOnFinish: false,
        ...(persona && { persona: { ...persona } }),
        thread: { create: { ...scope, id: "moss-thread" } },
        computer: { create: { ...scope, kind: "fake" } },
      },
    });
    await prisma.message.create({
      data: {
        threadId: "moss-thread",
        seq: 0,
        role: "user",
        blocks: [{ kind: "text", text: prompt }],
      },
    });
    const target = { ...scope, botId: "moss", threadId: "moss-thread", status: "queued" };
    await prisma.task.create({ data: { ...target, id: "moss-task", prompt } });
    await prisma.run.create({
      data: { ...target, id: "moss-run", taskId: "moss-task", trigger: "user" },
    });
    await createRunExecutor({
      prisma,
      events: createThreadEvents(prisma),
      runtime,
      sandbox: new FakeSandboxProvider(),
      memory: new MarkdownMemoryStore(prisma, dataDir),
      home: new LocalAgentHomeStore(dataDir),
      secrets: [],
      jobs,
      dataDir,
    } as never).continueRun("moss-run", "worker");
    if (!request) throw new Error("The runtime was not called");
    return request;
  } finally {
    await jobs.close();
    await rm(dataDir, { recursive: true, force: true });
  }
}
