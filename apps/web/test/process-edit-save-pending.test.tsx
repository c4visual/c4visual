// A process-editor save whose answer arrives after the user closed the dialog and went on editing:
// the late answer must not leave the page past the leave
// guard and drop the work done after the submit. A dialog opened again while the
// request is pending cannot send it a second time. A commit answered while a later link change is
// still applying moves the page once it has applied, so the change is not dropped. A new diagram's
// first commit answered late moves the page to that commit, which it edits from then on as any
// other diagram. The bpmn-js surfaces are stubbed (`modeler-stub.tsx`) and the working
// copies compiled in process and tracked (`workingCopySettled`), as in process-edit-save.test.
//
// A test does less work on a busy CI runner, as process-edit-save.test does: the
// journey is not laid out (the page reads its data), a working-copy update compiles on the next
// turn instead of after the worker's debounce, the page is warmed up once at module level, and
// every wait ends on the page's state (the modeler, the working copy, the requests, the document),
// not on `waitFor`'s one second. The page's regions are found by selector, not by a role query
// over the whole page.
import type {
  CommitChangesRequest,
  CommitToProposalRequest,
  CreateProposalRequest,
} from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import type { FileSet } from "@c4visual/model";
import type { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { newDiagramTemplate } from "../src/features/process-edit/new-diagram";
import { refQueryKey } from "../src/lib/api";
import { APP_VERSION } from "../src/lib/version";
import { discardConfirmed } from "./discard";
import { warmUpSettled } from "./editor-warm-up";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import {
  type ApiRequest,
  currentPath,
  json,
  leaveWarmUp,
  REFS,
  refInfo,
  renderApp,
  session,
} from "./helpers";
import { modeler, modelerMounted, modelerSurface, resetModeler } from "./modeler-stub";
import { page, proposal } from "./proposal-fixtures";
import { holds, queriesSettled, shown } from "./settle";
import { workingCopySettled } from "./working-copy-probe";

// The page and its lazy parts load with this file, not inside the first test's timeout: a busy CI
// runner spent most of that on module evaluation (as test/example.ts compiles the example once).
await import("../src/features/process-edit/process-edit-page");
await import("../src/features/process-edit/process-modeler");

const surfaces = vi.hoisted(() => ({
  // While set, every apply of the working copy waits for it: a link change stays applying.
  hold: undefined as Promise<void> | undefined,
  // The head the refs report (a commit by its id reports itself).
  head: undefined as string | undefined,
}));

vi.mock("@c4visual/engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@c4visual/engine")>();
  return {
    ...actual,
    applyOperations: async (...args: Parameters<typeof actual.applyOperations>) => {
      await surfaces.hold;
      return actual.applyOperations(...args);
    },
  };
});

// The editor asks for the journey without its layout, but a finished save opens the
// journey page, which lays it out: these tests check that it opens, not the drawing.
// views and diagram-ui test the layout.
vi.mock("@c4visual/views", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@c4visual/views")>();
  return {
    ...actual,
    layoutView: async (graph: Parameters<typeof actual.layoutView>[0]) => graph,
  };
});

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

vi.mock("@c4visual/diagram-ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@c4visual/diagram-ui")>()),
  BpmnView: () => <figure data-testid="bpmn-view" />,
  BpmnModelerView: (await import("./modeler-stub")).StubModeler,
}));

// Every request to a working copy and its answer counted (the page's and the save's), so a test
// waits until it is done, not `waitFor`'s one second.
vi.mock("../src/features/working-copy/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/features/working-copy/client")>();
  const { trackWorkingCopy } = await import("./working-copy-probe");
  return {
    ...actual,
    createWorkingCopyClient: (...args: Parameters<typeof actual.createWorkingCopyClient>) =>
      trackWorkingCopy(actual.createWorkingCopyClient(...args)),
  };
});

const BPMN_FILE = "departments/vertrieb/processes/order-to-cash.bpmn";
const XML = EXAMPLE_FILES.get(BPMN_FILE) ?? "";
const KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });
const EXPERT = session({ role: "expert" });
const EDIT_PATH = "/r/main/process/o2c/edit";
const PROPOSAL_EDIT_PATH = "/r/proposal%2F12/process/o2c/edit";
const OWN_COMMIT = "a".repeat(40);

/** The drawing with one task renamed on the canvas: the work done after the submit. */
const RENAMED = XML.replace('name="Angebot erstellen"', 'name="Angebot schreiben"');

