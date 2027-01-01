import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { WindowChrome } from "./WindowChrome";

/** The frame Buzz and the Lounge share. */
export function SocialPage({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  return (
    <div className="flex h-full min-w-0 flex-col bg-[#0D0D0E] text-[#DFDFE2]">
      <header className="app-drag flex items-center gap-3 border-b border-[#171719] px-4 py-3.5 pt-[max(14px,env(safe-area-inset-top))] md:px-6">
        <WindowChrome />
        <div className="min-w-0 flex-1">
          <h1 className="text-[16px] font-medium text-[#ECECEE]">{title}</h1>
          <p className="truncate text-[12.5px] text-[#85858A]">{subtitle}</p>
        </div>
        <button
          type="button"
          onClick={() => navigate("/app")}
          className="app-no-drag shrink-0 rounded-[11px] border border-[#26262A] px-3.5 py-1.5 text-[13px] text-[#C9C9CE] hover:bg-[#1A1A1D]"
        >
          Back to chats
        </button>
      </header>
      <main className="rk-scroll flex-1 overflow-y-auto px-4 py-5 pb-[max(24px,env(safe-area-inset-bottom))] md:px-6">
        <div className="mx-auto max-w-[760px]">{children}</div>
      </main>
    </div>
  );
}
