import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * The page never gets shorter while somebody searches in „Wissen“ (#807): with a short answer, or none yet, a page that became shorter than the window would
 * be moved by the browser, and the field with it. The room stands around the card and not in it: the card is as high as what it says. It is at most one window
 * below the field, which is enough for the field to stay. After the search it stays until the page can do without it where it is scrolled to, as when a new
 * first letter replaces a word.
 *
 * `room` has the card as its only child, `below` is the first thing under the field.
 */
export function useKeptRoom(
  room: RefObject<HTMLElement | null>,
  below: RefObject<HTMLElement | null>,
  isSearching: boolean,
): void {
  const [isKept, setIsKept] = useState(isSearching);
  if (isSearching && !isKept) setIsKept(true);
  /** The height of the card, while the room is kept its greatest one, and how much of it is above `below`. */
  const size = useRef({ height: 0, above: 0 });
  const keeps = useRef(isKept);

  // Before the browser lays the page out with the first letter: an effect after it would come too late. So nothing may be measured here, which would make it do
  // that, and move the page, on the spot.
  useLayoutEffect(() => {
    keeps.current = isKept;
    keep(room.current, isKept ? size.current : undefined);
  }, [room, isKept]);

  useEffect(() => {
    const card = room.current?.firstElementChild;
    if (!(card instanceof HTMLElement) || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const height = card.offsetHeight;
      if (keeps.current && height <= size.current.height) return;
      const from = card.getBoundingClientRect().top;
      size.current = {
        height,
        above: Math.ceil((below.current?.getBoundingClientRect().top ?? from) - from),
      };
      if (keeps.current) keep(room.current, size.current);
    });
    observer.observe(card);
    return () => observer.disconnect();
  }, [room, below]);

  useEffect(() => {
    if (isSearching || !isKept) return;
    const release = () => {
      const card = room.current?.firstElementChild;
      if (room.current === null || !(card instanceof HTMLElement)) return;
      const spare = room.current.offsetHeight - card.offsetHeight;
      const without = document.documentElement.scrollHeight - spare;
      if (without >= window.scrollY + window.innerHeight || window.scrollY === 0) setIsKept(false);
    };
    release();
    window.addEventListener("scroll", release, { passive: true });
    return () => window.removeEventListener("scroll", release);
  }, [room, isSearching, isKept]);
}

function keep(
  room: HTMLElement | null,
  size: { readonly height: number; readonly above: number } | undefined,
) {
  if (room === null) return;
  room.style.minHeight =
    size === undefined ? "" : `min(calc(100dvh + ${size.above}px), ${size.height}px)`;
}
