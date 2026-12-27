// Live findings in the process editor (web-process-editor-live-findings), with the bpmn-js surfaces
// stubbed as in step-linking.test.tsx (`test/modeler-stub.tsx`); the modeler's `saveXML` answers
// the drawing a test sets (`modelerSurface.drawn`), as bpmn-js would after an edit. The edited
// `.c4v` and `.bpmn` go to the working-copy worker (in jsdom its handler on the main thread), and
// the badges, the coverage chip and the save bar's live check follow its compile: removing a system
// changes the findings, a link whose element the drawing deleted (a loaded task, a task drawn and
// linked in this session, also when undone to the drawing as loaded, a lane) is a link that will be
// removed (Undo brings it back), a new error is marked as blocking the save, never after a stale
// OK, and a reopened editor never shows an earlier session's cached badges. The worker's
// compiler adds a synthetic error for a drawing marked `BLOCKED`: no edit in this editor makes a
// new error of its own that is not a link the save removes. A test waits for the work, not a deadline: the
// drawing's read after its debounce (`drawingSettled`), the working copy's compile
// (`workingCopySettled`) and the views of that compile (`viewsSettled`, the badges); an open menu
// is awaited on every change of the document (`shown`) and the panels are found by selector, not
// by a role query over the page.
//
// A test does less work on a busy CI runner, as process-edit-save.test does: the page asks
// for the journey's data without its layout; a working-copy update compiles on the next turn
// instead of after the worker's debounce; and the editor is warmed up once at module level
// (`warmUpProcessEditor`), so the first test does not import and compile it cold.

import { parseBpmn } from "@c4visual/bpmn";
import { applyOperations, compile } from "@c4visual/engine";
import type { Diagnostic, FileSet, Process, ProcessStep } from "@c4visual/model";
import type { QueryClient } from "@tanstack/react-query";
import { act, waitFor, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { drawingOf } from "../src/features/process-edit/drawing";
import {
  liveFindings,
  NO_ORPHANS,
  orphanedLinks,
} from "../src/features/process-edit/live-findings";
import { findElement } from "../src/features/views/names";
import { discardConfirmed } from "./discard";
import { drawingSettled } from "./drawing-probe";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { apiCalls, renderApp, session } from "./helpers";
import { modeler, modelerMounted, modelerSurface, resetModeler } from "./modeler-stub";
import { warmUpProcessEditor } from "./process-edit-warm-up";
import { shown, viewsSettled } from "./settle";
import { workingCopySettled } from "./working-copy-probe";

const marker = vi.hoisted(() => ({
  /** A drawing with this comment compiles with `error` added (the worker's compiler, below). */
  BLOCKED: "<!-- c4v-test: a new error -->",
  file: "departments/vertrieb/processes/order-to-cash.bpmn",
  error: {
    code: "C4V-ORG-002",
    severity: "error",
    params: { companies: 2 },
  } as Diagnostic,
}));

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

// The working-copy worker's compiler (in jsdom its handler on the main thread), with the marked
// drawing's new error.
vi.mock("@c4visual/engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@c4visual/engine")>();
  type Result = Awaited<ReturnType<ReturnType<typeof actual.createCompiler>["load"]>>;
  return {
    ...actual,
    createCompiler: (...args: Parameters<typeof actual.createCompiler>) => {
      const compiler = actual.createCompiler(...args);
      const marked = (result: Result): Result =>
        compiler.files().get(marker.file)?.includes(marker.BLOCKED) === true
          ? { ...result, diagnostics: [...result.diagnostics, marker.error] }
          : result;
      return {
        session: compiler.session,
        files: () => compiler.files(),
        load: async (files: Parameters<typeof compiler.load>[0]) =>
          marked(await compiler.load(files)),
        update: async (change: Parameters<typeof compiler.update>[0]) =>
          marked(await compiler.update(change)),
      };
    },
  };
});

const BPMN_FILE = marker.file;
const KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });
const LOADED_XML = EXAMPLE_FILES.get(BPMN_FILE) ?? "";

