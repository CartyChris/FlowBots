import type { ReactionKind } from "@rakazo/core";

export type ReactionSummary = { kind: ReactionKind; count: number; reactedByMe: boolean };

const BATCH = 100;
type Waiting = { id: string; resolve: (rows: ReactionSummary[]) => void };
let waiting: Waiting[] = [];

async function flush() {
  const batch = waiting;
  waiting = [];
  for (let start = 0; start < batch.length; start += BATCH) {
    const part = batch.slice(start, start + BATCH);
    const ids = [...new Set(part.map((item) => item.id))];
    let rows: Record<string, ReactionSummary[]> = {};
    try {
      const response = await fetch(`/api/reactions?ids=${ids.map(encodeURIComponent).join(",")}`, {
        credentials: "include",
      });
      if (response.ok) rows = (await response.json()) as Record<string, ReactionSummary[]>;
    } catch {
      // Reactions are decoration: a message without them is still complete.
    }
    for (const item of part) item.resolve(rows[item.id] ?? []);
  }
}

/** Every message on screen asks for its reactions in the same moment, so they share one request. */
export function loadReactions(messageId: string): Promise<ReactionSummary[]> {
  return new Promise((resolve) => {
    waiting.push({ id: messageId, resolve });
    if (waiting.length === 1) setTimeout(() => void flush(), 0);
  });
}
