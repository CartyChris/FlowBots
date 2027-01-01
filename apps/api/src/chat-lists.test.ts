import { call as invoke } from "@orpc/server";
import { expect, it } from "vitest";
import { listReactionsForMessages } from "../../../packages/adapters/src/reaction-store.js";
import type { Actor } from "../../../packages/contracts/src/index.js";
import { createTestDatabase } from "../../local-runtime/src/test-db.js";
import { createRouter } from "./router.js";

const scope = { workspaceId: "lists-ws", userId: "lists-user" };

it("long rooms show their newest messages, list previews match, and reactions load together", async () => {
  const database = await createTestDatabase();
  const { prisma } = database;
  try {
    await prisma.organization.create({
      data: { id: scope.workspaceId, name: "L", slug: scope.workspaceId, createdAt: new Date() },
    });
    for (const id of ["lists-a", "lists-b"]) {
      await prisma.bot.create({
        data: {
          ...scope,
          id,
          name: id,
          color: "blue",
          thread: { create: { ...scope, id: `${id}-thread` } },
        },
      });
    }
    await prisma.groupChat.create({
      data: {
        ...scope,
        id: "lists-room",
        name: "Room",
        members: {
          create: [
            { botId: "lists-a", position: 0 },
            { botId: "lists-b", position: 1 },
          ],
        },
      },
    });
    await prisma.groupMessage.createMany({
      data: Array.from({ length: 620 }, (_, seq) => ({
        groupChatId: "lists-room",
        seq,
        authorKind: "user",
        blocks: [{ kind: "text", text: `message ${seq}` }],
      })),
    });
    await prisma.message.createMany({
      data: [0, 1].map((seq) => ({
        id: `lists-message-${seq}`,
        threadId: "lists-a-thread",
        seq,
        role: seq ? "bot" : "user",
        blocks: [{ kind: "text", text: `thread ${seq}` }],
      })),
    });

    const router = createRouter({ prisma, env: {} } as never);
    const actor = { ...scope } as Actor;
    const call = async <T>(procedure: unknown, input?: unknown) => {
      return (await invoke(
        procedure as never,
        input as never,
        { context: { actor } } as never,
      )) as T;
    };
    const room = await call<{ messages: Array<{ seq: number }>; members: unknown[] }>(
      router.groupChats.get,
      { groupChatId: "lists-room" },
    );
    expect(room.messages).toHaveLength(500);
    expect(room.messages[0]!.seq).toBe(120);
    expect(room.messages.at(-1)!.seq).toBe(619);

    const [summary] = await call<
      Array<{ preview: string; members: unknown[]; activeCount: number }>
    >(router.groupChats.list);
    expect(summary).toMatchObject({ preview: "message 619", activeCount: 0 });
    expect(summary!.members).toEqual(room.members);

    const bots = await call<Array<{ id: string; lastMessage?: { seq: number; role: string } }>>(
      router.bots.list,
    );
    expect(bots.find((bot) => bot.id === "lists-a")?.lastMessage).toMatchObject({
      seq: 1,
      role: "bot",
    });
    expect(bots.find((bot) => bot.id === "lists-b")?.lastMessage).toBeUndefined();

    await prisma.$executeRawUnsafe(
      `INSERT INTO "message_reactions" ("id", "messageId", "workspaceId", "actorKey", "kind")
       VALUES ('r1', 'lists-message-1', 'lists-ws', 'user:lists-user', 'fire'),
              ('r2', 'lists-message-1', 'lists-ws', 'bot:lists-b', 'fire')`,
    );
    const ids = ["lists-message-0", "lists-message-1", "someone-elses"];
    expect(await listReactionsForMessages(prisma, scope, ids)).toEqual({
      "lists-message-1": [{ kind: "fire", count: 2, reactedByMe: true }],
    });
    expect(
      await listReactionsForMessages(prisma, { ...scope, userId: "another-user" }, ids),
    ).toEqual({});
  } finally {
    await database.close();
  }
});
