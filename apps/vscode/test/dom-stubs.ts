// Browser APIs that jsdom lacks and React Flow touches, for the webview's jsdom tests (as
// packages/diagram-ui/test/setup.ts). Idempotent: a test file imports it first.
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => {
  cleanup();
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

// jsdom has no layout, so every element is 0 × 0; elements report their inline size instead.
for (const property of ["offsetWidth", "offsetHeight"] as const) {
  const dimension = property === "offsetWidth" ? "width" : "height";
  Object.defineProperty(HTMLElement.prototype, property, {
    configurable: true,
    get(this: HTMLElement) {
      return Number.parseFloat(this.style[dimension]) || 1;
    },
  });
}