// A process without BPMN and without steps (`reklamation`, as in process-new-diagram.test): the
// editor starts it from the template.
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const NEW_FILE = "departments/vertrieb/processes/reklamation.bpmn";
const NEW_EDIT_PATH = "/r/main/process/reklamation/edit";
const ORIGINAL = (EXAMPLE_FILES.get(VERTRIEB) ?? "").replace(
  /\}\n$/,
  '\n  process reklamation "Reklamation & Rücksendung" {\n    category support\n  }\n}\n',
);
/** vertrieb.c4v once `setProcessBpmn` names the new diagram. */
const NAMED = ORIGINAL.replace(
  "    category support\n",
  '    category support\n    bpmn "processes/reklamation.bpmn"\n',
);
const TEMPLATE = newDiagramTemplate({
  id: "reklamation",
  name: "Reklamation & Rücksendung",
  exporterVersion: APP_VERSION,
});
/** The template with one task drawn: the first commit's drawing. */
const WITH_TASK = TEMPLATE.replace(
  '    <bpmn:startEvent id="StartEvent_reklamation" />\n',
  '    <bpmn:startEvent id="StartEvent_reklamation" />\n    <bpmn:task id="Task_pruefen" name="Reklamation prüfen" />\n',
).replace(
  "    </bpmndi:BPMNPlane>",
  '      <bpmndi:BPMNShape id="Task_pruefen_di" bpmnElement="Task_pruefen">\n        <dc:Bounds x="320" y="165" width="100" height="80" />\n      </bpmndi:BPMNShape>\n    </bpmndi:BPMNPlane>',
);
/** That drawing with its pool renamed after the submit: a change the task counts do not name. */
const POOL_RENAMED = WITH_TASK.replace(
  'name="Reklamation &amp; Rücksendung"',
  'name="Reklamationen"',
);
/** main after someone else committed another file meanwhile, and that commit. */
const NOTED_FILES: FileSet = new Map(EXAMPLE_FILES).set(
  "catalog/notes.c4v",
  "// Notiz von nebenan\n",
);
const NEXT = `9b31e07${"0".repeat(33)}`;
/** A head after `NEXT`. */
const LATER = `4c2d8aa${"0".repeat(33)}`;
/** The drawing with another task renamed by someone else meanwhile, and main with it. */
const THEIRS = XML.replace('name="Kommissionieren"', 'name="Ware kommissionieren"');
const THEIRS_FILES: FileSet = new Map(EXAMPLE_FILES).set(BPMN_FILE, THEIRS);
/** The loaded commit's files, and those of the new diagram's first commit. */
const NEW_FILES: FileSet = new Map(EXAMPLE_FILES).set(VERTRIEB, ORIGINAL);
const COMMITTED_FILES: FileSet = new Map(NEW_FILES).set(NEW_FILE, WITH_TASK).set(VERTRIEB, NAMED);

// Compiled once while the file loads, so no test spends its timeout on it.
const compiles = new Map<FileSet, Promise<CompileResult>>([
  [EXAMPLE_FILES, compiledExample().catch(() => compile(EXAMPLE_FILES))],
  [NEW_FILES, Promise.resolve(await compile(NEW_FILES))],
  [COMMITTED_FILES, Promise.resolve(await compile(COMMITTED_FILES))],
  [NOTED_FILES, Promise.resolve(await compile(NOTED_FILES))],
  [THEIRS_FILES, Promise.resolve(await compile(THEIRS_FILES))],
]);

const REF_ROUTE =
  /^\/api\/v1\/refs\/([^/?]+)\/(model|diagnostics|workspace|files\/([^/?]+))(?:\?.*)?$/;

/** A request the test answers later: `release` sends the answer. */
function deferred() {
  let release: (response: Response) => void = () => undefined;
  const answer = new Promise<Response>((resolve) => {
    release = resolve;
  });
  return { answer, release: (response: Response) => release(response) };
}

/** What the routes serve: the loaded commit's files, and the files of commits by their id. */
const served = {
  files: EXAMPLE_FILES as FileSet,
  commits: new Map<string, FileSet>(),
};

function refRoute(url: string): Promise<Response> | undefined {
  const match = REF_ROUTE.exec(url);
  return match === null ? undefined : refAnswer(match);
}

