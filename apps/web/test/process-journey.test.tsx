// The process pages: the list, and the journey with the BPMN pane (badges and findings per task),
// the step details and the journey pane, kept in sync both ways. BpmnView is replaced by a stub
// that records its props: bpmn-js needs SVG layout that jsdom lacks (diagram-ui tests it).
import {
  type BpmnViewHandle,
  type BpmnViewProps,
  PRESENT_FIT_MAX_ZOOM,
} from "@c4visual/diagram-ui";
import type { ViewGraph, ViewRequest } from "@c4visual/views";
import type { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { bpmnTasks, processSummary } from "../src/features/process-journey/journey-data";
import type { Translate } from "../src/features/views/text";
import { viewWorker } from "../src/features/views/worker/client";
import { deriveAndLayout } from "../src/features/views/worker/derive";
import { createI18n } from "../src/i18n";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import { json, renderApp, session } from "./helpers";
import { queriesSettled, viewsSettled } from "./settle";

const bpmn = vi.hoisted(() => ({
  props: undefined as BpmnViewProps | undefined,
  /** The handle the view publishes (the presentation bar's zoom); none by default. */
  handle: undefined as BpmnViewHandle | undefined,
}));

vi.mock("@c4visual/diagram-ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@c4visual/diagram-ui")>();
  const { useImperativeHandle } = await import("react");
  return {
    ...actual,
    BpmnView: (props: BpmnViewProps) => {
      bpmn.props = props;
      useImperativeHandle(props.ref, () => bpmn.handle ?? (null as unknown as BpmnViewHandle));
      return <div data-testid="bpmn-view" />;
    },
  };
});

const BPMN_FILE = "departments/vertrieb/processes/order-to-cash.bpmn";

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

function plain(locale: "de" | "en"): Translate {
  const i18n = createI18n(locale);
  return (key, options) => String(i18n.t(key as never, { ...options } as never));
}

async function journeyGraph() {
  const compiled = await exampleCompiled();
  const graph = await deriveAndLayout(compiled, {
    type: "processJourney",
    focus: "process:o2c",
    audience: "keyUser",
    filters: {},
    ref: "main",
  });
  if (graph.journey === undefined) throw new Error("no journey");
  return { compiled, graph, journey: graph.journey };
}

describe("BPMN task data", () => {
  test("every step's task gets its system, data and findings; the Medienbruch sits on the reading step", async () => {
    const { compiled, journey } = await journeyGraph();
    const tasks = bpmnTasks(journey, compiled, plain("de"), false);
    expect(Object.keys(tasks).sort()).toEqual(
      [
        "Task_Angebot",
        "Task_Auftrag",
        "Task_Auftragsbestaetigung",
        "Task_Kommissionieren",
        "Task_Rechnung",
        "Task_Versand",
      ].sort(),
    );
    expect(tasks.Task_Angebot).toEqual({
      systems: [{ label: "CRM" }],
      data: [
        { label: "Kundenstamm", access: "read" },
        { label: "Angebot", access: "write" },
      ],
      mapped: true,
      // The quote is written in the CRM, outside the Auftrag stage's target (spec 1.4).
      findings: [{ severity: "info", label: "Abweichung vom Zielbild", code: "C4V-VS-010" }],
    });
    expect(tasks.Task_Auftrag?.systems).toEqual([{ label: "ERP · Vertrieb" }]);
    expect(tasks.Task_Auftrag?.findings).toEqual([
      { severity: "warning", label: "Medienbruch", code: "C4V-PR-003" },
    ]);
    expect(tasks.Task_Auftragsbestaetigung?.findings).toBeUndefined();

    const english = bpmnTasks(journey, compiled, plain("en"), true);
    expect(english.Task_Auftrag?.findings?.[0]?.label).toBe("Manual handover");
    // Experts read DSL paths.
    expect(english.Task_Auftrag?.systems).toEqual([{ label: "erp.vertrieb" }]);
  });

  test("a task is marked with what the process it names causes, which names no step", async () => {
    const compiled = await exampleCompiled();
    const o2c = compiled.model.elements["process:o2c"];
    if (o2c?.kind !== "process") throw new Error("no process");
    const calls = "process:o2c" as const;
    const model = {
      ...compiled.model,
      elements: {
        ...compiled.model.elements,
        [o2c.key]: {
          ...o2c,
          steps: o2c.steps.map((step) => (step.id === "Task_Angebot" ? { ...step, calls } : step)),
        },
      },
    };
    const { journey } = await journeyGraph();
    const steps = journey.steps.map((step) =>
      step.id === "Task_Angebot" ? { ...step, calls } : step,
    );
    const loop = {
      code: "C4V-PR-010",
      severity: "warning",
      params: { process: calls, cycle: [calls, calls] },
      target: calls,
      source: o2c.provenance,
    } as const;
    const tasks = bpmnTasks(
      { ...journey, steps },
      { model, diagnostics: [loop] },
      plain("de"),
      false,
    );
    expect(tasks.Task_Angebot?.findings).toEqual([
      { severity: "warning", label: "Warnung", code: "C4V-PR-010" },
    ]);
    // The other steps have no part in it.
    expect(tasks.Task_Auftrag?.findings).toBeUndefined();
  });

  test("the summary has the BPMN coverage, the Medienbrüche and the system path", async () => {
    const compiled = await exampleCompiled();
    const process = compiled.model.elements["process:o2c"];
    if (process?.kind !== "process") throw new Error("no process");
    const summary = processSummary(compiled.model, compiled.diagnostics, compiled, process);
    expect(summary.coverage).toEqual({ mapped: 6, total: 6 });
    expect(summary.medienbrueche).toBe(1);
    expect(summary.systemPath).toEqual([
      "element:crm",
      "element:erp.vertrieb",
      "element:wms",
      "element:erp.fibu",
    ]);
  });
});

