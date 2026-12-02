// Test environment: jsdom plus the browser APIs it lacks that cmdk, Radix, the theme and the
// diagrams (React Flow) use.
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import { mockSystemTheme } from "./system-theme";

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

globalThis.ResizeObserver ??= ResizeObserverStub;

// React Flow reads the viewport zoom from the computed transform when it measures nodes.
class DOMMatrixReadOnlyStub {
  readonly m22: number;
  constructor(transform?: string) {
    const scale = /scale\(([\d.]+)\)/.exec(transform ?? "")?.[1];
    this.m22 = scale === undefined ? 1 : Number(scale);
  }
}
globalThis.DOMMatrixReadOnly ??= DOMMatrixReadOnlyStub as unknown as typeof DOMMatrixReadOnly;

// jsdom has no layout: elements report their inline size (1px without one), so React Flow sees a
// sized container and the diagram pages render their nodes.
for (const property of ["offsetWidth", "offsetHeight"] as const) {
  const dimension = property === "offsetWidth" ? "width" : "height";
  Object.defineProperty(HTMLElement.prototype, property, {
    configurable: true,
    get(this: HTMLElement) {
      return Number.parseFloat(this.style[dimension]) || 1;
    },
  });
}
Element.prototype.scrollIntoView ??= () => {};
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => {};
// The router restores scroll positions; jsdom does not lay out, so there is nothing to scroll.
window.scrollTo = () => {};

mockSystemTheme("light");

// A page whose route fails renders the route's error component, and React and the router report
// the error on the console ("Warning: Error in route match: …"). Expected answers never get there
// (a 403 session is route context). Only a test that expects an unexpected failure may cause
// it, and it keeps those reports out of the output (sign-in.test.tsx, a failing session check);
// anywhere else it fails the test. Test files share their worker, so wrap the original
// method only once.
const ROUTE_ERROR = "Warning: Error in route match:";
const ORIGINAL = Symbol.for("c4v.test.consoleWarn");
type Warn = typeof console.warn & { [ORIGINAL]?: typeof console.warn };
const originalWarn = (console.warn as Warn)[ORIGINAL] ?? console.warn;
let routeErrors: string[] = [];
const guardedWarn: Warn = (...args: unknown[]) => {
  const [first] = args;
  if (typeof first === "string" && first.startsWith(ROUTE_ERROR)) routeErrors.push(first);
  originalWarn(...args);
};
guardedWarn[ORIGINAL] = originalWarn;
console.warn = guardedWarn;

// React reports siblings with the same key on console.error ("Encountered two children with the
// same key, …"): they share their state, so a panel keyed to start afresh would not. Any
// such report fails the test.
const DUPLICATE_KEY = "Encountered two children with the same key";
const ORIGINAL_ERROR = Symbol.for("c4v.test.consoleError");
type ErrorLog = typeof console.error & { [ORIGINAL_ERROR]?: typeof console.error };
const originalError = (console.error as ErrorLog)[ORIGINAL_ERROR] ?? console.error;
let duplicateKeys: string[] = [];
const guardedError: ErrorLog = (...args: unknown[]) => {
  const [first, ...params] = args;
  if (typeof first === "string" && first.includes(DUPLICATE_KEY)) {
    duplicateKeys.push(first.replace(/%s/g, () => String(params.shift())));
  }
  originalError(...args);
};
guardedError[ORIGINAL_ERROR] = originalError;
console.error = guardedError;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  document.documentElement.className = "";
  document.documentElement.lang = "";
  mockSystemTheme("light");
  const unexpected = routeErrors;
  routeErrors = [];
  const duplicates = duplicateKeys;
  duplicateKeys = [];
  if (unexpected.length > 0) {
    throw new Error(`a route rendered its error component unexpectedly: ${unexpected.join("; ")}`);
  }
  if (duplicates.length > 0) {
    throw new Error(`React reported siblings with the same key: ${duplicates.join("; ")}`);
  }
});
