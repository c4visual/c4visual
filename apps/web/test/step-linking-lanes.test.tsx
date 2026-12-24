// Lane performers, step roles and the Expert extras of the process editor's linking panel
// (web-step-linking-lanes-expert), with the bpmn-js surfaces stubbed as in step-linking.test.tsx:
// a selected lane sets who works there (`setLanePerformer`) and says how many tasks that
// applies to; a task shows the role it inherits and takes one of its own ("Andere Rolle");
// Experts get "Über", the BPMN ids and the source line with "Im Editor öffnen"; the unlinked-task
// navigation walks the drawing as it is, so a task drawn in this session is not forgotten. A test
// waits for the work, not a deadline: the modeler's mount (`modelerMounted`), the drawing's
// read after its debounce (`drawingSettled`) and the working copy's answers (`workingCopySettled`);
// a menu, a closed menu and the panel's text are awaited on every change of the document
// (`shown`), not with `waitFor`'s or `findByRole`'s one second. A test does less work on a
// busy CI runner: the page asks for the journey's data without its layout, a working-copy
// update compiles on the next turn instead of after the worker's debounce, and the editor is warmed
// up once at module level (`warmUpProcessEditor`), so the first editor test does not import and
// compile it cold.

import { type BpmnDocument, parseBpmn, processCoverage } from "@c4visual/bpmn";
import type { AppliedOperations } from "@c4visual/engine";
import { applyOperations, compile } from "@c4visual/engine";
import { elementsOfKind, type Process } from "@c4visual/model";
import { act, screen, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { drawingOf } from "../src/features/process-edit/drawing";
import { laneTasks, mappedLane } from "../src/features/process-edit/lane-roles";
import {
  linkOptions,
  PERFORMER_KINDS,
  STEP_VIA_KINDS,
} from "../src/features/process-edit/link-options";
import { findElement } from "../src/features/views/names";
import { drawingSettled } from "./drawing-probe";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { renderApp, session } from "./helpers";
import { modeler, modelerMounted, modelerSurface, resetModeler } from "./modeler-stub";
import { warmUpProcessEditor } from "./process-edit-warm-up";
import { holds, shown } from "./settle";
import { workingCopySettled } from "./working-copy-probe";

const engine = vi.hoisted(() => ({ applied: [] as AppliedOperations[] }));

vi.mock("@c4visual/diagram-ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@c4visual/diagram-ui")>()),
  BpmnModelerView: (await import("./modeler-stub")).StubModeler,
}));

// The in-process working copy compiles an update on the next turn, not after the worker's
// `UPDATE_DEBOUNCE_MS` (as in process-edit-save.test). Updates that arrive in one turn are still
// folded into one compile.
vi.mock("../src/features/working-copy/worker/handler", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../src/features/working-copy/worker/handler")>();
  return {
    ...actual,
    createWorkingCopyHandler: (
      post: Parameters<typeof actual.createWorkingCopyHandler>[0],
      options: Parameters<typeof actual.createWorkingCopyHandler>[1] = {},
    ) => actual.createWorkingCopyHandler(post, { debounceMs: 0, ...options }),
  };
});

// Counts what the page sends to its working copy, so a test waits for its answers.
vi.mock("../src/features/working-copy/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/features/working-copy/client")>();
  const { trackWorkingCopy } = await import("./working-copy-probe");
  return {
    ...actual,
    createWorkingCopyClient: (...args: Parameters<typeof actual.createWorkingCopyClient>) =>
      trackWorkingCopy(actual.createWorkingCopyClient(...args)),
  };
});

// Records whether the page has read the modeler's newest change (the drawing's debounce).
vi.mock("../src/features/process-edit/drawing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/features/process-edit/drawing")>();
  const { trackDrawing } = await import("./drawing-probe");
  return { ...actual, useDrawing: trackDrawing(actual.useDrawing) };
});