/** The example with a call from two of o2c's steps: one plain, one that carries a Medienbruch. */
async function linkedWorkspace() {
  const data = await workspace();
  const o2c = data.result.model.elements["process:o2c"];
  if (o2c?.kind !== "process") throw new Error("no process");
  const linked = ["Task_Kommissionieren", "Task_Auftrag"];
  const process = {
    ...o2c,
    steps: o2c.steps.map((step) =>
      linked.includes(step.id) ? { ...step, calls: "process:ware_annehmen" as const } : step,
    ),
  };
  const model = {
    ...data.result.model,
    elements: { ...data.result.model.elements, [process.key]: process },
  };
  return { ...data, result: { ...data.result, model } };
}

describe("a linked step with BPMN (#489)", () => {
  const link = { label: "Ware annehmen und einlagern" };

  test("the diagram and the presentation get the called process's name, Experts too", async () => {
    const { queryClient, user } = await renderApp({
      url: "/r/main/process/o2c",
      session: session({ role: "expert" }),
      preferences: { audience: "expert" },
      workspace: await linkedWorkspace(),
    });
    await journeyShown(queryClient);
    expect(bpmn.props?.tasks?.Task_Kommissionieren?.linkedProcess).toEqual(link);
    expect(bpmn.props?.tasks?.Task_Auftrag?.linkedProcess).toEqual(link);
    expect(bpmn.props?.tasks?.Task_Versand).not.toHaveProperty("linkedProcess");
    await user.click(screen.getByRole("button", { name: "Präsentieren" }));
    expect(bpmn.props?.legend).toBe(false);
    expect(bpmn.props?.tasks?.Task_Kommissionieren?.linkedProcess).toEqual(link);
    await user.keyboard("{Escape}");
  });

  test("a task chosen in the diagram is in the address, and its details open the process", async () => {
    const { queryClient, router } = await renderApp({
      url: "/r/main/process/o2c",
      workspace: await linkedWorkspace(),
    });
    await journeyShown(queryClient);
    const entries = router.history.length;
    act(() => bpmn.props?.onTaskSelect?.("Task_Kommissionieren"));
    const details = screen.getByRole("region", { name: "Schritt-Details" });
    const process = within(details).getByRole("link", { name: link.label });
    expect(process.getAttribute("href")).toBe("/r/main/process/ware_annehmen");
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ step: "Task_Kommissionieren" }),
    );
    expect(router.history.length).toBe(entries);
  });
});

