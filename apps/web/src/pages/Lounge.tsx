import type { Bot, LoungeSession } from "@rakazo/contracts";
import { BotAvatar } from "@rakazo/ui-web";
import { useEffect, useState } from "react";
import { rpc } from "../lib/rpc";
import { SocialPage } from "./SocialPage";

type Topic = { id: string; label: string; prompt: string };

const MAX_BOTS = 4;

export function LoungePage() {
  const [bots, setBots] = useState<Bot[]>([]);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [topicId, setTopicId] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [session, setSession] = useState<LoungeSession | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void Promise.all([rpc.bots.list(), rpc.lounge.topics()])
      .then(([botList, topicList]) => {
        setBots(botList);
        setTopics(topicList);
        setChosen(botList.slice(0, 3).map((bot) => bot.id));
        setTopicId(topicList[0]?.id ?? "");
      })
      .catch((cause: unknown) =>
        setError(cause instanceof Error ? cause.message : "Could not open the Lounge."),
      );
  }, []);

  function toggle(id: string) {
    setChosen((current) =>
      current.includes(id)
        ? current.filter((row) => row !== id)
        : current.length < MAX_BOTS
          ? [...current, id]
          : current,
    );
  }

  async function start() {
    setError(null);
    setRunning(true);
    setSession(null);
    try {
      setSession(await rpc.lounge.start({ topicId, botIds: chosen, rounds: 1 }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The Lounge stayed quiet.");
    } finally {
      setRunning(false);
    }
  }

  return (
    <SocialPage title="Lounge" subtitle="Two to four bots, one room, one topic">
      <h2 className="text-[13.5px] text-[#85858A]">Who is in the room</h2>
      <div className="mt-2 flex flex-wrap gap-2">
        {bots.map((bot) => (
          <button
            key={bot.id}
            type="button"
            aria-pressed={chosen.includes(bot.id)}
            disabled={running || (!chosen.includes(bot.id) && chosen.length >= MAX_BOTS)}
            onClick={() => toggle(bot.id)}
            className="flex items-center gap-2 rounded-full border border-[#202023] py-1.5 pr-3.5 pl-2 text-[13.5px] text-[#9A9AA0] hover:bg-[#131315] disabled:opacity-50 aria-pressed:border-[#A8A8AD] aria-pressed:bg-[#1D1D20] aria-pressed:text-[#ECECEE]"
          >
            <BotAvatar color={bot.color} size={26} effects={false} label={bot.name} />
            {bot.name}
          </button>
        ))}
      </div>

      <h2 className="mt-5 text-[13.5px] text-[#85858A]">Topic</h2>
      <div className="mt-2 flex flex-col gap-1.5">
        {topics.map((topic) => (
          <button
            key={topic.id}
            type="button"
            aria-pressed={topic.id === topicId}
            disabled={running}
            onClick={() => setTopicId(topic.id)}
            className="rounded-[13px] border border-[#202023] px-4 py-3 text-left hover:bg-[#131315] aria-pressed:border-[#A8A8AD] aria-pressed:bg-[#1D1D20]"
          >
            <span className="block text-[14.5px] text-[#ECECEE]">{topic.label}</span>
            <span className="mt-0.5 block text-[12.5px] leading-[1.45] text-[#85858A]">
              {topic.prompt}
            </span>
          </button>
        ))}
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={running || chosen.length < 2 || !topicId}
          onClick={() => void start()}
          className="rounded-[11px] bg-[#F1F1EF] px-5 py-2.5 text-[#17171A] disabled:opacity-40"
        >
          {running ? "The room is talking…" : "Start the Lounge"}
        </button>
        <p className="text-[12.5px] text-[#85858A]">
          {chosen.length < 2
            ? "Pick at least two bots."
            : `Uses your default model once for each bot, ${chosen.length} calls.`}
        </p>
      </div>
      {error ? (
        <p role="alert" className="mt-3 text-[13.5px] text-[#F08A4B]">
          {error}
        </p>
      ) : null}

      {session ? (
        <section
          aria-label={session.topicLabel}
          className="mt-6 rounded-[18px] border border-[#232326] bg-[#141416] px-5 py-4"
        >
          <h2 className="text-[14px] font-medium text-[#ECECEE]">{session.topicLabel}</h2>
          <div className="mt-3 flex flex-col gap-3">
            {session.lines.map((line, index) => (
              <div key={`${line.botId}-${index}`} className="flex items-start gap-3">
                <BotAvatar
                  color={bots.find((bot) => bot.id === line.botId)?.color ?? "#85858A"}
                  size={30}
                  effects={false}
                  label={line.name}
                />
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-[#ECECEE]">
                    {line.name} <span aria-hidden="true">{line.emoji}</span>
                  </div>
                  <div className="mt-0.5 whitespace-pre-wrap text-[14px] leading-[1.5] text-[#C9C9CE] [overflow-wrap:anywhere]">
                    {line.reply}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </SocialPage>
  );
}