/** The drawing after deleting Task_Auftragsbestaetigung in bpmn-js: its flows and shapes go too. */
const WITHOUT_TASK = LOADED_XML.replace(
  /\s*<bpmn:flowNodeRef>Task_Auftragsbestaetigung<\/bpmn:flowNodeRef>/,
  "",
)
  .replace(/\s*<bpmn:sendTask id="Task_Auftragsbestaetigung"[\s\S]*?<\/bpmn:sendTask>/, "")
  .replace(/\s*<bpmn:sequenceFlow id="Flow_[34]"[^>]*\/>/g, "")
  .replace(/\s*<bpmn:outgoing>Flow_3<\/bpmn:outgoing>/, "")
  .replace(/\s*<bpmn:incoming>Flow_4<\/bpmn:incoming>/, "")
  .replace(/\s*<bpmndi:BPMNShape id="Task_Auftragsbestaetigung_di"[\s\S]*?<\/bpmndi:BPMNShape>/, "")
  .replace(/\s*<bpmndi:BPMNEdge id="Flow_[34]_di"[\s\S]*?<\/bpmndi:BPMNEdge>/g, "");

/** A task drawn in this session, in the lane Versand. */
const WITH_NEW_TASK = LOADED_XML.replace(
  "<bpmn:flowNodeRef>Task_Versand</bpmn:flowNodeRef>",
  "<bpmn:flowNodeRef>Task_Versand</bpmn:flowNodeRef>\n        <bpmn:flowNodeRef>Task_Neu</bpmn:flowNodeRef>",
).replace(
  '<bpmn:startEvent id="StartEvent_Anfrage"',
  '<bpmn:task id="Task_Neu" name="Neue Aufgabe" />\n    <bpmn:startEvent id="StartEvent_Anfrage"',
);

/** A changed drawing that compiles with a new error (`marker`). */
const BLOCKED = `${LOADED_XML}${marker.BLOCKED}\n`;

/** The drawing after deleting the lane Versand: `lane Lane_Versand` no longer has its lane. */
const WITHOUT_LANE = LOADED_XML.replace(
  /\s*<bpmn:lane id="Lane_Versand"[\s\S]*?<\/bpmn:lane>/,
  "",
).replace(/\s*<bpmndi:BPMNShape id="Lane_Versand_di"[\s\S]*?<\/bpmndi:BPMNShape>/, "");

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const LOGISTIK = "departments/logistik/logistik.c4v";

/** `files` with `calls <process>` on Task_Auftrag. */
function calling(files: FileSet, process: string): FileSet {
  return new Map(files).set(
    VERTRIEB,
    (files.get(VERTRIEB) ?? "").replace(
      "      writes kundenauftrag\n",
      `      writes kundenauftrag\n      calls ${process}\n`,
    ),
  );
}

/** The example with a step of Logistik's process that Order-to-Cash describes. */
const BACK_FILES: FileSet = new Map(EXAMPLE_FILES).set(
  LOGISTIK,
  (EXAMPLE_FILES.get(LOGISTIK) ?? "").replace(
    /(process ware_annehmen [\s\S]*?\n)( {4}step )/,
    '$1    step rueckfrage "Rückfrage" {\n      manual\n      calls o2c\n    }\n$2',
  ),
);
/** Task_Auftrag and Logistik's process call each other. */
const LOOP_FILES = calling(BACK_FILES, "ware_annehmen");
/** Task_Auftrag calls the archived process. */
const ARCHIVED_FILES = calling(EXAMPLE_FILES, "auftrag_fax");
const { model: EMPTY_MODEL } = await compile(new Map());

// The first `applyOperations` loads and runs the engine cold: once here, not in a test's time.
await applyOperations(EXAMPLE_FILES, [
  { op: "linkStep", process: "process:o2c", step: "Task_Auftrag", manual: false },
]);

async function example() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