describe("process list", () => {
  test("lists the processes per department with coverage and Medienbruch chips", async () => {
    await renderApp({ url: "/r/main/process", workspace: await workspace() });
    const vertrieb = await screen.findByRole("region", { name: "Vertrieb" });
    const card = within(vertrieb).getByRole("link", { name: /Order-to-Cash/ });
    expect(card.getAttribute("href")).toBe("/r/main/process/o2c");
    expect(card.textContent).toContain("6 von 6 Schritten verknüpft");
    expect(card.textContent).toContain("1 Medienbruch");
    expect(card.textContent).toContain(
      "CRM → ERP · Vertrieb → Lagerverwaltung (LVS) → ERP · Finanzbuchhaltung",
    );
    // The archived process (lifecycle end_of_life, #272) is no card of the active list.
    expect(within(vertrieb).queryByRole("link", { name: /Auftragsannahme per Fax/ })).toBeNull();
  });

  test("„Archiviert“ lists the archived processes and keeps the choice in the address", async () => {
    const { router, user } = await renderApp({
      url: "/r/main/process",
      workspace: await workspace(),
    });
    const filter = await screen.findByRole("group", { name: "Prozesse anzeigen" });
    const active = within(filter).getByRole("button", { name: "Aktiv" });
    expect(active.getAttribute("aria-pressed")).toBe("true");
    await user.click(within(filter).getByRole("button", { name: "Archiviert (1)" }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ list: "archived" }));
    const vertrieb = await screen.findByRole("region", { name: "Vertrieb" });
    const card = within(vertrieb).getByRole("link", { name: /Auftragsannahme per Fax/ });
    expect(card.getAttribute("href")).toBe("/r/main/process/auftrag_fax");
    expect(card.textContent).toContain("Archiviert");
    expect(within(vertrieb).queryByRole("link", { name: /Order-to-Cash/ })).toBeNull();
    // Departments without an archived process are not listed.
    expect(screen.queryByRole("region", { name: "Einkauf" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Aktiv" }));
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty("list"));
    expect(
      await within(await screen.findByRole("region", { name: "Vertrieb" })).findByRole("link", {
        name: /Order-to-Cash/,
      }),
    ).toBeDefined();
  });
});

/**
 * The journey once its view is derived and laid out (on the main thread in jsdom, longer than a
 * `find*` waits on a busy CI runner) and the `.bpmn` it shows is loaded: then the BPMN pane, the
 * step details and the journey pane render.
 */
async function journeyShown(queryClient: QueryClient): Promise<void> {
  await viewsSettled(queryClient);
  await queriesSettled(queryClient);
}

/** The names of the steps the step list marks (`aria-current`): the highlighted ones. */
function markedSteps(): (string | null | undefined)[] {
  return screen
    .getAllByRole("button", { current: true })
    .map((button) => button.querySelector("b")?.textContent);
}

describe("process journey page", () => {
  test("shows the header chips, the BPMN pane, the step with the finding and the journey pane", async () => {
    const { queryClient } = await renderApp({
      url: "/r/main/process/o2c",
      workspace: await workspace(),
    });
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Order-to-Cash"),
    );
    // The browser tab names the process, not the view.
    await waitFor(() => expect(document.title).toBe("Order-to-Cash · C4visual"));
    const header = screen.getByRole("heading", { level: 1 }).parentElement as HTMLElement;
    expect(within(header).getByText("Kernprozess")).toBeTruthy();
    expect(within(header).getByText("6 von 6 Schritten verknüpft")).toBeTruthy();
    expect(within(header).getByText("1 Medienbruch")).toBeTruthy();

    await journeyShown(queryClient);
    screen.getByTestId("bpmn-view");
    expect(bpmn.props?.xml).toBe(EXAMPLE_FILES.get(BPMN_FILE));
    expect(bpmn.props?.controls).toBe(true);
    expect(bpmn.props?.minFitZoom).toBe(0.8);
    expect(bpmn.props?.tasks?.Task_Auftrag?.findings?.[0]?.code).toBe("C4V-PR-003");

    // The first step with the most severe finding is shown: Auftrag erfassen, with its
    // Medienbruch (a warning before the target's info on Angebot erstellen).
    const details = screen.getByRole("region", { name: "Schritt-Details" });
    expect(within(details).getByRole("heading", { level: 2 }).textContent).toBe("Auftrag erfassen");
    expect(within(details).getByText("Schritt 2")).toBeTruthy();
    const finding = details.querySelector('[data-code="C4V-PR-003"]');
    expect(finding?.textContent).toContain("Medienbruch");
    expect(finding?.textContent).toContain("Angebot");
    expect(bpmn.props?.highlighted).toEqual(["Task_Auftrag"]);

    // The journey pane shows the systems, the step's system selected.
    const path = screen.getByRole("region", { name: "Systemweg" });
    await waitFor(() =>
      expect(path.querySelector('.react-flow__node[aria-pressed="true"]')).not.toBeNull(),
    );
  });

  test("a BPMN task selects its step and its system; a system highlights its tasks", async () => {
    const { queryClient } = await renderApp({
      url: "/r/main/process/o2c",
      workspace: await workspace(),
    });
    await journeyShown(queryClient);
    screen.getByTestId("bpmn-view");

    act(() => bpmn.props?.onTaskSelect?.("Task_Kommissionieren"));
    const details = screen.getByRole("region", { name: "Schritt-Details" });
    await waitFor(() =>
      expect(within(details).getByRole("heading", { level: 2 }).textContent).toBe(
        "Kommissionieren",
      ),
    );
    const path = screen.getByRole("region", { name: "Systemweg" });
    await waitFor(() =>
      expect(
        path
          .querySelector('.react-flow__node[data-id="element:wms"]')
          ?.getAttribute("aria-pressed"),
      ).toBe("true"),
    );

    // Selecting the system in the journey pane highlights every task that runs on it.
    const wms = path.querySelector<HTMLElement>('.react-flow__node[data-id="element:wms"]');
    if (wms === null) throw new Error("no wms node");
    fireEvent.click(
      path.querySelector<HTMLElement>('.react-flow__node[data-id="element:crm"]') ?? wms,
    );
    await waitFor(() => expect(bpmn.props?.highlighted).toEqual(["Task_Angebot"]));
    fireEvent.click(wms);
    await waitFor(() =>
      expect(bpmn.props?.highlighted).toEqual(["Task_Kommissionieren", "Task_Versand"]),
    );

    // Hovering a task selects its system while the pointer is there.
    act(() => bpmn.props?.onTaskHover?.("Task_Angebot"));
    await waitFor(() =>
      expect(
        path
          .querySelector('.react-flow__node[data-id="element:crm"]')
          ?.getAttribute("aria-pressed"),
      ).toBe("true"),
    );
  });

  test("?system= opens the journey with the steps on that system highlighted", async () => {
    const { queryClient, router } = await renderApp({
      url: "/r/main/process/o2c?system=element%3Aerp",
      workspace: await workspace(),
    });
    await journeyShown(queryClient);
    expect(router.state.location.search).toEqual({ system: "element:erp" });
    // The three steps on the ERP (its modules count for it); the first of them is shown.
    expect(bpmn.props?.highlighted).toEqual([
      "Task_Auftrag",
      "Task_Auftragsbestaetigung",
      "Task_Rechnung",
    ]);
    const details = screen.getByRole("region", { name: "Schritt-Details" });
    expect(within(details).getByRole("heading", { level: 2 }).textContent).toBe("Auftrag erfassen");
    // The journey pane selects the system's own card.
    const path = screen.getByRole("region", { name: "Systemweg" });
    await waitFor(() =>
      expect(
        path
          .querySelector('.react-flow__node[data-id="element:erp"]')
          ?.getAttribute("aria-pressed"),
      ).toBe("true"),
    );

    // Choosing a step ends the cell's highlight: only that step is highlighted again.
    act(() => bpmn.props?.onTaskSelect?.("Task_Auftrag"));
    await waitFor(() => expect(bpmn.props?.highlighted).toEqual(["Task_Auftrag"]));
  });

  test("?system= on a process without BPMN marks its steps in the list", async () => {
    const { queryClient, user } = await renderApp({
      url: "/r/main/process/p2p?system=element%3Aerp",
      workspace: await workspace(),
    });
    await journeyShown(queryClient);
    expect(markedSteps()).toEqual([
      "Bedarf ermitteln",
      "Bestellung anlegen",
      "Rechnung prüfen und buchen",
    ]);
    // The BPMN pane's highlight in the list: the 2px accent border of the selected step.
    for (const button of screen.getAllByRole("button", { current: true })) {
      expect(button.className).toContain("border-accent");
    }
    expect(screen.getByRole("button", { pressed: true, name: /Bedarf ermitteln/ })).toBeTruthy();
    // Choosing another step shows it alone.
    await user.click(screen.getByRole("button", { name: /Wareneingang buchen/ }));
    expect(markedSteps()).toEqual(["Wareneingang buchen"]);
  });

  test("?system=none marks the steps that run on no system", async () => {
    const { queryClient, router } = await renderApp({
      url: "/r/main/process/p2p?system=none",
      workspace: await workspace(),
    });
    await journeyShown(queryClient);
    expect(router.state.location.search).toEqual({ system: "none" });
    expect(markedSteps()).toEqual(["Bestellung freigeben (Unterschrift)"]);
  });

  test("names the finding in English", async () => {
    const { queryClient } = await renderApp({
      url: "/r/main/process/o2c",
      workspace: await workspace(),
      locale: "en",
    });
    await journeyShown(queryClient);
    const details = screen.getByRole("region", { name: "Step details" });
    expect(details.querySelector('[data-code="C4V-PR-003"]')?.textContent).toContain(
      "Manual handover",
    );
    expect(screen.getByText("1 manual handover")).toBeTruthy();
  });

  test("an unknown process is not found", async () => {
    await renderApp({ url: "/r/main/process/nope", workspace: await workspace() });
    expect(await screen.findByText("Dieses Element gibt es in diesem Stand nicht.")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Prozess-Journey");
  });
});

describe("„Präsentieren“ on the process page", () => {
  // jsdom has no Fullscreen API: the tests add it and take it away again.
  afterEach(() => {
    bpmn.handle = undefined;
    Reflect.deleteProperty(HTMLElement.prototype, "requestFullscreen");
    Reflect.deleteProperty(document, "exitFullscreen");
    Reflect.deleteProperty(document, "fullscreenEnabled");
    Reflect.deleteProperty(document, "fullscreenElement");
    vi.restoreAllMocks();
  });

  /** The browser grants full screen; returns what is shown full screen. */
  function fullscreen(): () => Element | null {
    let shown: Element | null = null;
    Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: true });
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => shown });
    HTMLElement.prototype.requestFullscreen = vi.fn(function (this: Element) {
      shown = this;
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });
    document.exitFullscreen = vi.fn(() => {
      shown = null;
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });
    return () => shown;
  }

  /** The Flow pane's diagram box: the presented element while presenting. */
  function flowBox(): HTMLElement {
    const box = screen.getByTestId("bpmn-view").parentElement;
    if (box === null) throw new Error("no Flow pane box");
    return box;
  }

  test("the button is in the Flow pane's actions only with a BPMN diagram", async () => {
    const { queryClient, router } = await renderApp({
      url: "/r/main/process/o2c",
      workspace: await workspace(),
    });
    await journeyShown(queryClient);
    const flow = screen.getByRole("region", { name: "Ablauf" });
    const names = within(flow).getByRole("button", { name: "Systemnamen anzeigen" });
    const present = within(flow).getByRole("button", { name: "Präsentieren" });
    expect(present.parentElement).toBe(names.parentElement);
    // The step list of a process without BPMN is not presented.
    await act(() =>
      router.navigate({ to: "/r/$ref/process/$id", params: { ref: "main", id: "p2p" } }),
    );
    await journeyShown(queryClient);
    expect(screen.getAllByRole("button", { current: true }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Präsentieren" })).toBeNull();
  });

  test("presenting shows the diagram alone under the bar; the button and Esc end it", async () => {
    const shown = fullscreen();
    bpmn.handle = {
      saveSVG: vi.fn(),
      zoomIn: vi.fn(),
      zoomOut: vi.fn(),
      fit: vi.fn(),
    };
    const { queryClient, user } = await renderApp({
      url: "/r/main/process/o2c",
      workspace: await workspace(),
    });
    await journeyShown(queryClient);
    const heading = screen.getByRole("heading", { level: 1 });
    const start = screen.getByRole("button", { name: "Präsentieren" });
    await user.click(start);

    const frame = document.querySelector<HTMLElement>("[data-presenting]");
    expect(shown()).toBe(frame);
    // The page (header, hand-offs, step details, journey pane) is hidden; the Flow pane's
    // diagram covers the screen. The journey pane is not presented.
    const content = frame?.querySelector("[data-presented-content]");
    expect(content?.classList.contains("invisible")).toBe(true);
    expect(content?.contains(heading)).toBe(true);
    expect(content?.contains(screen.getByRole("region", { name: "Schritt-Details" }))).toBe(true);
    const box = flowBox();
    expect(box.dataset.focusMode).toBe("true");
    for (const name of ["visible", "fixed", "inset-0"]) {
      expect(box.classList.contains(name)).toBe(true);
    }
    expect(box.style.height).toBe("");
    expect(document.querySelectorAll('[data-focus-mode="true"]')).toHaveLength(1);

    // Fitted to the screen below the bar, zoomed in up to the maximum, again on a resize; the
    // badges, findings and highlight stay; no own controls, no legend.
    // The room above the bar and below it (24px) and the bar's measured height.
    const group = screen.getByRole("group", { name: "Präsentationsleiste" });
    expect(bpmn.props?.fitTop).toBe(24 + group.offsetHeight);
    expect(bpmn.props?.fitMaxZoom).toBe(PRESENT_FIT_MAX_ZOOM);
    expect(bpmn.props?.refitOnResize).toBe(true);
    expect(bpmn.props?.minFitZoom).toBeUndefined();
    expect(bpmn.props?.controls).toBeUndefined();
    expect(bpmn.props?.legend).toBe(false);
    // A plain wheel zooms the presented diagram (the page under it cannot scroll).
    expect(bpmn.props?.wheel).toBe("zoom");
    // The journey pane stays in the hidden page, out of the Tab order and the reading (#427).
    expect(content?.querySelector("section[inert]")).not.toBeNull();
    expect(bpmn.props?.tasks?.Task_Auftrag?.findings?.[0]?.code).toBe("C4V-PR-003");
    expect(bpmn.props?.highlighted).toEqual(["Task_Auftrag"]);

    // The bar: „Prozesse · Vertrieb“, the process, the zoom through the view's handle, the
    // system names and the end, which has the focus.
    const bar = within(group);
    expect(bar.getByRole("heading", { name: "Order-to-Cash" })).toBeDefined();
    expect(bar.getByRole("link", { name: "Prozesse" }).parentElement?.textContent).toBe(
      "Prozesse · Vertrieb",
    );
    await user.click(bar.getByRole("button", { name: "Vergrößern" }));
    expect(bpmn.handle.zoomIn).toHaveBeenCalledOnce();
    await user.click(bar.getByRole("button", { name: "Verkleinern" }));
    expect(bpmn.handle.zoomOut).toHaveBeenCalledOnce();
    await user.click(bar.getByRole("button", { name: "Alles einpassen" }));
    expect(bpmn.handle.fit).toHaveBeenCalledOnce();
    const names = bar.getByRole("button", { name: "Systemnamen anzeigen" });
    await user.click(names);
    expect(bpmn.props?.showSystemNames).toBe(false);
    expect(names.getAttribute("aria-pressed")).toBe("false");
    expect(bar.queryByRole("button", { name: "Legende" })).toBeNull();
    // The status chip as in the header (#402): read-only for a viewer.
    const chip = group.querySelector("[data-review-status]");
    expect(chip?.getAttribute("data-review-status")).toBe("approved");
    expect(chip?.textContent).toBe("Status: Abgestimmt");
    expect(chip?.tagName).toBe("SPAN");

    // A task still highlights its step while presenting.
    act(() => bpmn.props?.onTaskSelect?.("Task_Kommissionieren"));
    await waitFor(() => expect(bpmn.props?.highlighted).toEqual(["Task_Kommissionieren"]));
    expect(box.dataset.focusMode).toBe("true");

    // „Präsentation beenden“: the page is back, the focus on „Präsentieren“.
    await user.click(bar.getByRole("button", { name: "Präsentation beenden" }));
    expect(shown()).toBeNull();
    expect(content?.classList.contains("invisible")).toBe(false);
    expect(flowBox().dataset.focusMode).toBeUndefined();
    expect(flowBox().style.height).not.toBe("");
    expect(bpmn.props?.controls).toBe(true);
    expect(bpmn.props?.minFitZoom).toBe(0.8);
    expect(bpmn.props?.refitOnResize).toBeUndefined();
    expect(bpmn.props?.wheel).toBeUndefined();
    expect(content?.querySelector("section[inert]")).toBeNull();
    expect(document.activeElement).toBe(start);

    // Esc ends it too.
    await user.click(start);
    expect(flowBox().dataset.focusMode).toBe("true");
    await act(async () => {
      fireEvent.keyDown(document, { key: "Escape" });
    });
    expect(flowBox().dataset.focusMode).toBeUndefined();
    expect(screen.queryByRole("group", { name: "Präsentationsleiste" })).toBeNull();
  });

  test("another process ends the presentation: no blank page for one without a diagram (#427)", async () => {
    // From a process without a diagram to one with, presented, and back (its journey known).
    const { queryClient, router, user } = await renderApp({
      url: "/r/main/process/p2p",
      workspace: await workspace(),
    });
    await journeyShown(queryClient);
    await act(() =>
      router.navigate({ to: "/r/$ref/process/$id", params: { ref: "main", id: "o2c" } }),
    );
    await journeyShown(queryClient);
    await user.click(screen.getByRole("button", { name: "Präsentieren" }));
    expect(document.querySelector("[data-presenting]")).not.toBeNull();
    await act(() =>
      router.navigate({ to: "/r/$ref/process/$id", params: { ref: "main", id: "p2p" } }),
    );
    await journeyShown(queryClient);
    expect(document.querySelector("[data-presenting]")).toBeNull();
    expect(
      document.querySelector("[data-presented-content]")?.classList.contains("invisible"),
    ).toBe(false);
  });
});

