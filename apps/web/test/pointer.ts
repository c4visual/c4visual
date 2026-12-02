// Clicks that wait until their target takes pointer events. A Radix dialog or menu that
// opens, or that just closed, keeps `pointer-events: none` on the body while it animates in or
// out; user-event refuses a click there ("pointer-events: none"). On a busy CI runner that lasts
// past the click. These waits end on the style change, not after a deadline; only the test's
// timeout bounds them (root CLAUDE.md).
import type { UserEvent } from "@testing-library/user-event";
import { until } from "./settle";

/** The `pointer-events` user-event checks before a click: the nearest declared value up the tree. */
export function pointerEventsOf(element: Element): string {
  for (let at: Element | null = element; at !== null; at = at.parentElement) {
    const value = window.getComputedStyle(at).pointerEvents;
    if (value !== "" && value !== "inherit" && value !== "unset") return value;
  }
  return "auto";
}

/** `element` once it takes pointer events: the overlay that blocked them is gone. */
export async function takingPointer<T extends Element>(element: T): Promise<T> {
  await until(
    () =>
      new Promise<void>((resolve) => {
        const observer = new MutationObserver(() => check());
        const check = () => {
          if (pointerEventsOf(element) === "none") return;
          observer.disconnect();
          resolve();
        };
        observer.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ["style"],
          subtree: true,
        });
        check();
      }),
  );
  return element;
}

/** Clicks `element` once it takes pointer events (`takingPointer`). */
export async function clickWhenReady(user: UserEvent, element: Element): Promise<void> {
  await user.click(await takingPointer(element));
}