vi.mock("@c4visual/engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@c4visual/engine")>();
  return {
    ...actual,
    applyOperations: async (...args: Parameters<typeof actual.applyOperations>) => {
      const result = await actual.applyOperations(...args);
      if (result.ok) engine.applied.push(result);
      return result;
    },
  };
});

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const BPMN_FILE = "departments/vertrieb/processes/order-to-cash.bpmn";
const ORIGINAL = EXAMPLE_FILES.get(VERTRIEB) ?? "";
const BPMN = EXAMPLE_FILES.get(BPMN_FILE) ?? "";
const KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });
const EXPERT = session({ role: "expert" });

// The first `applyOperations` loads and runs the engine cold: once here, not in a test's time.
await applyOperations(EXAMPLE_FILES, [
  { op: "linkStep", process: "process:o2c", step: "Task_Auftrag", manual: true },
]);

// The page, its lazy modeler and the working copy's compile of the example run once while the
// file loads, not inside the first editor test's timeout.
await warmUpProcessEditor({
  url: "/r/main/process/o2c/edit?task=Task_Auftrag",
  session: KEYUSER,
  workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
});

/** The example without its drawing (no diagram interchange), as some Bizagi exports. */
const UNDRAWN_FILES = new Map(EXAMPLE_FILES).set(
  BPMN_FILE,
  BPMN.replace(/<bpmndi:BPMNDiagram[\s\S]*<\/bpmndi:BPMNDiagram>/, ""),
);
const undrawn = await compile(UNDRAWN_FILES);

/** The same without the names of its pool and of the lane "Versand". */
const UNNAMED_FILES = new Map(UNDRAWN_FILES).set(
  BPMN_FILE,
  (UNDRAWN_FILES.get(BPMN_FILE) ?? "")
    .replace('id="Participant_O2C" name="Order-to-Cash"', 'id="Participant_O2C"')
    .replace('id="Lane_Versand" name="Versand"', 'id="Lane_Versand"'),
);
const unnamed = await compile(UNNAMED_FILES);

/** The example's O2C drawing with one more task, drawn after "Rechnung stellen" in its lane. */
const DRAWN = BPMN.replace(
  "<bpmn:flowNodeRef>Task_Rechnung</bpmn:flowNodeRef>",
  "<bpmn:flowNodeRef>Task_Rechnung</bpmn:flowNodeRef><bpmn:flowNodeRef>Task_Mahnung</bpmn:flowNodeRef>",
).replace("</bpmn:process>", '<bpmn:userTask id="Task_Mahnung" name="Mahnen" /></bpmn:process>');

async function bpmnDocument(xml: string): Promise<BpmnDocument> {
  const parsed = await parseBpmn(xml);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.document;
}

async function o2c(): Promise<Process> {
  const element = findElement((await compiledExample()).model, "process:o2c");
  if (element?.kind !== "process") throw new Error("no o2c");
  return element;
}

/** The one element `selector` matches; throws for none or several. */
function selected(selector: string): HTMLElement {
  const found = document.querySelectorAll<HTMLElement>(selector);
  if (found.length !== 1) throw new Error(`${found.length} elements match ${selector}`);
  return found[0] as HTMLElement;
}

const PANEL = 'aside[aria-label="Verknüpfung"], aside[aria-label="Link"]';

/** The linking panel, in either language: a selector, not a role query over the page. */
function panel(): HTMLElement {
  return selected(PANEL);
}

function saveBar(): HTMLElement {
  return selected('section[aria-label="Ungespeicherte Änderungen"]');
}

/** Waits until the linking panel's text contains `text`, checked on every change of the document. */
function panelSays(text: string): Promise<true> {
  return shown(() => (document.querySelector(PANEL)?.textContent?.includes(text) ? true : null));
}

/** Waits until the linking panel shows the button named `name` (a role query over the panel only). */
function panelButton(name: string | RegExp): Promise<HTMLElement> {
  return shown(() => {
    const found = document.querySelector<HTMLElement>(PANEL);
    return found === null ? null : within(found).queryByRole("button", { name });
  });
}

/** Waits until no menu is open. */
function menuClosed(): Promise<true> {
  return shown(() =>
    document.querySelector('[data-slot="dropdown-menu-content"]') === null ? true : null,
  );
}

function workingCopyText(): string | undefined {
  return engine.applied.at(-1)?.files.get(VERTRIEB);
}

/**
 * The editor at `task`, once the modeler is mounted (it reported its import) and the working copy
 * has compiled the loaded files: a change then waits for its own answer only.
 */
