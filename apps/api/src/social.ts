import { type LoungeDeps, runLounge } from "@rakazo/adapters";
import {
  type Actor,
  type BuzzItem,
  LoungeLineSchema,
  type LoungeSession,
  type MessageBlock,
} from "@rakazo/contracts";
import { ambientNudge, loungeTopic, personaFace, personaOrNull } from "@rakazo/core";
import {
  createRepos,
  createThreadMessage,
  IsolationError,
  type PrismaClient,
  type ThreadEvents,
} from "@rakazo/db";

interface SocialDeps {
  prisma: PrismaClient;
  events: ThreadEvents;
}

/** Only the person's own bots: a workspace can hold other people's. */
async function buzzEvents(prisma: PrismaClient, actor: Actor, limit: number) {
  const bots = await prisma.bot.findMany({
    where: { workspaceId: actor.workspaceId, userId: actor.userId },
    select: { id: true },
  });
  return prisma.event.findMany({
    where: {
      workspaceId: actor.workspaceId,
      type: "buzz.posted",
      botId: { in: bots.map((bot) => bot.id) },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit,
  });
}

export async function listBuzz(
  prisma: PrismaClient,
  actor: Actor,
  limit: number,
): Promise<BuzzItem[]> {
  return (await buzzEvents(prisma, actor, limit)).map((row) => {
    const payload = row.payload as Record<string, unknown>;
    return {
      id: row.id,
      botId: row.botId,
      botName: String(payload.botName ?? "Bot"),
      botColor: String(payload.botColor ?? "#85858A"),
      personaId: String(payload.personaId ?? "none"),
      personaEmoji: String(payload.personaEmoji ?? "🤖"),
      kind: String(payload.kind ?? "nudge"),
      text: String(payload.text ?? ""),
      createdAt: row.createdAt.toISOString(),
    };
  });
}

/** Posts to the bot's own chat and to Buzz. No model is called. */
async function post(
  deps: SocialDeps,
  actor: Actor,
  bot: { id: string; name: string; color: string; threadId: string; persona: unknown },
  kind: "nudge" | "lounge",
  text: string,
  blocks: MessageBlock[],
  extra: Record<string, unknown> = {},
) {
  const face = personaFace(personaOrNull(bot.persona));
  const scope = { workspaceId: actor.workspaceId, threadId: bot.threadId, botId: bot.id };
  const event = await deps.events.append({
    ...scope,
    type: "buzz.posted",
    payload: {
      botName: bot.name,
      botColor: bot.color,
      personaId: face.id,
      personaEmoji: face.emoji,
      kind,
      text,
      ...extra,
    },
  });
  const message = await createThreadMessage(deps.prisma, {
    threadId: bot.threadId,
    role: "bot",
    blocks,
  });
  await deps.events.append({
    ...scope,
    type: "thread.message.created",
    payload: { messageId: message.id, role: "bot", blocks },
  });
  return event;
}

export async function nudgeBot(deps: SocialDeps, actor: Actor, botId: string) {
  const bot = await createRepos(deps.prisma).getBot(actor, botId);
  if (!bot.thread) throw new IsolationError();
  const persona = personaOrNull(bot.persona);
  const text = ambientNudge(persona, bot.name, `${bot.id}:${Date.now()}`);
  await post(deps, actor, { ...bot, threadId: bot.thread.id }, "nudge", text, [
    { kind: "nudge", emoji: personaFace(persona).emoji, text: `${bot.name}: ${text}` },
  ]);
  return { ok: true as const, text };
}

export async function startLounge(
  deps: SocialDeps & LoungeDeps,
  actor: Actor,
  input: { topicId: string; botIds: string[]; rounds: number },
  signal?: AbortSignal,
): Promise<LoungeSession> {
  const mine = await createRepos(deps.prisma).listBots(actor);
  const bots = [...new Set(input.botIds)].map((id) => {
    const bot = mine.find((row) => row.id === id);
    if (!bot) throw new IsolationError();
    return { ...bot, persona: personaOrNull(bot.persona) };
  });
  const host = bots[0];
  if (!host || bots.length < 2) throw new Error("Pick at least two bots for a lounge session.");
  const topic = loungeTopic(input.topicId);
  const { lines, summary } = await runLounge(deps, {
    workspaceId: actor.workspaceId,
    userId: actor.userId,
    topic,
    bots,
    rounds: input.rounds,
    signal,
  });
  const event = await post(
    deps,
    actor,
    host,
    "lounge",
    `Lounge · ${topic.label}\n\n${summary}`,
    [{ kind: "text", text: `🛋️ **Lounge — ${topic.label}**\n\n${summary}` }],
    { topicId: topic.id, topicLabel: topic.label, lines },
  );
  return {
    id: event.id,
    topicId: topic.id,
    topicLabel: topic.label,
    createdAt: event.createdAt,
    lines,
  };
}

export async function listLounges(
  prisma: PrismaClient,
  actor: Actor,
  limit: number,
): Promise<LoungeSession[]> {
  const rows = await buzzEvents(prisma, actor, Math.min(limit * 4, 200));
  return rows
    .flatMap((row) => {
      const payload = row.payload as Record<string, unknown>;
      const lines = LoungeLineSchema.array().safeParse(payload.lines);
      if (payload.kind !== "lounge" || !lines.success) return [];
      return [
        {
          id: row.id,
          topicId: String(payload.topicId ?? "lounge"),
          topicLabel: String(payload.topicLabel ?? "Lounge"),
          createdAt: row.createdAt.toISOString(),
          lines: lines.data,
        },
      ];
    })
    .slice(0, limit);
}
