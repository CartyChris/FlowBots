import type { Bot, BotAppearance, CapabilityInstall, MissionTask } from "@rakazo/contracts";
import {
  applyBotSteeringProfile,
  applyFlowMembership,
  type BotSteeringProfile,
  type FlowMembership,
} from "@rakazo/core";
import { BotAvatar, botAvatarStateForPresence, registerBotAvatarAppearances } from "@rakazo/ui-web";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { keepIfSame, usePolling } from "../lib/polling";
import { type BotTool, OPEN_TOOL_EVENT } from "../lib/quick-switch";
import { rpc } from "../lib/rpc";
import {
  appearanceCapabilityForBot,
  appearanceForBot,
  botAppearanceCapabilityConfig,
  botAppearanceSource,
  botAvatarAppearanceRegistrations,
} from "./bot-appearance.js";
import { ErrorBoundary } from "./ErrorBoundary.js";
import { extensionInstructionsForBot } from "./github-extensions.js";

const ActionApprovals = lazy(() =>
  import("./ActionApprovals.js").then((module) => ({ default: module.ActionApprovals })),
);
const BotLookStudio = lazy(() =>
  import("./BotLookStudio.js").then((module) => ({ default: module.BotLookStudio })),
);
const SteeringStudio = lazy(() =>
  import("./SteeringStudio.js").then((module) => ({ default: module.SteeringStudio })),
);
const VirtualOfficeOverlay = lazy(() =>
  import("./VirtualOfficeOverlay.js").then((module) => ({ default: module.VirtualOfficeOverlay })),
);
const WorkbenchOverlay = lazy(() =>
  import("./WorkbenchOverlay.js").then((module) => ({ default: module.WorkbenchOverlay })),
);

const TOOLS: Array<{ id: BotTool; name: string; short: string; icon: string; color: string }> = [
  { id: "office", name: "Virtual Office", short: "Office", icon: "⌂", color: "#BDF268" },
  { id: "workbench", name: "Workbench", short: "Workbench", icon: "◫", color: "#8EDFF7" },
  { id: "steering", name: "Steering Studio", short: "Steer", icon: "◈", color: "#8EDFF7" },
  { id: "look", name: "Look Studio", short: "Look", icon: "✦", color: "#D8C5FF" },
  { id: "approvals", name: "Action approvals", short: "Approve", icon: "◉", color: "#F5C76E" },
];