// The page, its lazy modeler and the working copy's compile of the example run once while the
// file loads, not inside the first test's timeout.
await warmUpProcessEditor({
  url: "/r/main/process/o2c/edit?task=Task_Auftrag",
  session: KEYUSER,
  workspace: await example(),
});

/** The one element `selector` matches; throws for none or several. */
function selected(selector: string): HTMLElement {
  const found = document.querySelectorAll<HTMLElement>(selector);
  if (found.length !== 1) throw new Error(`${found.length} elements match ${selector}`);
  return found[0] as HTMLElement;
}

/** The save bar, by its label in either language: a selector, not a role query over the page. */
function saveBar(): HTMLElement {
  return selected(
    'section[aria-label="Ungespeicherte Änderungen"], section[aria-label="Unsaved changes"]',
  );
}

function diagramPanel(): HTMLElement {
  return selected('section[aria-label="Diagramm"], section[aria-label="Diagram"]');
}

function panel(): HTMLElement {
  return selected('aside[aria-label="Verknüpfung"]');
}

/**
 * Opens a menu from its button with the keyboard and returns it once it is there: a selector
 * checked on every change of the document (`shown`), not `findByRole("menu")`, which walks the
 * page's accessibility tree on every poll and gives up after a second.
 */
async function openMenu(
  user: Awaited<ReturnType<typeof renderApp>>["user"],
  button: HTMLElement,
): Promise<HTMLElement> {
  button.focus();
  await user.keyboard("{Enter}");
  return shown(() => document.querySelector<HTMLElement>('[data-slot="dropdown-menu-content"]'));
}

/** Links the selected task to the process the search finds first for `query`. */
async function linkProcess(user: Awaited<ReturnType<typeof renderApp>>["user"], query: string) {
  const menu = await openMenu(
    user,
    within(panel()).getByRole("button", { name: /^Beschrieben in Prozess/ }),
  );
  const field = within(menu).getByRole("combobox", { name: "Prozesse suchen" });
  await waitFor(() => expect(document.activeElement).toBe(field));
  await user.keyboard(`${query}{Enter}`);
  await compiled();
}

/** The chips of the save bar: their text and tone. */
function chips(): [string, string | null][] {
  return [...saveBar().querySelectorAll("[data-tone]")].map((chip) => [
    chip.textContent ?? "",
    chip.getAttribute("data-tone"),
  ]);
}

/** The query client of the page rendered last (the views of the working copy's compile). */
let rendered: QueryClient | undefined;

/**
 * Waits until the page has read the drawing (its debounce), the working copy has compiled the
 * newest drawing and links (in jsdom on the main thread), and the page has derived the views of
 * that compile: the badges, the coverage and the save bar's chips follow it.
 */
async function compiled(): Promise<void> {
  await drawingSettled();
  await workingCopySettled();
  if (rendered === undefined) throw new Error("no page rendered");
  await viewsSettled(rendered);
}

/** The editor, once the modeler is mounted and the loaded files are compiled and shown. */
async function openEditor(options: { task?: string } & Parameters<typeof renderApp>[0] = {}) {
  resetModeler();
  const { task, ...rest } = options;
  const app = await renderApp({
    url: `/r/main/process/o2c/edit${task === undefined ? "" : `?task=${task}`}`,
    session: KEYUSER,
    workspace: await example(),
    ...rest,
  });
  rendered = app.queryClient;
  await modelerMounted();
  await compiled();
  expect(modeler().tasks?.Task_Auftrag).toBeDefined();
  return app;
}

/** The modeler reports a change of its drawing (`dirty`: something to undo), as bpmn-js does. */
function draw(xml: string | undefined) {
  act(() => {
    modelerSurface.drawn = xml;
    modeler().onChange?.({ dirty: xml !== undefined, flowNodeIds: [], laneIds: [] });
  });
}

