import { useCallback, useLayoutEffect, useRef, useState } from "react";

/**
 * Keeps a chat at its newest message while the reader is at the end, whatever grows:
 * streamed text, a late image, or a code block. Scrolling up stops it at once.
 */
export function useStickToEnd(chatKey: string | undefined) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const sticking = useRef(true);
  const [away, setAway] = useState(false);

  const toEnd = useCallback((smooth = false) => {
    const element = viewport.current;
    if (!element) return;
    sticking.current = true;
    setAway(false);
    element.scrollTo({ top: element.scrollHeight, behavior: smooth ? "smooth" : "instant" });
  }, []);

  // A different chat starts at its end.
  useLayoutEffect(() => {
    toEnd();
    const inner = content.current;
    if (!inner) return;
    const observer = new ResizeObserver(() => {
      const element = viewport.current;
      if (element && sticking.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(inner);
    if (viewport.current) observer.observe(viewport.current);
    return () => observer.disconnect();
  }, [chatKey, toEnd]);

  const onScroll = useCallback(() => {
    const element = viewport.current;
    if (!element) return;
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
    sticking.current = distance < 80;
    setAway(distance > 320);
  }, []);

  return { viewport, content, away, toEnd, onScroll };
}
