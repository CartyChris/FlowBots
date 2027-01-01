import { type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import { loadDraft, saveDraft } from "./chat-storage";

/** The unsent message of one chat. Switching chats swaps drafts; closing the window keeps them. */
export function useDraft(chatId: string | undefined) {
  const id = chatId ?? "";
  const [state, setState] = useState(() => ({ id, text: id ? loadDraft(id) : "" }));
  let current = state;
  if (state.id !== id) {
    if (state.id) saveDraft(state.id, state.text);
    current = { id, text: id ? loadDraft(id) : state.text };
    setState(current);
  }
  const latest = useRef(current);
  latest.current = current;

  useEffect(() => {
    if (!current.id) return;
    const timer = window.setTimeout(() => saveDraft(current.id, current.text), 300);
    return () => window.clearTimeout(timer);
  }, [current.id, current.text]);

  useEffect(() => {
    const flush = () => {
      if (latest.current.id) saveDraft(latest.current.id, latest.current.text);
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  const setText = useCallback((next: SetStateAction<string>) => {
    setState((previous) => ({
      ...previous,
      text: typeof next === "function" ? next(previous.text) : next,
    }));
  }, []);
  /** Puts back a message that could not be sent, in the chat it came from, never over newer text. */
  const restore = useCallback((chat: string, text: string) => {
    if (!loadDraft(chat)) saveDraft(chat, text);
    setState((previous) =>
      previous.id === chat && !previous.text ? { id: chat, text } : previous,
    );
  }, []);
  return [current.text, setText, restore] as const;
}
