// The step-linking panel of the process editor (web-step-linking-panel) with the bpmn-js surfaces
// stubbed (they record their props; diagram-ui tests bpmn-js): selecting a task shows its name,
// lane, link state and pickers; the pickers offer only the accepted kinds; each change applies
// `linkStep` in the browser to the working copy, with minimal `.c4v` text edits and no server
// call, and the badges follow; keyboard access; the unlinked-task navigation; a `.bpmn` without
// a drawing lists its tasks.
//
// A test waits for the work, not a deadline: the modeler's mount, the working copy's
// answers (`workingCopySettled`) and the views of its compile; an open or closed menu is awaited
// on every change of the document (`shown`), not with `findByRole("menu")`, which walks the page's
// accessibility tree and gives up after a second. It does less work on a busy CI runner: the page
// asks for the journey's data without its layout, a working-copy update compiles on the next
// turn instead of after the worker's debounce, and the editor is warmed up once at module level
// (`warmUpProcessEditor`), so the file's first editor test does not import and compile it cold.

import type { AppliedOperations } from "@c4visual/engine";
import { applyOperations, compile } from "@c4visual/engine";
import { elementsOfKind } from "@c4visual/model";
import type { QueryClient } from "@tanstack/react-query";
import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import {
  LOCAL_TOOL_KINDS,
  type LocalToolKind,
  localToolOperations,
} from "../src/features/edit/forms/local-tool";
import {
  linkOptions,
  STEP_DATA_KINDS,
  STEP_SYSTEM_KINDS,
} from "../src/features/process-edit/link-options";
import {
  localSystemKey,
  newToolBatch,
  newToolId,
  withToolId,
} from "../src/features/process-edit/new-tool";
import { unlinkedNeighbour } from "../src/features/process-edit/process-diagram-editor";
import { nextStepLinkValue } from "../src/features/process-edit/step-link-form";
import { findElement } from "../src/features/views/names";
import { refQueryKey } from "../src/lib/api";
import { discardConfirmed } from "./discard";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { apiCalls, json, renderApp, session } from "./helpers";
import { modeler, modelerMounted, modelerSurface, resetModeler } from "./modeler-stub";
import { warmUpProcessEditor } from "./process-edit-warm-up";
import { queriesSettled, shown, viewsSettled } from "./settle";
import { workingCopySettled } from "./working-copy-probe";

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

const engine = vi.hoisted(() => ({ applied: [] as AppliedOperations[] }));

// Records every applied batch: the working copy's files after each change.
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
const KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });
const ORIGINAL = EXAMPLE_FILES.get(VERTRIEB) ?? "";

/** The step the fixture leaves out, so its task is not linked. */
const CONFIRMATION_STEP = `    step Task_Auftragsbestaetigung {
      system erp.vertrieb
      reads kundenauftrag
    }
`;

/** The example with one O2C task not linked (Task_Auftragsbestaetigung), compiled once. */
const UNLINKED_FILES = new Map(EXAMPLE_FILES).set(
  VERTRIEB,
  ORIGINAL.replace(CONFIRMATION_STEP, ""),
);
const unlinked = await compile(UNLINKED_FILES);

/** The step linked to its system only, as the first pick leaves it. */
const SYSTEM_ONLY_STEP = CONFIRMATION_STEP.replace("      reads kundenauftrag\n", "");
const SYSTEM_ONLY_FILES = new Map(EXAMPLE_FILES).set(
  VERTRIEB,
  ORIGINAL.replace(CONFIRMATION_STEP, SYSTEM_ONLY_STEP),
);
const systemOnly = await compile(SYSTEM_ONLY_FILES);

/** The unlinked fixture without its drawing (no diagram interchange), as some Bizagi exports. */
const UNDRAWN_FILES = new Map(UNLINKED_FILES).set(
  BPMN_FILE,
  (EXAMPLE_FILES.get(BPMN_FILE) ?? "").replace(
    /<bpmndi:BPMNDiagram[\s\S]*<\/bpmndi:BPMNDiagram>/,
    "",
  ),
);
const undrawn = await compile(UNDRAWN_FILES);

/** The example with a syntax error at the end of the vertrieb file. */
const BROKEN_FILES = new Map(EXAMPLE_FILES).set(VERTRIEB, `${ORIGINAL}\nrole kaputt "x" {\n`);
const broken = await compile(BROKEN_FILES);

// The first `applyOperations` of a worker loads and runs the engine cold, several times slower
// than the next ones: once here, while the file loads, so no test spends its timeout on it.
await applyOperations(UNLINKED_FILES, [
  { op: "linkStep", process: "process:o2c", step: "Task_Auftragsbestaetigung", manual: true },
]);

async function example() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

// The page, its lazy modeler and the working copy's compile of the example run once while the
// file loads, not inside the first editor test's timeout.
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

const PANEL = 'aside[aria-label="Verknüpfung"], aside[aria-label="Link"]';

/** The linking panel, in either language: a selector, not a role query over the page. */
function panel(): HTMLElement {
  return selected(PANEL);
}

/** Waits until the linking panel's text contains `text`, checked on every change of the document. */
function panelSays(text: string): Promise<true> {
  return shown(() => (document.querySelector(PANEL)?.textContent?.includes(text) ? true : null));
}

function saveBar(): HTMLElement {
  return selected('section[aria-label="Ungespeicherte Änderungen"]');
}

/** The open menu (a Radix menu renders on open, in a portal), once it is there. */
function menuShown(): Promise<HTMLElement> {
  return shown(() => document.querySelector<HTMLElement>('[data-slot="dropdown-menu-content"]'));
}

/** Waits until no menu is open. */
function menuClosed(): Promise<true> {
  return shown(() =>
    document.querySelector('[data-slot="dropdown-menu-content"]') === null ? true : null,
  );
}

/** The vertrieb file as the working copy has it after the last applied change. */
function workingCopyText(): string | undefined {
  return engine.applied.at(-1)?.files.get(VERTRIEB);
}

/** The query client of the page rendered last (the views of the working copy's compile). */
let rendered: QueryClient | undefined;

/**
 * Waits until the working copy has answered every change (in jsdom it compiles on the main
 * thread), and the page has derived the views of its newest compile: the canvas's badges and the
 * coverage chip come from the journey view.
 */
async function workingCopyShown(): Promise<void> {
  await workingCopySettled();
  if (rendered === undefined) throw new Error("no page rendered");
  await viewsSettled(rendered);
}

/**
 * The editor at `task`, once the modeler is mounted (it reported its import) and the working copy
 * has compiled the loaded files: the changes a test makes then wait for their own compile only.
 */
async function openEditor(options: { task?: string } & Parameters<typeof renderApp>[0] = {}) {
  resetModeler();
  engine.applied = [];
  const { task, ...rest } = options;
  const app = await renderApp({
    url: `/r/main/process/o2c/edit${task === undefined ? "" : `?task=${task}`}`,
    session: KEYUSER,
    workspace: await example(),
    ...rest,
  });
  rendered = app.queryClient;
  await modelerMounted();
  await workingCopyShown();
  return app;
}

