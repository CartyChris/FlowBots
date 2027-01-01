export interface BotStarter {
  name: string;
  title: string;
  description: string;
}

export const BOT_STARTERS: BotStarter[] = [
  {
    name: "Planner",
    title: "Plans the week and follows up",
    description:
      "Turns goals into a short list of next steps, keeps track of what is open, and reminds me before something is due.",
  },
  {
    name: "Researcher",
    title: "Finds facts and cites sources",
    description:
      "Searches current sources, compares what they say, and reports the answer first with links to where it came from.",
  },
  {
    name: "Developer",
    title: "Builds and fixes code",
    description:
      "Reads the project first, makes small changes, runs the tests, and explains what changed and how it was checked.",
  },
  {
    name: "Writer",
    title: "Drafts and edits",
    description:
      "Writes clear first drafts in my tone, tightens what I paste, and offers two versions when the choice matters.",
  },
];

export function BotStarters({ onPick }: { onPick: (starter: BotStarter) => void }) {
  return (
    <div className="mt-4">
      <div className="mb-2 text-[13px] text-[#85858A]">Start from an example</div>
      <div className="flex flex-wrap gap-2">
        {BOT_STARTERS.map((starter) => (
          <button
            key={starter.name}
            type="button"
            title={starter.title}
            onClick={() => onPick(starter)}
            className="rounded-full border border-[#2C2C31] bg-[#131315] px-3.5 py-2 text-[13px] text-[#D2D2D6] hover:border-[#46464D] hover:bg-[#1A1A1D]"
          >
            {starter.name}
          </button>
        ))}
      </div>
    </div>
  );
}
