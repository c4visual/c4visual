import { act, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  bpmnModelerStylesheets,
  collapsedSubProcessXml,
  designTokens,
  renderBpmnModeler,
  renderBpmnView,
  resolved,
  token,
} from "./bpmn-test-utils";

// Testing Library cleanup runs from test/setup.ts.
afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * Applies the app's design tokens and the stylesheets the modeler imports (a superset of the
 * viewer's; Vitest loads no CSS) for the duration of `run`.
 */
async function withStylesheets(run: () => Promise<void>): Promise<void> {
  const style = document.createElement("style");
  style.textContent = [designTokens, ...Object.values(bpmnModelerStylesheets)].join("\n");
  document.head.append(style);
  try {
    await run();
  } finally {
    style.remove();
    document.documentElement.classList.remove("dark");
  }
}

function find(container: HTMLElement, selector: string): HTMLElement {
  const found = container.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`no ${selector}`);
  return found;
}

/**
 * Drills into the sub-process with its button, then checks breadcrumbs and button against the
 * tokens in light and dark on the same DOM (the `.dark` class switches them live).
 */
async function expectTokenLook(container: HTMLElement): Promise<void> {
  const button = find(container, ".bjs-drilldown");
  await act(async () => fireEvent.click(button));
  const breadcrumbs = find(container, ".bjs-breadcrumbs");
  expect(container.querySelector(".bjs-breadcrumbs-shown")).not.toBeNull();
  const link = find(breadcrumbs, "a.bjs-crumb");
  const current = find(breadcrumbs, "span.bjs-crumb");
  expect([link.textContent, current.textContent]).toEqual(["Prüfung", "Ware prüfen"]);

  const looks = { light: "", dark: "" };
  for (const theme of ["light", "dark"] as const) {
    document.documentElement.classList.toggle("dark", theme === "dark");
    // The breadcrumbs: a `surface` card with a 1px `border-control` line, radius 8.
    expect(resolved(breadcrumbs, "background-color")).toBe(token("surface"));
    // bpmn-js's `border: solid 1px var(--breadcrumbs-border-color)` (jsdom drops a shorthand
    // with var()).
    expect(resolved(breadcrumbs, "--breadcrumbs-border-color")).toBe(token("border-control"));
    expect(resolved(breadcrumbs, "border-radius")).toBe("8px");
    expect(resolved(breadcrumbs, "font-family")).toBe(token("font-sans"));
    expect(resolved(current, "color")).toBe(token("text"));
    // Links in `accent`, focus in `accent-line`.
    expect(resolved(link, "color")).toBe(token("accent"));
    expect(resolved(link, "--breadcrumbs-focus-outline-color")).toBe(token("accent-line"));

    // The drill-down button: `accent-fill` with the icon in `on-accent`, radius 4.
    const drilldown = find(container, ".bjs-drilldown");
    expect(resolved(drilldown, "background-color")).toBe(token("accent-fill"));
    expect(resolved(drilldown, "fill")).toBe(token("on-accent"));
    expect(resolved(drilldown, "border-radius")).toBe("4px");
    expect(resolved(drilldown, "--drilldown-focus-outline-color")).toBe(token("accent-line"));

    looks[theme] = [token("surface"), token("accent"), token("accent-fill")].join(" ");
  }
  expect(looks.dark).not.toBe(looks.light);
}

describe("collapsed sub-processes take the design tokens", () => {
  test("BpmnView: breadcrumbs and drill-down button, light and dark", async () => {
    await withStylesheets(async () => {
      const { container } = await renderBpmnView({ xml: collapsedSubProcessXml });
      await expectTokenLook(container);
    });
  });

  test("BpmnModelerView: breadcrumbs and drill-down button, light and dark", async () => {
    await withStylesheets(async () => {
      const { container } = await renderBpmnModeler({ xml: collapsedSubProcessXml });
      await expectTokenLook(container);
    });
  });
});