/** The unlinked fixture with its task selected and its pickers shown. */
async function openUnlinked(options: Parameters<typeof renderApp>[0] = {}) {
  const app = await openEditor({
    task: "Task_Auftragsbestaetigung",
    workspace: { result: unlinked, files: UNLINKED_FILES, commit: EXAMPLE_COMMIT },
    ...options,
  });
  await shown(() => within(panel()).queryByRole("button", { name: /^System/ }));
  return app;
}

/**
 * Opens a menu from its button with the keyboard, once the menu closed before it is gone, and
 * returns it once it is there.
 */
async function openMenu(user: Awaited<ReturnType<typeof renderApp>>["user"], button: HTMLElement) {
  await menuClosed();
  button.focus();
  await user.keyboard("{Enter}");
  return menuShown();
}

/** Moves through an open menu with ↓ until `name` has focus, then picks it with Enter. */
async function pick(user: Awaited<ReturnType<typeof renderApp>>["user"], name: string) {
  const menu = selected('[data-slot="dropdown-menu-content"]');
  // Type-ahead to the first item with its letter (a menu with more than 15 entries filters by it
  // in its search field instead), then ↓.
  await user.keyboard(name.slice(0, 1));
  for (let i = 0; i < 60 && document.activeElement?.textContent !== name; i += 1) {
    await user.keyboard("{ArrowDown}");
  }
  expect(document.activeElement?.textContent).toBe(name);
  expect(menu.contains(document.activeElement)).toBe(true);
  await user.keyboard("{Enter}");
  await menuClosed();
}

describe("what the pickers offer", () => {
  test("only systems and modules, and only Stammdaten, groups and Bewegungsdaten", async () => {
    const { model } = await compiledExample();
    const options = linkOptions(model, "de");
    const kind = (key: string) => findElement(model, key)?.kind;

    expect(options.systems.map((option) => option.key)).toEqual(
      elementsOfKind(model, ...STEP_SYSTEM_KINDS)
        .map((element) => element.key)
        .sort((a, b) =>
          new Intl.Collator("de").compare(
            options.systems.find((o) => o.key === a)?.label ?? "",
            options.systems.find((o) => o.key === b)?.label ?? "",
          ),
        ),
    );
    expect(new Set(options.systems.map((option) => kind(option.key)))).toEqual(
      new Set(["system", "module"]),
    );
    expect(new Set(options.data.map((option) => kind(option.key)))).toEqual(
      new Set(STEP_DATA_KINDS),
    );
    expect(options.data).toHaveLength(elementsOfKind(model, ...STEP_DATA_KINDS).length);
    // Modules carry their system; Stammdaten come before Bewegungsdaten.
    expect(options.systems.find((option) => option.key === "element:erp.vertrieb")).toEqual({
      key: "element:erp.vertrieb",
      label: "ERP · Vertrieb",
      path: "erp.vertrieb",
    });
    // Every process of every department, the archived one marked.
    expect(options.processes.map(({ path, departmentName }) => [departmentName, path])).toEqual([
      ["Einkauf", "p2p"],
      ["Logistik", "ware_annehmen"],
      ["Produktion", "plan_to_produce"],
      ["Vertrieb", "auftrag_fax"],
      ["Vertrieb", "o2c"],
    ]);
    expect(
      options.processes.filter((option) => option.archived).map((option) => option.key),
    ).toEqual(["process:auftrag_fax"]);
    const groups = options.data.map((option) => option.group);
    expect(groups.indexOf("transactionData")).toBeGreaterThan(groups.lastIndexOf("masterData"));
  });

  test("the System menu lists exactly those; Daten hinzufügen leaves out what is listed", async () => {
    const { user } = await openEditor({ task: "Task_Auftrag" });
    const { model } = await compiledExample();
    const options = linkOptions(model, "de");

    const menu = await openMenu(user, within(panel()).getByRole("button", { name: /^System/ }));
    const items = within(menu).getAllByRole("option");
    expect(items.map((item) => item.textContent)).toEqual([
      "Kein System",
      ...options.systems.map((option) => option.label),
      "Neues Werkzeug…",
    ]);
    expect(within(menu).getByRole("option", { name: "ERP · Vertrieb" })).toHaveProperty(
      "ariaSelected",
      "true",
    );
    await user.keyboard("{Escape}");

    const reads = within(panel()).getByRole("group", { name: "Liest" });
    const data = await openMenu(
      user,
      within(reads).getByRole("button", { name: "Daten hinzufügen" }),
    );
    const offered = within(data)
      .getAllByRole("option")
      .map((item) => item.textContent);
    expect(offered).toEqual(
      options.data
        .filter((option) => !["data:angebot", "data:kunde"].includes(option.key))
        .map((option) => option.label),
    );
    expect(data.textContent).toContain("Stammdaten");
    expect(data.textContent).toContain("Bewegungsdaten");
    await user.keyboard("{Escape}");
  });
});

describe("selecting a task", () => {
  test("shows its name, lane, link state and the pickers", async () => {
    await openUnlinked();

    const body = panel();
    expect(body.textContent).toContain("Auftragsbestätigung senden");
    expect(body.textContent).toContain("Lane Vertriebsinnendienst");
    expect(within(body).getByText("nicht verknüpft").getAttribute("data-tone")).toBe("info");
    expect(within(body).getByRole("button", { name: "System System wählen" })).toBeDefined();
    expect(within(body).getByRole("checkbox", { name: "ohne IT (von Hand)" })).toHaveProperty(
      "checked",
      false,
    );
    for (const name of ["Liest", "Schreibt"]) {
      const group = within(body).getByRole("group", { name });
      expect(within(group).getByRole("button", { name: "Daten hinzufügen" })).toBeDefined();
    }
    expect(body.textContent).toContain("Vertriebsinnendienst · von der Lane");
    expect(body.textContent).toContain(
      "Jede Änderung gilt sofort für die Arbeitskopie und die Abzeichen im Diagramm",
    );
    // The canvas marks it as not linked: no badges.
    expect(modeler().tasks?.Task_Auftragsbestaetigung).toBeUndefined();

    // A linked task: its chips and the system it runs on.
    act(() => modeler().onSelect?.("Task_Auftrag"));
    await panelSays("Auftrag erfassen");
    expect(within(panel()).getByText("verknüpft").getAttribute("data-tone")).toBe("ok");
    expect(within(panel()).getByRole("button", { name: "System ERP · Vertrieb" })).toBeDefined();
    const reads = within(panel()).getByRole("group", { name: "Liest" });
    expect(within(reads).getByRole("button", { name: "Entfernen: Angebot" })).toBeDefined();
    expect(within(reads).getByRole("button", { name: "Entfernen: Kundenstamm" })).toBeDefined();
  });

  test("Experts see the BPMN ids and DSL paths", async () => {
    await openEditor({ task: "Task_Auftrag", session: session({ role: "expert" }) });
    await panelSays("Task_Auftrag");
    // The lane comes from the drawing, read after its debounce.
    await panelSays("Lane_Innendienst");
    expect(within(panel()).getByRole("button", { name: /^System/ }).textContent).toContain(
      "erp.vertrieb",
    );
  });
});

