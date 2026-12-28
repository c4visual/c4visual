import { type RefObject, useEffect } from "react";

/** `at` of an address: the number of a heading, counted in the text from 1. */
export const headingNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;

/**
 * Brings the heading into sight that a hit of the search stands below, and the focus with it. Counted as the server counts it (`passagesOf`): the headings of
 * the text itself, not those in a list or a quotation. Whoever has scrolled by the time the text is there stays where they are.
 */
export function useArriveAtHeading(
  text: RefObject<HTMLElement | null>,
  at: number | undefined,
): void {
  useEffect(() => {
    if (at === undefined || window.scrollY > 0) return;
    const headings = [...(text.current?.children ?? [])].filter(({ tagName }) =>
      /^H[1-6]$/.test(tagName),
    );
    const heading = headings[at - 1];
    if (!(heading instanceof HTMLElement)) return;
    heading.tabIndex = -1;
    heading.scrollIntoView({ block: "start" });
    heading.focus({ preventScroll: true });
  }, [text, at]);
}
