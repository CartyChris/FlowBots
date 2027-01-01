import { ChatMarkdown } from "@rakazo/chat-ui/web";
import type {
  Bot,
  GroupChatMember,
  GroupChatMessage,
  GroupChatSnapshot,
  GroupChatSummary,
} from "@rakazo/contracts";
import { BotAvatar, botAvatarStateForPresence } from "@rakazo/ui-web";
import { lazy, memo, Suspense, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { readFilesAsText } from "../lib/files";
import { keepIfSame, usePolling } from "../lib/polling";
import { rpc } from "../lib/rpc";
import { clockTime, daySeparator } from "../lib/time";
import { useDraft } from "../lib/use-draft";
import { useStickToEnd } from "../lib/use-stick-to-end";
import { Composer } from "./Composer";
import { GroupChatEditor } from "./GroupChatEditor";
import { GroupRunPresence } from "./GroupRunPresence.js";
import { VoiceControls } from "./VoiceControls.js";
import { WindowChrome } from "./WindowChrome";

const CommandPalette = lazy(() =>
  import("./CommandPalette").then((module) => ({ default: module.CommandPalette })),
);

export function GroupChatPage() {
  const { groupChatId } = useParams();
  const navigate = useNavigate();
  const [room, setRoom] = useState<GroupChatSnapshot | null>(null);
  const [groups, setGroups] = useState<GroupChatSummary[]>([]);
  const [bots, setBots] = useState<Bot[]>([]);
  const [draft, setDraft, restoreDraft] = useDraft(groupChatId ? `room-${groupChatId}` : undefined);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const scroll = useStickToEnd(room?.id);
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      } else if (event.key === "Escape") {
        setSidebarOpen(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const [editing, setEditing] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refreshRoom() {
    if (!groupChatId) return;
    const next = await rpc.groupChats.get({ groupChatId });
    setRoom((current) => keepIfSame(current, next));
  }

  async function refreshLists() {
    const [nextGroups, nextBots] = await Promise.all([rpc.groupChats.list(), rpc.bots.list()]);
    setGroups((current) => keepIfSame(current, nextGroups));
    setBots((current) => keepIfSame(current, nextBots));
  }

  const refresh = () => Promise.all([refreshRoom(), refreshLists()]);

  useEffect(() => {
    setRoom(null);
    setError(null);
    setSidebarOpen(false);
    void refresh().catch((cause) =>
      setError(cause instanceof Error ? cause.message : "Could not load group chat."),
    );
  }, [groupChatId]);

  // The open room is watched closely; the lists beside it change far less often.
  usePolling(refreshRoom, room?.activeRuns.length ? 800 : 1_800, Boolean(groupChatId));
  usePolling(refreshLists, 4_000, Boolean(groupChatId));

  const memberById = useMemo(
    () => new Map((room?.members ?? []).map((member) => [member.botId, member])),
    [room?.members],
  );
  const latestBotReply = latestGroupBotReply(room?.messages ?? []);

  async function send() {
    if (!room || !draft.trim() || sending) return;
    const text = draft.trim();
    setDraft("");
    setSending(true);
    setError(null);
    try {
      const sent = await rpc.groupChats.send({
        groupChatId: room.id,
        text,
        clientNonce: `group-${room.id}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      });
      await refresh();
      const busy = sent.busyBotIds.map((id) => memberById.get(id)?.name ?? "A bot");
      if (busy.length)
        setError(
          `${busy.join(" and ")} ${busy.length > 1 ? "are" : "is"} still on the last message and won't answer this one. Ask again when they finish.`,
        );
    } catch (cause) {
      restoreDraft(`room-${room.id}`, text);
      setError(cause instanceof Error ? cause.message : "Could not send group message.");
    } finally {
      setSending(false);
    }
  }

  function mention(name: string) {
    setDraft((current) => `${current}${current && !current.endsWith(" ") ? " " : ""}@${name} `);
  }

  async function updateGroup(input: { name: string; botIds: string[] }) {
    if (!room) return;
    const updated = await rpc.groupChats.update({ groupChatId: room.id, ...input });
    setRoom(updated);
    setEditing(false);
    setGroups(await rpc.groupChats.list());
  }

  async function removeGroup() {
    if (!room) return;
    await rpc.groupChats.remove({ groupChatId: room.id });
    navigate("/app", { replace: true });
  }

  return (
    <div className="relative flex h-full min-w-0 overflow-hidden bg-[#050506] text-[#DFDFE2]">
      {sidebarOpen ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label="Close chats"
          onClick={() => setSidebarOpen(false)}
          className="absolute inset-0 z-30 bg-black/60 md:hidden"
        />
      ) : null}
      <aside
        className={`flex w-[286px] shrink-0 flex-col border-r border-[#171719] bg-[#0B0B0C] max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:z-40 max-md:w-[min(86%,340px)] max-md:shadow-[30px_0_80px_rgba(0,0,0,.6)] max-md:transition-[translate,visibility] max-md:duration-200 ${
          sidebarOpen ? "" : "max-md:invisible max-md:-translate-x-full"
        }`}
      >
        <div className="app-drag flex items-center justify-between px-4 pb-3 pt-4">
          <WindowChrome />
          <button
            type="button"
            onClick={() => navigate("/app")}
            className="app-no-drag rounded-lg px-2 py-1 text-[12px] text-[#7A7A80] hover:bg-white/5 hover:text-white"
          >
            Direct chats
          </button>
        </div>
        <div className="px-3 pb-2 pt-1 text-[12px] font-medium text-[#85858A]">Group chats</div>
        <div className="rk-scroll max-h-[42%] overflow-y-auto px-2.5">
          {groups.map((group) => (
            <button
              key={group.id}
              type="button"
              aria-label={group.name}
              onClick={() => navigate(`/groups/${group.id}`)}
              className="mb-1 flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-left"
              style={{ background: group.id === room?.id ? "#171719" : "transparent" }}
            >
              <AvatarStack members={group.members} size={28} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px] font-medium text-[#E9E9EC]">
                  {group.name}
                </span>
                <span className="block truncate text-[12px] text-[#85858A]">
                  {group.activeCount
                    ? `${group.activeCount} working`
                    : group.preview || `${group.members.length} bots`}
                </span>
              </span>
            </button>
          ))}
        </div>
        <div className="mt-3 border-t border-white/[0.06] px-3 pb-2 pt-4 text-[12px] font-medium text-[#85858A]">
          Bots
        </div>
        <div className="rk-scroll flex-1 overflow-y-auto px-2.5 pb-3">
          {bots.map((bot) => (
            <button
              key={bot.id}
              type="button"
              onClick={() => navigate(`/app/${bot.id}`)}
              className="mb-0.5 flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-[#141416]"
            >
              <BotAvatar
                color={bot.color}
                size={29}
                state={botAvatarStateForPresence(bot.presence?.state ?? "idle")}
                label={bot.name}
              />
              <span className="min-w-0 flex-1 truncate text-[13px] text-[#BEBEC3]">{bot.name}</span>
            </button>
          ))}
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col bg-[#080809]">
        <header className="flex min-h-[74px] items-center justify-between gap-2 border-b border-[#171719] px-2.5 pt-[env(safe-area-inset-top)] md:px-6">
          <button
            type="button"
            aria-label="Open chats"
            onClick={() => setSidebarOpen(true)}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] text-[#9A9AA0] hover:bg-[#1B1B1E] md:hidden"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M4 7h16M4 12h16M4 17h10" />
            </svg>
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {room ? <AvatarStack members={room.members} size={34} /> : null}
            <div className="min-w-0">
              <h1 className="truncate text-[17px] font-semibold text-[#F0F0F2]">
                {room?.name ?? "Group chat"}
              </h1>
              <div className="mt-0.5 truncate text-[12.5px] text-[#8A8A90]">
                {room?.members.map((member) => member.name).join(" · ") ?? "Loading…"}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {(room?.activeRuns.length ?? 0) > 0 ? (
              <button
                type="button"
                onClick={() =>
                  room && void rpc.groupChats.stop({ groupChatId: room.id }).then(refresh)
                }
                className="rounded-xl border border-red-300/15 bg-red-400/[0.04] px-3 py-2 text-[13px] font-medium text-red-200/80 hover:bg-red-400/[0.08]"
              >
                Stop team
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="rounded-xl border border-white/[0.08] px-3 py-2 text-[13px] font-medium text-[#AAAAB0] hover:bg-white/5"
            >
              Manage
            </button>
          </div>
        </header>

        {room?.activeRuns.length ? (
          <div className="flex flex-wrap gap-2 border-b border-[#151517] bg-[#0A0A0B] px-6 py-2.5">
            {room.activeRuns.map((run) => (
              <GroupRunPresence key={run.runId} run={run} />
            ))}
          </div>
        ) : null}

        <div className="relative min-h-0 flex-1">
          <div
            ref={scroll.viewport}
            onScroll={scroll.onScroll}
            className="rk-scroll h-full overflow-y-auto overscroll-contain px-4 py-5 sm:px-8"
          >
            <div ref={scroll.content} className="mx-auto flex w-full max-w-[880px] flex-col gap-4">
              {room?.messages.map((message, index) => {
                const day = daySeparator(message.createdAt, room.messages[index - 1]?.createdAt);
                return (
                  <div key={message.id} className="flex flex-col gap-4">
                    {day ? (
                      <div className="self-center text-[12px] text-[#77777D]">{day}</div>
                    ) : null}
                    <GroupMessageRow
                      message={message}
                      member={message.botId ? memberById.get(message.botId) : undefined}
                    />
                  </div>
                );
              })}
              {room && !room.messages.length ? (
                <div className="mx-auto mt-[8vh] flex max-w-[520px] flex-col items-center text-center">
                  <AvatarStack members={room.members} size={44} />
                  <h2 className="mt-4 text-[19px] font-semibold text-[#E6E6E9]">Start the room</h2>
                  <p className="mt-2 text-[14px] leading-relaxed text-[#9A9AA0]">
                    Mention one specialist, use @all for a roundtable, or ask normally and FlowBots
                    will route the turn to the most relevant teammates.
                  </p>
                </div>
              ) : null}
            </div>
          </div>
          {scroll.away ? (
            <button
              type="button"
              onClick={() => scroll.toEnd(true)}
              className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-[#303035] bg-[#1A1A1D] px-4 py-2 text-[13px] text-[#DFDFE2] shadow-[0_10px_30px_rgba(0,0,0,.45)] hover:bg-[#242428]"
            >
              ↓ Latest
            </button>
          ) : null}
        </div>

        <div className="border-t border-[#151517] bg-[#080809] px-3 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-8 sm:pb-5">
          <div className="mx-auto w-full max-w-[900px]">
            <div className="mb-2 flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] sm:flex-wrap">
              <button
                type="button"
                onClick={() => mention("all")}
                className="rounded-full border border-[#BDF268]/15 bg-[#BDF268]/[0.035] shrink-0 px-3 py-1.5 text-[12.5px] font-medium text-[#AFCF7F] hover:bg-[#BDF268]/[0.07]"
              >
                @all
              </button>
              {room?.members.map((member) => (
                <button
                  key={member.botId}
                  type="button"
                  onClick={() => mention(member.name)}
                  className="rounded-full border border-white/[0.07] bg-white/[0.02] shrink-0 px-3 py-1.5 text-[12.5px] text-[#A0A0A6] hover:bg-white/[0.05] hover:text-[#C8C8CD]"
                >
                  @{member.name}
                </button>
              ))}
            </div>
            <Composer
              value={draft}
              onChange={setDraft}
              onSend={() => void send()}
              sending={sending}
              sendLabel="Send group message"
              placeholder={room ? `Message ${room.name}` : "Message group"}
              focusKey={room?.id}
              error={error}
              onFiles={(files) =>
                void readFilesAsText(files).then((contexts) =>
                  setDraft((current) => [current.trim(), ...contexts].filter(Boolean).join("\n\n")),
                )
              }
              trailing={
                <VoiceControls
                  scopeKey={groupChatId ?? room?.id ?? "no-group-chat"}
                  onTranscript={(text) =>
                    setDraft((current) => `${current}${current.trim() ? " " : ""}${text}`)
                  }
                  latestReply={latestBotReply}
                />
              }
            />
          </div>
        </div>
      </main>

      {paletteOpen ? (
        <Suspense fallback={null}>
          <CommandPalette
            items={[
              ...bots.map((bot) => ({
                id: `bot-${bot.id}`,
                label: bot.name,
                hint: bot.title || bot.preview,
                group: "Chats" as const,
                run: () => navigate(`/app/${bot.id}`),
              })),
              ...groups.map((group) => ({
                id: `room-${group.id}`,
                label: group.name,
                hint: group.members.map((member) => member.name).join(", "),
                group: "Rooms" as const,
                run: () => navigate(`/groups/${group.id}`),
              })),
              {
                id: "buzz",
                label: "Buzz",
                group: "Actions" as const,
                words: "feed social nudge",
                run: () => navigate("/buzz"),
              },
              {
                id: "lounge",
                label: "Lounge",
                group: "Actions" as const,
                words: "social banter topic",
                run: () => navigate("/lounge"),
              },
              {
                id: "manage",
                label: "Manage this room",
                group: "Actions" as const,
                words: "members rename delete",
                run: () => setEditing(true),
              },
            ]}
            onClose={() => setPaletteOpen(false)}
          />
        </Suspense>
      ) : null}
      {editing && room ? (
        <GroupChatEditor
          bots={bots}
          initialName={room.name}
          initialBotIds={room.members.map((member) => member.botId)}
          mode="manage"
          onSave={updateGroup}
          onDelete={removeGroup}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </div>
  );
}

function latestGroupBotReply(messages: GroupChatMessage[]) {
  for (const message of [...messages].reverse()) {
    if (message.authorKind !== "bot") continue;
    const text = message.blocks
      .filter((block) => block.kind === "text")
      .map((block) => block.text)
      .join("\n")
      .trim();
    if (text) return text;
  }
  return "";
}

const GroupMessageRow = memo(function GroupMessageRow({
  message,
  member: bot,
}: {
  message: GroupChatMessage;
  member: GroupChatMember | undefined;
}) {
  const author =
    message.authorName ?? bot?.name ?? (message.authorKind === "user" ? "You" : "FlowBots");
  const color = message.authorColor ?? bot?.color ?? "#A0A0A6";
  const isUser = message.authorKind === "user";
  return (
    <div
      data-group-author={isUser ? "You" : author}
      className={`flex gap-3 ${isUser ? "justify-end" : "justify-start"}`}
    >
      {!isUser ? <BotAvatar color={color} size={34} state="idle" label={author} /> : null}
      <div className={`min-w-0 max-w-[88%] sm:max-w-[78%] ${isUser ? "items-end" : "items-start"}`}>
        {!isUser ? (
          <div
            className="mb-1.5 flex items-center gap-2 text-[12.5px] font-medium"
            style={{ color }}
          >
            {author}
            <span className="font-normal text-[#85858A]">{clockTime(message.createdAt)}</span>
          </div>
        ) : null}
        <div
          className={`space-y-2 rounded-[18px] px-4 py-3 text-[15px] leading-relaxed [overflow-wrap:anywhere] ${
            isUser
              ? "bg-[#ECECEE] text-[#171719]"
              : "border border-white/[0.06] bg-[#171719] text-[#DEDEE1]"
          }`}
        >
          {message.blocks.map((block, index) => (
            <GroupBlock key={`${message.id}-${index}`} block={block} darkText={isUser} />
          ))}
        </div>
      </div>
    </div>
  );
});

function GroupBlock({
  block,
  darkText,
}: {
  block: GroupChatMessage["blocks"][number];
  darkText: boolean;
}) {
  if (block.kind === "text") return <ChatMarkdown>{block.text}</ChatMarkdown>;
  if (block.kind === "file") {
    return (
      <a
        href={`/api/artifacts/${encodeURIComponent(block.artifactId)}/download`}
        download={block.name}
        className={`block rounded-xl border px-3 py-2 ${darkText ? "border-black/10" : "border-white/10"}`}
      >
        <span className="block font-medium">{block.name}</span>
        <span className="text-[10px] opacity-60">
          {block.mimeType} · {block.size.toLocaleString()} bytes
        </span>
      </a>
    );
  }
  if (block.kind === "progress" || block.kind === "meta" || block.kind === "nudge")
    return <div className="text-[12px] opacity-65">{block.text}</div>;
  if (block.kind === "ask") return <div>{block.text}</div>;
  if (block.kind === "card") {
    return (
      <div>
        {block.lines.map((line) => (
          <div key={`${line.k}-${line.v}`}>
            {line.k}: {line.v}
          </div>
        ))}
      </div>
    );
  }
  if (block.kind === "subagent")
    return (
      <div>
        {block.name}: {block.result ?? block.progress ?? block.status}
      </div>
    );
  if (block.kind === "computer")
    return (
      <div>
        {block.state}: {block.text}
      </div>
    );
  if (block.kind === "choice") return <div>{block.question}</div>;
  if (block.kind === "connect")
    return (
      <div>
        {block.name}: {block.status}
      </div>
    );
  if (block.kind === "child_bot")
    return (
      <div>
        {block.name}: {block.status}
      </div>
    );
  return null;
}

function AvatarStack({ members, size }: { members: GroupChatMember[]; size: number }) {
  return (
    <div className="flex shrink-0 items-center">
      {members.slice(0, 4).map((member, index) => (
        <div
          key={member.botId}
          style={{ marginLeft: index ? -Math.round(size * 0.3) : 0, zIndex: 5 - index }}
        >
          <BotAvatar
            color={member.color}
            size={size}
            effects={false}
            state={botAvatarStateForPresence(member.presence?.state ?? "idle")}
            label={member.name}
          />
        </div>
      ))}
      {members.length > 4 ? (
        <span className="ml-1 text-[10px] text-[#77777D]">+{members.length - 4}</span>
      ) : null}
    </div>
  );
}
