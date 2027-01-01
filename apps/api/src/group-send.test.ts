import { call as invoke } from "@orpc/server";
import { expect, it } from "vitest";
import type { Actor } from "../../../packages/contracts/src/index.js";
import { applyFlowMembership } from "../../../packages/core/src/index.js";
import { createTestDatabase } from "../../local-runtime/src/test-db.js";
import { createRouter } from "./router.js";

const scope = { workspaceId: "send-ws", userId: "send-user" };

it("starts a bot once when two messages arrive together, and leaves a separated bot out", async () => {
  const database = await createTestDatabase();
  const { prisma } = database;
  try {
    await prisma.organization.create({
      data: { id: scope.workspaceId, name: "S", slug: scope.workspaceId, createdAt: new Date() },
    });
    for (const id of ["send-a", "send-b"]) {
      await prisma.bot.create({
        data: {
          ...scope,
          id,
          name: id,
          color: "blue",
          instructions: id === "send-b" ? applyFlowMembership("", "isolated") : "",
          thread: { create: { ...scope, id: `${id}-thread` } },
        },
      });
    }
    await prisma.groupChat.create({
      data: {
        ...scope,
        id: "send-room",
        name: "Room",
        members: {
          create: [
            { botId: "send-a", position: 0 },
            { botId: "send-b", position: 1 },
          ],
        },
      },
    });
    const queued: unknown[] = [];
    const router = createRouter({
      prisma,
      env: {},
      jobs: { enqueue: async (job: unknown) => void queued.push(job) },
    } as never);
    const send = (text: string) =>
      invoke(
        router.groupChats.send as never,
        { groupChatId: "send-room", text } as never,
        { context: { actor: { ...scope } as Actor } } as never,
      ) as Promise<{ responderBotIds: string[]; busyBotIds: string[]; runIds: string[] }>;

    const results = await Promise.all([send("@all first"), send("@all second")]);

    expect(results.map((result) => result.responderBotIds)).toEqual([["send-a"], ["send-a"]]);
    expect(results.flatMap((result) => result.runIds)).toHaveLength(1);
    expect(results.flatMap((result) => result.busyBotIds)).toEqual(["send-a"]);
    expect(await prisma.run.count()).toBe(1);
    expect(queued).toHaveLength(1);

    // Deleting the room ends its work, so no answer can land in the bot's private chat later.
    await invoke(
      router.groupChats.remove as never,
      { groupChatId: "send-room" } as never,
      { context: { actor: { ...scope } as Actor } } as never,
    );
    expect(await prisma.groupChat.count()).toBe(0);
    expect((await prisma.run.findMany()).map((run) => run.status)).toEqual(["cancelled"]);
  } finally {
    await database.close();
  }
});