async function openEditor(options: { task?: string } & Parameters<typeof renderApp>[0] = {}) {
  resetModeler();
  engine.applied = [];
  const { task, ...rest } = options;
  const app = await renderApp({
    url: `/r/main/process/o2c/edit${task === undefined ? "" : `?task=${task}`}`,
    session: KEYUSER,
    workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    ...rest,
  });
  await modelerMounted();
  await workingCopySettled();
  return app;
}

type User = Awaited<ReturnType<typeof renderApp>>["user"];

/**
 * Opens a menu from its button with the keyboard, once the menu closed before it is gone, and
 * returns it once it is there (a selector, not `findByRole("menu")` over the page).
 */
async function openMenu(user: User, button: HTMLElement) {
  await menuClosed();
  button.focus();
  await user.keyboard("{Enter}");
  return shown(() => document.querySelector<HTMLElement>('[data-slot="dropdown-menu-content"]'));
}

/**
 * Moves through the open menu until `name` has focus, then Enter: with type-ahead, or from the
 * first item (Home) for `first`, the item before the headings.
 */
async function pick(user: User, name: string, first = false) {
  await user.keyboard(first ? "{Home}" : name.slice(0, 1));
  for (let i = 0; i < 60 && document.activeElement?.textContent !== name; i += 1) {
    await user.keyboard("{ArrowDown}");
  }
  expect(document.activeElement?.textContent).toBe(name);
  await user.keyboard("{Enter}");
  await menuClosed();
}

describe("what the role and interface pickers offer", () => {
  test("roles, actors and departments; interfaces for via", async () => {
    const { model } = await compiledExample();
    const options = linkOptions(model, "de");
    expect(
      new Set(options.performers.map((option) => findElement(model, option.key)?.kind)),
    ).toEqual(new Set(PERFORMER_KINDS));
    expect(options.performers).toHaveLength(elementsOfKind(model, ...PERFORMER_KINDS).length);
    // Grouped in that order.
    const groups = options.performers.map((option) => option.group);
    expect(groups.lastIndexOf("role")).toBeLessThan(groups.indexOf("actor"));
    expect(groups.lastIndexOf("actor")).toBeLessThan(groups.indexOf("department"));
    expect(options.performers.find((option) => option.key === "role:vertrieb.innendienst")).toEqual(
      {
        key: "role:vertrieb.innendienst",
        label: "Vertriebsinnendienst",
        path: "vertrieb.innendienst",
        group: "role",
      },
    );
    expect(options.interfaces.map((option) => option.key).sort()).toEqual(
      elementsOfKind(model, ...STEP_VIA_KINDS)
        .map((element) => element.key)
        .sort(),
    );
  });
});

