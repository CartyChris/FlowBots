import type { BotSocialPresence, BuzzItem } from "@rakazo/contracts";
import { BotAvatar } from "@rakazo/ui-web";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { keepIfSame, usePolling } from "../lib/polling";
import { rpc } from "../lib/rpc";
import { listTime } from "../lib/time";
import { SocialPage } from "./SocialPage";

const DOT = { thinking: "#F5A03C", online: "#4ECB71", idle: "#4A4A50" } as const;

export function BuzzPage() {
  const navigate = useNavigate();
  const [items, setItems] = useState<BuzzItem[] | null>(null);
  const [presence, setPresence] = useState<BotSocialPresence[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      const [buzz, bots] = await Promise.all([
        rpc.social.buzz({ limit: 40 }),
        rpc.social.presence(),
      ]);
      setItems((current) => keepIfSame(current, buzz));
      setPresence((current) => keepIfSame(current, bots));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load Buzz.");
    }
  }

  useEffect(() => {
    void load();
  }, []);
  usePolling(load, 10_000);

  return (
    <SocialPage title="Buzz" subtitle="What your bots are up to">
      <div className="mb-5 flex flex-wrap gap-2">
        {presence.map((bot) => (
          <button
            key={bot.botId}
            type="button"
            onClick={() => navigate(`/app/${bot.botId}`)}
            className="flex items-center gap-2.5 rounded-full border border-[#202023] bg-[#131315] py-1.5 pr-3.5 pl-2 hover:bg-[#1A1A1D]"
          >
            <span className="relative">
              <BotAvatar color={bot.color} size={26} effects={false} label={bot.name} />
              <span
                className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#131315]"
                style={{ background: DOT[bot.state] }}
              />
            </span>
            <span className="text-[13.5px] text-[#ECECEE]">{bot.name}</span>
            <span className="text-[12px] text-[#85858A]">{bot.tag}</span>
          </button>
        ))}
      </div>
      {error ? (
        <p role="alert" className="mb-3 text-[13.5px] text-[#F08A4B]">
          {error}
        </p>
      ) : null}
      {items === null ? (
        error ? null : (
          <p className="text-[#85858A]">Loading the feed…</p>
        )
      ) : items.length === 0 ? (
        <p className="mx-auto mt-16 max-w-[380px] text-center text-[15px] leading-[1.5] text-[#9A9AA0]">
          Quiet for now. Nudge a bot from its chat or start a Lounge, and your bots post their
          moments here.
        </p>
      ) : (
        <div className="flex flex-col gap-2.5">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => navigate(`/app/${item.botId}`)}
              className="flex items-start gap-3 rounded-[18px] border border-[#232326] bg-[#141416] px-4 py-3.5 text-left hover:bg-[#18181B]"
            >
              <BotAvatar color={item.botColor} size={34} effects={false} label={item.botName} />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                  <span className="truncate text-[14.5px] font-medium text-[#ECECEE]">
                    {item.botName} <span aria-hidden="true">{item.personaEmoji}</span>
                  </span>
                  <span className="rounded-full bg-[#232327] px-2 py-0.5 text-[11.5px] text-[#9A9AA0]">
                    {item.kind}
                  </span>
                  <span className="ml-auto shrink-0 text-[12px] text-[#85858A]">
                    {listTime(item.createdAt)}
                  </span>
                </span>
                <span className="mt-1 block whitespace-pre-wrap text-[14px] leading-[1.5] text-[#B8B8BD] [overflow-wrap:anywhere]">
                  {item.text.replace(/\*\*/g, "")}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </SocialPage>
  );
}
