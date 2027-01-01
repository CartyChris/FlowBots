export interface SwitchItem {
  id: string;
  label: string;
  hint?: string;
  group: "Chats" | "Rooms" | "Actions";
  /** Extra words that should find this item. */
  words?: string;
}

/** Higher is better; null means no match. Every typed word has to appear somewhere. */
export function matchScore(item: SwitchItem, query: string): number | null {
  const needle = query.trim().toLowerCase();
  if (!needle) return 0;
  const label = item.label.toLowerCase();
  const rest = `${item.hint ?? ""} ${item.words ?? ""} ${item.group}`.toLowerCase();
  let score = 0;
  for (const word of needle.split(/\s+/)) {
    if (label.startsWith(word)) score += 8;
    else if (label.split(/[\s-]+/).some((part) => part.startsWith(word))) score += 6;
    else if (label.includes(word)) score += 4;
    else if (rest.includes(word)) score += 1;
    else return null;
  }
  return score;
}

export function filterItems(items: readonly SwitchItem[], query: string): SwitchItem[] {
  return items
    .map((item, index) => ({ item, index, score: matchScore(item, query) }))
    .filter((row): row is typeof row & { score: number } => row.score !== null)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((row) => row.item);
}

/** Other screens listen for this, so the switcher can open tools it does not own. */
export const OPEN_TOOL_EVENT = "flowbots:open-tool";
export type BotTool = "office" | "workbench" | "steering" | "look" | "approvals";

export function openBotTool(tool: BotTool) {
  window.dispatchEvent(new CustomEvent<BotTool>(OPEN_TOOL_EVENT, { detail: tool }));
}
