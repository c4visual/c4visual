// Test setup for the jsdom environment (vitest.config.ts): browser APIs that jsdom lacks and that
// React Flow and bpmn-js touch, plus Testing Library cleanup (Vitest runs without globals).
//
// Test files share their worker, its jsdom and its modules (`isolate: false`). This file
// runs again before every file, so a stub here must be idempotent, and what a test changes
// globally is reset after each test, here or in its own file.
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";
// The SVG geometry and canvas text metrics bpmn-js needs. Every file gets them, not only the BPMN
// tests: a file that shares a worker with a BPMN test would get them anyway, so its result would
// depend on which files ran before it.
import "./bpmn-svg-polyfill";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// React Flow observes node sizes. The stub never reports one: nodes keep the size from the layout.
class ResizeObserverStub implements ResizeObserver {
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

// jsdom has no layout, so every element is 0 × 0. React Flow warns about a container without a
// size; elements report their inline size instead (1px without one).
for (const property of ["offsetWidth", "offsetHeight"] as const) {
  const dimension = property === "offsetWidth" ? "width" : "height";
  Object.defineProperty(HTMLElement.prototype, property, {
    configurable: true,
    get(this: HTMLElement) {
      return Number.parseFloat(this.style[dimension]) || 1;
    },
  });
}
