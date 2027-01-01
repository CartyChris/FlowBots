import type {
  Bot,
  ComputerStatus,
  GroupChatSummary,
  PersonaConfigInput,
  ProductEvent,
  Routine,
  ThreadMessage,
  ThreadSnapshot,
} from "@rakazo/contracts";
import {
  abortableDelay,
  cronFromPreset,
  defaultCronPreset,
  formatCron,
  presetFromCron,
  stripSteeringPrefix,
} from "@rakazo/core";
import {
  BotAvatar,
  type BotAvatarState,
  Button,
  botAvatarStateForPresence,
  botWorkStateForTool,
  type SemanticBotWorkState,
} from "@rakazo/ui-web";
import {
  type Dispatch,
  lazy,
  type SetStateAction,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useNavigate, useParams } from "react-router-dom";
import { authClient } from "../lib/auth";
import { advanceSeen, loadSeen, saveSeen, unreadBotIds } from "../lib/chat-storage";
import { readFilesAsText } from "../lib/files";
import { keepIfSame, usePolling } from "../lib/polling";
import { openBotTool } from "../lib/quick-switch";
import { rpc } from "../lib/rpc";
import {
  mergeThreadSnapshot,
  prependThreadMessagePage,
  reduceComputerStatus,
  reduceThreadSnapshot,
} from "../lib/thread-events";
import { listTime } from "../lib/time";
import { useDraft } from "../lib/use-draft";
import { useStickToEnd } from "../lib/use-stick-to-end";
import type { PaletteItem } from "./CommandPalette";
import { Composer } from "./Composer";
import { ComposerActions } from "./ComposerActions";
import { ErrorBoundary } from "./ErrorBoundary";
import { HostComputerPrompt } from "./HostComputerPrompt";
import { VoiceControls } from "./VoiceControls";
import { WindowChrome } from "./WindowChrome";

// The chat itself starts loading at once, in parallel with the session, not after it.
const messageList = import("./MessageList");
const MessageList = lazy(() => messageList);
const CommandPalette = lazy(() =>
  import("./CommandPalette").then((module) => ({ default: module.CommandPalette })),
);
const BotSettings = lazy(() =>
  import("./BotForms").then((module) => ({ default: module.BotSettings })),
);
const CreateBotForm = lazy(() =>
  import("./BotForms").then((module) => ({ default: module.CreateBotForm })),
);
const GroupChatEditor = lazy(() =>
  import("./GroupChatEditor").then((module) => ({ default: module.GroupChatEditor })),
);
const HarnessesOverlay = lazy(() =>
  import("./HarnessesOverlay").then((module) => ({ default: module.HarnessesOverlay })),
);
const McpOverlay = lazy(() =>
  import("./McpOverlay").then((module) => ({ default: module.McpOverlay })),
);
const ModelSettingsOverlay = lazy(() =>
  import("./ModelSettingsOverlay").then((module) => ({ default: module.ModelSettingsOverlay })),
);
const PluginsOverlay = lazy(() =>
  import("./PluginsOverlay").then((module) => ({ default: module.PluginsOverlay })),
);
const RoutineSchedule = lazy(() =>
  import("./RoutineSchedule").then((module) => ({ default: module.RoutineSchedule })),
);

const NO_MESSAGES: ThreadMessage[] = [];
const SHORTCUT = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K";
const LOCAL_TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const ACTIVE_RUN = ["running", "queued", "leased"];
const ICON_BUTTON =
  "grid h-9 w-9 shrink-0 place-items-center rounded-[10px] text-[#9A9AA0] hover:bg-[#1B1B1E] hover:text-[#ECECEE]";

type Panel = "computer" | "settings" | "routine" | "create" | null;

