import { useEffect, useRef } from "react";

/** Keep the previous value when a refresh brought back exactly the same data. */
export function keepIfSame<T>(previous: T, next: T): T {
  return Object.is(previous, next) || JSON.stringify(previous) === JSON.stringify(next)
    ? previous
    : next;
}

/**
 * Calls `task` every `ms`, one call at a time. Nothing runs while the window is hidden;
 * coming back refreshes at once.
 */
export function usePolling(task: () => Promise<unknown>, ms: number, enabled = true) {
  const latest = useRef(task);
  latest.current = task;
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let busy = false;
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      if (!stopped && !document.hidden) timer = window.setTimeout(() => void run(), ms);
    };
    const run = async () => {
      if (busy || stopped) return;
      busy = true;
      try {
        await latest.current();
      } catch {
        // The next round tries again; callers report errors that matter themselves.
      } finally {
        busy = false;
        schedule();
      }
    };
    const onVisibility = () => {
      if (document.hidden) window.clearTimeout(timer);
      else void run();
    };
    schedule();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [ms, enabled]);
}