describe("the status chip in the presentation bar (#402)", () => {
  afterEach(() => {
    Reflect.deleteProperty(document, "fullscreenEnabled");
    vi.restoreAllMocks();
  });

  test("an Expert sets the status while presenting, by the header chip's rules", async () => {
    const { queryClient, user } = await renderApp({
      url: "/r/main/process/o2c",
      workspace: await workspace(),
      session: session({ role: "expert" }),
    });
    await journeyShown(queryClient);
    await user.click(screen.getByRole("button", { name: "Präsentieren" }));
    const bar = within(screen.getByRole("group", { name: "Präsentationsleiste" }));
    const chip = bar.getByRole("button", { name: "Status ändern, jetzt: Abgestimmt" });
    await user.click(chip);
    expect(await screen.findByRole("menuitemradio", { name: "In Abstimmung" })).toBeDefined();
    expect(screen.getByRole("menuitem", { name: "Status entfernen" })).toBeDefined();
  });

  test("setting it keeps the presented diagram, its bar and the status line while the new commit loads (#427)", async () => {
    const NEW = "4444444444444444444444444444444444444444";
    let committed = false;
    let asked = false;
    const base = await workspace();
    const { queryClient, user } = await renderApp({
      url: "/r/main/process/o2c",
      workspace: base,
      session: session({ role: "expert" }),
      routes: (request) => {
        if (request.method === "POST" && request.url.endsWith("/review-status")) {
          committed = true;
          return Promise.resolve(
            json(200, {
              ref: "main",
              commit: NEW,
              parent: EXAMPLE_COMMIT,
              old: "approved",
              new: "in_review",
            }),
          );
        }
        if (!committed || request.method !== "GET") return undefined;
        if (request.url.startsWith("/api/v1/refs/main/model"))
          return Promise.resolve(
            json(200, {
              commit: NEW,
              model: base.result.model,
              stepSequences: base.result.stepSequences,
              bpmnCoverage: base.result.bpmnCoverage,
            }),
          );
        // The new commit's drawing does not arrive.
        if (request.url.startsWith(`/api/v1/refs/${NEW}/files/`)) {
          asked = true;
          return new Promise(() => {});
        }
        return undefined;
      },
    });
    await journeyShown(queryClient);
    await user.click(screen.getByRole("button", { name: "Präsentieren" }));
    const pane = document.querySelector('[data-focus-mode="true"]');
    const bar = within(screen.getByRole("group", { name: "Präsentationsleiste" }));
    await user.click(bar.getByRole("button", { name: "Status ändern, jetzt: Abgestimmt" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "In Abstimmung" }));
    await waitFor(() =>
      expect(
        screen.queryAllByRole("status").some((line) => line.textContent?.includes("Rückgängig")),
      ).toBe(true),
    );
    // The page moved to the new commit and asks for its drawing.
    await waitFor(() => expect(asked).toBe(true));
    expect(document.querySelector('[data-focus-mode="true"]')).toBe(pane);
    expect(screen.getByRole("group", { name: "Präsentationsleiste" })).toBeDefined();
    expect(
      screen.queryAllByRole("status").some((line) => line.textContent?.includes("Rückgängig")),
    ).toBe(true);
  });
});

