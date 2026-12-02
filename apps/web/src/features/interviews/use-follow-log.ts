import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/** Within this distance of its end a scrolled log still counts as "at the end". */
export const FOLLOW_SLACK_PX = 48;
/** How long a smooth scroll of our own may report positions that are not the end yet. */
const SMOOTH_MS = 700;

function reducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Keeps a scrolled conversation log at its newest content: on every `change` (a new message, the
 * streamed text growing, a sent answer) the log scrolls to its end, unless the person scrolled up
 * to read. Then it stays where it is and `behind` turns true, for a "Jump to latest" control;
 * scrolling back to the end, or `jump`, follows again. `follow` scrolls to the end and follows
 * whatever the position (after the person sends an answer). Our own jumps are instant; the
 * control's jump is smooth unless the person prefers reduced motion. A log that does not scroll
 * (narrow screens, where the page scrolls) is left alone.
 */
export function useFollowLog(log: RefObject<HTMLElement | null>, change: unknown) {
  const following = useRef(true);
  const smoothUntil = useRef(0);
  const [behind, setBehind] = useState(false);
  const toEnd = useCallback(
    (smooth: boolean) => {
      const element = log.current;
      following.current = true;
      setBehind(false);
      if (!element) return;
      if (smooth && !reducedMotion() && typeof element.scrollTo === "function") {
        smoothUntil.current = performance.now() + SMOOTH_MS;
        element.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
      } else element.scrollTop = element.scrollHeight;
    },
    [log],
  );
  useEffect(() => {
    const element = log.current;
    if (!element) return;
    const onScroll = () => {
      const atEnd =
        element.scrollHeight - element.scrollTop - element.clientHeight <= FOLLOW_SLACK_PX;
      // A smooth scroll of our own passes positions above the end: not the person scrolling up.
      if (!atEnd && performance.now() < smoothUntil.current) return;
      following.current = atEnd;
      if (atEnd) setBehind(false);
    };
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => element.removeEventListener("scroll", onScroll);
  }, [log]);
  useLayoutEffect(() => {
    void change;
    const element = log.current;
    if (!element) return;
    if (following.current) element.scrollTop = element.scrollHeight;
    else if (element.scrollHeight > element.clientHeight) setBehind(true);
  }, [change, log]);
  return {
    behind,
    follow: useCallback(() => toEnd(false), [toEnd]),
    jump: useCallback(() => toEnd(true), [toEnd]),
  };
}