describe("each change applies linkStep to the working copy", () => {
  test("linking the task writes a minimal step and the badges follow, without a server call", async () => {
    const { user, fetchMock } = await openUnlinked();
    const calls = apiCalls(fetchMock).length;
    expect(
      within(screen.getByRole("region", { name: "Diagramm" })).getByText("1 nicht verknüpft"),
    ).toBeDefined();

    await openMenu(user, within(panel()).getByRole("button", { name: /^System/ }));
    await pick(user, "ERP · Vertrieb");
    // The form shows the pick at once; the canvas once the working copy compiled.
    expect(within(panel()).getByRole("button", { name: "System ERP · Vertrieb" })).toBeDefined();
    await workingCopyShown();
    expect(modeler().tasks?.Task_Auftragsbestaetigung).toEqual({
      systems: [{ label: "ERP · Vertrieb" }],
      data: [],
      mapped: true,
    });
    expect(within(panel()).getByText("verknüpft").getAttribute("data-tone")).toBe("ok");
    expect(
      within(screen.getByRole("region", { name: "Diagramm" })).getByText(
        "6 von 6 Aufgaben verknüpft",
      ),
    ).toBeDefined();
    expect(saveBar().textContent).toContain("1 ungespeicherte Änderung");
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    // The new step goes where the BPMN flow puts the task: after Task_Auftrag.
    expect(workingCopyText()).toBe(SYSTEM_ONLY_FILES.get(VERTRIEB));
    expect([...(engine.applied.at(-1)?.files.keys() ?? [])]).toEqual([VERTRIEB]);
    expect(apiCalls(fetchMock)).toHaveLength(calls);
  });

  test("the System menu (16 systems and modules) searches: typing filters, Enter links", async () => {
    const { user } = await openUnlinked();
    const menu = await openMenu(user, within(panel()).getByRole("button", { name: /^System/ }));
    const field = within(menu).getByRole("combobox", { name: "Systeme suchen" });
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(within(menu).getAllByRole("option").length).toBeGreaterThan(15);
    await user.keyboard("vertrieb erp");
    expect(
      within(menu)
        .getAllByRole("option")
        .map((item) => item.textContent),
    ).toEqual(["ERP · Vertrieb", "Neues Werkzeug…"]);
    await user.keyboard("{Enter}");
    await menuClosed();
    expect(within(panel()).getByRole("button", { name: "System ERP · Vertrieb" })).toBeDefined();
    await workingCopyShown();
    expect(workingCopyText()).toBe(SYSTEM_ONLY_FILES.get(VERTRIEB));
  });

  test("adding data inserts its statement after the system, nothing else", async () => {
    const { user } = await openUnlinked({
      workspace: { result: systemOnly, files: SYSTEM_ONLY_FILES, commit: EXAMPLE_COMMIT },
    });
    const reads = within(panel()).getByRole("group", { name: "Liest" });
    await openMenu(user, within(reads).getByRole("button", { name: "Daten hinzufügen" }));
    await pick(user, "Kundenauftrag");
    await workingCopyShown();
    expect(modeler().tasks?.Task_Auftragsbestaetigung?.data).toEqual([
      { label: "Kundenauftrag", access: "read" },
    ]);
    // With the first pick, this gives back the example's own text, byte for byte.
    expect(workingCopyText()).toBe(ORIGINAL);
  });

  test("removing data and 'ohne IT' change only their statements; findings follow", async () => {
    const { user } = await openEditor({ task: "Task_Auftrag" });
    // The working copy has compiled the loaded files (`openEditor`).
    expect(modeler().tasks?.Task_Auftrag?.findings?.map((finding) => finding.code)).toEqual([
      "C4V-PR-003",
    ]);

    // Keyboard: Tab to the chip's ×, Enter.
    const remove = within(panel()).getByRole("button", { name: "Entfernen: Angebot" });
    remove.focus();
    await user.keyboard("{Enter}");
    // Focus stays in the field.
    const reads = within(panel()).getByRole("group", { name: "Liest" });
    expect(document.activeElement).toBe(
      within(reads).getByRole("button", { name: "Daten hinzufügen" }),
    );
    await workingCopyShown();
    expect(modeler().tasks?.Task_Auftrag?.findings).toBeUndefined();
    expect(workingCopyText()).toBe(
      ORIGINAL.replace("      reads angebot, kunde\n", "      reads kunde\n"),
    );
    expect(panel().textContent).toContain("Keine Befunde");

    // Space on "ohne IT": manual, and the system goes.
    const manual = within(panel()).getByRole("checkbox", { name: "ohne IT (von Hand)" });
    manual.focus();
    await user.keyboard(" ");
    expect(within(panel()).getByRole("button", { name: /^System/ })).toHaveProperty(
      "disabled",
      true,
    );
    await workingCopyShown();
    expect(modeler().tasks?.Task_Auftrag?.systems).toEqual([]);
    expect(workingCopyText()).toBe(
      ORIGINAL.replace(
        "      system erp.vertrieb\n      reads angebot, kunde\n",
        "      manual\n      reads kunde\n",
      ),
    );
  });

  test("linking a process writes one `calls` line, 'Kein Prozess' takes it out again", async () => {
    const { user, fetchMock } = await openEditor({ task: "Task_Auftrag" });
    const requests = apiCalls(fetchMock).length;
    const field = () => within(panel()).getByRole("button", { name: /^Beschrieben in Prozess/ });
    const menu = await openMenu(user, field());
    // Every department's, but neither the archived one nor Order-to-Cash itself.
    expect(
      within(menu)
        .getAllByRole("option")
        .map((item) => item.textContent),
    ).toEqual(["Kein Prozess", "Procure-to-Pay", "Ware annehmen und einlagern", "Plan-to-Produce"]);
    await user.keyboard("logistik{Enter}");
    await menuClosed();
    expect(field().textContent).toContain("Ware annehmen und einlagern · Logistik");
    await workingCopyShown();
    expect(workingCopyText()).toBe(
      ORIGINAL.replace(
        "      reads angebot, kunde\n      writes kundenauftrag\n",
        "      reads angebot, kunde\n      writes kundenauftrag\n      calls ware_annehmen\n",
      ),
    );
    expect([...(engine.applied.at(-1)?.files.keys() ?? [])]).toEqual([VERTRIEB]);
    expect(modeler().tasks?.Task_Auftrag).toMatchObject({
      systems: [{ label: "ERP · Vertrieb" }],
      linkedProcess: { label: "Ware annehmen und einlagern" },
    });
    expect(saveBar().textContent).toContain("1 ungespeicherte Änderung");
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    expect(apiCalls(fetchMock)).toHaveLength(requests);

    await openMenu(user, field());
    await user.keyboard("kein{Enter}");
    await menuClosed();
    await workingCopyShown();
    expect(workingCopyText()).toBe(ORIGINAL);
    expect(modeler().tasks?.Task_Auftrag?.linkedProcess).toBeUndefined();
  });

  test("Verwerfen and the leave question cover a linked process alone", async () => {
    const { user, router } = await openEditor({ task: "Task_Auftrag" });
    const field = () => within(panel()).getByRole("button", { name: /^Beschrieben in Prozess/ });
    await openMenu(user, field());
    await user.keyboard("logistik{Enter}");
    await workingCopyShown();

    act(() => void router.navigate({ to: "/r/$ref/process", params: { ref: "main" } }));
    const leave = await shown(() => document.querySelector<HTMLElement>('[role="dialog"]'));
    expect(leave.textContent).toContain("Änderungen verwerfen?");
    await user.click(within(leave).getByRole("button", { name: "Weiter bearbeiten" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    discardConfirmed(within(saveBar()).getByRole("button", { name: "Verwerfen" }));
    await workingCopyShown();
    expect(saveBar().textContent).toContain("Keine ungespeicherten Änderungen");
    expect(field().textContent).toContain("Prozess wählen");
  });

  test("the ref moving on meanwhile changes neither the base nor the count", async () => {
    // Someone else commits to main: from now on its compile is the unlinked fixture's.
    const other = "f".repeat(40);
    const moved = { now: false };
    const { user, queryClient, fetchMock } = await openEditor({
      task: "Task_Auftrag",
      routes: ({ method, url }) => {
        if (!moved.now || method !== "GET") return undefined;
        if (url.startsWith("/api/v1/refs/main/model")) {
          const { model, stepSequences, bpmnCoverage } = unlinked;
          return json(200, { commit: other, model, stepSequences, bpmnCoverage });
        }
        if (url.startsWith(`/api/v1/refs/${other}/diagnostics`)) {
          return json(200, { commit: other, diagnostics: unlinked.diagnostics });
        }
        return undefined;
      },
    });
    await user.click(within(panel()).getByRole("button", { name: "Entfernen: Angebot" }));
    await workingCopyShown();
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");

    moved.now = true;
    await act(() =>
      queryClient.invalidateQueries({ queryKey: [...refQueryKey("main"), "compiled"] }),
    );
    expect(apiCalls(fetchMock)).toContain(`GET /api/v1/refs/${other}/diagnostics`);
    // The loaded commit's own compile is the base now.
    await waitFor(() =>
      expect(apiCalls(fetchMock)).toContain(`GET /api/v1/refs/${EXAMPLE_COMMIT}/model`),
    );
    // Task_Auftragsbestaetigung changed upstream, not here: once everything is in, the count
    // stays.
    await queriesSettled(queryClient);
    // The unsaved work offers the update to the new head; "Abbrechen" stays on the base.
    const rebase = await screen.findByRole("dialog", { name: "main wurde inzwischen geändert" });
    await user.click(within(rebase).getByRole("button", { name: "Abbrechen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await workingCopyShown();
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    expect(modeler().tasks?.Task_Auftragsbestaetigung).toBeDefined();
  });

  test("Verwerfen goes back to the loaded links", async () => {
    const { user } = await openEditor({ task: "Task_Auftrag" });
    await user.click(within(panel()).getByRole("button", { name: "Entfernen: Angebot" }));
    await workingCopyShown();
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");

    discardConfirmed(within(saveBar()).getByRole("button", { name: "Verwerfen" }));
    // The working copy loads the commit's files again.
    await workingCopyShown();
    expect(saveBar().textContent).toContain("Keine ungespeicherten Änderungen");
    expect(modeler().tasks?.Task_Auftrag?.findings?.[0]?.code).toBe("C4V-PR-003");
    const reads = within(panel()).getByRole("group", { name: "Liest" });
    expect(within(reads).getByRole("button", { name: "Entfernen: Angebot" })).toBeDefined();
  });

  test("a file with a syntax error refuses the change and says why", async () => {
    const { user } = await openEditor({
      task: "Task_Auftrag",
      workspace: { result: broken, files: BROKEN_FILES, commit: EXAMPLE_COMMIT },
    });
    await user.click(within(panel()).getByRole("button", { name: "Entfernen: Angebot" }));
    // The planner refuses it in the working copy.
    await workingCopyShown();

    const alert = within(panel()).getByRole("alert");
    expect(alert.textContent).toBe(
      `${VERTRIEB} hat einen Syntaxfehler. Verknüpfungen lassen sich erst ändern, wenn er behoben ist.`,
    );
    // The form shows the links as they are again.
    const reads = within(panel()).getByRole("group", { name: "Liest" });
    expect(within(reads).getByRole("button", { name: "Entfernen: Angebot" })).toBeDefined();
    expect(saveBar().textContent).toContain("Keine ungespeicherten Änderungen");
  });

  test("the form's next value", () => {
    const value = { system: "element:crm" as const, manual: false, reads: [], writes: [], via: [] };
    expect(nextStepLinkValue(value, { manual: true, system: null })).toEqual({
      manual: true,
      reads: [],
      writes: [],
      via: [],
    });
    expect(nextStepLinkValue(value, { performer: "role:vertrieb.innendienst" })).toEqual({
      ...value,
      performer: "role:vertrieb.innendienst",
    });
    expect(
      nextStepLinkValue(
        { ...value, performer: "role:vertrieb.innendienst" },
        { performer: null, via: ["interface:erp_edi_bestellung"] },
      ),
    ).toEqual({ ...value, via: ["interface:erp_edi_bestellung"] });
    const calling = { ...value, calls: "process:p2p" as const };
    expect(nextStepLinkValue(value, { calls: "process:p2p" })).toEqual(calling);
    expect(nextStepLinkValue(calling, { manual: false })).toEqual(calling);
    expect(nextStepLinkValue(calling, { calls: null })).toEqual(value);
    expect(nextStepLinkValue(value, { reads: ["data:kunde"] })).toEqual({
      ...value,
      reads: ["data:kunde"],
    });
  });
});

// The rule itself is `call-activity.test.ts`, the redraw in bpmn-js diagram-ui's
// `bpmn-modeler-retype.test.tsx`, what a save writes `process-edit-save.test.tsx`.
describe("a linked task is drawn as a call activity", () => {
  const CALLING = ORIGINAL.replace(
    "      writes kundenauftrag\n",
    "      writes kundenauftrag\n      calls ware_annehmen\n",
  );
  const field = () => within(panel()).getByRole("button", { name: /^Beschrieben in Prozess/ });

  /** The example with Task_Auftrag drawn as a call activity, and `text` as the vertrieb file. */
  async function callActivity(text: string) {
    const files = new Map(EXAMPLE_FILES)
      .set(VERTRIEB, text)
      .set(
        BPMN_FILE,
        (EXAMPLE_FILES.get(BPMN_FILE) ?? "").replace(
          /<bpmn:userTask id="Task_Auftrag"([\s\S]*?)<\/bpmn:userTask>/,
          '<bpmn:callActivity id="Task_Auftrag"$1</bpmn:callActivity>',
        ),
      );
    return { result: await compile(files), files, commit: EXAMPLE_COMMIT };
  }

  async function link(user: Awaited<ReturnType<typeof renderApp>>["user"], query: string) {
    await openMenu(user, field());
    await user.keyboard(`${query}{Enter}`);
    await menuClosed();
    await workingCopyShown();
  }

  test("linking redraws it, another process does not, 'Kein Prozess' gives the type back", async () => {
    const { user } = await openEditor({ task: "Task_Auftrag" });
    modelerSurface.types.set("Task_Auftrag", "bpmn:UserTask");
    await link(user, "logistik");
    const drawn = { id: "Task_Auftrag", type: "bpmn:CallActivity" };
    expect(modelerSurface.retyped).toEqual([drawn]);
    await link(user, "einkauf");
    expect(modelerSurface.retyped).toEqual([drawn]);
    await link(user, "kein");
    expect(modelerSurface.retyped).toEqual([drawn, { id: "Task_Auftrag", type: "bpmn:UserTask" }]);
  });

  /** Holds the modeler's next import back until the returned function lets it finish. */
  function holdImport(): () => Promise<void> {
    let finish = () => {};
    modelerSurface.importing = new Promise<void>((resolve) => {
      finish = resolve;
    });
    return async () => {
      await act(async () => finish());
      await workingCopyShown();
    };
  }
  const save = () => screen.getByRole("button", { name: "Speichern" });

  test("a link picked before the diagram is loaded redraws the task after the import; the save waits", async () => {
    const { user } = await openEditor({ task: "Task_Auftrag" });
    modelerSurface.types.set("Task_Auftrag", "bpmn:UserTask");
    // Before the first import, as with a deep link on a slow connection: "Verwerfen" mounts a new
    // modeler, whose import this test holds.
    await link(user, "einkauf");
    const finish = holdImport();
    discardConfirmed(within(saveBar()).getByRole("button", { name: "Verwerfen" }));
    await workingCopyShown();
    modelerSurface.types.set("Task_Auftrag", "bpmn:UserTask");
    modelerSurface.retyped = [];

    await link(user, "logistik");
    expect(workingCopyText()).toContain("calls ware_annehmen");
    expect(modelerSurface.mounts).toBe(1);
    expect(modelerSurface.retyped).toEqual([]);
    expect(save()).toHaveProperty("disabled", true);

    await finish();
    expect(modelerSurface.mounts).toBe(2);
    const drawn = { id: "Task_Auftrag", type: "bpmn:CallActivity" };
    expect(modelerSurface.retyped).toEqual([drawn]);
    expect(save()).toHaveProperty("disabled", false);
    await link(user, "kein");
    expect(modelerSurface.retyped).toEqual([drawn, { id: "Task_Auftrag", type: "bpmn:UserTask" }]);
  });

  test("a link changed while the diagram loads again (a language switch): only the last one counts", async () => {
    const { user } = await openEditor({ task: "Task_Auftrag" });
    modelerSurface.types.set("Task_Auftrag", "bpmn:UserTask");
    let finish = holdImport();
    act(() => modelerSurface.reimport());
    await link(user, "logistik");
    await link(user, "kein");
    await finish();
    expect(modelerSurface.retyped).toEqual([]);

    finish = holdImport();
    act(() => modelerSurface.reimport());
    await link(user, "logistik");
    await finish();
    expect(modelerSurface.retyped).toEqual([{ id: "Task_Auftrag", type: "bpmn:CallActivity" }]);
  });

  test("discarded while it waits, the next modeler draws nothing and the next link saves", async () => {
    const { user } = await openEditor({ task: "Task_Auftrag" });
    modelerSurface.types.set("Task_Auftrag", "bpmn:UserTask");
    const finish = holdImport();
    act(() => modelerSurface.reimport());
    await link(user, "logistik");
    discardConfirmed(within(saveBar()).getByRole("button", { name: "Verwerfen" }));
    await finish();
    expect(modelerSurface.mounts).toBe(2);
    expect(modelerSurface.retyped).toEqual([]);
    await user.click(within(panel()).getByRole("button", { name: "Entfernen: Angebot" }));
    await workingCopyShown();
    expect(workingCopyText()).not.toContain("calls ware_annehmen");
    expect(save()).toHaveProperty("disabled", false);
  });

  test("a diagram that cannot be loaded holds no save back", async () => {
    const { user } = await openEditor({ task: "Task_Auftrag" });
    const finish = holdImport();
    act(() => modelerSurface.reimport());
    await link(user, "logistik");
    expect(save()).toHaveProperty("disabled", true);
    act(() => modeler().onError?.(new Error("no diagram")));
    expect(save()).toHaveProperty("disabled", false);
    // Nor does a link picked afterwards.
    await link(user, "einkauf");
    expect(save()).toHaveProperty("disabled", false);
    await finish();
    expect(modelerSurface.retyped).toEqual([]);
  });

  test("the step's other links never redraw it", async () => {
    const { user } = await openEditor({ task: "Task_Auftrag" });
    modelerSurface.types.set("Task_Auftrag", "bpmn:UserTask");
    await user.click(within(panel()).getByRole("button", { name: "Entfernen: Angebot" }));
    await workingCopyShown();
    expect(engine.applied).toHaveLength(1);
    expect(modelerSurface.retyped).toEqual([]);
  });

  test("a refused link redraws nothing", async () => {
    const { user } = await openEditor({
      task: "Task_Auftrag",
      workspace: { result: broken, files: BROKEN_FILES, commit: EXAMPLE_COMMIT },
    });
    modelerSurface.types.set("Task_Auftrag", "bpmn:UserTask");
    await link(user, "logistik");
    expect(within(panel()).getByRole("alert").textContent).toContain("Syntaxfehler");
    expect(modelerSurface.retyped).toEqual([]);
  });

  test("a step linked outside the editor keeps its drawing", async () => {
    const files = new Map(EXAMPLE_FILES).set(VERTRIEB, CALLING);
    const { user } = await openEditor({
      task: "Task_Auftrag",
      workspace: { result: await compile(files), files, commit: EXAMPLE_COMMIT },
    });
    modelerSurface.types.set("Task_Auftrag", "bpmn:UserTask");
    expect(field().textContent).toContain("Ware annehmen und einlagern");
    await link(user, "kein");
    expect(workingCopyText()).toBe(ORIGINAL);
    expect(modelerSurface.retyped).toEqual([]);
  });

  test("linked and a call activity when loaded: cleared, it is a plain task", async () => {
    const { user } = await openEditor({
      task: "Task_Auftrag",
      workspace: await callActivity(CALLING),
    });
    modelerSurface.types.set("Task_Auftrag", "bpmn:CallActivity");
    await link(user, "kein");
    expect(modelerSurface.retyped).toEqual([{ id: "Task_Auftrag", type: "bpmn:Task" }]);
  });

  test("a call activity without a process offers the link, and stays one when it is cleared", async () => {
    // Without a step: only the drawing makes it linkable.
    const start = ORIGINAL.indexOf("    step Task_Auftrag {");
    const end = ORIGINAL.indexOf("    step Task_Auftragsbestaetigung {");
    const { user } = await openEditor({
      task: "Task_Auftrag",
      workspace: await callActivity(ORIGINAL.slice(0, start) + ORIGINAL.slice(end)),
    });
    modelerSurface.types.set("Task_Auftrag", "bpmn:CallActivity");
    expect(within(panel()).getByText("nicht verknüpft")).toBeDefined();
    expect(field().textContent).toContain("Prozess wählen");
    await link(user, "logistik");
    expect(workingCopyText()).toContain("calls ware_annehmen");
    await link(user, "kein");
    expect(workingCopyText()).not.toContain("calls ware_annehmen");
    expect(modelerSurface.retyped).toEqual([]);
  });
});

describe("unlinked tasks", () => {
  test("‹ › select the next unlinked task, scroll to it and focus its System field", async () => {
    await openUnlinked();
    act(() => modeler().onSelect?.("Task_Angebot"));

    const diagram = screen.getByRole("region", { name: "Diagramm" });
    within(diagram).getByRole("button", { name: "Nächste nicht verknüpfte Aufgabe" }).click();
    await waitFor(() => expect(modeler().selection).toBe("Task_Auftragsbestaetigung"));
    expect(modelerSurface.scrolled.at(-1)).toBe("Task_Auftragsbestaetigung");
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(panel()).getByRole("button", { name: "System System wählen" }),
      ),
    );
    within(diagram).getByRole("button", { name: "Vorige nicht verknüpfte Aufgabe" }).click();
    await waitFor(() => expect(modelerSurface.scrolled.at(-1)).toBe("Task_Auftragsbestaetigung"));
  });

  test("the neighbour follows the step order and wraps around", () => {
    const order = ["Start", "A", "B", "C", "D", "End"];
    expect(unlinkedNeighbour(["B", "D"], order, null, 1)).toBe("B");
    expect(unlinkedNeighbour(["B", "D"], order, null, -1)).toBe("D");
    expect(unlinkedNeighbour(["B", "D"], order, "C", 1)).toBe("D");
    expect(unlinkedNeighbour(["B", "D"], order, "C", -1)).toBe("B");
    expect(unlinkedNeighbour(["B", "D"], order, "D", 1)).toBe("B");
    expect(unlinkedNeighbour(["B", "D"], order, "A", -1)).toBe("D");
    expect(unlinkedNeighbour([], order, "A", 1)).toBeUndefined();
  });
});

describe("a .bpmn without a drawing", () => {
  test("lists its tasks; a task links through the same operation, the .bpmn stays", async () => {
    resetModeler();
    engine.applied = [];
    const { user, queryClient } = await renderApp({
      url: "/r/main/process/o2c/edit",
      session: KEYUSER,
      workspace: { result: undrawn, files: UNDRAWN_FILES, commit: EXAMPLE_COMMIT },
    });
    rendered = queryClient;

    const list = await screen.findByRole("list", { name: "Aufgaben" });
    const tasks = within(list).getAllByRole("button");
    expect(tasks.map((task) => task.textContent)).toEqual([
      "Angebot erstellenverknüpft",
      "Auftrag erfassenverknüpft",
      "Auftragsbestätigung sendennicht verknüpft",
      "Kommissionierenverknüpft",
      "Versand an Spediteur übergebenverknüpft",
      "Rechnung stellenverknüpft",
    ]);
    expect(modelerSurface.modeler).toBeUndefined();
    // Not selected: the info chip has its own fill.
    expect(within(list).getByText("nicht verknüpft").classList).toContain("bg-info-bg");

    await user.click(within(list).getByRole("button", { name: /^Auftragsbestätigung senden/ }));
    expect(
      within(list).getByRole("button", { name: /^Auftragsbestätigung senden/ }),
    ).toHaveProperty("ariaPressed", "true");
    // The selected row is on `accent-tint`, the info chip's own fill: its chip sits on `surface`
    // in the info text colour; the OK chips keep their fill.
    const unlinkedChip = within(list).getByText("nicht verknüpft");
    expect(unlinkedChip.getAttribute("data-tone")).toBe("info");
    expect(unlinkedChip.classList).toContain("bg-surface");
    expect(unlinkedChip.classList).toContain("text-info-text");
    expect(unlinkedChip.classList).not.toContain("bg-info-bg");
    for (const chip of within(list).getAllByText("verknüpft")) {
      expect(chip.classList).toContain("bg-ok-bg");
    }
    await openMenu(user, within(panel()).getByRole("button", { name: /^System/ }));
    await pick(user, "ERP · Vertrieb");
    await workingCopyShown();
    expect(
      within(list).getByRole("button", { name: /^Auftragsbestätigung senden/ }).textContent,
    ).toBe("Auftragsbestätigung sendenverknüpft");
    expect([...(engine.applied.at(-1)?.files.keys() ?? [])]).toEqual([VERTRIEB]);

    // The process link too: the .c4v only.
    await openMenu(user, within(panel()).getByRole("button", { name: /^Beschrieben in Prozess/ }));
    await user.keyboard("einkauf{Enter}");
    await workingCopyShown();
    expect(workingCopyText()).toContain("      system erp.vertrieb\n      calls p2p\n");
    expect([...(engine.applied.at(-1)?.files.keys() ?? [])]).toEqual([VERTRIEB]);
    expect(modelerSurface.retyped).toEqual([]);
  });
});

describe("Neues Werkzeug…", () => {
  /**
   * Picks "Neues Werkzeug…" in the System menu and creates `name` in its dialog, of the Art `kind`
   * when given (else the first, "Excel-Liste").
   */
  async function createTool(
    user: Awaited<ReturnType<typeof renderApp>>["user"],
    name: string,
    kind?: string,
  ) {
    const menu = await openMenu(user, within(panel()).getByRole("button", { name: /^System/ }));
    // After the systems, apart from them: not one of the radio items.
    expect(within(menu).getByRole("option", { name: "Neues Werkzeug…" })).toBeDefined();
    await pick(user, "Neues Werkzeug…");
    const dialog = await screen.findByRole("dialog", { name: "Neues Werkzeug" });
    await user.type(within(dialog).getByRole("textbox", { name: "Name" }), name);
    if (kind !== undefined) {
      await user.selectOptions(within(dialog).getByRole("combobox", { name: "Art" }), kind);
    }
    await user.click(within(dialog).getByRole("button", { name: "Anlegen und verknüpfen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  }

  test("applies addLocalSystem and linkStep in the same working copy, without a server call", async () => {
    const { user, fetchMock } = await openUnlinked();
    const calls = apiCalls(fetchMock).length;

    await createTool(user, "Messe-App");
    // The form shows the new tool at once, and the focus is back on the System field.
    expect(within(panel()).getByRole("button", { name: "System Messe-App" })).toBe(
      document.activeElement,
    );
    await workingCopyShown();
    // A spreadsheet on the Auftrag stage, whose value stream avoids spreadsheets (spec 1.4).
    expect(modeler().tasks?.Task_Auftragsbestaetigung).toEqual({
      systems: [{ label: "Messe-App" }],
      data: [],
      mapped: true,
      findings: [{ code: "C4V-VS-010", label: "Abweichung vom Zielbild", severity: "info" }],
    });

    // One apply: the local system of the process's department, then the step's link to it.
    const applied = engine.applied.at(-1);
    expect(applied?.summaries.map((summary) => summary.op)).toEqual(["addLocalSystem", "linkStep"]);
    expect([...(applied?.files.keys() ?? [])]).toEqual([VERTRIEB]);
    expect(workingCopyText()).toBe(
      ORIGINAL.replace(
        "  // A process with BPMN",
        '  local system messe_app "Messe-App" {\n    category spreadsheet\n  }\n\n  // A process with BPMN',
      ).replace(CONFIRMATION_STEP, SYSTEM_ONLY_STEP.replace("erp.vertrieb", "messe_app")),
    );
    // It enters the shadow-IT review (C4V-LOC-001), and the step leaves the value stream's
    // target (C4V-VS-010: the stream avoids spreadsheets).
    expect(applied?.introduced.map((diagnostic) => diagnostic.code)).toEqual([
      "C4V-LOC-001",
      "C4V-VS-010",
    ]);
    expect(applied?.introduced[0]?.target).toBe("element:vertrieb.messe_app");

    // The local badge, the finding in the panel and the live check in the save bar.
    expect(within(panel()).getByText("lokal (Schatten-IT)").getAttribute("data-tone")).toBe(
      "warning",
    );
    const finding = panel().querySelector('[data-code="C4V-LOC-001"]');
    expect(finding?.textContent).toContain("Warnung");
    expect(finding?.textContent).toContain(
      "„Messe-App“ ist ein lokales Element der Abteilung „Vertrieb“ (Schatten-IT)",
    );
    expect(within(panel()).getByText("verknüpft").getAttribute("data-tone")).toBe("ok");
    expect(saveBar().textContent).toContain("0 neue Fehler");
    expect(saveBar().textContent).toContain("2 neu");
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    expect(apiCalls(fetchMock)).toHaveLength(calls);

    // The System menu offers the new tool now, like every system.
    const menu = await openMenu(user, within(panel()).getByRole("button", { name: /^System/ }));
    expect(within(menu).getByRole("option", { name: "Messe-App" })).toHaveProperty(
      "ariaSelected",
      "true",
    );
    await user.keyboard("{Escape}");
  });

  test("the Art of the form: 'Portal eines Partners' declares an external tool", async () => {
    const { user } = await openUnlinked();
    await openMenu(user, within(panel()).getByRole("button", { name: /^System/ }));
    await pick(user, "Neues Werkzeug…");
    const dialog = await screen.findByRole("dialog", { name: "Neues Werkzeug" });
    // The Art field of "Wir nutzen ein Werkzeug, das fehlt", in its order, "Excel-Liste" first.
    const kind = within(dialog).getByRole("combobox", { name: "Art" });
    expect(
      within(kind)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Excel-Liste", "Software", "Portal eines Partners"]);
    expect((kind as HTMLSelectElement).value).toBe("spreadsheet");
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await createTool(user, "Kundenportal Spedition", "Portal eines Partners");
    await workingCopyShown();
    const applied = engine.applied.at(-1);
    expect(applied?.summaries.map((summary) => summary.op)).toEqual(["addLocalSystem", "linkStep"]);
    // `external` (spec §7) and the category `other`, as the panel form writes a partner's portal.
    expect(workingCopyText()).toBe(
      ORIGINAL.replace(
        "  // A process with BPMN",
        '  local system kundenportal_spedition "Kundenportal Spedition" {\n    external\n    category other\n  }\n\n  // A process with BPMN',
      ).replace(
        CONFIRMATION_STEP,
        SYSTEM_ONLY_STEP.replace("erp.vertrieb", "kundenportal_spedition"),
      ),
    );
    expect(modeler().tasks?.Task_Auftragsbestaetigung?.systems).toEqual([
      { label: "Kundenportal Spedition" },
    ]);
  });

  test("the name is required; Abbrechen applies nothing", async () => {
    const { user } = await openUnlinked();
    await openMenu(user, within(panel()).getByRole("button", { name: /^System/ }));
    await pick(user, "Neues Werkzeug…");
    const dialog = await screen.findByRole("dialog", { name: "Neues Werkzeug" });
    expect(dialog.textContent).toContain(
      "Es wird als lokales Element von Vertrieb angelegt und mit „Auftragsbestätigung senden“ verknüpft.",
    );
    expect(dialog.textContent).toContain("Bis die IT das Werkzeug prüft");

    await user.click(within(dialog).getByRole("button", { name: "Anlegen und verknüpfen" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("Bitte geben Sie einen Namen ein.");
    expect(within(dialog).getByRole("textbox", { name: "Name" })).toHaveProperty(
      "ariaInvalid",
      "true",
    );
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(engine.applied).toEqual([]);
    expect(saveBar().textContent).toContain("Keine ungespeicherten Änderungen");
  });

  test.each([
    [KEYUSER, "„Aufgabe ohne Namen“"],
    [session({ role: "expert" }), "„Task_Auftragsbestaetigung“"],
  ])("an unnamed task: its BPMN id only in Expert mode (%#)", async (user, named) => {
    resetModeler();
    const files = new Map(UNDRAWN_FILES).set(
      BPMN_FILE,
      (UNDRAWN_FILES.get(BPMN_FILE) ?? "").replace(
        'id="Task_Auftragsbestaetigung" name="Auftragsbestätigung senden"',
        'id="Task_Auftragsbestaetigung"',
      ),
    );
    const app = await renderApp({
      url: "/r/main/process/o2c/edit?task=Task_Auftragsbestaetigung",
      session: user,
      workspace: { result: await compile(files), files, commit: EXAMPLE_COMMIT },
    });
    rendered = app.queryClient;
    await screen.findByRole("list", { name: "Aufgaben" });
    await workingCopySettled();
    await openMenu(app.user, within(panel()).getByRole("button", { name: /^System/ }));
    await pick(app.user, "Neues Werkzeug…");
    const dialog = await screen.findByRole("dialog", { name: "Neues Werkzeug" });
    expect(dialog.textContent).toContain(`und mit ${named} verknüpft.`);
    await app.user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("a reserved-word tool name gets a valid id and links successfully", async () => {
    const { user } = await openUnlinked();
    // `system` is a keyword: the shared compiler-free vocabulary selects system_2.
    await createTool(user, "System");
    // The reserved word never becomes an invalid structured operation.
    await workingCopyShown();
    expect(modeler().tasks?.Task_Auftragsbestaetigung?.systems).toEqual([{ label: "System" }]);
    // The first Art, "Excel-Liste", stays on the batch applied again.
    expect(workingCopyText()).toContain(
      '  local system system_2 "System" {\n    category spreadsheet\n  }\n',
    );
    expect(workingCopyText()).toContain(
      "    step Task_Auftragsbestaetigung {\n      system system_2\n",
    );
    expect(engine.applied).toHaveLength(1);
    expect(within(panel()).queryByRole("alert")).toBeNull();
    // The menu has no leftover of the first id.
    const menu = await openMenu(user, within(panel()).getByRole("button", { name: /^System/ }));
    expect(within(menu).getAllByRole("option", { name: "System" })).toHaveLength(1);
    await user.keyboard("{Escape}");
  });

  test("the id: spec §2 from the name, free in the department", async () => {
    const { model } = await compiledExample();
    const vertrieb = "org:vertrieb" as const;
    expect(newToolId("Messe-App", model, vertrieb)).toBe("messe_app");
    expect(newToolId("Prüfliste Wareneingang (alt)", model, vertrieb)).toBe(
      "pruefliste_wareneingang_alt",
    );
    expect(newToolId("3D-Viewer", model, vertrieb)).toBe("system_3d_viewer");
    expect(newToolId("…", model, vertrieb)).toBe("system_2");
    // A catalog system, a role of the department, a department: taken.
    expect(newToolId("CRM", model, vertrieb)).toBe("crm_2");
    expect(newToolId("Innendienst", model, vertrieb)).toBe("innendienst_2");
    expect(newToolId("Einkauf", model, vertrieb)).toBe("einkauf_2");
    // Another department's local system is not.
    expect(newToolId("Schichtplan", model, vertrieb)).toBe("schichtplan");
    expect(localSystemKey(vertrieb, "messe_app")).toBe("element:vertrieb.messe_app");
    // The planner's own rule, not a copy: a reserved word and the letters only the planner
    // transliterated (`đ`, `þ`) give the id the planner gives the same name without one.
    expect(newToolId("System", model, vertrieb)).toBe("system_2");
    expect(newToolId("Đuro-Þing", model, vertrieb)).toBe("duro_thing");
    const planner = await vi.importActual<typeof import("@c4visual/engine")>("@c4visual/engine");
    for (const name of ["System", "Đuro-Þing", "CRM", "3D-Viewer"]) {
      const planned = await planner.applyOperations(EXAMPLE_FILES, [
        { op: "addLocalSystem", department: vertrieb, name },
      ]);
      if (!planned.ok) throw new Error(`the planner refused ${name}`);
      expect(planned.result.model.elements).toHaveProperty([
        localSystemKey(vertrieb, newToolId(name, model, vertrieb)),
      ]);
    }

    const batch = newToolBatch(
      { op: "linkStep", process: "process:o2c", step: "Task_X" },
      vertrieb,
      "System",
      "system",
      "partnerPortal",
    );
    expect(
      withToolId(batch, { reason: "id_taken", params: { id: "system", suggestion: "system_2" } }),
    ).toEqual({
      tool: {
        op: "addLocalSystem",
        department: vertrieb,
        name: "System",
        id: "system_2",
        category: "other",
        external: true,
      },
      link: {
        op: "linkStep",
        process: "process:o2c",
        step: "Task_X",
        system: "element:vertrieb.system_2",
      },
    });
    expect(
      withToolId(batch, { reason: "invalid_id", params: { id: "system", suggestion: "system_2" } }),
    ).toEqual(
      withToolId(batch, { reason: "id_taken", params: { id: "system", suggestion: "system_2" } }),
    );
    expect(withToolId(batch, { reason: "file_has_errors", params: { file: VERTRIEB } })).toBe(
      undefined,
    );
  });

  test("the Art, as in the form: each kind's category, and only a partner's portal is external", () => {
    const link = { op: "linkStep", process: "process:o2c", step: "Task_X" } as const;
    const tool = (kind: LocalToolKind) =>
      newToolBatch(link, "org:vertrieb", "Werkzeug", "werkzeug", kind).tool;
    expect(tool("spreadsheet")).toEqual({
      op: "addLocalSystem",
      department: "org:vertrieb",
      name: "Werkzeug",
      id: "werkzeug",
      category: "spreadsheet",
    });
    // "Software": nothing more specific is known, no category.
    expect(tool("software")).not.toHaveProperty("category");
    expect(tool("software")).not.toHaveProperty("external");
    expect(tool("partnerPortal")).toMatchObject({ category: "other", external: true });
    // The same fields the panel's "Wir nutzen ein Werkzeug, das fehlt" sends.
    for (const { id: kind } of LOCAL_TOOL_KINDS) {
      const { op: _op, department: _department, name: _name, id: _id, ...fields } = tool(kind);
      const [form] = localToolOperations({
        department: "org:vertrieb",
        name: "Werkzeug",
        kind,
        user: undefined,
      });
      const { op: _fop, department: _fd, name: _fn, ...formFields } = form ?? {};
      expect(fields).toEqual(formFields);
    }
  });
});

describe("English", () => {
  test("the pickers in English", async () => {
    const { user } = await openUnlinked({ locale: "en" });
    const body = screen.getByRole("complementary", { name: "Link" });
    expect(within(body).getByRole("button", { name: "System Choose a system" })).toBeDefined();
    expect(within(body).getByRole("checkbox", { name: "no IT (by hand)" })).toBeDefined();
    expect(within(body).getByText("not linked")).toBeDefined();
    const reads = within(body).getByRole("group", { name: "Reads" });
    expect(within(reads).getByRole("button", { name: "Add data" })).toBeDefined();
    expect(body.textContent).toContain("Lane Vertriebsinnendienst");
    expect(body.textContent).toContain("· from the lane");

    await openMenu(user, within(body).getByRole("button", { name: /^System/ }));
    await pick(user, "New tool…");
    const dialog = await screen.findByRole("dialog", { name: "New tool" });
    expect(within(dialog).getByRole("button", { name: "Add and link" })).toBeDefined();
    expect(dialog.textContent).toContain("It is added as a local element of Vertrieb");
    const kind = within(dialog).getByRole("combobox", { name: "Type" });
    expect(
      within(kind)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Excel list", "Software", "Partner portal"]);
  });
});