describe("the journey after a switch to another process or ref", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** The status "Ansicht wird berechnet …" on the page, or null. */
  function computing(): HTMLElement | null {
    return (
      screen
        .queryAllByRole("status")
        .find((status) => status.textContent?.startsWith("Ansicht wird berechnet …")) ?? null
    );
  }

  /** Derives every view as the worker does, but never answers those `held` names. */
  function holdJourney(held: (request: ViewRequest) => boolean): void {
    const worker = viewWorker();
    const real = worker.derive.bind(worker);
    vi.spyOn(worker, "derive").mockImplementation((source, request, options, signal) =>
      held(request)
        ? new Promise<ViewGraph>((_, reject) => {
            signal?.addEventListener("abort", () => reject(signal.reason));
          })
        : real(source, request, options, signal),
    );
  }

  function goTo(router: Awaited<ReturnType<typeof renderApp>>["router"], ref: string, id: string) {
    return act(() => router.navigate({ to: "/r/$ref/process/$id", params: { ref, id } }));
  }

  /** The heading of the step details shown. */
  function stepShown(): string | null {
    const details = screen.getByRole("region", { name: "Schritt-Details" });
    return within(details).getByRole("heading", { level: 2 }).textContent;
  }

  test("another process's journey says „Ansicht wird berechnet …“ while it is derived", async () => {
    holdJourney(
      (request) => request.type === "processJourney" && request.focus === "process:plan_to_produce",
    );
    const { queryClient, router } = await renderApp({
      url: "/r/main/process/p2p",
      workspace: await workspace(),
    });
    await journeyShown(queryClient);
    await goTo(router, "main", "plan_to_produce");
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Plan-to-Produce"),
    );
    // The previous process's graph stands in, but it is not this journey: the status shows.
    expect(computing()).not.toBeNull();
    expect(screen.queryByRole("region", { name: "Schritt-Details" })).toBeNull();
  });

  test("a journey opened again starts at its first step, not at the step chosen elsewhere", async () => {
    const { queryClient, router, user } = await renderApp({
      url: "/r/main/process/p2p",
      workspace: await workspace(),
    });
    await journeyShown(queryClient);
    const first = stepShown();
    await goTo(router, "main", "plan_to_produce");
    await journeyShown(queryClient);
    // Step 4 there; p2p's step 4 is another step than its first.
    await user.click(screen.getByRole("button", { name: /Auftrag im ERP abschließen/ }));
    expect(stepShown()).toBe("Auftrag im ERP abschließen");
    expect(first).not.toBe("Bestellung an Lieferanten senden");
    // Back to p2p, whose graph is cached: its first step again.
    await goTo(router, "main", "p2p");
    await journeyShown(queryClient);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Procure-to-Pay");
    expect(stepShown()).toBe(first);
  });

  test("another ref's journey is not shown with this ref's graph while it is derived", async () => {
    holdJourney((request) => request.type === "processJourney" && request.ref !== "main");
    const { queryClient, router } = await renderApp({
      url: "/r/main/process/p2p",
      workspace: await workspace(),
    });
    await journeyShown(queryClient);
    // The scenario's model is loaded (its process list), its journey not yet derived.
    await act(() =>
      router.navigate({ to: "/r/$ref/process", params: { ref: "scenario/erp-2027" } }),
    );
    await queriesSettled(queryClient);
    await goTo(router, "main", "p2p");
    await journeyShown(queryClient);
    await goTo(router, "scenario/erp-2027", "p2p");
    await waitFor(() => expect(computing()).not.toBeNull());
    expect(screen.queryByRole("region", { name: "Schritt-Details" })).toBeNull();
  });
});