export function CreativeRuntimeHost({ panelOpen = false }: { panelOpen?: boolean }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const { botId } = useParams();
  const navigate = useNavigate();
  const [bots, setBots] = useState<Bot[]>([]);
  const [capabilities, setCapabilities] = useState<CapabilityInstall[]>([]);
  const [officeOpen, setOfficeOpen] = useState(false);
  const [missions, setMissions] = useState<MissionTask[]>([]);
  const [missionsTruncated, setMissionsTruncated] = useState(false);
  const [revision, setRevision] = useState(0);
  const mounted = useRef(true);
  const refreshFlight = useRef<Promise<{ bots: Bot[]; capabilities: CapabilityInstall[] }> | null>(
    null,
  );
  const [workbenchBotId, setWorkbenchBotId] = useState<string | null>(null);
  const [lookBotId, setLookBotId] = useState<string | null>(null);
  const [steeringBotId, setSteeringBotId] = useState<string | null>(null);
  const [approvalBotId, setApprovalBotId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const chatBot = useMemo(() => bots.find((bot) => bot.id === botId) ?? bots[0], [bots, botId]);
  const activeBot = useMemo(
    () => bots.find((bot) => bot.id === (workbenchBotId ?? botId)) ?? bots[0],
    [bots, botId, workbenchBotId],
  );
  const lookBot = useMemo(
    () => bots.find((bot) => bot.id === (lookBotId ?? botId)) ?? bots[0],
    [bots, botId, lookBotId],
  );
  const steeringBot = useMemo(
    () => bots.find((bot) => bot.id === (steeringBotId ?? botId)) ?? bots[0],
    [bots, botId, steeringBotId],
  );
  const approvalBot = useMemo(
    () => bots.find((bot) => bot.id === (approvalBotId ?? botId)) ?? bots[0],
    [bots, botId, approvalBotId],
  );
  const extensionInstructions = useMemo(
    () => (activeBot ? extensionInstructionsForBot(capabilities, activeBot.id) : []),
    [capabilities, activeBot],
  );

  const refresh = useCallback(
    (includeMissions = officeOpen) => {
      if (refreshFlight.current) return refreshFlight.current;
      const request = (async () => {
        const [nextBots, nextCapabilities, nextMissions] = await Promise.all([
          rpc.bots.list(),
          rpc.capabilities.list(),
          includeMissions ? rpc.missions.list() : Promise.resolve(null),
        ]);
        if (mounted.current) {
          setBots((current) => keepIfSame(current, nextBots));
          setCapabilities((current) => keepIfSame(current, nextCapabilities));
          if (nextMissions) {
            setMissions(nextMissions.tasks);
            setMissionsTruncated(nextMissions.truncated);
          }
          setRevision((current) => current + 1);
          setError(null);
        }
        return { bots: nextBots, capabilities: nextCapabilities };
      })();
      refreshFlight.current = request;
      void request
        .finally(() => {
          refreshFlight.current = null;
        })
        .catch(() => undefined);
      return request;
    },
    [officeOpen],
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const refreshActivity = useCallback(async () => {
    try {
      await refresh();
    } catch (err) {
      if (mounted.current)
        setError(err instanceof Error ? err.message : "Could not refresh runtime activity.");
    }
  }, [refresh]);
  useEffect(() => void refreshActivity(), [refreshActivity]);
  usePolling(refreshActivity, officeOpen ? 4_000 : 8_000);

  useEffect(() => {
    registerBotAvatarAppearances(botAvatarAppearanceRegistrations(bots, capabilities));
  }, [bots, capabilities]);

  function openOffice() {
    setError(null);
    setOfficeOpen(true);
  }

  async function stopMission(taskId: string) {
    await rpc.missions.stop({ taskId });
    // An in-flight pre-cancellation refresh must settle before reading the stopped state.
    if (refreshFlight.current) await refreshFlight.current.catch(() => undefined);
    await refresh(true);
  }

  async function openWorkbench(targetBotId = botId ?? null) {
    setLoading(true);
    setError(null);
    try {
      const next = await refresh();
      const target = next.bots.find((bot) => bot.id === targetBotId) ?? next.bots[0];
      if (!target) throw new Error("Create a bot before opening the Workbench.");
      if (target.id !== botId) navigate(`/app/${target.id}`);
      setWorkbenchBotId(target.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open the Workbench.");
    } finally {
      setLoading(false);
    }
  }

  async function openLookStudio(targetBotId = botId ?? null) {
    setLoading(true);
    setError(null);
    try {
      const next = await refresh();
      const target = next.bots.find((bot) => bot.id === targetBotId) ?? next.bots[0];
      if (!target) throw new Error("Create a bot before opening Look Studio.");
      setLookBotId(target.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open Look Studio.");
    } finally {
      setLoading(false);
    }
  }

  async function openSteeringStudio(targetBotId = botId ?? null) {
    setLoading(true);
    setError(null);
    try {
      const next = await refresh();
      const target = next.bots.find((bot) => bot.id === targetBotId) ?? next.bots[0];
      if (!target) throw new Error("Create a bot before opening Steering Studio.");
      setSteeringBotId(target.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open Steering Studio.");
    } finally {
      setLoading(false);
    }
  }

  async function openActionApprovals(targetBotId = botId ?? null) {
    setLoading(true);
    setError(null);
    try {
      const next = await refresh();
      const target = next.bots.find((bot) => bot.id === targetBotId) ?? next.bots[0];
      if (!target) throw new Error("Create a bot before opening Action approvals.");
      if (target.id !== botId) navigate(`/app/${target.id}`);
      setApprovalBotId(target.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open Action approvals.");
    } finally {
      setLoading(false);
    }
  }

  const openTool = useRef<(tool: BotTool) => void>(() => {});
  openTool.current = (tool) => {
    setMenuOpen(false);
    if (tool === "office") openOffice();
    else if (tool === "workbench") void openWorkbench();
    else if (tool === "steering") void openSteeringStudio();
    else if (tool === "look") void openLookStudio();
    else void openActionApprovals();
  };
  useEffect(() => {
    const onOpen = (event: Event) => openTool.current((event as CustomEvent<BotTool>).detail);
    window.addEventListener(OPEN_TOOL_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_TOOL_EVENT, onOpen);
  }, []);

  function closeAll() {
    setOfficeOpen(false);
    setWorkbenchBotId(null);
    setLookBotId(null);
    setSteeringBotId(null);
    setApprovalBotId(null);
  }

  async function saveLook(input: { color: string; appearance: BotAppearance }) {
    if (!lookBot) throw new Error("No bot is selected.");
    const existing = appearanceCapabilityForBot(capabilities, lookBot.id);
    const created = await rpc.capabilities.install({
      kind: "plugin",
      name: `${lookBot.name} appearance`,
      source: botAppearanceSource(lookBot.id),
      config: botAppearanceCapabilityConfig(lookBot.id, input.appearance),
    });

    try {
      await rpc.bots.update({ botId: lookBot.id, color: input.color });
    } catch (err) {
      await rpc.capabilities.remove({ id: created.id }).catch(() => undefined);
      throw err;
    }

    if (existing && existing.id !== created.id) {
      await rpc.capabilities.remove({ id: existing.id }).catch(() => undefined);
    }
    await refresh();
  }

  async function saveSteering(profile: BotSteeringProfile, membership: FlowMembership) {
    if (!steeringBot) throw new Error("No bot is selected.");
    const steered = applyBotSteeringProfile(steeringBot.instructions ?? "", profile);
    const instructions = applyFlowMembership(steered, membership);
    await rpc.bots.update({ botId: steeringBot.id, instructions });
    await refresh();
  }

  async function runWorkbench(prompt: string) {
    if (!activeBot) throw new Error("No bot is selected.");
    await rpc.threads.send({ botId: activeBot.id, text: prompt });
  }

  return (
    <>
      <div
        className={`absolute top-[10px] right-[54px] z-20 hidden items-center gap-1 rounded-2xl border border-white/[0.07] bg-[#101113]/92 p-1 md:flex md:right-[66px] ${
          panelOpen ? "lg:right-[450px]" : ""
        }`}
      >
        {chatBot ? (
          <button
            type="button"
            aria-label={`Customize ${chatBot.name} look`}
            onClick={() => void openLookStudio(chatBot.id)}
            disabled={loading}
            className={`hidden items-center gap-2 rounded-xl px-2 py-1 hover:bg-white/[0.055] disabled:opacity-45 ${
              panelOpen ? "2xl:flex" : "lg:flex"
            }`}
          >
            <BotAvatar
              color={chatBot.color}
              size={27}
              state={botAvatarStateForPresence(chatBot.presence?.state ?? "idle")}
              label={chatBot.name}
            />
          </button>
        ) : null}
        {TOOLS.map((tool) => (
          <button
            key={tool.id}
            type="button"
            aria-label={tool.name}
            title={tool.name}
            onClick={() => openTool.current(tool.id)}
            disabled={loading}
            className="min-h-9 rounded-xl px-2.5 font-medium text-[#B9BDB4] text-[12px] hover:bg-white/[0.06] hover:text-white disabled:opacity-45"
          >
            <span aria-hidden="true" style={{ color: tool.color }}>
              {tool.icon}
            </span>
            <span className={`ml-1.5 hidden ${panelOpen ? "2xl:inline" : "xl:inline"}`}>
              {tool.short}
            </span>
          </button>
        ))}
      </div>
      {/* One button on a phone, where five would cover the bot's name. */}
      <div className="absolute top-[max(10px,env(safe-area-inset-top))] right-[50px] z-20 md:hidden">
        <button
          type="button"
          aria-label="Bot tools"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((open) => !open)}
          className="grid h-9 w-9 place-items-center rounded-[10px] text-[#BDF268] text-[17px] hover:bg-[#1B1B1E]"
        >
          ✦
        </button>
        {menuOpen ? (
          <>
            <button
              type="button"
              tabIndex={-1}
              aria-label="Close tools"
              onClick={() => setMenuOpen(false)}
              className="fixed inset-0 cursor-default"
            />
            <div
              role="menu"
              aria-label="Bot tools"
              className="absolute top-11 right-0 w-[220px] rounded-2xl border border-[#2A2A2F] bg-[#1A1A1D] p-2 shadow-[0_22px_50px_rgba(0,0,0,.6)]"
            >
              {TOOLS.map((tool) => (
                <button
                  key={tool.id}
                  type="button"
                  role="menuitem"
                  onClick={() => openTool.current(tool.id)}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[#ECECEE] text-[15px] hover:bg-[#242428]"
                >
                  <span
                    aria-hidden="true"
                    className="w-5 text-center"
                    style={{ color: tool.color }}
                  >
                    {tool.icon}
                  </span>
                  {tool.name}
                </button>
              ))}
            </div>
          </>
        ) : null}
      </div>

      {error ? (
        <button
          type="button"
          onClick={() => setError(null)}
          className="absolute top-[58px] right-[66px] z-20 max-w-[360px] rounded-xl border border-red-300/20 bg-[#261719] px-3 py-2 text-left text-red-200 text-xs shadow-xl"
        >
          {error}
        </button>
      ) : null}

      <ErrorBoundary onClose={closeAll}>
        <Suspense fallback={null}>
          {officeOpen && !workbenchBotId && !lookBotId && !steeringBotId && !approvalBotId ? (
            <VirtualOfficeOverlay
              bots={bots}
              activeBotId={botId ?? null}
              tasks={missions}
              truncated={missionsTruncated}
              revision={revision}
              error={error}
              onStop={stopMission}
              onSteer={(id) => void openSteeringStudio(id)}
              onOpenChat={(id, groupChatId) => {
                setOfficeOpen(false);
                navigate(groupChatId ? `/groups/${groupChatId}` : `/app/${id}`);
              }}
              onSelect={(id) => {
                setOfficeOpen(false);
                navigate(`/app/${id}`);
              }}
              onClose={() => setOfficeOpen(false)}
              onOpenWorkbench={(id) => void openWorkbench(id)}
              onCustomize={(id) => void openLookStudio(id)}
            />
          ) : null}

          {workbenchBotId && activeBot ? (
            <WorkbenchOverlay
              botName={activeBot.name}
              extensionInstructions={extensionInstructions}
              onRun={runWorkbench}
              onClose={() => setWorkbenchBotId(null)}
            />
          ) : null}

          {lookBotId && lookBot ? (
            <BotLookStudio
              key={lookBot.id}
              bot={lookBot}
              appearance={appearanceForBot(capabilities, lookBot.id)}
              onSave={saveLook}
              onClose={() => setLookBotId(null)}
            />
          ) : null}

          {steeringBotId && steeringBot ? (
            <SteeringStudio
              key={steeringBot.id}
              bot={steeringBot}
              onSave={saveSteering}
              onClose={() => setSteeringBotId(null)}
            />
          ) : null}

          {approvalBotId && approvalBot ? (
            <ActionApprovals
              key={approvalBot.id}
              bot={approvalBot}
              onClose={() => setApprovalBotId(null)}
            />
          ) : null}
        </Suspense>
      </ErrorBoundary>
    </>
  );
}