describe("lanes", () => {
  test("the lane chain, the mapped lane and the tasks a lane's performer applies to", async () => {
    const process = await o2c();
    const drawing = drawingOf(await bpmnDocument(BPMN), undefined);
    expect([...drawing.lanes.values()]).toEqual(
      expect.arrayContaining([
        { id: "Participant_O2C", name: "Order-to-Cash", pool: true },
        { id: "Lane_Versand", name: "Versand", pool: false },
      ]),
    );
    expect(drawing.laneChain("Task_Versand")).toEqual(["Lane_Versand", "Participant_O2C"]);
    expect(mappedLane(process, drawing.laneChain("Task_Versand"))?.performer).toBe(
      "role:logistik.versand",
    );
    expect(laneTasks(drawing, process, "Lane_Versand")).toEqual([
      "Task_Kommissionieren",
      "Task_Versand",
    ]);
    expect(laneTasks(drawing, process, "Lane_Innendienst")).toHaveLength(4);
    // The pool reaches only tasks no mapped lane covers: none here.
    expect(laneTasks(drawing, process, "Participant_O2C")).toEqual([]);
    const unmappedLanes = { ...process, lanes: [] };
    expect(laneTasks(drawing, unmappedLanes, "Participant_O2C")).toHaveLength(6);
    // A task with a role of its own is left out.
    const ownRole = {
      ...process,
      steps: process.steps.map((step) =>
        step.id === "Task_Versand"
          ? { ...step, performer: "role:vertrieb.innendienst" as const }
          : step,
      ),
    };
    expect(laneTasks(drawing, ownRole, "Lane_Versand")).toEqual(["Task_Kommissionieren"]);
  });

  test("Wer arbeitet hier? sets the lane's performer in the working copy", async () => {
    const { user } = await openEditor();
    act(() => modeler().onSelect?.("Lane_Versand"));
    await panelSays("Gilt für 2 Aufgaben");
    expect(panel().textContent).toContain("Lane");
    expect(panel().textContent).toContain("Versand");
    expect(panel().textContent).toContain("Gilt für 2 Aufgaben ohne eigene Rolle.");
    const picker = within(panel()).getByRole("button", {
      name: "Wer arbeitet hier? Versandmitarbeiter/in",
    });

    const menu = await openMenu(user, picker);
    expect(menu.textContent).toContain("Rollen");
    expect(menu.textContent).toContain("Externe Akteure");
    expect(menu.textContent).toContain("Abteilungen");
    await pick(user, "Außendienst");
    expect(
      within(panel()).getByRole("button", { name: "Wer arbeitet hier? Außendienst" }),
    ).toBeDefined();
    // The apply and its compile, in jsdom on the main thread.
    await workingCopySettled();
    expect(workingCopyText()).toBe(
      ORIGINAL.replace(
        "lane Lane_Versand { role logistik.versand }",
        "lane Lane_Versand { role aussendienst }",
      ),
    );
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");

    // A task of that lane inherits it.
    act(() => modeler().onSelect?.("Task_Versand"));
    await panelSays("Außendienst · von der Lane");

    // "Keine Rolle" removes the lane statement.
    act(() => modeler().onSelect?.("Lane_Versand"));
    const again = await panelButton(/^Wer arbeitet hier\?/);
    await openMenu(user, again);
    await pick(user, "Keine Rolle", true);
    await workingCopySettled();
    expect(workingCopyText()).toBe(
      ORIGINAL.replace("    lane Lane_Versand { role logistik.versand }\n", ""),
    );
    expect(
      within(panel()).getByRole("button", { name: "Wer arbeitet hier? Rolle wählen" }),
    ).toBeDefined();
  });
});