test("an Expert creates a first process from its empty department on the Processes page", async () => {
  const data = await workspace();
  const departments = Object.values(data.result.model.elements).filter(
    (e) => e.kind === "department",
  );
  const processes = Object.values(data.result.model.elements).filter((e) => e.kind === "process");
  const empty = departments.find(
    (department) => !processes.some((process) => process.department === department.key),
  );
  if (empty === undefined) throw new Error("no empty department fixture");
  const { user } = await renderApp({
    url: "/r/main/process",
    session: session({ role: "expert" }),
    workspace: data,
  });
  await user.click(screen.getByRole("button", { name: "Expert" }));
  const department = await screen.findByRole("region", { name: empty.name });
  const opener = within(department).getByRole("button", { name: "Neuer Prozess" });
  await user.click(opener);
  const dialog = screen.getByRole("dialog");
  expect(dialog.textContent).toContain(empty.name);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(opener));
});

test("viewers have no process creation entry", async () => {
  await renderApp({
    url: "/r/main/process",
    session: session({ role: "viewer" }),
    workspace: await workspace(),
  });
  expect(await screen.findByRole("region", { name: "Vertrieb" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Neuer Prozess" })).toBeNull();
});

test("process creation follows a KeyUser's actual department scope", async () => {
  const who = session({ role: "keyuser", departments: ["org:einkauf"] });
  localStorage.setItem(`c4v.audience.${who.user.id}`, "keyuser");
  const { user } = await renderApp({
    url: "/r/main/process",
    session: who,
    workspace: await workspace(),
  });
  const own = await screen.findByRole("region", { name: "Einkauf" });
  const other = screen.getByRole("region", { name: "Vertrieb" });
  expect(within(other).queryByRole("button", { name: "Neuer Prozess" })).toBeNull();
  await user.click(within(own).getByRole("button", { name: "Neuer Prozess" }));
  expect(screen.getByRole("dialog").textContent).toContain("Einkauf");
});