describe("the live findings", () => {
  const finding = (
    code: Diagnostic["code"],
    severity: Diagnostic["severity"],
    params: object,
  ): Diagnostic => ({
    code,
    severity,
    params: { process: "process:o2c", ...params },
    target: "process:o2c",
  });
  const orphan = finding("C4V-PR-002", "error", { bpmnId: "Task_X" });
  const medienbruch = finding("C4V-PR-003", "warning", { toStep: "Task_X", data: "data:a" });
  const lane = finding("C4V-PR-002", "error", { bpmnId: "Lane_X" });
  const otherLane = finding("C4V-PR-002", "error", { bpmnId: "Lane_Y" });
  const fixed = finding("C4V-PR-005", "warning", { step: "Task_Y" });

  test("leave out what is about a removed link, and mark new errors as blocking", () => {
    const before = { diagnostics: [fixed] };
    const after = {
      model: EMPTY_MODEL,
      diagnostics: [orphan, medienbruch, lane, otherLane, marker.error],
    };
    const orphans = { steps: ["Task_X"], lanes: ["Lane_X"], tasks: [] };
    expect(liveFindings(before, after, "process:o2c", orphans)).toEqual({
      introduced: [marker.error, otherLane],
      resolved: [fixed],
      blocking: [marker.error, otherLane],
    });
    // Without the deleted elements, the links are errors of their own.
    const blocking = liveFindings(before, after, "process:o2c", NO_ORPHANS).blocking;
    expect(blocking).toHaveLength(4);
    expect(blocking).toEqual(expect.arrayContaining([orphan, lane, otherLane, marker.error]));
  });

  test("a removed step takes the findings of its call along, not those another step causes", async () => {
    const compiled = await compile(LOOP_FILES);
    const loops = compiled.diagnostics.filter(({ code }) => code === "C4V-PR-010");
    expect(loops.map(({ target }) => target).sort()).toEqual([
      "process:o2c",
      "process:ware_annehmen",
    ]);
    const introduced = (steps: readonly string[]) =>
      liveFindings({ diagnostics: [] }, compiled, "process:o2c", { steps, lanes: [], tasks: [] })
        .introduced.filter(({ code }) => code === "C4V-PR-010")
        .map(({ target }) => target);
    expect(introduced([])).toHaveLength(2);
    expect(introduced(["Task_Auftrag"])).toEqual([]);
    expect(introduced(["Task_Versand"])).toHaveLength(2);
  });

  test("a removed link points at an element the drawing deleted", async () => {
    const { model } = await compiledExample();
    const process = findElement(model, "process:o2c") as Process;
    const loaded = await parseBpmn(LOADED_XML);
    const withoutTask = await parseBpmn(WITHOUT_TASK);
    const withoutLane = await parseBpmn(WITHOUT_LANE);
    if (!loaded.ok || !withoutTask.ok || !withoutLane.ok) throw new Error("no parse");
    const before = { process, document: loaded.document };

    expect(orphanedLinks(before, before)).toEqual(NO_ORPHANS);
    expect(orphanedLinks(before, { process, document: withoutTask.document })).toEqual({
      steps: ["Task_Auftragsbestaetigung"],
      lanes: [],
      tasks: [],
    });
    expect(orphanedLinks(before, { process, document: withoutLane.document })).toEqual({
      steps: [],
      lanes: ["Lane_Versand"],
      tasks: [],
    });
    // A task drawn and linked in this session, then deleted: its step is an orphan too.
    const step = (id: string): ProcessStep => ({ ...(process.steps[0] as ProcessStep), id });
    const linked = { ...process, steps: [...process.steps, step("Task_Neu")] };
    expect(orphanedLinks(before, { process: linked, document: loaded.document })).toEqual({
      steps: ["Task_Neu"],
      lanes: [],
      tasks: [],
    });
    // A link that pointed at nothing in the loaded commit already stays as it is.
    const stale = { ...process, steps: [...process.steps, step("Task_Alt")] };
    expect(
      orphanedLinks(
        { process: stale, document: loaded.document },
        { process: stale, document: withoutTask.document },
      ),
    ).toEqual({ steps: ["Task_Auftragsbestaetigung"], lanes: [], tasks: [] });
    expect(orphanedLinks(before, { process: undefined, document: loaded.document })).toEqual(
      NO_ORPHANS,
    );

    const drawing = drawingOf(withoutTask.document, loaded.document, {
      xml: WITHOUT_TASK,
      revision: 2,
    });
    expect(drawing.document).toBe(withoutTask.document);
    expect(drawing.loaded).toBe(loaded.document);
    expect(drawing.base).toBe(loaded.document);
    expect(drawing.xml).toBe(WITHOUT_TASK);
    expect(drawing.revision).toBe(2);
    const asLoaded = drawingOf(loaded.document, loaded.document);
    expect(asLoaded.xml).toBeUndefined();
    expect(asLoaded.revision).toBe(0);
    expect(asLoaded.task("Task_Auftragsbestaetigung")?.isNew).toBe(false);
    // After a rebase that kept "Meine Fassung" the drawing is compared with the new head's
    // `.bpmn`: a task the new head deleted is one the save adds again, so it is new.
    const rebased = drawingOf(loaded.document, loaded.document, undefined, withoutTask.document);
    expect(rebased.loaded).toBe(loaded.document);
    expect(rebased.base).toBe(withoutTask.document);
    expect(rebased.task("Task_Auftragsbestaetigung")?.isNew).toBe(true);
    expect(rebased.task("Task_Auftrag")?.isNew).toBe(false);
  });
});

