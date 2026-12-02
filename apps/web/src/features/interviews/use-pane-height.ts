import { type RefObject, useLayoutEffect, useState } from "react";

/** The interview panes never get shorter than this: the composer and a few messages fit. */
export const MIN_PANE_HEIGHT = 520;
/** Space kept below the panes, so the answer box's bottom edge is not the window's. */
export const PANE_BOTTOM_GAP = 24;

/**
 * The height the interview's panes take on a wide screen (live run of 2026-11-17): from where
 * they start on the page down to the bottom of the window, so the conversation and its answer box
 * fill the screen and "Senden" is visible without scrolling the page; never less than
 * `MIN_PANE_HEIGHT`. Measured from the page's top (not the scrolled position) and again when the
 * window or the content above changes.
 */
export function paneHeight(top: number, viewport: number): number {
  return Math.max(MIN_PANE_HEIGHT, Math.floor(viewport - top - PANE_BOTTOM_GAP));
}

export function usePaneHeight(element: RefObject<HTMLElement | null>): number {
  const [height, setHeight] = useState(MIN_PANE_HEIGHT);
  useLayoutEffect(() => {
    const measure = () => {
      const node = element.current;
      if (node === null) return;
      const top = node.getBoundingClientRect().top + window.scrollY;
      setHeight(paneHeight(top, window.innerHeight));
    };
    measure();
    window.addEventListener("resize", measure);
    const observer =
      typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(() => measure());
    observer?.observe(document.body);
    return () => {
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [element]);
  return height;
}