describe("a .bpmn without a drawing", () => {
  test("lists its pools and lanes; a lane's performer is set without writing the .bpmn", async () => {
    resetModeler();
    engine.applied = [];
    const { user } = await renderApp({
      url: "/r/main/process/o2c/edit",
      session: KEYUSER,
      workspace: { result: undrawn, files: UNDRAWN_FILES, commit: EXAMPLE_COMMIT },
    });
    const list = await screen.findByRole("list", { name: "Lanes und Pools" });
    await workingCopySettled();
    expect(modelerSurface.modeler).toBeUndefined();
    // The tasks keep their own list, the lanes and pools follow in the same rows.
    expect(
      within(screen.getByRole("list", { name: "Aufgaben" })).getAllByRole("button"),
    ).toHaveLength(6);
    expect(
      within(list)
        .getAllByRole("button")
        .map((row) => row.textContent),
    ).toEqual(["Order-to-CashPool", "VertriebsinnendienstLane", "VersandLane"]);

    await user.click(within(list).getByRole("button", { name: /^Versand/ }));
    expect(within(list).getByRole("button", { name: /^Versand/ })).toHaveProperty(
      "ariaPressed",
      "true",
    );
    await panelSays("Gilt für 2 Aufgaben");
    expect(panel().textContent).toContain("Lane");
    const picker = within(panel()).getByRole("button", {
      name: "Wer arbeitet hier? Versandmitarbeiter/in",
    });
    await openMenu(user, picker);
    await pick(user, "Außendienst");
    await workingCopySettled();

    // `setLanePerformer` rewrites the lane statement; only the .c4v changes: the .bpmn without a drawing is never written (ADR-0025).
    expect([...(engine.applied.at(-1)?.files.keys() ?? [])]).toEqual([VERTRIEB]);
    expect(workingCopyText()).toBe(
      ORIGINAL.replace(
        "lane Lane_Versand { role logistik.versand }",
        "lane Lane_Versand { role aussendienst }",
      ),
    );
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");

    // The pool opens the lane panel as POOL.
    await user.click(within(list).getByRole("button", { name: /^Order-to-Cash/ }));
    await panelSays("Pool");
    expect(panel().textContent).toContain("Order-to-Cash");
  });

  test.each([
    [
      "keyuser",
      KEYUSER,
      ["Unbenannter PoolPool", "VertriebsinnendienstLane", "Unbenannte LaneLane"],
    ],
    [
      "expert",
      EXPERT,
      ["Participant_O2CPool", "VertriebsinnendienstLane_InnendienstLane", "Lane_VersandLane"],
    ],
  ])(
    "an unnamed pool or lane is named by its kind, its BPMN id only for Experts (%s)",
    async (role, user, rows) => {
      resetModeler();
      const app = await renderApp({
        url: "/r/main/process/o2c/edit",
        session: user,
        workspace: { result: unnamed, files: UNNAMED_FILES, commit: EXAMPLE_COMMIT },
      });
      const list = await screen.findByRole("list", { name: "Lanes und Pools" });
      await workingCopySettled();
      expect(
        within(list)
          .getAllByRole("button")
          .map((row) => row.textContent),
      ).toEqual(rows);

      // The task's lane line and the lane panel's heading.
      const tasks = screen.getByRole("list", { name: "Aufgaben" });
      await app.user.click(within(tasks).getByRole("button", { name: /^Kommissionieren/ }));
      await panelSays("Kommissionieren");
      const keyUser = role === "keyuser";
      expect(panel().textContent).toContain(keyUser ? "Unbenannte Lane" : "Lane_Versand");
      if (keyUser) expect(panel().textContent).not.toContain("Lane_Versand");
      await app.user.click(within(list).getAllByRole("button")[2] as HTMLElement);
      await panelSays("Gilt für");
      const heading = panel().querySelector("p.font-semibold");
      expect(heading?.textContent).toBe(keyUser ? "Unbenannte Lane" : "Lane_Versand");
    },
  );
});

describe("a step's own role", () => {
  test("Andere Rolle gives the step a role; Rolle der Lane takes it back", async () => {
    const { user } = await openEditor({ task: "Task_Auftrag" });
    await panelSays("Vertriebsinnendienst · von der Lane");

    const menu = await openMenu(
      user,
      within(panel()).getByRole("button", { name: "Andere Rolle" }),
    );
    expect(within(menu).getByRole("option", { name: "Rolle der Lane" })).toHaveProperty(
      "ariaSelected",
      "true",
    );
    await pick(user, "Außendienst");
    await workingCopySettled();
    expect(workingCopyText()).toBe(
      ORIGINAL.replace(
        "      writes kundenauftrag\n    }\n    step Task_Auftragsbestaetigung",
        "      writes kundenauftrag\n      role aussendienst\n    }\n    step Task_Auftragsbestaetigung",
      ),
    );
    expect(panel().textContent).toContain("Außendienst");
    expect(panel().textContent).not.toContain("· von der Lane");

    await openMenu(user, within(panel()).getByRole("button", { name: "Andere Rolle" }));
    await pick(user, "Rolle der Lane", true);
    await workingCopySettled();
    expect(workingCopyText()).toBe(ORIGINAL);
    expect(panel().textContent).toContain("Vertriebsinnendienst · von der Lane");
  });

  test("Key-Users see neither Über nor the source", async () => {
    await openEditor({ task: "Task_Auftrag" });
    await panelButton("Andere Rolle");
    expect(within(panel()).queryByRole("group", { name: "Über" })).toBeNull();
    expect(panel().textContent).not.toContain("Quelle");
  });
});

