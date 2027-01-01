/**
 * Small per-chat facts kept in this browser only: unsent drafts and what has been read.
 * Storage can be full, blocked, or hold something unexpected, so every access is forgiving.
 */
const DRAFTS_KEY = "flowbots:drafts:v1";
const SEEN_KEY = "flowbots:seen:v1";
const MAX_DRAFTS = 50;
const MAX_DRAFT_CHARS = 200_000;

type Store = Pick<Storage, "getItem" | "setItem">;

function browserStore(): Store | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function readMap<T>(store: Store | null, key: string, valid: (value: unknown) => value is T) {
  try {
    const parsed: unknown = JSON.parse(store?.getItem(key) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, T] => valid(entry[1])),
    );
  } catch {
    return {};
  }
}

function writeMap(store: Store | null, key: string, value: Record<string, unknown>) {
  try {
    store?.setItem(key, JSON.stringify(value));
  } catch {
    // A full or blocked store only costs the convenience, never the message itself.
  }
}

const isText = (value: unknown): value is string => typeof value === "string";
const isSeq = (value: unknown): value is number => Number.isInteger(value);

export function loadDraft(chatId: string, store = browserStore()): string {
  return readMap(store, DRAFTS_KEY, isText)[chatId] ?? "";
}

export function saveDraft(chatId: string, text: string, store = browserStore()) {
  const drafts = readMap(store, DRAFTS_KEY, isText);
  delete drafts[chatId];
  if (text.trim()) drafts[chatId] = text.slice(0, MAX_DRAFT_CHARS);
  writeMap(store, DRAFTS_KEY, Object.fromEntries(Object.entries(drafts).slice(-MAX_DRAFTS)));
}

export function loadSeen(store = browserStore()): Record<string, number> {
  return readMap(store, SEEN_KEY, isSeq);
}

export function saveSeen(seen: Record<string, number>, store = browserStore()) {
  writeMap(store, SEEN_KEY, seen);
}

interface ListedBot {
  id: string;
  lastMessage?: { seq: number; role: string };
}

/**
 * Marks the open chat as read, and treats a bot seen for the first time as read too,
 * so an update never lights up a whole list of old chats. Returns the same object if unchanged.
 */
export function advanceSeen(
  seen: Record<string, number>,
  bots: readonly ListedBot[],
  openBotId: string | undefined,
  firstLoad: boolean,
): Record<string, number> {
  let next = seen;
  for (const bot of bots) {
    const seq = bot.lastMessage?.seq;
    if (seq === undefined) continue;
    const known = seen[bot.id];
    const read = bot.id === openBotId || (known === undefined && firstLoad);
    if (read && known !== seq) {
      if (next === seen) next = { ...seen };
      next[bot.id] = seq;
    }
  }
  return next;
}

export function unreadBotIds(
  seen: Record<string, number>,
  bots: readonly ListedBot[],
  openBotId: string | undefined,
): Set<string> {
  return new Set(
    bots
      .filter(
        (bot) =>
          bot.id !== openBotId &&
          bot.lastMessage?.role === "bot" &&
          bot.lastMessage.seq > (seen[bot.id] ?? -1),
      )
      .map((bot) => bot.id),
  );
}
