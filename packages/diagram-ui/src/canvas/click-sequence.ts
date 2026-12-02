/**
 * The clicks of one double click belong to what its first click hit. The first click on a
 * card selects it, and the app may answer with a side panel that narrows the canvas, so the card
 * moves away from the pointer (a refit, or the canvas edge moving). The second click then lands on
 * another card, a lane, the pane or something next to the canvas, and the double click opened
 * nothing, or the wrong thing.
 *
 * So a click sequence (the browser's click count, `detail`, as the operating system counts double
 * clicks) is followed from its first click: when a later press, click or double click of it lands
 * on another target than the first one (another item of this canvas, its background, or outside
 * it), it is swallowed before anything sees it, and a swallowed double click opens the item the
 * first click hit. Sequences that stay on one target, and sequences that start and end outside
 * the canvas, are left alone, as are synthetic events without a click count.
 */
import { type RefObject, useEffect, useRef } from "react";

/** Where a click went, as this canvas tells targets apart. */
type Spot = { readonly item: string } | "background" | "outside";

const EVENTS = ["mousedown", "mouseup", "click", "dblclick"] as const;

/**
 * Follows click sequences on the document for the canvas in `container`. `itemOf` names the item
 * a target belongs to (`undefined` for the background); `onOpen` opens an item.
 */
export function useClickSequence(
  container: RefObject<HTMLElement | null>,
  itemOf: (target: EventTarget) => string | undefined,
  onOpen: ((id: string) => void) | undefined,
): void {
  const latest = useRef({ itemOf, onOpen });
  useEffect(() => {
    latest.current = { itemOf, onOpen };
  }, [itemOf, onOpen]);

  useEffect(() => {
    const document = container.current?.ownerDocument;
    if (document === undefined) return;
    /** Where the first click of the current sequence went. */
    let first: Spot = "outside";
    const spotOf = (target: EventTarget | null): Spot => {
      const root = container.current;
      if (target === null || root === null || !(target instanceof Node) || !root.contains(target)) {
        return "outside";
      }
      const item = latest.current.itemOf(target);
      return item === undefined ? "background" : { item };
    };
    const listener = (event: MouseEvent) => {
      if (event.button !== 0) return;
      if (event.detail <= 1) {
        // The click names the target of the whole first press (where it went down and up).
        if (event.type === "click") first = spotOf(event.target);
        return;
      }
      const here = spotOf(event.target);
      if (sameSpot(here, first)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.type === "dblclick" && typeof first === "object") {
        latest.current.onOpen?.(first.item);
      }
    };
    for (const type of EVENTS) document.addEventListener(type, listener, true);
    return () => {
      for (const type of EVENTS) document.removeEventListener(type, listener, true);
    };
  }, [container]);
}

function sameSpot(a: Spot, b: Spot): boolean {
  return typeof a === "object" && typeof b === "object" ? a.item === b.item : a === b;
}