describe("Expert mode", () => {
  test("Über, the BPMN ids and the source line with Im Editor öffnen", async () => {
    const { user } = await openEditor({ task: "Task_Auftrag", session: EXPERT });
    const via = await shown(() => within(panel()).queryByRole("group", { name: "Über" }));
    expect(via.textContent).toContain("keine Schnittstelle");
    await panelSays("Lane_Innendienst");
    expect(panel().textContent).toContain("Task_Auftrag");
    expect(panel().textContent).toContain("vertrieb.innendienst");

    // Source: the step's declaration in the loaded commit, 1-based, to the editor, which selects
    // it up to its closing brace, not only its name.
    const lines = ORIGINAL.split("\n");
    const line = lines.findIndex((text) => text.includes("step Task_Auftrag {")) + 1;
    const endLine = lines.findIndex((text, index) => index >= line && text === "    }") + 1;
    const link = within(panel()).getByRole("link", { name: `${VERTRIEB}:${line}` });
    const href = new URL(link.getAttribute("href") ?? "", "http://localhost");
    expect(href.pathname).toBe("/r/main/editor");
    expect(Object.fromEntries(href.searchParams)).toEqual({
      file: VERTRIEB,
      line: String(line),
      column: "5",
      endLine: String(endLine),
      endColumn: "6",
    });
    expect(
      within(panel()).getByRole("link", { name: "Im Editor öffnen" }).getAttribute("href"),
    ).toBe(link.getAttribute("href"));

    await openMenu(user, within(via).getByRole("button", { name: "Schnittstelle hinzufügen" }));
    await pick(user, "Kundenkontaktdatencrm_erp_kunde");
    // The apply plans once the drawing is read: wait for its result, then for the compile that
    // follows, not for a working copy that has not been sent the change yet.
    await holds(() => workingCopyText()?.includes("via crm_erp_kunde") === true);
    await workingCopySettled();
    expect(workingCopyText()).toBe(
      ORIGINAL.replace(
        "      writes kundenauftrag\n    }\n    step Task_Auftragsbestaetigung",
        "      writes kundenauftrag\n      via crm_erp_kunde\n    }\n    step Task_Auftragsbestaetigung",
      ),
    );
    const group = await shown(() => within(panel()).queryByRole("group", { name: "Über" }));
    expect(
      await shown(() =>
        within(group).queryByRole("button", { name: "Entfernen: Kundenkontaktdaten" }),
      ),
    ).toBeDefined();

    // A lane: its id and its source.
    act(() => modeler().onSelect?.("Lane_Versand"));
    await panelSays("Gilt für 2 Aufgaben");
    const laneLine =
      ORIGINAL.split("\n").findIndex((text) => text.includes("lane Lane_Versand")) + 1;
    expect(within(panel()).getByRole("link", { name: `${VERTRIEB}:${laneLine}` })).toBeDefined();
    expect(panel().textContent).toContain("Lane_Versand");
  });
});

describe("Nicht verknüpft: n", () => {
  test("the coverage of the drawing as it is", async () => {
    const process = await o2c();
    const coverage = processCoverage(
      process,
      drawingOf(await bpmnDocument(DRAWN), undefined).document,
    );
    expect(coverage.total).toBe(7);
    expect(coverage.unmapped).toEqual(["Task_Mahnung"]);
  });

  test("a task drawn in this session counts and ‹ › reach it", async () => {
    await openEditor();
    const diagram = selected('section[aria-label="Diagramm"]');
    expect(within(diagram).getByText("6 von 6 Aufgaben verknüpft")).toBeDefined();

    modelerSurface.drawn = DRAWN;
    act(() => modeler().onChange?.({ dirty: true, flowNodeIds: ["Task_Mahnung"], laneIds: [] }));
    // Read after its debounce, then compiled by the working copy.
    await drawingSettled();
    await workingCopySettled();
    await shown(() => within(diagram).queryByText("1 nicht verknüpft"));
    within(diagram).getByRole("button", { name: "Nächste nicht verknüpfte Aufgabe" }).click();
    await holds(() => modeler().selection === "Task_Mahnung");
    expect(modelerSurface.scrolled.at(-1)).toBe("Task_Mahnung");
    await panelSays("Mahnen");
    expect(within(panel()).getByText("neu")).toBeDefined();
  });
});

describe("English", () => {
  test("the lane panel and the role field in English", async () => {
    await openEditor({ task: "Task_Auftrag", locale: "en" });
    await panelButton("Other role");
    act(() => modeler().onSelect?.("Lane_Versand"));
    await panelSays("Who works here?");
    expect(panel().textContent).toContain("Applies to 2 tasks without a role of their own.");
  });
});