async function refAnswer(match: RegExpExecArray): Promise<Response> {
  const ref = decodeURIComponent(match[1] ?? "");
  const commit = /^[0-9a-f]{40}$/.test(ref) ? ref : (surfaces.head ?? EXAMPLE_COMMIT);
  const files = served.commits.get(commit) ?? served.files;
  if (match[2] === "workspace") {
    const sorted = [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return json(200, { commit, files: sorted.map(([path, content]) => ({ path, content })) });
  }
  if (match[2]?.startsWith("files/")) {
    const path = decodeURIComponent(match[3] ?? "");
    const content = files.get(path);
    return content === undefined
      ? json(404, { code: "file_not_found", message: "x" })
      : json(200, { commit, path, content });
  }
  let compiled = compiles.get(files);
  if (compiled === undefined) {
    compiled = compile(files);
    compiles.set(files, compiled);
  }
  const result = await compiled;
  if (match[2] === "diagnostics") return json(200, { commit, diagnostics: result.diagnostics });
  return json(200, {
    commit,
    model: result.model,
    stepSequences: result.stepSequences,
    bpmnCoverage: result.bpmnCoverage,
  });
}

interface OpenOptions {
  readonly session: typeof KEYUSER;
  readonly save: (request: ApiRequest) => Promise<Response> | undefined;
  readonly url?: string;
  readonly files?: FileSet;
}

/** The process editor on the routes, rendered (not yet loaded: `loaded`). */
function renderEditor(options: OpenOptions) {
  resetModeler();
  surfaces.hold = undefined;
  surfaces.head = undefined;
  served.files = options.files ?? EXAMPLE_FILES;
  served.commits.clear();
  return renderApp({
    url: options.url ?? `${EDIT_PATH}?task=Task_Auftrag`,
    session: options.session,
    refs: [...REFS, refInfo("proposal/12", "proposal")],
    routes: (request) => {
      if (request.method === "GET") {
        if (request.url.startsWith("/api/v1/proposals?")) return json(200, page([]));
        return refRoute(request.url);
      }
      return options.save(request);
    },
  });
}

/** Waits until the modeler has mounted, the requests are answered and the working copy compiled. */
async function loaded(queryClient: QueryClient): Promise<void> {
  await modelerMounted();
  await queriesSettled(queryClient);
  await workingCopySettled();
}

async function openEditor(options: OpenOptions) {
  const app = await renderEditor(options);
  await loaded(app.queryClient);
  return app;
}

/** The one element `selector` matches; throws for none or several. */
function selected(selector: string): HTMLElement {
  const found = document.querySelectorAll<HTMLElement>(selector);
  if (found.length !== 1) throw new Error(`${found.length} elements match ${selector}`);
  return found[0] as HTMLElement;
}

function saveBar(): HTMLElement {
  return selected('section[aria-label="Ungespeicherte Änderungen"]');
}

function panel(): HTMLElement {
  return selected('aside[aria-label="Verknüpfung"]');
}

/** Waits until the text of the element `selector` matches contains `text`. */
function says(selector: string, text: string): Promise<true> {
  return shown(() => (document.querySelector(selector)?.textContent?.includes(text) ? true : null));
}

/** Waits until the save bar's text contains `text`. */
function saveBarSays(text: string): Promise<true> {
  return says('section[aria-label="Ungespeicherte Änderungen"]', text);
}

/** Waits until the page's header (the title and its subtitle) contains `text`. */
function headerSays(text: string): Promise<true> {
  return shown(() =>
    document.querySelector("h1")?.parentElement?.textContent?.includes(text) ? true : null,
  );
}

/** Waits until the dialog named `name` is open (by its title, not a role query over the page). */
function dialogNamed(name: string): Promise<HTMLElement> {
  return shown(() =>
    [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((dialog) => {
      const title = dialog.getAttribute("aria-labelledby");
      return title !== null && document.getElementById(title)?.textContent === name;
    }),
  );
}

/** Waits until no dialog is open. */
function dialogClosed(): Promise<true> {
  return shown(() => (document.querySelector('[role="dialog"]') === null ? true : null));
}

/** Waits until no request is in flight: the save's mutation and the queries it starts. */
async function requestsSettled(queryClient: QueryClient): Promise<void> {
  await holds(() => queryClient.isMutating() === 0);
  await queriesSettled(queryClient);
}

/** Waits until the page has done what a late answer started: requests and the working copy. */
async function pageSettled(queryClient: QueryClient): Promise<void> {
  await requestsSettled(queryClient);
  await workingCopySettled();
  await queriesSettled(queryClient);
}

function draw(xml: string) {
  modelerSurface.drawn = xml;
  act(() => modeler().onChange?.({ dirty: true, flowNodeIds: [], laneIds: [] }));
}

async function unlinkAngebot() {
  fireEvent.click(within(panel()).getByRole("button", { name: "Entfernen: Angebot" }));
  await workingCopySettled();
  await saveBarSays("1 Verknüpfung geändert");
  expect(
    (within(saveBar()).getByRole("button", { name: "Speichern" }) as HTMLButtonElement).disabled,
  ).toBe(false);
}

/** Opens the save dialog with Ctrl+S, once its save is prepared (the gate's verdict is in). */
async function openDialog(name: string): Promise<HTMLElement> {
  fireEvent.keyDown(document.body, { key: "s", ctrlKey: true });
  const dialog = await dialogNamed(name);
  await workingCopySettled();
  await shown(() => within(dialog).queryByText("Keine neuen Fehler"));
  return dialog;
}

/** Someone else moves main to `commit` with `files`, and the page refetches the ref. */
async function moveHead(queryClient: QueryClient, commit: string, files: FileSet) {
  served.commits.set(commit, files);
  surfaces.head = commit;
  await act(() => queryClient.invalidateQueries({ queryKey: refQueryKey("main") }));
}

/** The answer of a commit on main that wrote `paths`. */
function committed(...paths: string[]): Response {
  return json(201, {
    ref: "main",
    commit: OWN_COMMIT,
    files: paths.map((path) => ({ path, change: "modified" })),
  });
}

function saveButton(): HTMLButtonElement {
  return within(saveBar()).getByRole("button", { name: "Speichern" }) as HTMLButtonElement;
}

/** The page's header (the title and its subtitle). */
function header(): string {
  return document.querySelector("h1")?.parentElement?.textContent ?? "";
}

/** Holds every apply of the working copy until the returned function lets it go. */
function holdApply(): () => void {
  let apply: () => void = () => undefined;
  surfaces.hold = new Promise((resolve) => {
    apply = resolve;
  });
  return () => {
    surfaces.hold = undefined;
    apply();
  };
}

/** Lets the stale completion callback run (the navigation to the journey). */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

// The page, its lazy modeler and the working copy's compile of the example run once while the
// file loads, not inside the first test's timeout.
{
  const app = await renderEditor({ session: EXPERT, save: () => undefined });
  await warmUpSettled(
    loaded(app.queryClient),
    "did the modeler mount (modeler-stub) and is the working copy tracked (trackWorkingCopy)?",
  );
  leaveWarmUp(app);
}

describe("a process save answered after the dialog was closed", () => {
  test("a Key-User's proposal: the late answer does not leave the page with the newer drawing change; opened again meanwhile, it cannot be sent twice", async () => {
    const pending = deferred();
    const proposals: CreateProposalRequest[] = [];
    const { router, queryClient } = await openEditor({
      session: KEYUSER,
      save: (request) => {
        if (request.url !== "/api/v1/proposals") return undefined;
        proposals.push(request.body as CreateProposalRequest);
        return pending.answer;
      },
    });
    await unlinkAngebot();
    const dialog = await openDialog("Als Vorschlag speichern");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Titel des Vorschlags" }), {
      target: { value: "Ohne Angebot" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Vorschlag senden" }));
    await holds(() => proposals.length === 1);
    // "Abbrechen" stays enabled while the request is pending: the dialog closes.
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();
    // Opened again with nothing changed, the dialog shows the request it waits for: the same
    // change set cannot go out a second time.
    const again = await openDialog("Als Vorschlag speichern");
    fireEvent.change(within(again).getByRole("textbox", { name: "Titel des Vorschlags" }), {
      target: { value: "Noch einmal" },
    });
    const send = within(again).getByRole("button", { name: "Vorschlag wird gesendet …" });
    expect((send as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(send);
    expect(proposals).toHaveLength(1);
    fireEvent.click(within(again).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();
    // The user goes on editing: a task renamed on the canvas, not part of the proposal.
    draw(RENAMED);
    await saveBarSays("1 Aufgabe umbenannt");

    pending.release(json(201, proposal(13, { origin: "bpmn", createdBy: KEYUSER.user })));
    await pageSettled(queryClient);
    await settle();

    // The page with unsaved work is not left unasked; the rename is still unsaved there.
    expect(currentPath(router)).toBe(EDIT_PATH);
    expect(saveBar().textContent).toContain("1 Aufgabe umbenannt");
    // A status line links the new proposal's journey.
    const note = screen.getByText("Vorschlag #13 angelegt.").closest('[role="status"]');
    if (!(note instanceof HTMLElement)) throw new Error("no note");
    expect(
      within(note).getByRole("link", { name: "Zur Journey des Vorschlags" }).getAttribute("href"),
    ).toBe("/r/proposal%2F13/process/o2c");
    expect(proposals).toHaveLength(1);
  });

  test("an Expert's commit: the late answer does not leave the page with the newer drawing change", async () => {
    const pending = deferred();
    const commits: CommitChangesRequest[] = [];
    const { router, queryClient } = await openEditor({
      session: EXPERT,
      save: (request) => {
        if (request.url !== "/api/v1/refs/main/commits") return undefined;
        commits.push(request.body as CommitChangesRequest);
        return pending.answer;
      },
    });
    await unlinkAngebot();
    const dialog = await openDialog("Änderungen speichern");
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await holds(() => commits.length === 1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();
    draw(RENAMED);
    await saveBarSays("1 Aufgabe umbenannt");

    pending.release(
      json(201, {
        ref: "main",
        commit: OWN_COMMIT,
        files: [{ path: "departments/vertrieb/vertrieb.c4v", change: "modified" }],
      }),
    );
    await pageSettled(queryClient);
    await settle();

    // The commit carried only the link change; the rename made after it must not be dropped.
    expect(commits[0]?.changes.upsert.map((file) => file.path)).toEqual([
      "departments/vertrieb/vertrieb.c4v",
    ]);
    expect(currentPath(router)).toBe(EDIT_PATH);
    expect(saveBar().textContent).toContain("1 Aufgabe umbenannt");
    // The page moved on to its own commit, with the rename unsaved on top of it.
    expect(screen.getByText("aaaaaaa")).toBeTruthy();
    expect(screen.getByText("Gespeichert: main steht jetzt auf aaaaaaa.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("an Expert's commit of a drawing change, undone on the canvas before the answer: the canvas stays, the undo unsaved against the commit", async () => {
    const pending = deferred();
    const commits: CommitChangesRequest[] = [];
    const { router, queryClient } = await openEditor({
      session: EXPERT,
      save: (request) => {
        if (request.url !== "/api/v1/refs/main/commits") return undefined;
        commits.push(request.body as CommitChangesRequest);
        if (commits.length === 1) return pending.answer;
        return Promise.resolve(
          json(201, {
            ref: "main",
            commit: "b".repeat(40),
            files: [{ path: BPMN_FILE, change: "modified" }],
          }),
        );
      },
    });
    // A task renamed on the canvas, then the save: the commit carries that drawing.
    draw(RENAMED);
    await saveBarSays("1 Aufgabe umbenannt");
    await workingCopySettled();
    const dialog = await openDialog("Änderungen speichern");
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await holds(() => commits.length === 1);
    expect(commits[0]?.changes.upsert).toEqual([{ path: BPMN_FILE, content: RENAMED }]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();
    // Ctrl+Z until the command stack is empty: the modeler shows its import source again and
    // reports no change.
    modelerSurface.drawn = undefined;
    act(() => modeler().onChange?.({ dirty: false, flowNodeIds: [], laneIds: [] }));
    await saveBarSays("Keine ungespeicherten Änderungen");
    await workingCopySettled();

    served.commits.set(OWN_COMMIT, new Map(EXAMPLE_FILES).set(BPMN_FILE, RENAMED));
    surfaces.head = OWN_COMMIT;
    pending.release(
      json(201, {
        ref: "main",
        commit: OWN_COMMIT,
        files: [{ path: BPMN_FILE, change: "modified" }],
      }),
    );
    await headerSays("geladen auf Stand aaaaaaa");
    await pageSettled(queryClient);
    await settle();

    // The page moved to its own commit, but the canvas is still the user's: the drawing with the
    // rename undone, never the committed one imported over it.
    expect(currentPath(router)).toBe(EDIT_PATH);
    expect(modelerSurface.mounts).toBe(1);
    expect(modeler().xml).toBe(XML);
    // The undo is an unsaved drawing change against the commit: its "Angebot schreiben" is
    // "Angebot erstellen" on the canvas.
    await saveBarSays("1 Aufgabe umbenannt");
    expect(
      (within(saveBar()).getByRole("button", { name: "Verwerfen" }) as HTMLButtonElement).disabled,
    ).toBe(false);

    // The next save writes the drawing on the canvas onto the page's own commit.
    const next = await openDialog("Änderungen speichern");
    fireEvent.click(within(next).getByRole("button", { name: "Speichern" }));
    await holds(() => commits.length === 2);
    expect(commits[1]?.expectedParent).toBe(OWN_COMMIT);
    expect(commits[1]?.changes).toEqual({
      upsert: [{ path: BPMN_FILE, content: XML }],
      delete: [],
    });
  });

  test("an Expert's commit of a drawing change, discarded with 'Verwerfen' before the answer: the page loads its own commit, nothing unsaved", async () => {
    const pending = deferred();
    const commits: CommitChangesRequest[] = [];
    const { router, queryClient } = await openEditor({
      session: EXPERT,
      save: (request) => {
        if (request.url !== "/api/v1/refs/main/commits") return undefined;
        commits.push(request.body as CommitChangesRequest);
        return pending.answer;
      },
    });
    draw(RENAMED);
    await saveBarSays("1 Aufgabe umbenannt");
    await workingCopySettled();
    const dialog = await openDialog("Änderungen speichern");
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await holds(() => commits.length === 1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();
    // "Verwerfen" mounts another modeler on the loaded diagram: no canvas of the user's is left.
    modelerSurface.drawn = undefined;
    discardConfirmed(within(saveBar()).getByRole("button", { name: "Verwerfen" }));
    await modelerMounted(2);
    await saveBarSays("Keine ungespeicherten Änderungen");
    await workingCopySettled();

    served.commits.set(OWN_COMMIT, new Map(EXAMPLE_FILES).set(BPMN_FILE, RENAMED));
    surfaces.head = OWN_COMMIT;
    pending.release(
      json(201, {
        ref: "main",
        commit: OWN_COMMIT,
        files: [{ path: BPMN_FILE, change: "modified" }],
      }),
    );
    await headerSays("geladen auf Stand aaaaaaa");
    await pageSettled(queryClient);
    await settle();

    // The page shows what it saved, as a clean page that follows the ref's new head does.
    expect(currentPath(router)).toBe(EDIT_PATH);
    expect(modeler().xml).toBe(RENAMED);
    expect(saveBar().textContent).toContain("Keine ungespeicherten Änderungen");
  });

  test("an Expert's commit answered while a later link change is applying: the page moves once it has applied, the change kept", async () => {
    const pending = deferred();
    const commits: CommitChangesRequest[] = [];
    const { router, queryClient } = await openEditor({
      session: EXPERT,
      save: (request) => {
        if (request.url !== "/api/v1/refs/main/commits") return undefined;
        commits.push(request.body as CommitChangesRequest);
        return pending.answer;
      },
    });
    await unlinkAngebot();
    const dialog = await openDialog("Änderungen speichern");
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await holds(() => commits.length === 1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();
    // A second link change, held in the working copy while the answer comes.
    let apply: () => void = () => undefined;
    surfaces.hold = new Promise((resolve) => {
      apply = resolve;
    });
    fireEvent.click(within(panel()).getByRole("button", { name: "Entfernen: Kundenstamm" }));
    await says('aside[aria-label="Verknüpfung"]', "Änderung wird übernommen …");

    surfaces.head = OWN_COMMIT;
    pending.release(
      json(201, {
        ref: "main",
        commit: OWN_COMMIT,
        files: [{ path: "departments/vertrieb/vertrieb.c4v", change: "modified" }],
      }),
    );
    // The apply is held: the working copy cannot settle, the requests can.
    await requestsSettled(queryClient);
    await settle();
    // The page waits for the change before it moves to its own commit.
    expect(screen.queryByText("aaaaaaa")).toBeNull();
    surfaces.hold = undefined;
    apply();

    await headerSays("geladen auf Stand aaaaaaa");
    await pageSettled(queryClient);
    expect(currentPath(router)).toBe(EDIT_PATH);
    // The change made after the submit applied again on the page's own commit.
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    expect(screen.queryByText("Änderung wird übernommen …")).toBeNull();
  });

  test("'Aktualisieren' while a link change is still applying: the page moves to the new head once it has applied, the change kept", async () => {
    const { queryClient } = await openEditor({ session: EXPERT, save: () => undefined });
    await unlinkAngebot();
    // A second link change, held in the working copy while the ref moves.
    let apply: () => void = () => undefined;
    surfaces.hold = new Promise((resolve) => {
      apply = resolve;
    });
    fireEvent.click(within(panel()).getByRole("button", { name: "Entfernen: Kundenstamm" }));
    await says('aside[aria-label="Verknüpfung"]', "Änderung wird übernommen …");

    // Someone else commits on main, and the page refetches the ref.
    served.commits.set(NEXT, NOTED_FILES);
    surfaces.head = NEXT;
    await act(() => queryClient.invalidateQueries({ queryKey: refQueryKey("main") }));
    const rebase = await dialogNamed("main wurde inzwischen geändert");
    fireEvent.click(within(rebase).getByRole("button", { name: "Aktualisieren" }));
    await dialogClosed();
    await requestsSettled(queryClient);
    await settle();
    // The page waits for the change before it moves to the new head.
    expect(document.querySelector("h1")?.parentElement?.textContent).not.toContain("9b31e07");
    surfaces.hold = undefined;
    apply();

    await headerSays("geladen auf Stand 9b31e07");
    await pageSettled(queryClient);
    // Both changes applied again on the new head, also the one that was still applying.
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    expect(screen.queryByText("Änderung wird übernommen …")).toBeNull();
    expect(within(panel()).queryByRole("button", { name: "Entfernen: Angebot" })).toBeNull();
    expect(within(panel()).queryByRole("button", { name: "Entfernen: Kundenstamm" })).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  test("an Expert's commit answered after a later link change, the ref's refetch still on the old head: the page stays on its own commit, the change kept", async () => {
    const pending = deferred();
    const commits: CommitChangesRequest[] = [];
    const { router, queryClient } = await openEditor({
      session: EXPERT,
      save: (request) => {
        if (request.url !== "/api/v1/refs/main/commits") return undefined;
        commits.push(request.body as CommitChangesRequest);
        return pending.answer;
      },
    });
    await unlinkAngebot();
    const dialog = await openDialog("Änderungen speichern");
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await holds(() => commits.length === 1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();
    // A second link change, applied before the answer: links only, the drawing as loaded.
    fireEvent.click(within(panel()).getByRole("button", { name: "Entfernen: Kundenstamm" }));
    await workingCopySettled();
    await saveBarSays("1 Verknüpfung geändert");

    // The commit holds the first change; the ref's refetch still names the old head.
    const sent = commits[0]?.changes.upsert[0];
    if (sent === undefined) throw new Error("nothing was sent");
    served.commits.set(OWN_COMMIT, new Map(EXAMPLE_FILES).set(sent.path, sent.content));
    pending.release(json(201, { ref: "main", commit: OWN_COMMIT, files: [] }));
    await headerSays("geladen auf Stand aaaaaaa");
    await pageSettled(queryClient);
    await settle();

    // The page stays on its own commit, the later change applied there and still unsaved.
    expect(currentPath(router)).toBe(EDIT_PATH);
    expect(document.querySelector("h1")?.parentElement?.textContent).toContain("aaaaaaa");
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    expect(within(panel()).queryByRole("button", { name: "Entfernen: Kundenstamm" })).toBeNull();
    const save = within(saveBar()).getByRole("button", { name: "Speichern" }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
  });

  test("a proposal rewound to the parent of the page's own commit after the ref caught up: the page offers the update, and the next save goes through", async () => {
    const pending = deferred();
    const sent: CommitToProposalRequest[] = [];
    const { router, queryClient } = await openEditor({
      session: EXPERT,
      url: `${PROPOSAL_EDIT_PATH}?task=Task_Auftrag`,
      save: (request) => {
        if (request.url !== "/api/v1/proposals/12/commits") return undefined;
        const body = request.body as CommitToProposalRequest;
        sent.push(body);
        if (sent.length === 1) return pending.answer;
        const head = surfaces.head ?? EXAMPLE_COMMIT;
        return Promise.resolve(
          body.expectedHead === head
            ? json(200, proposal(12, { head: "b".repeat(40) }))
            : json(409, { code: "proposal_changed", message: "x" }),
        );
      },
    });
    await unlinkAngebot();
    const dialog = await openDialog("Änderungen speichern");
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await holds(() => sent.length === 1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();
    draw(RENAMED);
    await saveBarSays("1 Aufgabe umbenannt");

    // The commit is the proposal's head, and the ref's refetch says so.
    const change = sent[0]?.changes.upsert[0];
    if (change === undefined) throw new Error("nothing was sent");
    served.commits.set(OWN_COMMIT, new Map(EXAMPLE_FILES).set(change.path, change.content));
    surfaces.head = OWN_COMMIT;
    pending.release(json(200, proposal(12, { head: OWN_COMMIT })));
    await headerSays("aaaaaaa");
    await pageSettled(queryClient);
    await settle();

    // Someone rewinds the proposal to the commit the page's own one was made on: a real move.
    surfaces.head = undefined;
    await act(() => queryClient.invalidateQueries({ queryKey: refQueryKey("proposal/12") }));
    const rebase = await shown(() => document.querySelector<HTMLElement>('[role="dialog"]'));
    fireEvent.click(within(rebase).getByRole("button", { name: "Aktualisieren" }));
    await dialogClosed();
    await pageSettled(queryClient);

    // The next save goes onto the rewound head and goes through.
    const again = await openDialog("Änderungen speichern");
    fireEvent.click(within(again).getByRole("button", { name: "Speichern" }));
    await holds(() => currentPath(router) === "/r/proposal%2F12/process/o2c");
    expect(sent).toHaveLength(2);
    expect(sent[1]?.expectedHead).toBe(EXAMPLE_COMMIT);
  });

  test("an Expert's commit without later changes: the late answer opens the journey", async () => {
    const pending = deferred();
    const commits: CommitChangesRequest[] = [];
    const { router, queryClient } = await openEditor({
      session: EXPERT,
      save: (request) => {
        if (request.url !== "/api/v1/refs/main/commits") return undefined;
        commits.push(request.body as CommitChangesRequest);
        return pending.answer;
      },
    });
    await unlinkAngebot();
    const dialog = await openDialog("Änderungen speichern");
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await holds(() => commits.length === 1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();

    pending.release(
      json(201, {
        ref: "main",
        commit: OWN_COMMIT,
        files: [{ path: "departments/vertrieb/vertrieb.c4v", change: "modified" }],
      }),
    );
    // As when the dialog stays open: everything is saved, the journey opens.
    await holds(() => currentPath(router) === "/r/main/process/o2c");
    expect(queryClient.isMutating()).toBe(0);
  });
  test("a new diagram's first commit: the page moves to it and edits the committed .bpmn, the later drawing unsaved", async () => {
    const pending = deferred();
    const commits: CommitChangesRequest[] = [];
    const { router, queryClient } = await openEditor({
      session: EXPERT,
      url: NEW_EDIT_PATH,
      files: NEW_FILES,
      save: (request) => {
        if (request.url !== "/api/v1/refs/main/commits") return undefined;
        commits.push(request.body as CommitChangesRequest);
        if (commits.length === 1) return pending.answer;
        return Promise.resolve(
          json(201, {
            ref: "main",
            commit: "b".repeat(40),
            files: [{ path: NEW_FILE, change: "modified" }],
          }),
        );
      },
    });
    expect(modeler().xml).toBe(TEMPLATE);
    // A task drawn on the template, then the first save: the new .bpmn and the .c4v naming it.
    draw(WITH_TASK);
    await saveBarSays("1 Aufgabe neu");
    await workingCopySettled();
    const dialog = await openDialog("Änderungen speichern");
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await holds(() => commits.length === 1);
    expect(commits[0]?.expectedParent).toBe(EXAMPLE_COMMIT);
    expect(commits[0]?.changes.upsert).toEqual([
      { path: NEW_FILE, content: WITH_TASK },
      { path: VERTRIEB, content: NAMED },
    ]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();
    // The user goes on drawing: the pool renamed, not part of the commit.
    draw(POOL_RENAMED);

    served.commits.set(OWN_COMMIT, COMMITTED_FILES);
    surfaces.head = OWN_COMMIT;
    pending.release(
      json(201, {
        ref: "main",
        commit: OWN_COMMIT,
        files: [
          { path: NEW_FILE, change: "added" },
          { path: VERTRIEB, change: "modified" },
        ],
      }),
    );
    await requestsSettled(queryClient);
    // The page moved to its own commit and loaded it: its compile, its files, the working copy.
    await headerSays("geladen auf Stand aaaaaaa");
    await pageSettled(queryClient);

    expect(currentPath(router)).toBe(NEW_EDIT_PATH);
    // The drawing made after the submit stays and is unsaved; the diagram is no longer new, and
    // the save bar compares with the committed .bpmn: the task drawn before the commit is saved.
    expect(modelerSurface.mounts).toBe(1);
    await saveBarSays("Ungespeicherte Änderungen am Diagramm");
    expect(saveBar().textContent).not.toContain("Neues Diagramm");
    expect(saveBar().textContent).not.toContain("Aufgabe");
    expect(
      (within(saveBar()).getByRole("button", { name: "Verwerfen" }) as HTMLButtonElement).disabled,
    ).toBe(false);

    // The next save sends the drawing against the committed file: the .bpmn changed, nothing new.
    const next = await openDialog("Änderungen speichern");
    const rows = within(within(next).getByRole("region", { name: "Dateien" }))
      .getAllByRole("listitem")
      .map((row) => row.textContent);
    expect(rows).toEqual([`${NEW_FILE}geändert`]);
    fireEvent.click(within(next).getByRole("button", { name: "Speichern" }));
    await holds(() => commits.length === 2);
    expect(commits[1]?.expectedParent).toBe(OWN_COMMIT);
    expect(commits[1]?.changes).toEqual({
      upsert: [{ path: NEW_FILE, content: POOL_RENAMED }],
      delete: [],
    });
    // Nothing changed since: saved, the journey opens.
    await holds(() => currentPath(router) === "/r/main/process/reklamation");
  });
});

describe("a late answer finds another page", () => {
  const send = async (dialog: HTMLElement) => {
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Titel des Vorschlags" }), {
      target: { value: "Ohne Angebot" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Vorschlag senden" }));
  };

  test("a proposal answered after the page moved to another head: no note, no navigation, the work kept", async () => {
    const pending = deferred();
    let sent = 0;
    const { router, queryClient } = await openEditor({
      session: KEYUSER,
      save: (request) => {
        if (request.url !== "/api/v1/proposals") return undefined;
        sent += 1;
        return pending.answer;
      },
    });
    await unlinkAngebot();
    const dialog = await openDialog("Als Vorschlag speichern");
    await send(dialog);
    await holds(() => sent === 1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();
    await moveHead(queryClient, NEXT, NOTED_FILES);
    const rebase = await dialogNamed("main wurde inzwischen geändert");
    fireEvent.click(within(rebase).getByRole("button", { name: "Aktualisieren" }));
    await headerSays("geladen auf Stand 9b31e07");
    await queriesSettled(queryClient);
    await workingCopySettled();

    pending.release(json(201, proposal(13, { origin: "bpmn", createdBy: KEYUSER.user })));
    await pageSettled(queryClient);
    await settle();

    expect(currentPath(router)).toBe(EDIT_PATH);
    expect(screen.queryByText("Vorschlag #13 angelegt.")).toBeNull();
    expect(header()).toContain("geladen auf Stand 9b31e07");
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    expect(saveButton().disabled).toBe(false);
  });

  test("a proposal answered after the user left the page: the page they are on stays", async () => {
    const pending = deferred();
    let sent = 0;
    const { router, queryClient } = await openEditor({
      session: KEYUSER,
      save: (request) => {
        if (request.url !== "/api/v1/proposals") return undefined;
        sent += 1;
        return pending.answer;
      },
    });
    await unlinkAngebot();
    const dialog = await openDialog("Als Vorschlag speichern");
    await send(dialog);
    await holds(() => sent === 1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();
    act(() => void router.navigate({ to: "/r/$ref/process", params: { ref: "main" } }));
    const leave = await dialogNamed("Änderungen verwerfen?");
    fireEvent.click(within(leave).getByRole("button", { name: "Verwerfen" }));
    await holds(() => currentPath(router) === "/r/main/process");

    pending.release(json(201, proposal(13, { origin: "bpmn", createdBy: KEYUSER.user })));
    await requestsSettled(queryClient);
    await settle();
    expect(currentPath(router)).toBe("/r/main/process");
  });

  test("the note of a proposal goes with 'Verwerfen'", async () => {
    const pending = deferred();
    let sent = 0;
    const { queryClient } = await openEditor({
      session: KEYUSER,
      save: (request) => {
        if (request.url !== "/api/v1/proposals") return undefined;
        sent += 1;
        return pending.answer;
      },
    });
    await unlinkAngebot();
    const dialog = await openDialog("Als Vorschlag speichern");
    await send(dialog);
    await holds(() => sent === 1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();
    draw(RENAMED);
    await saveBarSays("1 Aufgabe umbenannt");
    pending.release(json(201, proposal(13, { origin: "bpmn", createdBy: KEYUSER.user })));
    await shown(() => screen.queryByText("Vorschlag #13 angelegt."));
    await pageSettled(queryClient);

    modelerSurface.drawn = undefined;
    discardConfirmed(within(saveBar()).getByRole("button", { name: "Verwerfen" }));
    await modelerMounted(2);
    expect(screen.queryByText("Vorschlag #13 angelegt.")).toBeNull();
  });

  test("a drawing changed after the submit that cannot be read: never taken for 'nothing changed'", async () => {
    const pending = deferred();
    const commits: CommitChangesRequest[] = [];
    const { router, queryClient } = await openEditor({
      session: EXPERT,
      save: (request) => {
        if (request.url !== "/api/v1/refs/main/commits") return undefined;
        commits.push(request.body as CommitChangesRequest);
        return pending.answer;
      },
    });
    await unlinkAngebot();
    const dialog = await openDialog("Änderungen speichern");
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await holds(() => commits.length === 1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();
    draw(RENAMED);
    await saveBarSays("1 Aufgabe umbenannt");

    modelerSurface.unreadable = true;
    pending.release(committed(VERTRIEB));
    await headerSays("aaaaaaa");
    await pageSettled(queryClient);
    await settle();
    expect(currentPath(router)).toBe(EDIT_PATH);
    expect(saveBar().textContent).not.toContain("Keine ungespeicherten Änderungen");
  });

  test("without a modeler change since the submit the drawing is not read a second time", async () => {
    const pending = deferred();
    const commits: CommitChangesRequest[] = [];
    const { router } = await openEditor({
      session: EXPERT,
      save: (request) => {
        if (request.url !== "/api/v1/refs/main/commits") return undefined;
        commits.push(request.body as CommitChangesRequest);
        return pending.answer;
      },
    });
    draw(RENAMED);
    await saveBarSays("1 Aufgabe umbenannt");
    await workingCopySettled();
    const dialog = await openDialog("Änderungen speichern");
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await holds(() => commits.length === 1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();
    const reads = modelerSurface.reads.length;
    pending.release(committed(BPMN_FILE));
    await holds(() => currentPath(router) === "/r/main/process/o2c");
    expect(modelerSurface.reads).toHaveLength(reads);
  });
});

describe("the ref moves on under unsaved work", () => {
  test("a third head while 'Aktualisieren' waits for a link change: the pick is dropped, the dialog asks again", async () => {
    const { queryClient } = await openEditor({ session: EXPERT, save: () => undefined });
    await unlinkAngebot();
    const apply = holdApply();
    fireEvent.click(within(panel()).getByRole("button", { name: "Entfernen: Kundenstamm" }));
    await says('aside[aria-label="Verknüpfung"]', "Änderung wird übernommen …");
    await moveHead(queryClient, NEXT, NOTED_FILES);
    const rebase = await dialogNamed("main wurde inzwischen geändert");
    fireEvent.click(within(rebase).getByRole("button", { name: "Aktualisieren" }));
    await dialogClosed();

    await moveHead(queryClient, LATER, NOTED_FILES);
    const again = await dialogNamed("main wurde inzwischen geändert");
    expect(again.textContent).toContain("main steht jetzt auf 4c2d8aa");
    apply();
    await pageSettled(queryClient);
    await settle();
    // Neither head was picked for the page: it is where it was.
    expect(header()).toContain(`geladen auf Stand ${EXAMPLE_COMMIT.slice(0, 7)}`);

    fireEvent.click(within(again).getByRole("button", { name: "Aktualisieren" }));
    await headerSays("geladen auf Stand 4c2d8aa");
    await pageSettled(queryClient);
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    expect(within(panel()).queryByRole("button", { name: "Entfernen: Angebot" })).toBeNull();
    expect(within(panel()).queryByRole("button", { name: "Entfernen: Kundenstamm" })).toBeNull();
  });

  test("each opening compares the drawing as it is then: 'Abbrechen', a change on the canvas, 'Speichern'", async () => {
    const { queryClient } = await openEditor({ session: EXPERT, save: () => undefined });
    await unlinkAngebot();
    await moveHead(queryClient, NEXT, THEIRS_FILES);
    const rebase = await dialogNamed("main wurde inzwischen geändert");
    expect(rebase.textContent).not.toContain("auf beiden Seiten geändert");
    expect(rebase.textContent).toContain(BPMN_FILE);
    fireEvent.click(within(rebase).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();
    draw(RENAMED);
    await saveBarSays("1 Aufgabe umbenannt");
    await workingCopySettled();
    fireEvent.keyDown(document.body, { key: "s", ctrlKey: true });
    const again = await dialogNamed("main wurde inzwischen geändert");
    expect(again.textContent).toContain("auf beiden Seiten geändert");
  });

  test("only the links are the user's: the modeler gets the head's diagram without a remount, the links apply again", async () => {
    const { queryClient } = await openEditor({ session: EXPERT, save: () => undefined });
    await unlinkAngebot();
    await moveHead(queryClient, NEXT, THEIRS_FILES);
    const rebase = await dialogNamed("main wurde inzwischen geändert");
    fireEvent.click(within(rebase).getByRole("button", { name: "Aktualisieren" }));
    await headerSays("geladen auf Stand 9b31e07");
    await pageSettled(queryClient);
    expect(modelerSurface.mounts).toBe(1);
    expect(modeler().xml).toBe(THEIRS);
    expect(saveBar().textContent).toContain("1 ungespeicherte Änderung");
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    expect(within(panel()).queryByRole("button", { name: "Entfernen: Angebot" })).toBeNull();
  });

  test("a link waits for the import and 'Aktualisieren' brings another diagram: nothing is redrawn, the save is on again", async () => {
    const { user, queryClient } = await openEditor({ session: EXPERT, save: () => undefined });
    modelerSurface.types.set("Task_Auftrag", "bpmn:UserTask");
    let finish = () => {};
    modelerSurface.importing = new Promise<void>((resolve) => {
      finish = resolve;
    });
    act(() => modelerSurface.reimport());
    within(panel())
      .getByRole("button", { name: /^Beschrieben in Prozess/ })
      .focus();
    await user.keyboard("{Enter}");
    const field = await shown(() => screen.queryByRole("combobox", { name: "Prozesse suchen" }));
    await shown(() => (document.activeElement === field ? true : null));
    await user.keyboard("logistik{Enter}");
    await workingCopySettled();
    await saveBarSays("1 Verknüpfung geändert");
    expect(saveButton().disabled).toBe(true);

    await moveHead(queryClient, NEXT, THEIRS_FILES);
    const rebase = await dialogNamed("main wurde inzwischen geändert");
    fireEvent.click(within(rebase).getByRole("button", { name: "Aktualisieren" }));
    await headerSays("geladen auf Stand 9b31e07");
    await pageSettled(queryClient);
    await act(async () => finish());
    await pageSettled(queryClient);
    expect(modelerSurface.retyped).toEqual([]);
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    expect(saveButton().disabled).toBe(false);
  });
});