export function ShellPage() {
  const { botId } = useParams();
  const navigate = useNavigate();
  const session = authClient.useSession();
  const [bots, setBots] = useState<Bot[]>([]);
  const [groups, setGroups] = useState<GroupChatSummary[]>([]);
  const [groupEditorOpen, setGroupEditorOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [snapshot, setSnapshot] = useState<ThreadSnapshot | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [routinesBotId, setRoutinesBotId] = useState<string | null>(null);
  const [computer, setComputer] = useState<ComputerStatus | null>(null);
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const [modelsOpen, setModelsOpen] = useState(false);
  const [mcpOpen, setMcpOpen] = useState(false);
  const [harnessesOpen, setHarnessesOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [booting, setBooting] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [activeWorkState, setActiveWorkState] = useState<SemanticBotWorkState | null>(null);
  const workStateTimer = useRef<number | null>(null);
  const [routineDraft, setRoutineDraft] = useState({
    name: "",
    prompt: "",
    schedule: defaultCronPreset(),
  });
  const [editingRoutine, setEditingRoutine] = useState<Routine | null>(null);
  const [deleteRoutineTarget, setDeleteRoutineTarget] = useState<Routine | null>(null);
  const [savingRoutine, setSavingRoutine] = useState(false);
  const [screenUrl, setScreenUrl] = useState<string | null>(null);
  const [computerOpen, setComputerOpen] = useState(false);
  const [usage, setUsage] = useState<{
    inputTokens: number;
    outputTokens: number;
    runs: number;
  } | null>(null);
  const autoBooted = useRef<string | null>(null);
  const expandedHistoryThread = useRef<string | null>(null);
  const snapshots = useRef(new Map<string, ThreadSnapshot>());
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [needsModel, setNeedsModel] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingMessage | null>(null);
  const unsent = useRef<{ botId: string; text: string; nonce: string } | null>(null);
  const [seen, setSeen] = useState(loadSeen);
  const listedBefore = useRef(false);

  const routeBotIdRef = useRef<string | undefined>(botId);
  routeBotIdRef.current = botId;
  const active = bots.find((b) => b.id === botId) ?? bots[0];
  const activeBotIdRef = useRef<string | undefined>(active?.id);
  activeBotIdRef.current = active?.id;
  const activeRoutines = routinesBotId === active?.id ? routines : [];
  const [draft, setDraft, restoreDraft] = useDraft(active?.id);
  // A chat never shows another bot's messages while its own are still loading.
  const thread = snapshot && snapshot.botId === active?.id ? snapshot : null;
  const latestBotReply = latestThreadBotReply(thread?.messages ?? []);
  const scroll = useStickToEnd(active?.id);
  const running = Boolean(thread?.run && ACTIVE_RUN.includes(thread.run.status));
  const waitingToShow = visiblePending(pending, active?.id, thread?.messages ?? []);
  const unread = useMemo(() => unreadBotIds(seen, bots, active?.id), [seen, bots, active?.id]);

  async function refreshBots() {
    const [list, nextGroups] = await Promise.all([rpc.bots.list(), rpc.groupChats.list()]);
    setBots((current) => keepIfSame(current, list));
    setGroups((current) => keepIfSame(current, nextGroups));
    setLoadError(null);
    if (list.length === 0) {
      navigate("/onboarding", { replace: true });
      return;
    }
    const selectedBotId = routeBotIdRef.current;
    if (!selectedBotId || !list.some((bot) => bot.id === selectedBotId)) {
      navigate(`/app/${list[0]!.id}`, { replace: true });
    }
  }

  async function refreshThread(id: string) {
    const [snap, nextRoutines] = await Promise.all([
      rpc.threads.get({ botId: id }),
      rpc.routines.list({ botId: id }),
    ]);
    if (activeBotIdRef.current !== id) return snap;
    setSnapshot((prev) =>
      keepIfSame(
        prev,
        mergeThreadSnapshot(prev, snap, expandedHistoryThread.current === snap.threadId),
      ),
    );
    setComputer((current) => keepIfSame(current, snap.computer));
    setRoutines((current) => keepIfSame(current, nextRoutines));
    setRoutinesBotId(id);
    if (panel === "computer" || computerOpen) {
      const screen = await rpc.computer.screenUrl({ botId: id }).catch(() => ({ url: null }));
      if (activeBotIdRef.current === id) setScreenUrl(screen.url);
    }
    return snap;
  }

  async function loadOlderMessages() {
    if (!active || snapshot?.olderCursor == null || loadingOlder) return;
    const scrollElement = scroll.viewport.current;
    const previousHeight = scrollElement?.scrollHeight ?? 0;
    setLoadingOlder(true);
    try {
      const page = await rpc.threads.messages({
        botId: active.id,
        before: snapshot.olderCursor,
      });
      expandedHistoryThread.current = page.threadId;
      setSnapshot((prev) => prependThreadMessagePage(prev, page));
      window.requestAnimationFrame(() => {
        const element = scroll.viewport.current;
        if (element) element.scrollTop += element.scrollHeight - previousHeight;
      });
    } finally {
      setLoadingOlder(false);
    }
  }

  useEffect(() => {
    void refreshBots().catch((cause: unknown) =>
      setLoadError(cause instanceof Error ? cause.message : "Could not reach FlowBots."),
    );
    void rpc
      .me()
      .then((me) => setNeedsModel(me.needsModel))
      .catch(() => undefined);
  }, []);
  usePolling(refreshBots, 4_000);

  useEffect(() => {
    if (bots.length === 0) return;
    setSeen((current) => {
      const next = advanceSeen(current, bots, active?.id, !listedBefore.current);
      if (next !== current) saveSeen(next);
      return next;
    });
    listedBefore.current = true;
  }, [bots, active?.id]);

  useEffect(() => {
    document.title = unread.size ? `(${unread.size}) FlowBots` : "FlowBots";
    return () => {
      document.title = "FlowBots";
    };
  }, [unread.size]);

  useEffect(() => {
    if (snapshot) snapshots.current.set(snapshot.botId, snapshot);
  }, [snapshot]);

  useEffect(() => {
    if (!active) return;
    expandedHistoryThread.current = null;
    setSnapshot(snapshots.current.get(active.id) ?? null);
    setSendError(null);
    setSidebarOpen(false);
    const abort = new AbortController();
    void (async () => {
      const snap = await refreshThread(active.id).catch(() => null);
      if (abort.signal.aborted) return;
      let cursor = snap?.cursor ?? -1;
      let retryMs = 250;
      while (!abort.signal.aborted) {
        try {
          const events = await rpc.threads.subscribe(
            { botId: active.id, cursor },
            { signal: abort.signal },
          );
          for await (const event of events) {
            if (abort.signal.aborted) break;
            cursor = Math.max(cursor, event.seq);
            retryMs = 250;
            if (event.type === "agent.tool.called") {
              const toolName = String(event.payload.name ?? "");
              const semantic = botWorkStateForTool(toolName);
              if (semantic) {
                if (workStateTimer.current != null) window.clearTimeout(workStateTimer.current);
                setActiveWorkState(semantic);
                workStateTimer.current = window.setTimeout(() => {
                  setActiveWorkState(null);
                  workStateTimer.current = null;
                }, 3_200);
              }
            }
            if (event.type === "run.completed") {
              if (workStateTimer.current != null) window.clearTimeout(workStateTimer.current);
              workStateTimer.current = null;
              setActiveWorkState(null);
            }
            applyThreadEvent(event, setSnapshot, setComputer);
            if (
              event.type === "bot.spawned" ||
              event.type === "bot.deleted" ||
              event.type === "run.completed"
            ) {
              void refreshBots().catch(() => undefined);
            }
            if (event.type === "thread.message.created") {
              const blocks = (event.payload.blocks as Array<{ kind?: string }>) ?? [];
              if (blocks.some((block) => block.kind === "child_bot")) {
                void refreshBots().catch(() => undefined);
              }
            }
            if (
              event.type === "run.completed" ||
              event.type === "computer.status" ||
              event.type === "computer.takeover.granted"
            ) {
              void refreshThread(active.id).catch(() => undefined);
            }
          }
        } catch {
          // The durable cursor below makes reconnects safe after a transient network failure.
        }
        if (abort.signal.aborted) break;
        await refreshThread(active.id).catch(() => null);
        await abortableDelay(retryMs, abort.signal);
        retryMs = Math.min(retryMs * 2, 5_000);
      }
    })();
    return () => {
      abort.abort();
      if (workStateTimer.current != null) window.clearTimeout(workStateTimer.current);
      workStateTimer.current = null;
      setActiveWorkState(null);
    };
  }, [active?.id]);

  const filteredGroups = useMemo(
    () => groups.filter((group) => group.name.toLowerCase().includes(query.trim().toLowerCase())),
    [groups, query],
  );
  const filtered = useMemo(
    () => bots.filter((b) => `${b.name} ${b.preview}`.toLowerCase().includes(query.toLowerCase())),
    [bots, query],
  );

  async function sendText(text: string): Promise<boolean> {
    if (!active || !text.trim()) return false;
    const botId = active.id;
    // Sending the same words again after a failure reuses the key, so the bot never does it twice.
    const nonce =
      unsent.current?.botId === botId && unsent.current.text === text
        ? unsent.current.nonce
        : `web-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setSendError(null);
    setPending({ botId, text, copies: countSent(thread?.messages ?? [], text) });
    scroll.toEnd();
    try {
      await rpc.threads.send({ botId, text, clientNonce: nonce });
      unsent.current = null;
      await refreshThread(botId).catch(() => undefined);
      return true;
    } catch (cause) {
      unsent.current = { botId, text, nonce };
      if (activeBotIdRef.current === botId) {
        setSendError(
          `That message was not sent. ${cause instanceof Error ? cause.message : "Check the connection and try again."}`,
        );
      }
      return false;
    } finally {
      setPending((current) => (current?.botId === botId && current.text === text ? null : current));
    }
  }

  async function send() {
    const text = draft;
    if (!active || !text.trim() || pending) return;
    const chat = active.id;
    setDraft("");
    if (!(await sendText(text))) restoreDraft(chat, text);
  }

  const lastRequest = useMemo(() => {
    const message = [...(thread?.messages ?? [])].reverse().find((row) => row.role === "user");
    const block = message?.blocks.find((row) => row.kind === "text");
    return block?.kind === "text" ? block.text : null;
  }, [thread?.messages]);
  const resend = useRef(() => {});
  resend.current = () => {
    if (lastRequest && !pending) void sendText(lastRequest);
  };
  const retry = useCallback(() => resend.current(), []);

  async function createGroup(input: { name: string; botIds: string[] }) {
    const room = await rpc.groupChats.create(input);
    setGroupEditorOpen(false);
    navigate(`/groups/${room.id}`);
  }

  async function createBot(input: {
    name: string;
    title: string;
    description: string;
    persona: PersonaConfigInput | null;
  }) {
    const bot = await rpc.bots.create({
      name: input.name.trim(),
      title: input.title,
      description: input.description,
      instructions: input.description,
      persona: input.persona,
      notifyOnFinish: true,
    });
    await refreshBots();
    navigate(`/app/${bot.id}`);
    setPanel(null);
  }

  async function nudge() {
    if (!active) return;
    const { id } = active;
    try {
      await rpc.social.nudge({ botId: id });
      await refreshThread(id);
      scroll.toEnd();
    } catch {
      setSendError("Could not nudge the bot. Try again.");
    }
  }

  async function bootComputer({
    takeControl,
    overlay,
    force = false,
  }: {
    takeControl: boolean;
    overlay: boolean;
    force?: boolean;
  }) {
    if (!active) return;
    const needsBoot = force || computer?.state !== "running" || !screenUrl;
    if (overlay && needsBoot) setBooting(true);
    try {
      if (needsBoot) await rpc.computer.boot({ botId: active.id });
      if (takeControl) await rpc.computer.takeover({ botId: active.id });
      await refreshThread(active.id);
    } finally {
      setBooting(false);
    }
  }

  useEffect(() => {
    if (panel !== "computer") {
      autoBooted.current = null;
      return;
    }
    if (!active) return;
    if (computer?.state === "booting" || computer?.state === "suspended") return;
    if (autoBooted.current === active.id && computer?.state === "running" && screenUrl) return;
    autoBooted.current = active.id;
    void bootComputer({
      takeControl: false,
      overlay: computer?.state !== "running",
      force: true,
    });
  }, [panel, active?.id, computer?.state, screenUrl]);

  useEffect(() => {
    setComputerOpen(false);
    setEditingRoutine(null);
    setDeleteRoutineTarget(null);
    setPanel((current) => (current === "routine" ? null : current));
  }, [active?.id]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      } else if (event.key === "Escape") {
        setMenuOpen(false);
        setSidebarOpen(false);
        setPluginsOpen(false);
        setModelsOpen(false);
        setMcpOpen(false);
        setHarnessesOpen(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!computerOpen) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setComputerOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [computerOpen]);

  useEffect(() => {
    if ((panel !== "computer" && !computerOpen) || !active || computer?.state !== "running") return;
    const ping = () => void rpc.computer.heartbeat({ botId: active.id }).catch(() => undefined);
    ping();
    const timer = window.setInterval(ping, 60_000);
    return () => window.clearInterval(timer);
  }, [panel, computerOpen, active?.id, computer?.state]);

  async function openComputer() {
    if (!active) return;
    const needsTakeover = computer?.controlHolder !== "user";
    await bootComputer({
      takeControl: needsTakeover,
      overlay: needsTakeover || computer?.state !== "running",
      force: computer?.state !== "running",
    });
    setComputerOpen(true);
  }

  async function releaseComputer() {
    if (!active) return;
    setComputerOpen(false);
    await rpc.computer.release({ botId: active.id }).catch(() => undefined);
    await refreshThread(active.id);
  }

  async function toggleRoutine(routine: Routine) {
    setSavingRoutine(true);
    try {
      const updated = await rpc.routines.update({
        routineId: routine.id,
        active: !routine.active,
      });
      setEditingRoutine((current) => (current?.id === updated.id ? updated : current));
      if (active) await refreshThread(active.id);
    } catch {
      setSendError("Could not change that routine. Try again.");
    } finally {
      setSavingRoutine(false);
    }
  }

  const embeddedScreenUrl = embeddableScreenUrl(screenUrl);

  async function addWebFilesToDraft(files: FileList) {
    const contexts = await readFilesAsText(files);
    setDraft((current) => [current.trim(), ...contexts].filter(Boolean).join("\n\n"));
  }

  const openBot = useCallback((id: string) => navigate(`/app/${id}`), [navigate]);
  const openModels = useCallback(() => setModelsOpen(true), []);
  const editInComposer = useCallback((text: string) => setDraft(text), [setDraft]);
  const answerRun = useCallback(
    (runId: string, text: string) =>
      rpc.threads.answer({ botId: activeBotIdRef.current ?? "", runId, answer: text }),
    [],
  );

  const closeOverlays = () => {
    setGroupEditorOpen(false);
    setPluginsOpen(false);
    setModelsOpen(false);
    setMcpOpen(false);
    setHarnessesOpen(false);
    setPaletteOpen(false);
  };

  const paletteItems = (): PaletteItem[] => [
    ...bots.map((bot) => ({
      id: `bot-${bot.id}`,
      label: bot.name,
      hint: bot.title || bot.preview,
      group: "Chats" as const,
      run: () => openBot(bot.id),
    })),
    ...groups.map((group) => ({
      id: `room-${group.id}`,
      label: group.name,
      hint: group.members.map((member) => member.name).join(", "),
      group: "Rooms" as const,
      run: () => navigate(`/groups/${group.id}`),
    })),
    ...(
      [
        ["new-bot", "New bot", "", "create add", () => setPanel("create")],
        ["new-group", "New group chat", "", "create room add", () => setGroupEditorOpen(true)],
        ["computer", "Computer and routines", "", "screen schedule", () => setPanel("computer")],
        [
          "settings",
          "Bot settings",
          active?.name ?? "",
          "name role face",
          () => setPanel("settings"),
        ],
        ["office", "Virtual Office", "", "missions tasks", () => openBotTool("office")],
        ["workbench", "Workbench", "", "sandbox build", () => openBotTool("workbench")],
        ["steering", "Steering Studio", "", "personality flow", () => openBotTool("steering")],
        ["look", "Look Studio", "", "avatar colour color", () => openBotTool("look")],
        ["approvals", "Action approvals", "", "permissions policy", () => openBotTool("approvals")],
        ["buzz", "Buzz", "", "feed social nudge", () => navigate("/buzz")],
        ["lounge", "Lounge", "", "social banter topic", () => navigate("/lounge")],
        ["models", "Models", "", "provider api key backup", () => setModelsOpen(true)],
        ["plugins", "Plugins", "", "connections apps github", () => setPluginsOpen(true)],
        ["mcp", "MCP servers", "", "tools", () => setMcpOpen(true)],
        ["harnesses", "Harnesses", "", "codex claude cli coding", () => setHarnessesOpen(true)],
      ] as const
    ).map(([id, label, hint, words, run]) => ({
      id,
      label,
      hint,
      words,
      group: "Actions" as const,
      run,
    })),
  ];

  const userName = session.data?.user.name ?? "You";
  const initials = userName
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="relative flex h-full min-w-0 overflow-hidden bg-[#050506] text-[#DFDFE2]">
      <HostComputerPrompt panelOpen={Boolean(panel && active)} />
      <ErrorBoundary onClose={closeOverlays}>
        <Suspense fallback={null}>
          {groupEditorOpen ? (
            <GroupChatEditor
              bots={bots}
              mode="create"
              onSave={createGroup}
              onClose={() => setGroupEditorOpen(false)}
            />
          ) : null}
          {pluginsOpen ? <PluginsOverlay onClose={() => setPluginsOpen(false)} /> : null}
          {modelsOpen ? (
            <ModelSettingsOverlay
              onClose={() => {
                setModelsOpen(false);
                void rpc
                  .me()
                  .then((me) => setNeedsModel(me.needsModel))
                  .catch(() => undefined);
              }}
            />
          ) : null}
          {mcpOpen ? <McpOverlay onClose={() => setMcpOpen(false)} /> : null}
          {harnessesOpen ? <HarnessesOverlay onClose={() => setHarnessesOpen(false)} /> : null}
          {paletteOpen ? (
            <CommandPalette items={paletteItems()} onClose={() => setPaletteOpen(false)} />
          ) : null}
        </Suspense>
      </ErrorBoundary>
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
        className={`flex w-[316px] shrink-0 flex-col border-r border-[#171719] bg-[#0B0B0C] pb-[env(safe-area-inset-bottom)] max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:z-40 max-md:w-[min(86%,340px)] max-md:shadow-[30px_0_80px_rgba(0,0,0,.6)] max-md:transition-[translate,visibility] max-md:duration-200 ${
          sidebarOpen ? "" : "max-md:invisible max-md:-translate-x-full"
        }`}
      >
        <div className="app-drag flex items-center justify-between px-[18px] pb-3 pt-4">
          <WindowChrome />
          <button
            type="button"
            onClick={() => {
              setPanel("create");
              setSidebarOpen(false);
            }}
            className={`app-no-drag text-[21px] ${ICON_BUTTON}`}
            title="New bot"
          >
            +
          </button>
        </div>
        <div className="mx-3.5 mb-3 flex items-center gap-2.5 rounded-xl border border-[#202023] bg-[#141416] px-3 py-2 text-[14px] text-[#8A8A90] focus-within:border-[#3C3C42]">
          <span aria-hidden="true">⌕</span>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search"
            aria-label="Search chats"
            className="w-full min-w-0 bg-transparent text-[#DFDFE2] outline-none max-md:text-[16px]"
          />
          <button
            type="button"
            aria-label="Quick switcher"
            title="Jump anywhere"
            onClick={() => {
              setSidebarOpen(false);
              setPaletteOpen(true);
            }}
            className="shrink-0 rounded-md border border-[#2C2C31] px-1.5 py-0.5 text-[11px] text-[#9A9AA0] hover:text-white"
          >
            {SHORTCUT}
          </button>
        </div>
        <div className="mx-3.5 mb-2 flex items-center justify-between">
          <span className="text-[12px] font-medium text-[#85858A]">Group chats</span>
          <button
            type="button"
            aria-label="New group chat"
            onClick={() => setGroupEditorOpen(true)}
            className="rounded-lg px-2 py-1 text-[12px] text-[#818187] hover:bg-white/5 hover:text-white"
          >
            + Group
          </button>
        </div>
        {filteredGroups.length ? (
          <div className="rk-scroll mx-2.5 mb-2 max-h-[34%] shrink-0 space-y-0.5 overflow-y-auto">
            {filteredGroups.map((group) => (
              <button
                key={group.id}
                type="button"
                aria-label={group.name}
                onClick={() => navigate(`/groups/${group.id}`)}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-[#141416]"
              >
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#171719] text-[11px] text-[#A7A7AC]">
                  {group.members.length}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium text-[#D8D8DC]">
                    {group.name}
                  </span>
                  <span className="block truncate text-[12px] text-[#85858A]">
                    {group.activeCount
                      ? `${group.activeCount} working`
                      : group.preview || "Shared room"}
                  </span>
                </span>
              </button>
            ))}
          </div>
        ) : null}
        <div className="mx-3.5 mb-1 text-[12px] font-medium text-[#85858A]">Direct chats</div>
        <div className="rk-scroll flex flex-1 flex-col gap-0.5 overflow-y-auto px-2.5 pb-2.5">
          {filtered.map((bot) => (
            <button
              key={bot.id}
              type="button"
              onClick={() => {
                setSidebarOpen(false);
                openBot(bot.id);
              }}
              aria-current={active?.id === bot.id ? "page" : undefined}
              className="flex gap-3 rounded-xl px-2.5 py-[11px] text-left hover:bg-[#131315] aria-[current=page]:bg-[#1A1A1D]"
            >
              <BotAvatar
                color={bot.color}
                size={38}
                effects={false}
                state={
                  bot.presence
                    ? botAvatarStateForPresence(bot.presence.state)
                    : bot.id === active?.id && activeWorkState
                      ? activeWorkState
                      : avatarStateFor(bot.status)
                }
                label={bot.name}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-[15px] font-medium text-[#ECECEE]">
                    {bot.name}
                  </span>
                  <span className="shrink-0 text-[12px] text-[#85858A]">
                    {bot.status === "idle"
                      ? bot.lastMessage
                        ? listTime(bot.lastMessage.createdAt)
                        : ""
                      : statusLabel(bot.status)}
                  </span>
                </div>
                <div className="mt-0.5 flex items-center gap-2">
                  <span
                    className={`min-w-0 flex-1 truncate text-[13.5px] ${
                      unread.has(bot.id) ? "text-[#DFDFE2]" : "text-[#8A8A90]"
                    }`}
                  >
                    {bot.preview || bot.title}
                  </span>
                  {unread.has(bot.id) ? (
                    <span className="h-2 w-2 shrink-0 rounded-full bg-[#BDF268]">
                      <span className="sr-only">New reply</span>
                    </span>
                  ) : null}
                </div>
              </div>
            </button>
          ))}
          {query && !filtered.length && !filteredGroups.length ? (
            <p className="px-2.5 py-3 text-[13.5px] text-[#8A8A90]">No chat matches “{query}”.</p>
          ) : null}
        </div>
        <div className="mx-3 mt-1 mb-1 grid grid-cols-2 gap-1.5">
          {(
            [
              ["Buzz", "/buzz"],
              ["Lounge", "/lounge"],
            ] as const
          ).map(([label, path]) => (
            <button
              key={path}
              type="button"
              onClick={() => navigate(path)}
              className="rounded-[11px] border border-[#202023] bg-[#141416] py-2 text-[13px] text-[#C9C9CE] hover:bg-[#1A1A1D]"
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setPluginsOpen(true)}
          className="mx-3 mb-1 flex items-center gap-3 rounded-[11px] px-2.5 py-2 hover:bg-[#131315]"
        >
          <span className="grid h-[30px] w-[30px] place-items-center rounded-full bg-[#17171A] text-[#9A9AA0]">
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M4 7h3a1 1 0 0 0 1-1 1.5 1.5 0 1 1 3 0 1 1 0 0 0 1 1h3v3a1 1 0 0 0 1 1 1.5 1.5 0 1 1 0 3 1 1 0 0 0-1 1v3h-3a1 1 0 0 0-1 1 1.5 1.5 0 1 1-3 0 1 1 0 0 0-1-1H4v-3a1 1 0 0 0-1-1 1.5 1.5 0 1 1 0-3 1 1 0 0 0 1-1z" />
            </svg>
          </span>
          <span className="text-[14.5px] text-[#C9C9CE]">Plugins</span>
        </button>
        <button
          type="button"
          aria-label="Models"
          onClick={() => setModelsOpen(true)}
          className="mx-3 mb-1 flex items-center gap-3 rounded-[11px] px-2.5 py-2 hover:bg-[#131315]"
        >
          <span className="grid h-[30px] w-[30px] place-items-center rounded-full bg-[#17171A] text-[14px] text-[#9A9AA0]">
            ◉
          </span>
          <span className="text-[14.5px] text-[#C9C9CE]">Models</span>
        </button>
        <button
          type="button"
          onClick={() => setHarnessesOpen(true)}
          className="mx-3 mb-1 flex items-center gap-3 rounded-[11px] px-2.5 py-2 hover:bg-[#131315]"
        >
          <span className="grid h-[30px] w-[30px] place-items-center rounded-full bg-[#17171A] text-[14px] text-[#9A9AA0]">
            ⌘
          </span>
          <span className="text-[14.5px] text-[#C9C9CE]">Harnesses</span>
        </button>
        <div className="relative">
          {menuOpen ? (
            <div className="absolute bottom-14 left-3 right-3 rounded-2xl border border-[#2A2A2F] bg-[#1A1A1D] p-2 shadow-[0_22px_50px_rgba(0,0,0,.55)]">
              <button
                type="button"
                className="flex w-full items-center gap-3 rounded-[11px] px-3 py-2.5 hover:bg-[#232327]"
                onClick={() => {
                  setMenuOpen(false);
                  setModelsOpen(true);
                }}
              >
                <span className="text-[#9A9AA0]">◉</span>
                <span className="flex-1 text-left text-[14.5px] text-[#ECECEE]">Models</span>
              </button>
              <button
                type="button"
                className="flex w-full items-center gap-3 rounded-[11px] px-3 py-2.5 hover:bg-[#232327]"
                onClick={async () => {
                  setUsage(await rpc.usage.summary());
                }}
              >
                <span className="text-[#9A9AA0]">◔</span>
                <span className="flex-1 text-left text-[14.5px] text-[#ECECEE]">Weekly usage</span>
              </button>
              {usage ? (
                <p className="px-3 pb-2 text-[12.5px] text-[#85858A]">
                  {usage.runs} runs · {usage.inputTokens + usage.outputTokens} tokens
                </p>
              ) : null}
              <button
                type="button"
                onClick={() => void authClient.signOut().then(() => navigate("/"))}
                className="flex w-full items-center gap-3 rounded-[11px] px-3 py-2.5 hover:bg-[#232327]"
              >
                <span className="text-[#9A9AA0]">⇤</span>
                <span className="text-[14.5px] text-[#ECECEE]">Log out</span>
              </button>
            </div>
          ) : null}
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            className="flex items-center gap-[11px] px-[18px] py-3.5"
          >
            <span className="grid h-8 w-8 place-items-center rounded-full bg-[#232326] text-[12px] text-[#A8A8AD]">
              {initials}
            </span>
            <span className="text-[14.5px] text-[#C9C9CE]">{userName}</span>
          </button>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col bg-[#0D0D0E]">
        <div className="flex items-center justify-between gap-2 border-b border-[#141416] px-2.5 py-2.5 pt-[max(10px,env(safe-area-inset-top))] md:px-[22px] md:py-[14px]">
          <button
            type="button"
            aria-label="Open chats"
            onClick={() => setSidebarOpen(true)}
            className={`relative md:hidden ${ICON_BUTTON}`}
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
            {unread.size ? (
              <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-[#BDF268]" />
            ) : null}
          </button>
          <button
            type="button"
            onClick={() => setPanel("settings")}
            className="flex min-w-0 max-w-[45%] items-center gap-3 text-left"
          >
            {active ? (
              <BotAvatar
                color={active.color}
                size={26}
                state={
                  active.presence
                    ? botAvatarStateForPresence(active.presence.state)
                    : (activeWorkState ?? avatarStateFor(thread?.run?.status ?? active.status))
                }
                label={active.name}
              />
            ) : null}
            <span className="min-w-0">
              <span className="block truncate text-[16px] font-medium text-[#ECECEE]">
                {active?.name ?? "Select a bot"}
              </span>
            </span>
          </button>
          {active ? (
            <button
              type="button"
              title={`${active.name} posts a quick hello here and in Buzz`}
              aria-label="Nudge"
              onClick={() => void nudge()}
              className={ICON_BUTTON}
            >
              <span aria-hidden="true">👋</span>
            </button>
          ) : null}
          {/* Keeps the name and Nudge on the left: the studio toolbar floats over the right side. */}
          <span className="flex-1" />
          <button
            type="button"
            title="Agent computer"
            onClick={() => setPanel((p) => (p === "computer" ? null : "computer"))}
            aria-pressed={panel === "computer"}
            className={`${ICON_BUTTON} aria-pressed:bg-[#1B1B1E]`}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#A8A8AD"
              strokeWidth="1.6"
            >
              <rect x="2" y="4" width="20" height="13" rx="2" />
              <path d="M8 21h8M12 17v4" />
            </svg>
          </button>
        </div>
        <div className="relative min-h-0 flex-1">
          <div
            ref={scroll.viewport}
            onScroll={scroll.onScroll}
            className="rk-scroll h-full overflow-y-auto overscroll-contain px-4 py-5 md:px-7 md:py-6"
          >
            <div ref={scroll.content} className="mx-auto flex max-w-[1080px] flex-col gap-[13px]">
              {thread?.olderCursor != null ? (
                <button
                  type="button"
                  disabled={loadingOlder}
                  onClick={() => void loadOlderMessages()}
                  className="self-center rounded-lg px-3 py-1.5 text-[13px] text-[#9A9AA0] hover:bg-[#1A1A1D] hover:text-[#C9C9CE] disabled:opacity-50"
                >
                  {loadingOlder ? "Loading…" : "Load earlier messages"}
                </button>
              ) : null}
              {active && thread && !thread.messages.length && !waitingToShow ? (
                <EmptyChat bot={active} onPick={setDraft} />
              ) : null}
              <ErrorBoundary>
                <Suspense fallback={null}>
                  <MessageList
                    messages={thread?.messages ?? NO_MESSAGES}
                    onOpenBot={openBot}
                    onAnswer={answerRun}
                    onEdit={editInComposer}
                    onOpenModels={openModels}
                    onRetry={lastRequest && !running ? retry : undefined}
                  />
                </Suspense>
              </ErrorBoundary>
              {waitingToShow ? (
                <div className="flex justify-end">
                  <div className="max-w-[85%] whitespace-pre-wrap rounded-[20px] bg-[#F1F1EF] px-[18px] py-3 text-[15.5px] leading-[1.45] text-[#1A1A1A] opacity-70 [overflow-wrap:anywhere] md:max-w-[70%]">
                    {waitingToShow.text}
                  </div>
                </div>
              ) : null}
              {running || waitingToShow ? (
                <div className="flex justify-start" role="status">
                  <div
                    className="rounded-[20px] bg-[#1A1A1D] px-[18px] py-[13px] text-[14.5px] text-[#A8A8AD]"
                    style={{ animation: "rkPulse 1.2s ease-in-out infinite" }}
                  >
                    {waitingToShow
                      ? "sending…"
                      : (active?.presence?.summary ??
                        (activeWorkState ? `${activeWorkState}…` : "working…"))}
                  </div>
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
        <div className="px-3 pt-2 pb-[max(12px,env(safe-area-inset-bottom))] md:px-6 md:pt-3 md:pb-6">
          <div className="mx-auto max-w-[1080px]">
            {needsModel ? (
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#BDF268]/20 bg-[#BDF268]/[0.05] px-3.5 py-2.5 text-[13.5px] text-[#DCE9C4]">
                <span>No model is connected yet, so bots cannot answer.</span>
                <button
                  type="button"
                  onClick={openModels}
                  className="rounded-[9px] bg-[#BDF268] px-3 py-1.5 font-medium text-[#17171A] text-[13px]"
                >
                  Connect a model
                </button>
              </div>
            ) : null}
            <Composer
              value={draft}
              onChange={setDraft}
              onSend={() => void send()}
              sending={Boolean(pending)}
              sendLabel="Send"
              placeholder={active ? `Message ${active.name}` : "Message…"}
              focusKey={active?.id}
              error={sendError ?? loadError}
              onFiles={(files) => void addWebFilesToDraft(files)}
              onStop={
                running && active
                  ? () =>
                      void rpc.threads
                        .stop({ botId: active.id })
                        .then(() => refreshThread(active.id))
                        .catch(() => setSendError("Could not stop the bot. Try again."))
                  : undefined
              }
              leading={
                <ComposerActions
                  onSelectedPaths={({ kind, paths }) => {
                    const label = kind === "workspace" ? "Workspace" : "Files";
                    const context = `${label}: ${paths.map((item) => `${item.name} (${item.path})`).join(", ")}`;
                    setDraft((current) => [current.trim(), context].filter(Boolean).join("\n\n"));
                  }}
                  onWebFiles={(files) => void addWebFilesToDraft(files)}
                  onComputer={() => setPanel("computer")}
                  onConnections={() => setPluginsOpen(true)}
                  onMcp={() => setMcpOpen(true)}
                  onHarnesses={() => setHarnessesOpen(true)}
                  onTone={(tone) =>
                    setDraft((current) => `/${tone} ${stripSteeringPrefix(current)}`)
                  }
                  onTeammate={() =>
                    setDraft((current) =>
                      [current.trim(), "Ask a teammate bot to "].filter(Boolean).join("\n\n"),
                    )
                  }
                />
              }
              trailing={
                <VoiceControls
                  scopeKey={active?.id ?? "no-active-bot"}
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

      <aside
        className={`flex h-full min-h-0 shrink-0 flex-col overflow-hidden bg-[#0A0A0B] transition-[width] duration-200 ease-out max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:z-[35] max-lg:shadow-[-30px_0_80px_rgba(0,0,0,.6)] ${
          panel && active
            ? "w-full border-l border-[#141416] sm:w-[384px]"
            : "invisible w-0 border-0"
        }`}
      >
        {panel && active ? (
          <div className="rk-scroll h-full w-full overflow-y-auto px-5 py-[13px] pb-[max(24px,env(safe-area-inset-bottom))] sm:w-[384px]">
            {panel !== "routine" && panel !== "create" ? (
              <div className="mb-4 flex items-center justify-between">
                <span className="text-[13.5px] text-[#85858A]">
                  {computer?.state ?? active.status}
                </span>
                <div className="flex gap-1">
                  <button
                    type="button"
                    title="Bot settings"
                    onClick={() => setPanel("settings")}
                    className={ICON_BUTTON}
                  >
                    ⚙
                  </button>
                  <button
                    type="button"
                    title="Close panel"
                    onClick={() => setPanel(null)}
                    className={ICON_BUTTON}
                  >
                    ✕
                  </button>
                </div>
              </div>
            ) : null}
            {panel === "computer" ? (
              <div>
                <div className="relative aspect-[16/10] overflow-hidden rounded-[14px] bg-[#0E0E10]">
                  {computerOpen ? (
                    <div className="grid h-full place-items-center text-sm text-[#6C6C70]">
                      Open in full window
                    </div>
                  ) : computer?.kind === "desktop" ? (
                    <div className="grid h-full place-items-center px-6 text-center text-sm text-[#6C6C70]">
                      This bot runs on this computer, not a Linux desktop. Shell and files use your
                      home folder.
                    </div>
                  ) : computer?.state === "running" && embeddedScreenUrl ? (
                    <iframe
                      title="Bot screen preview"
                      src={embeddedScreenUrl}
                      sandbox={screenIframeSandbox(embeddedScreenUrl)}
                      className="h-full w-full border-0 bg-black"
                      allow="clipboard-read; clipboard-write"
                      style={{ pointerEvents: "none" }}
                    />
                  ) : (
                    <div className="grid h-full place-items-center text-sm text-[#6C6C70]">
                      {computerPlaceholder(computer?.state, booting, active.name)}
                    </div>
                  )}
                  <button
                    type="button"
                    className="absolute inset-0 cursor-pointer"
                    aria-label="Open computer"
                    onClick={() => void openComputer()}
                  />
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <span className="text-[13.5px] text-[#85858A]">
                    {computer?.controlHolder === "user"
                      ? "You have control"
                      : computer?.state === "suspended"
                        ? "Asleep"
                        : `${active.name}’s screen`}
                  </span>
                  {computer?.controlHolder === "user" ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void releaseComputer()}
                    >
                      Release
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void openComputer()}
                    >
                      Take control
                    </Button>
                  )}
                </div>
                <div className="mt-[30px] mb-3 text-[14px] text-[#85858A]">Routines</div>
                {activeRoutines.map((routine) => (
                  <button
                    key={routine.id}
                    type="button"
                    onClick={() => {
                      setRoutineDraft({
                        name: routine.name,
                        prompt: routine.prompt,
                        schedule: presetFromCron(routine.cron),
                      });
                      setEditingRoutine(routine);
                      setDeleteRoutineTarget(null);
                      setPanel("routine");
                    }}
                    className="flex w-full items-center gap-3 rounded-[11px] px-2.5 py-2.5 hover:bg-[#121214]"
                  >
                    <span className="text-[#E65707]">◷</span>
                    <span className="flex-1 text-left text-[14.5px] text-[#ECECEE]">
                      {routine.name}
                    </span>
                    <span className="text-[13px] text-[#8A8A90]">
                      {routine.active ? formatCron(routine.cron) : "Paused"}
                    </span>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={async () => {
                    const first = activeRoutines[0];
                    if (first) {
                      await rpc.routines.testRun({ routineId: first.id });
                      await refreshThread(active.id);
                    } else {
                      setRoutineDraft({ name: "", prompt: "", schedule: defaultCronPreset() });
                      setEditingRoutine(null);
                      setDeleteRoutineTarget(null);
                      setPanel("routine");
                    }
                  }}
                  className="mt-1 flex items-center gap-2.5 px-2.5 py-2.5 text-[14.5px] text-[#7A7A80]"
                >
                  Run now
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRoutineDraft({ name: "", prompt: "", schedule: defaultCronPreset() });
                    setEditingRoutine(null);
                    setDeleteRoutineTarget(null);
                    setPanel("routine");
                  }}
                  className="mt-1 flex items-center gap-2.5 px-2.5 py-2.5 text-[14.5px] text-[#7A7A80]"
                >
                  + New routine
                </button>
              </div>
            ) : null}
            <Suspense fallback={null}>
              {panel === "create" ? (
                <CreateBotForm onCancel={() => setPanel(null)} onCreate={createBot} />
              ) : null}
              {panel === "settings" ? (
                <BotSettings
                  key={active.id}
                  bot={active}
                  onSave={async (patch) => {
                    await rpc.bots.update({ botId: active.id, ...patch });
                    await refreshBots();
                  }}
                  onExport={async () => {
                    const manifest = await rpc.export.bot({ botId: active.id });
                    const blob = new Blob([JSON.stringify(manifest, null, 2)], {
                      type: "application/json",
                    });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = `${active.name.toLowerCase().replace(/\s+/g, "-")}-export.json`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                  onDelete={async () => {
                    await rpc.bots.remove({ botId: active.id });
                    setPanel(null);
                    await refreshBots();
                  }}
                />
              ) : null}
            </Suspense>
            {panel === "routine" ? (
              <div>
                <div className="mb-5 flex items-center justify-between">
                  <button
                    type="button"
                    aria-label="Back"
                    onClick={() => setPanel("computer")}
                    className={`text-[22px] ${ICON_BUTTON}`}
                  >
                    ‹
                  </button>
                  <div className="text-[15.5px] font-medium text-[#F1F1F2]">Routine</div>
                  <button
                    type="button"
                    aria-label="Close routine"
                    onClick={() => setPanel(null)}
                    className={ICON_BUTTON}
                  >
                    ✕
                  </button>
                </div>
                <label className="text-[14px] text-[#85858A]">
                  Name
                  <input
                    value={routineDraft.name}
                    onChange={(e) => setRoutineDraft((s) => ({ ...s, name: e.target.value }))}
                    className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
                  />
                </label>
                <label className="mt-5 block text-[14px] text-[#85858A]">
                  Instruction
                  <textarea
                    value={routineDraft.prompt}
                    onChange={(e) => setRoutineDraft((s) => ({ ...s, prompt: e.target.value }))}
                    rows={4}
                    className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
                  />
                </label>
                <div className="mt-5 text-[14px] text-[#85858A]">
                  When to run
                  <Suspense fallback={null}>
                    <RoutineSchedule
                      value={routineDraft.schedule}
                      onChange={(schedule) => setRoutineDraft((s) => ({ ...s, schedule }))}
                    />
                  </Suspense>
                  <p className="mt-2 text-[12.5px] text-[#8A8A90]">
                    Times are in {(editingRoutine?.timezone ?? LOCAL_TIME_ZONE).replace(/_/g, " ")}.
                    {editingRoutine?.nextRunAt && editingRoutine.active
                      ? ` Next run: ${new Date(editingRoutine.nextRunAt).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.`
                      : ""}
                  </p>
                </div>
                <div className="mt-5 flex items-center gap-3">
                  <button
                    type="button"
                    disabled={savingRoutine}
                    onClick={async () => {
                      const activeId = active.id;
                      const editing = editingRoutine;
                      if (editing && editing.botId !== activeId) return;
                      setSavingRoutine(true);
                      try {
                        if (editing) {
                          await rpc.routines.update({
                            routineId: editing.id,
                            name: routineDraft.name || "Routine",
                            prompt: routineDraft.prompt || "Check in.",
                            cron: cronFromPreset(routineDraft.schedule),
                            timezone: editing.timezone,
                            active: editing.active,
                            notify: editing.notify,
                          });
                        } else {
                          await rpc.routines.create({
                            botId: activeId,
                            name: routineDraft.name || "Routine",
                            prompt: routineDraft.prompt || "Check in.",
                            cron: cronFromPreset(routineDraft.schedule),
                            timezone: LOCAL_TIME_ZONE,
                            active: true,
                            notify: true,
                          });
                        }
                        if (activeBotIdRef.current !== activeId) return;
                        await refreshThread(activeId);
                        setEditingRoutine(null);
                        setDeleteRoutineTarget(null);
                        setPanel("computer");
                      } finally {
                        setSavingRoutine(false);
                      }
                    }}
                    className="rounded-[11px] bg-[#F1F1EF] px-4 py-2 text-[#17171A] disabled:opacity-50"
                  >
                    {savingRoutine ? "Saving…" : "Save"}
                  </button>
                  {editingRoutine ? (
                    <button
                      type="button"
                      disabled={savingRoutine}
                      onClick={() => void toggleRoutine(editingRoutine)}
                      className="text-[14px] text-[#C9C9CE] disabled:opacity-50"
                    >
                      {editingRoutine.active ? "Pause" : "Resume"}
                    </button>
                  ) : null}
                  {editingRoutine ? (
                    <button
                      type="button"
                      disabled={savingRoutine}
                      onClick={() => setDeleteRoutineTarget(editingRoutine)}
                      className="text-[14px] text-[#E65707] disabled:opacity-50"
                    >
                      Delete routine
                    </button>
                  ) : null}
                </div>
                {deleteRoutineTarget ? (
                  <div
                    role="alertdialog"
                    aria-label={`Delete ${deleteRoutineTarget.name}?`}
                    className="mt-4 rounded-[12px] border border-[#3A1F14] bg-[#1A100C] p-4"
                  >
                    <p className="text-[13.5px] text-[#C9C9CE]">
                      Delete {deleteRoutineTarget.name}? This removes the schedule permanently.
                    </p>
                    <div className="mt-3 flex gap-3">
                      <button
                        type="button"
                        onClick={() => setDeleteRoutineTarget(null)}
                        className="text-[14px] text-[#85858A]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const target = deleteRoutineTarget;
                          const activeId = active.id;
                          if (!target || target.botId !== activeId) return;
                          await rpc.routines.remove({ routineId: target.id });
                          if (activeBotIdRef.current !== activeId) return;
                          await refreshThread(activeId);
                          setEditingRoutine(null);
                          setDeleteRoutineTarget(null);
                          setPanel("computer");
                        }}
                        className="rounded-[9px] bg-[#E65707] px-3 py-1.5 text-[14px] text-white"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </aside>

      {booting ? (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-[22px] bg-[rgba(4,4,5,.96)]">
          <div className="text-[19px] font-medium text-[#F1F1F2]">
            Booting up {active?.name}’s computer
          </div>
          <div className="h-[5px] w-[min(420px,70%)] overflow-hidden rounded-full bg-[#232327]">
            <div className="h-full w-2/3 rounded-full bg-[#F1F1EF]" />
          </div>
        </div>
      ) : computerOpen && active ? (
        <div className="absolute inset-0 z-30 flex flex-col bg-[#050506]">
          <div className="flex items-center justify-between gap-4 border-b border-[#171719] px-[18px] py-3.5">
            <div className="flex min-w-0 items-center gap-3">
              <BotAvatar
                color={active.color}
                size={28}
                state={
                  active.presence
                    ? botAvatarStateForPresence(active.presence.state)
                    : (activeWorkState ?? avatarStateFor(thread?.run?.status ?? active.status))
                }
                label={active.name}
              />
              <span className="truncate text-[15.5px] font-medium text-[#ECECEE]">
                {active.name}’s computer
              </span>
              {computer?.controlHolder === "user" ? (
                <span className="rounded-full bg-[rgba(48,162,75,.14)] px-[11px] py-1 text-[13px] text-[#4ECB71]">
                  You have control
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-3">
              {computer?.controlHolder === "user" ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void releaseComputer()}
                >
                  Release
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void bootComputer({ takeControl: true, overlay: false })}
                >
                  Take control
                </Button>
              )}
              <button
                type="button"
                className="text-[16px] text-[#85858A] hover:text-[#ECECEE]"
                aria-label="Close computer"
                onClick={() => setComputerOpen(false)}
              >
                ✕
              </button>
            </div>
          </div>
          <div className="min-h-0 flex-1 bg-[#0E0E10]">
            {computer?.kind === "desktop" ? (
              <div className="grid h-full place-items-center px-8 text-center text-sm text-[#6C6C70]">
                This bot runs on this computer. There is no separate Linux desktop. Ask it to use
                the shell; working directories under your home folder are allowed.
              </div>
            ) : computer?.state === "running" && embeddedScreenUrl ? (
              <iframe
                title="Bot screen"
                src={embeddedScreenUrl}
                sandbox={screenIframeSandbox(embeddedScreenUrl)}
                className="h-full w-full border-0 bg-black"
                allow="clipboard-read; clipboard-write; fullscreen"
                style={{ pointerEvents: computer?.controlHolder === "user" ? "auto" : "none" }}
              />
            ) : (
              <div className="grid h-full place-items-center text-sm text-[#6C6C70]">
                {computer?.state === "suspended" ? "Computer is asleep" : `${active.name}’s screen`}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

interface PendingMessage {
  botId: string;
  text: string;
  /** How many times these exact words were already in the thread. */
  copies: number;
}

function countSent(messages: readonly ThreadMessage[], text: string): number {
  return messages.filter(
    (message) =>
      message.role === "user" &&
      message.blocks.some((block) => block.kind === "text" && block.text === text),
  ).length;
}

/** The message being sent, until the saved copy of it arrives in the thread. */
function visiblePending(
  pending: PendingMessage | null,
  botId: string | undefined,
  messages: readonly ThreadMessage[],
): PendingMessage | null {
  if (!pending || pending.botId !== botId) return null;
  return countSent(messages, pending.text) > pending.copies ? null : pending;
}

const STATUS_LABELS: Record<string, string> = {
  running: "working",
  leased: "working",
  queued: "queued",
  waiting_input: "needs you",
  waiting_takeover: "needs you",
};

function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status.replace(/_/g, " ");
}

const EMPTY_CHAT_IDEAS = [
  { label: "Research a question", text: "Research this and cite your sources: " },
  { label: "Write a file", text: "Write a short plan and save it as plan.md. The plan is about " },
  { label: "Work with a teammate", text: "Ask a teammate bot to " },
  { label: "Explain what you can do", text: "What can you do for me here? Keep it short." },
];

function EmptyChat({ bot, onPick }: { bot: Bot; onPick: (text: string) => void }) {
  return (
    <div className="mx-auto flex max-w-[520px] flex-col items-center px-2 pt-[9vh] text-center">
      <BotAvatar color={bot.color} size={72} state="happy" label={bot.name} effects={false} />
      <h2 className="mt-5 font-medium text-[#F1F1F2] text-[20px]">
        What should {bot.name} do first?
      </h2>
      <p className="mt-1.5 text-[14px] text-[#9A9AA0] leading-6">
        {bot.title || "Give it a task, drop in a file, or start from one of these."}
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {EMPTY_CHAT_IDEAS.map((idea) => (
          <button
            key={idea.label}
            type="button"
            onClick={() => onPick(idea.text)}
            className="rounded-full border border-[#2C2C31] bg-[#131315] px-4 py-2.5 text-[#D2D2D6] text-[13.5px] hover:border-[#46464D] hover:bg-[#1A1A1D]"
          >
            {idea.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function latestThreadBotReply(messages: ThreadMessage[]) {
  for (const message of [...messages].reverse()) {
    if (message.role !== "bot") continue;
    const text = message.blocks
      .filter((block) => block.kind === "text")
      .map((block) => block.text)
      .join("\n")
      .trim();
    if (text) return text;
  }
  return "";
}

function avatarStateFor(status: string | undefined): BotAvatarState {
  const normalized = status?.toLowerCase();
  if (normalized === "running" || normalized === "working") return "working";
  if (normalized === "queued" || normalized === "leased" || normalized === "booting") {
    return "thinking";
  }
  if (normalized === "failed" || normalized === "error") return "error";
  if (normalized === "completed") return "happy";
  return "idle";
}

function applyThreadEvent(
  event: ProductEvent,
  setSnapshot: Dispatch<SetStateAction<ThreadSnapshot | null>>,
  setComputer: Dispatch<SetStateAction<ComputerStatus | null>>,
) {
  if (
    event.type === "thread.progress" ||
    event.type === "thread.subagent" ||
    event.type === "thread.message.created"
  ) {
    setSnapshot((prev) => reduceThreadSnapshot(prev, event));
  }
  if (event.type === "computer.status" || event.type === "computer.takeover.granted") {
    setComputer((prev) => reduceComputerStatus(prev, event));
  }
}

function embeddableScreenUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url, window.location.href);
    const page = new URL(window.location.href);
    const local = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
    const pagePort = page.port || (page.protocol === "https:" ? "443" : "80");
    if (local && parsed.port && parsed.port !== pagePort) {
      return null;
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

function screenIframeSandbox(url: string | null) {
  if (!url) return undefined;
  try {
    return new URL(url, window.location.href).pathname.startsWith("/novnc/")
      ? "allow-scripts allow-pointer-lock"
      : undefined;
  } catch {
    return undefined;
  }
}

function computerPlaceholder(
  state: ComputerStatus["state"] | undefined,
  booting: boolean,
  botName: string,
) {
  if (state === "booting" || booting) return "Booting live desktop…";
  if (state === "running") return `${botName}’s screen`;
  if (state === "suspended") return "Computer is asleep — take control to wake it";
  if (state === "error") return "Computer failed to boot";
  return "Computer is stopped";
}