describe("live findings in the process editor", () => {
  test("removing a system changes the findings, from the working copy, without a server call", async () => {
    const { user, fetchMock } = await openEditor({ task: "Task_Auftrag" });
    const calls = apiCalls(fetchMock).length;
    expect(modeler().tasks?.Task_Auftrag?.findings?.map((item) => item.code)).toEqual([
      "C4V-PR-003",
    ]);
    // Nothing changed: no live check.
    expect(chips()).toEqual([]);

    const menu = await openMenu(user, within(panel()).getByRole("button", { name: /^System/ }));
    await user.click(within(menu).getByRole("option", { name: "Kein System" }));

    // Without a system on the order entry, the quote is no longer re-typed: the Medienbruch goes.
    await compiled();
    expect(modeler().tasks?.Task_Auftrag?.findings).toBeUndefined();
    expect(chips()).toEqual([
      ["1 Verknüpfung geändert", "neutral"],
      ["0 neue Fehler", "ok"],
      ["1 behoben", "ok"],
    ]);
    expect(apiCalls(fetchMock)).toHaveLength(calls);
  });

  test("a process that leads back to this one is named at the task, and does not block the save", async () => {
    const { user } = await openEditor({
      task: "Task_Auftrag",
      workspace: { result: await compile(BACK_FILES), files: BACK_FILES, commit: EXAMPLE_COMMIT },
    });
    const codes = () =>
      [...panel().querySelectorAll("[data-code]")].map((card) => card.getAttribute("data-code"));
    expect(codes()).toEqual(["C4V-PR-003"]);
    await linkProcess(user, "logistik");
    expect(codes()).toEqual(["C4V-PR-003", "C4V-PR-010"]);
    expect(panel().textContent).toContain("Ware annehmen und einlagern");
    // Both processes of the loop have the finding.
    expect(chips()).toEqual([
      ["1 Verknüpfung geändert", "neutral"],
      ["0 neue Fehler", "ok"],
      ["2 neu", "neutral"],
      // The called process has a work instruction, so C4V-DOC-006 is answered.
      ["1 behoben", "ok"],
    ]);
    expect(within(saveBar()).getByRole("button", { name: "Speichern" })).toHaveProperty(
      "disabled",
      false,
    );
    // Another task does not show it.
    act(() => modeler().onSelect?.("Task_Versand"));
    expect(codes()).not.toContain("C4V-PR-010");

    act(() => modeler().onSelect?.("Task_Auftrag"));
    await linkProcess(user, "produktion");
    expect(codes()).toEqual(["C4V-PR-003"]);
  });

  test("a call of an archived process is named at the task, and another pick fixes it", async () => {
    const { user } = await openEditor({
      task: "Task_Auftrag",
      workspace: {
        result: await compile(ARCHIVED_FILES),
        files: ARCHIVED_FILES,
        commit: EXAMPLE_COMMIT,
      },
    });
    const field = within(panel()).getByRole("button", { name: /^Beschrieben in Prozess/ });
    expect(field.textContent).toContain("Auftragsannahme per Fax · Vertrieb");
    expect(within(panel()).getByText("Archiviert")).toBeDefined();
    expect(panel().querySelector('[data-code="C4V-PR-011"]')).not.toBeNull();
    await linkProcess(user, "logistik");
    expect(panel().querySelector('[data-code="C4V-PR-011"]')).toBeNull();
    // Logistik's process also has a work instruction (C4V-DOC-006).
    expect(chips()).toEqual([
      ["1 Verknüpfung geändert", "neutral"],
      ["0 neue Fehler", "ok"],
      ["2 behoben", "ok"],
    ]);
  });

  test("a step on a deleted task shows as a link that will be removed; Undo brings it back", async () => {
    await openEditor();
    expect(within(diagramPanel()).getByText("6 von 6 Aufgaben verknüpft")).toBeDefined();

    draw(WITHOUT_TASK);
    // The worker compiled the drawing: five tasks, each linked.
    await compiled();
    expect(within(diagramPanel()).getByText("5 von 5 Aufgaben verknüpft")).toBeDefined();
    expect(chips()).toEqual([
      ["1 Aufgabe entfernt", "neutral"],
      ["1 Verknüpfung wird entfernt", "neutral"],
      // Its C4V-PR-002 is no finding: the save removes the link.
      ["0 neue Fehler", "ok"],
    ]);
    expect(saveBar().textContent).toContain("1 ungespeicherte Änderung");

    // Undo: the task is back, and so is its link.
    draw(undefined);
    await compiled();
    expect(within(diagramPanel()).getByText("6 von 6 Aufgaben verknüpft")).toBeDefined();
    expect(saveBar().textContent).toContain("Keine ungespeicherten Änderungen");
    expect(chips()).toEqual([]);
    expect(modeler().tasks?.Task_Auftragsbestaetigung?.mapped).toBe(true);
  });

  test("a deleted lane's mapping is a link that will be removed", async () => {
    await openEditor();
    draw(WITHOUT_LANE);
    await compiled();
    expect(chips()).toEqual([
      ["1 Verknüpfung wird entfernt", "neutral"],
      // Its C4V-PR-002 is no finding: the save removes the lane mapping.
      ["0 neue Fehler", "ok"],
    ]);
    const { diagnostics } = await compile(new Map(EXAMPLE_FILES).set(BPMN_FILE, WITHOUT_LANE));
    expect(
      diagnostics.filter((item) => item.code === "C4V-PR-002").map((item) => item.params.bpmnId),
    ).toEqual(["Lane_Versand"]);
  });

  test("a task drawn, linked and deleted in this session is a link that will be removed", async () => {
    const { user } = await openEditor();
    draw(WITH_NEW_TASK);
    await compiled();
    expect(within(diagramPanel()).getByText("1 nicht verknüpft")).toBeDefined();
    act(() => modeler().onSelect?.("Task_Neu"));
    expect(panel().textContent).toContain("Neue Aufgabe");
    const menu = await openMenu(user, within(panel()).getByRole("button", { name: /^System/ }));
    await user.click(within(menu).getByRole("option", { name: "ERP · Vertrieb" }));
    await compiled();
    expect(modeler().tasks?.Task_Neu?.mapped).toBe(true);

    // The task goes again; its new step stays in the `.c4v` until the save removes it.
    draw(LOADED_XML);
    await compiled();
    expect(chips()).toEqual([
      ["1 Verknüpfung geändert", "neutral"],
      ["1 Verknüpfung wird entfernt", "neutral"],
      ["0 neue Fehler", "ok"],
    ]);
  });

  test("a task drawn and linked, then undone to the loaded drawing, is a link that will be removed", async () => {
    const { user } = await openEditor();
    draw(WITH_NEW_TASK);
    await compiled();
    act(() => modeler().onSelect?.("Task_Neu"));
    const menu = await openMenu(user, within(panel()).getByRole("button", { name: /^System/ }));
    await user.click(within(menu).getByRole("option", { name: "ERP · Vertrieb" }));
    await compiled();
    expect(modeler().tasks?.Task_Neu?.mapped).toBe(true);

    // Undone to the drawing as loaded (nothing left to undo, so no drawing text): the new step's
    // C4V-PR-002 is no new error, since the save removes the step.
    draw(undefined);
    await compiled();
    expect(chips()).toEqual([
      ["1 Verknüpfung geändert", "neutral"],
      ["1 Verknüpfung wird entfernt", "neutral"],
      ["0 neue Fehler", "ok"],
    ]);
    const save = within(saveBar()).getByRole("button", { name: "Speichern" });
    expect((save as HTMLButtonElement).disabled).toBe(false);
  });

  test("a new error is marked as blocking the save, never after a stale OK", async () => {
    await openEditor();
    // Every state of the save bar's chips from the change on.
    const seen: string[][] = [];
    const observer = new MutationObserver(() => seen.push(chips().map(([text]) => text)));
    observer.observe(saveBar(), { subtree: true, childList: true, characterData: true });
    draw(BLOCKED);
    try {
      await compiled();
    } finally {
      observer.disconnect();
    }
    expect(chips()).toEqual([
      ["1 neuer Fehler verhindert das Speichern", "error"],
      ["1 neu", "neutral"],
    ]);
    // Until the drawing's compile is in, no check shows: not the load compile's "0 neue Fehler".
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.some((texts) => texts.includes("0 neue Fehler"))).toBe(false);
  });

  test("the live read of the drawing leaves an open label edit open", async () => {
    await openEditor();
    draw(BLOCKED);
    await drawingSettled();
    expect(modelerSurface.reads.length).toBeGreaterThan(0);
    expect(modelerSurface.reads.every((options) => options?.keepLabelEdit === true)).toBe(true);
    // The read drawing's compile, so it does not run on into the next test.
    await workingCopySettled();
  });

  test("a reopened editor's badges follow its own changes, never an earlier session's", async () => {
    const { user, router } = await openEditor({ task: "Task_Auftrag" });
    const systems = () => modeler().tasks?.Task_Auftrag?.systems.map((item) => item.label);
    let menu = await openMenu(user, within(panel()).getByRole("button", { name: /^System/ }));
    await user.click(within(menu).getByRole("option", { name: "Kein System" }));
    await compiled();
    expect(systems()).toEqual([]);

    // Discarded and left: the views of that compile stay cached.
    discardConfirmed(within(saveBar()).getByRole("button", { name: "Verwerfen" }));
    await act(() =>
      router.navigate({ to: "/r/$ref/process/$id", params: { ref: "main", id: "o2c" } }),
    );
    resetModeler();
    await act(() =>
      router.navigate({
        to: "/r/$ref/process/$id/edit",
        params: { ref: "main", id: "o2c" },
        search: { task: "Task_Auftrag" },
      }),
    );
    await modelerMounted();
    await compiled();

    // The new working copy's first change has the same version as the earlier one.
    menu = await openMenu(user, within(panel()).getByRole("button", { name: /^System/ }));
    await user.click(within(menu).getByRole("option", { name: /^CRM/ }));
    await compiled();
    expect(systems()).toHaveLength(1);
  });

  test("in English", async () => {
    await openEditor({ locale: "en" });
    draw(WITHOUT_TASK);
    await compiled();
    expect(chips()).toEqual([
      ["1 task removed", "neutral"],
      ["1 link will be removed", "neutral"],
      ["0 new errors", "ok"],
    ]);
    draw(BLOCKED);
    await compiled();
    expect(chips()).toContainEqual(["1 new error blocks saving", "error"]);
  });
});
