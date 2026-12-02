// Waits that end on the event a test needs, not after a polling deadline. `waitFor` and
// the `find*` queries give up after one second; on a busy CI runner a view's layout or a
// working-copy compile on the main thread takes longer than that. These waits end when the work is
// done, bounded only by the test's own timeout (never raised, root CLAUDE.md), and React
// renders meanwhile as it does inside `waitFor`.
import type { QueryClient } from "@tanstack/react-query";
import { getConfig } from "@testing-library/react";

/**
 * Waits for `wait` the way `waitFor` waits: outside `act`, so React renders what arrives
 * meanwhile, and with the microtasks drained afterwards. Only the test's timeout bounds it.
 */
export function until<T>(wait: () => Promise<T>): Promise<T> {
  return getConfig().asyncWrapper(wait) as Promise<T>;
}

/**
 * Waits until `find` returns something, checked again on every change of the document: a lazy
 * page or surface that mounts. Unlike `find*`, it does not give up after a second; only
 * the test's timeout bounds it.
 */
export function shown<T>(find: () => T | null | undefined): Promise<T> {
  return until(
    () =>
      new Promise<T>((resolve) => {
        const observer = new MutationObserver(() => check());
        const check = (): boolean => {
          const found = find();
          if (found === null || found === undefined) return false;
          observer.disconnect();
          resolve(found);
          return true;
        };
        if (check()) return;
        observer.observe(document, {
          subtree: true,
          childList: true,
          attributes: true,
          characterData: true,
        });
      }),
  );
}

/** One turn of the event loop: timers, React's scheduler and pending promises run first. */
export function macrotask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Waits until `check` holds, checked again on every turn of the event loop: for state outside the
 * document (a request the routes received, the router's path, a mutation). Unlike `waitFor`, it
 * does not give up after a second; only the test's timeout bounds it.
 */
export function holds(check: () => boolean): Promise<void> {
  return until(async () => {
    while (!check()) await macrotask();
  });
}

/**
 * Waits until no query fetches, and none starts in the next turn of the event loop (a render of
 * an answer may ask for the next).
 */
export function queriesSettled(queryClient: QueryClient): Promise<void> {
  const cache = queryClient.getQueryCache();
  return until(async () => {
    for (;;) {
      if (queryClient.isFetching() > 0) {
        await new Promise<void>((resolve) => {
          const unsubscribe = cache.subscribe(() => {
            if (queryClient.isFetching() > 0) return;
            unsubscribe();
            resolve();
          });
        });
      }
      await macrotask();
      if (queryClient.isFetching() === 0) return;
    }
  });
}

/** An element of a guided form whose preview is pending (`EditPreviewState`, use-edit.ts). */
const PREVIEW_PENDING = '[data-preview-state="pending"]';

function previewPending(): boolean {
  return document.querySelector(PREVIEW_PENDING) !== null;
}

/**
 * Waits until no guided form shows a pending preview, and none does in the next turn of the
 * event loop: the form's input rested `EDIT_PREVIEW_DELAY_MS` and its plan is answered
 * (planned, refused or failed). Call it once the input is made (user-event renders it pending at
 * once). Only the test's timeout bounds the wait.
 */
export function previewSettled(): Promise<void> {
  return until(async () => {
    for (;;) {
      if (previewPending()) {
        await new Promise<void>((resolve) => {
          const observer = new MutationObserver(() => {
            if (previewPending()) return;
            observer.disconnect();
            resolve();
          });
          observer.observe(document.body, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeFilter: ["data-preview-state"],
          });
        });
      }
      await macrotask();
      if (!previewPending()) return;
    }
  });
}

/** The view graphs the page shows (`useViewGraph`'s queries with an observer). */
function shownViews(queryClient: QueryClient) {
  return queryClient
    .getQueryCache()
    .findAll({ queryKey: ["view"] })
    .filter((query) => query.getObserversCount() > 0);
}

function viewsDerived(queryClient: QueryClient): boolean {
  const shown = shownViews(queryClient);
  return (
    shown.length > 0 &&
    shown.every((query) => query.state.status !== "pending" && query.state.fetchStatus === "idle")
  );
}

/**
 * Waits until every view graph the page shows is derived and laid out (or failed): the view
 * worker's answer, which runs on the main thread in jsdom. Call it once the page shows the view
 * it asks for (after a navigation: once its heading or URL is there), so the previous view's
 * graph does not count. The nodes render right after it.
 */
export function viewsSettled(queryClient: QueryClient): Promise<void> {
  const cache = queryClient.getQueryCache();
  return until(async () => {
    for (;;) {
      if (!viewsDerived(queryClient)) {
        await new Promise<void>((resolve) => {
          const unsubscribe = cache.subscribe(() => {
            if (!viewsDerived(queryClient)) return;
            unsubscribe();
            resolve();
          });
        });
      }
      // React renders the graph; a render that asks for another view starts its query now.
      await macrotask();
      if (viewsDerived(queryClient)) return;
    }
  });
}
