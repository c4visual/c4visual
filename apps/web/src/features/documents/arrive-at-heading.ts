import { numberedHeadings } from "@c4visual/markdown";
import { useLocation } from "@tanstack/react-router";
import { type RefObject, useEffect, useMemo, useRef } from "react";

/** `at` of an address: the number of a heading, counted in the text from 1. */
export const headingNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;

/** The heading a hit of the search leads to, anew for each way there. */
export interface HeadingToReach {
  readonly heading: number;
  readonly way: string;
  /** The id of what is read out with it: whoever arrives here has passed the top of the page. */
  readonly describedBy?: string | undefined;
}

export function useHeadingToReach(
  heading: number | undefined,
  describedBy?: string,
): HeadingToReach | undefined {
  const way = useLocation({ select: ({ state }) => state.__TSR_key ?? "" });
  return useMemo(
    () => (heading === undefined ? undefined : { heading, way, describedBy }),
    [heading, way, describedBy],
  );
}

/** Only its letters and digits, without the address of a link: what a heading has in its text and on the page alike. */
const wordsOf = (heading: string) =>
  heading
    .slice(0, 500)
    .replace(/\[([^[\]]*)\]\([^()]*\)/g, "$1")
    .replace(/[^\p{L}\p{N}]+/gu, "");

/** The drawn heading with this number. By its words, and the how manieth of them it is: the page may draw one more or one less than the server counts. */
function drawnHeading(frame: HTMLElement, text: string, number: number): HTMLElement | undefined {
  const words = numberedHeadings(text).map(wordsOf);
  const wanted = words[number - 1];
  if (wanted === undefined || wanted === "") return undefined;
  const before = words.slice(0, number - 1).filter((one) => one === wanted).length;
  const same = [...frame.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")].filter(
    ({ textContent }) => wordsOf(textContent) === wanted,
  );
  return same[before] ?? same.at(-1);
}

/**
 * Brings that heading into sight, and the focus with it. When the text comes late and the person has scrolled meanwhile, they stay where they are; another way
 * to a text that is there already leads on, after the router has scrolled to the top.
 */
export function useArriveAtHeading(
  frame: RefObject<HTMLElement | null>,
  text: string,
  at: HeadingToReach | undefined,
): void {
  const wasThere = useRef(false);
  useEffect(() => {
    const isThere = wasThere.current;
    wasThere.current = true;
    if (at === undefined || (!isThere && window.scrollY > 0)) return;
    const arrive = () => {
      const heading = frame.current && drawnHeading(frame.current, text, at.heading);
      if (!heading) return;
      heading.tabIndex = -1;
      if (at.describedBy !== undefined) heading.setAttribute("aria-describedby", at.describedBy);
      heading.scrollIntoView({ block: "start" });
      heading.focus({ preventScroll: true });
    };
    if (!isThere) return arrive();
    const timer = setTimeout(arrive, 0);
    return () => clearTimeout(timer);
  }, [frame, text, at]);
}
