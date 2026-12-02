/**
 * Lays out each view once per test file. ELK is what the layout tests spend their time on:
 * on the 2-vCPU CI runner, with every package's tests running at once, one L0 landscape took about
 * 2 s, and several tests of a file checked the same views, each laying them out again. A test that
 * only reads a laid-out view takes it from here; a test about the layout run itself (determinism,
 * an injected engine, the input left unchanged) calls `layoutView` on its own.
 *
 * Vitest runs every test file in its own module scope, so the cache lives as long as one file. The
 * graphs are frozen: a test that changes one fails instead of changing what the next test sees.
 */

import { layoutView, type ViewGraph, type ViewRequest } from "@c4visual/views";

export function layoutOnce(
  derive: (request: ViewRequest) => ViewGraph,
): (request: ViewRequest) => Promise<ViewGraph> {
  return onceByRequest((request) => layoutView(derive(request)));
}

/**
 * `compute` once per request and test file (equal requests share the result), frozen. What
 * `layoutOnce` lays out with; `recordedLayoutOnce` (`recorded-layout.ts`) records with it.
 */
export function onceByRequest<T>(
  compute: (request: ViewRequest) => Promise<T>,
): (request: ViewRequest) => Promise<T> {
  const results = new Map<string, Promise<T>>();
  return (request) => {
    const key = requestKey(request);
    let result = results.get(key);
    if (result === undefined) {
      result = compute(request).then(deepFreeze);
      results.set(key, result);
    }
    return result;
  };
}

/** The same key for equal requests, whatever the order of their fields. */
function requestKey(request: ViewRequest): string {
  const fields = Object.entries(request).filter(([, value]) => value !== undefined);
  return JSON.stringify(fields.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}
