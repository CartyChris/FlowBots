import { afterEach, describe, expect, it, vi } from "vitest";
import {
  advanceSeen,
  loadDraft,
  loadSeen,
  saveDraft,
  saveSeen,
  unreadBotIds,
} from "./chat-storage";
import { keepIfSame } from "./polling";
import { filterItems, type SwitchItem } from "./quick-switch";
import { loadReactions } from "./reactions";
import { dayLabel, daySeparator, listTime } from "./time";

function memoryStore(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (key: string) => data[key] ?? null,
    setItem: (key: string, value: string) => {
      data[key] = value;
    },
  };
}

describe("drafts", () => {
  it("keeps one unsent draft per chat, line breaks included", () => {
    const store = memoryStore();
    saveDraft("a", "first line\nsecond line", store);
    saveDraft("b", "for b", store);
    expect(loadDraft("a", store)).toBe("first line\nsecond line");
    saveDraft("a", "  ", store);
    expect(loadDraft("a", store)).toBe("");
    expect(loadDraft("b", store)).toBe("for b");
  });

  it("survives damaged, blocked and full storage", () => {
    expect(loadDraft("a", memoryStore({ "flowbots:drafts:v1": "not json" }))).toBe("");
    expect(loadDraft("a", memoryStore({ "flowbots:drafts:v1": '{"a":5}' }))).toBe("");
    expect(loadDraft("a", null)).toBe("");
    const full = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(() => saveDraft("a", "text", full)).not.toThrow();
  });
});

describe("unread marks", () => {
  const bot = (id: string, seq: number, role = "bot") => ({ id, lastMessage: { seq, role } });

  it("starts quiet, then marks replies that arrive in other chats", () => {
    const first = [bot("a", 4), bot("b", 9), { id: "empty" }];
    const seen = advanceSeen({}, first, "a", true);
    expect(seen).toEqual({ a: 4, b: 9 });
    expect(unreadBotIds(seen, first, "a").size).toBe(0);

    const later = [bot("a", 6), bot("b", 11), bot("new", 1)];
    const next = advanceSeen(seen, later, "a", false);
    expect(next).toEqual({ a: 6, b: 9 });
    expect([...unreadBotIds(next, later, "a")]).toEqual(["b", "new"]);
    expect(unreadBotIds(advanceSeen(next, later, "b", false), later, "b").has("b")).toBe(false);
  });

  it("does not mark your own messages, and changes nothing when nothing changed", () => {
    const seen = { a: 1 };
    expect(unreadBotIds(seen, [bot("a", 2, "user")], undefined).size).toBe(0);
    expect(advanceSeen(seen, [bot("a", 1)], "a", false)).toBe(seen);
    const store = memoryStore();
    saveSeen({ a: 3 }, store);
    expect(loadSeen(store)).toEqual({ a: 3 });
  });
});

it("keeps the old value when a refresh brought nothing new", () => {
  const before = [{ id: 1, tags: ["x"] }];
  expect(keepIfSame(before, [{ id: 1, tags: ["x"] }])).toBe(before);
  expect(keepIfSame(before, [{ id: 2, tags: ["x"] }])).not.toBe(before);
});

describe("times", () => {
  const now = new Date(2026, 11, 31, 15, 0);
  const at = (...parts: [number, number, number, number?]) =>
    new Date(parts[0], parts[1], parts[2], parts[3] ?? 9).toISOString();

  it("reads naturally in a list and above messages", () => {
    expect(listTime(at(2026, 11, 31), now, "en-US")).toMatch(/9:00/);
    expect(listTime(at(2026, 11, 30, 23), now, "en-US")).toBe("Yesterday");
    expect(listTime(at(2026, 11, 27), now, "en-US")).toBe("Sun");
    expect(listTime(at(2026, 10, 2), now, "en-US")).toBe("Nov 2");
    expect(dayLabel(at(2025, 0, 5), now, "en-US")).toBe("Sunday, January 5, 2025");
    expect(listTime("nonsense", now)).toBe("");
  });

  it("separates days, not messages", () => {
    expect(daySeparator(at(2026, 11, 31), undefined, now)).toBe("Today");
    expect(daySeparator(at(2026, 11, 31, 14), at(2026, 11, 31, 1), now)).toBeNull();
    expect(daySeparator(at(2026, 11, 31), at(2026, 11, 30), now)).toBe("Today");
  });
});

it("finds chats and actions by any of their words, best match first", () => {
  const items: SwitchItem[] = [
    { id: "1", label: "Scout", hint: "Venue research", group: "Chats" },
    { id: "2", label: "Research room", group: "Rooms" },
    { id: "3", label: "Models", group: "Actions", words: "provider api key" },
  ];
  expect(filterItems(items, "").map((item) => item.id)).toEqual(["1", "2", "3"]);
  expect(filterItems(items, "research").map((item) => item.id)).toEqual(["2", "1"]);
  expect(filterItems(items, "api key").map((item) => item.id)).toEqual(["3"]);
  expect(filterItems(items, "zzz")).toEqual([]);
});

describe("reactions", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("loads a whole screen of messages with one request", async () => {
    const fetchMock = vi.fn(async (_url: string) =>
      Response.json({ m2: [{ kind: "fire", count: 1, reactedByMe: true }] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const rows = await Promise.all(["m1", "m2", "m3"].map(loadReactions));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/reactions?ids=m1,m2,m3");
    expect(rows).toEqual([[], [{ kind: "fire", count: 1, reactedByMe: true }], []]);
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    expect(await loadReactions("m4")).toEqual([]);
  });
});
