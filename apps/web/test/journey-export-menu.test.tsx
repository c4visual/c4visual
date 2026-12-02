import type { Process } from "@c4visual/model";
import type { ViewGraph } from "@c4visual/views";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import * as browser from "../src/features/export/browser-export";
import { type JourneyDrawing, JourneyExportMenu } from "../src/features/export/journey-export-menu";
import type { Compiled } from "../src/features/views/compiled";
import { deriveAndLayout } from "../src/features/views/worker/derive";
import { createI18n } from "../src/i18n";
import { exampleCompiled } from "./example";

afterEach(() => vi.restoreAllMocks());

let compiled: Compiled, graph: ViewGraph, process: Process;
beforeAll(async () => {
  compiled = await exampleCompiled();
  graph = await deriveAndLayout(compiled, {
    type: "processJourney",
    focus: "process:o2c",
    audience: "management",
    filters: {},
    ref: "main",
  });
  const found = compiled.model.elements["process:o2c"];
  if (found?.kind !== "process") throw new Error("Missing process");
  process = found;
});
const picture = { svg: '<svg xmlns="http://www.w3.org/2000/svg"/>', width: 100, height: 50 };
function show(drawing?: JourneyDrawing, selectedProcess = process) {
  return render(
    <I18nextProvider i18n={createI18n("en")}>
      <JourneyExportMenu
        compiled={compiled}
        graph={graph}
        currentRef="main"
        process={selectedProcess}
        drawing={drawing}
      />
    </I18nextProvider>,
  );
}
async function open() {
  fireEvent.pointerDown(screen.getByRole("button", { name: "Export" }), { button: 0 });
  await screen.findByRole("menu");
}

test("a current Flow exports through its captured viewer handle and stamps that source", async () => {
  const saveSVG = vi.fn(async () => picture);
  const saved = vi.spyOn(browser, "downloadBlob").mockImplementation(() => {});
  show({ compiled, graph, locale: "en", handle: { saveSVG } });
  await open();
  expect(screen.getByRole("menuitemradio", { name: "Flow" }).getAttribute("aria-checked")).toBe(
    "true",
  );
  fireEvent.click(screen.getByRole("menuitem", { name: "SVG (.svg)" }));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(saveSVG).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      metadata: expect.objectContaining({
        view: "Order-to-Cash · Flow",
        ref: "main",
        commit: compiled.commit,
      }),
      theme: "light",
    }),
  );
  expect(saved.mock.calls[0]?.[0]).toMatch(/^process-o2c-flow-main-/u);
});

test.each(["compiled", "graph", "locale"] as const)(
  "a stale %s snapshot cannot export Flow or silently substitute the System path",
  async (part) => {
    const saveSVG = vi.fn(async () => picture);
    const drawing: JourneyDrawing = {
      compiled,
      graph,
      locale: "en",
      handle: { saveSVG },
      ...(part === "compiled" ? { compiled: { ...compiled } } : {}),
      ...(part === "graph" ? { graph: { ...graph } } : {}),
      ...(part === "locale" ? { locale: "de" } : {}),
    };
    show(drawing);
    await open();
    expect(screen.getByRole("menuitem", { name: "SVG (.svg)" }).hasAttribute("data-disabled")).toBe(
      true,
    );
    expect(saveSVG).not.toHaveBeenCalled();
    // An explicit choice can still export the actual displayed path while the Flow is pending.
    fireEvent.click(screen.getByRole("menuitemradio", { name: "System path" }));
    await open();
    expect(screen.getByRole("menuitem", { name: "SVG (.svg)" }).hasAttribute("data-disabled")).toBe(
      false,
    );
    const saved = vi.spyOn(browser, "downloadBlob").mockImplementation(() => {});
    fireEvent.click(screen.getByRole("menuitem", { name: "SVG (.svg)" }));
    await waitFor(() => expect(saved).toHaveBeenCalledOnce());
    expect(saved.mock.calls[0]?.[0]).toMatch(/^process-o2c-system-path-main-/u);
    expect(saveSVG).not.toHaveBeenCalled();
  },
);

test("without a BPMN file the shown architecture path is the only source", async () => {
  const { bpmnFile: _file, ...withoutBpmn } = process;
  const saved = vi.spyOn(browser, "downloadBlob").mockImplementation(() => {});
  show(undefined, withoutBpmn);
  await open();
  expect(screen.queryByRole("group", { name: "Diagram" })).toBeNull();
  fireEvent.click(screen.getByRole("menuitem", { name: "SVG (.svg)" }));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(saved.mock.calls[0]?.[0]).toMatch(/^process-o2c-system-path-main-/u);
});
