// The process editor's save (web-process-editor-save) with the bpmn-js surfaces stubbed (the
// modeler's `saveXML` answers the drawing a test sets) and the working copies compiled in
// process (jsdom has no Worker), against a server whose per-ref routes follow a moving head:
// a links-only save sends the `.c4v` alone, a drawing change sends the `.bpmn` too (ADR-0025),
// also the call activity a link to a process draws (undone, the `.c4v` alone again),
// links of deleted tasks are removed before saving and listed, Key-Users propose
// (`createProposal`) or add to their own proposal (`commitToProposal`), Experts commit
// (`commitChanges`), all with origin `bpmn`; compile_errors, 403, a gone proposal head (the
// restore note in de and en, no reload), a session that ends under unsaved work (401: the
// editor stays, "Sitzung beendet" in de and en, the save after a sign-in in another tab, another
// user's session or changed grants not taken over until the work is saved or discarded, also
// when the session query reads it by another way, and a selection kept out of the URL meanwhile),
// a sign-out that asks first, Ctrl+S that leaves an open dialog alone, a head that lost the
// process (the work stays)
// and ref_changed (the link changes applied again on
// the new head, a `.bpmn` changed on both sides picked by the user, the save bar counting against
// the new head after "Meine Fassung", and the orphans, the 'neu' chips and "Verwerfen" using the
// new head's drawing); a refetch with a newer head under
// unsaved work opens the rebase dialog without a save, once per head; success opens the
// journey. No hard-coded strings in the dialog.
//
// Every wait ends on the page's state, never on `waitFor`'s one second: `settled()` waits
// until no request is in flight, the modeler's last change is read (the drawing's debounce), no
// save is being prepared and the working copy has answered everything; the route after a save, a
// closed dialog and a lazily mounted note are awaited on every change of the document (`shown`);
// a dialog button is clicked once it takes pointer events (`clickWhenReady` of test/pointer.ts).
// The journey's layout is not drawn here (the page reads its data,
// views and diagram-ui test the layout), so a test does less work on a busy CI runner; for the
// same reason the page is warmed up once while the file loads, and so are the server's compiles
// of the new heads the ref_changed tests serve.
import type {
  CommitChangesRequest,
  CommitToProposalRequest,
  CreateProposalRequest,
  Session,
} from "@c4visual/api-contract";
import { parseBpmn } from "@c4visual/bpmn";
import type { BpmnModelerViewProps, BpmnTaskType } from "@c4visual/diagram-ui";
import { type CompileResult, compile } from "@c4visual/engine";
import { type LocaleResources, resources } from "@c4visual/i18n";
import type { Process, ProcessStep } from "@c4visual/model";
import type { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import { describe, expect, test, vi } from "vitest";
import { orphanCount, orphanedLinks } from "../src/features/process-edit/live-findings";
import {
  diagramChanges,
  laneChanges,
  linkChanges,
  orphanOperations,
  processFileChanges,
  processProposalRequest,
  processSaveMode,
  unsavedCounts,
} from "../src/features/process-edit/save";
import { createI18n } from "../src/i18n";
import { refQueryKey } from "../src/lib/api";
import { dialogButton, discardConfirmed, discardDialog } from "./discard";
import { drawingsRead, onDrawingChange } from "./drawing-probe";
import { warmUpSettled } from "./editor-warm-up";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import {
  type ApiRequest,
  apiCalls,
  apiErrorResponse,
  currentPath,
  json,
  leaveWarmUp,
  REFS,
  type RenderAppOptions,
  refInfo,
  renderApp,
  session,
} from "./helpers";
import { clickWhenReady } from "./pointer";
import { page, proposal } from "./proposal-fixtures";
import { holds, macrotask, queriesSettled, shown, until } from "./settle";
import { workingCopyFiles, workingCopySettled } from "./working-copy-probe";

const surfaces = vi.hoisted(() => ({
  modeler: undefined as BpmnModelerViewProps | undefined,
  /** What the stub's `saveXML` answers; `undefined`: the imported diagram. */
  drawing: undefined as string | undefined,
  mounts: 0,
  /** Whether "Speichern" was enabled at each `retypeTask`, in order. */
  savable: [] as boolean[],
  /** The diagram each mount imported, in order. */
  imports: [] as string[],
  /** Called after every mount (`modelerMounts`). */
  mounted: new Set<() => void>(),
}));

/**
 * What the page is still doing, besides its requests, its drawings (`test/drawing-probe.ts`) and
 * the working copy (`settled`).
 */
const busy = vi.hoisted(() => ({
  /** Save preparations (`prepareProcessSave`) started, and those still running. */
  prepares: 0,
  preparing: 0,
  listeners: new Set<() => void>(),
  changed() {
    for (const listener of [...this.listeners]) listener();
  },
}));

// The editor asks for the journey without its layout, but a save leaves for the journey
// page, which lays it out: these tests check where the save leads, not the drawing, and ELK's
// layout was most of a ref_changed test's time. views and diagram-ui test the layout.
vi.mock("@c4visual/views", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@c4visual/views")>();
  return {
    ...actual,
    layoutView: async (graph: Parameters<typeof actual.layoutView>[0]) => graph,
  };
});

vi.mock("../src/features/working-copy/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/features/working-copy/client")>();
  const { trackWorkingCopy } = await import("./working-copy-probe");
  return {
    ...actual,
    createWorkingCopyClient: (...args: Parameters<typeof actual.createWorkingCopyClient>) =>
      trackWorkingCopy(actual.createWorkingCopyClient(...args)),
  };
});

// The in-process working copy compiles an update on the next turn, not after the worker's
// `UPDATE_DEBOUNCE_MS`: a test that waits for the compile of a drawing does not wait the debounce
// too. Updates that arrive in one turn are still folded into one compile.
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

// The drawing is read `DRAWING_DEBOUNCE_MS` after a modeler change, then parsed: unread until the
// drawing `useDrawing` returns is the one of its newest `revision` (`test/drawing-probe.ts`).
vi.mock("../src/features/process-edit/drawing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/features/process-edit/drawing")>();
  const { trackDrawing } = await import("./drawing-probe");
  return { ...actual, useDrawing: trackDrawing(actual.useDrawing) };
});

vi.mock("../src/features/process-edit/save-prepare", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/features/process-edit/save-prepare")>();
  return {
    ...actual,
    prepareProcessSave(input: Parameters<typeof actual.prepareProcessSave>[0]) {
      busy.prepares += 1;
      busy.preparing += 1;
      busy.changed();
      return actual.prepareProcessSave(input).finally(() => {
        busy.preparing -= 1;
        busy.changed();
      });
    },
  };
});

vi.mock("@c4visual/diagram-ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@c4visual/diagram-ui")>();
  const { useEffect, useImperativeHandle, useRef } = await import("react");
  return {
    ...actual,
    BpmnView: () => <figure data-testid="bpmn-view" />,
    BpmnModelerView: function StubModeler(props: BpmnModelerViewProps) {
      surfaces.modeler = props;
      const latest = useRef(props);
      latest.current = props;
      useImperativeHandle(props.ref, () => ({
        saveXML: async () => surfaces.drawing ?? latest.current.xml,
        scrollTo: () => true,
        focusCanvas: () => true,
        zoom: () => true,
        fit: () => true,
        zoomLevel: () => 1,
        isLoaded: () => true,
        elementType: (id: string) => drawnType(surfaces.drawing ?? latest.current.xml, id),
        retypeTask: (id: string, type: BpmnTaskType) => {
          surfaces.savable.push(!saveButton().disabled);
          surfaces.drawing = drawnAs(surfaces.drawing ?? latest.current.xml, id, type);
          latest.current.onChange?.({ dirty: true, flowNodeIds: [], laneIds: [] });
          return true;
        },
      }));
      useEffect(() => {
        surfaces.mounts += 1;
        surfaces.imports.push(latest.current.xml);
        latest.current.onChange?.({ dirty: false, flowNodeIds: [], laneIds: [] });
        for (const notify of [...surfaces.mounted]) notify();
      }, []);
      return <figure data-testid="bpmn-modeler" aria-label={props.label} />;
    },
  };
});

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const BPMN_FILE = "departments/vertrieb/processes/order-to-cash.bpmn";
const ORIGINAL = EXAMPLE_FILES.get(VERTRIEB) ?? "";
const XML = EXAMPLE_FILES.get(BPMN_FILE) ?? "";
const NEXT = `9b31e07${"0".repeat(33)}`;
const KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });
const EXPERT = session({ role: "expert" });

/** The links of Task_Auftrag after "Entfernen: Angebot". */
const WITHOUT_ANGEBOT = ORIGINAL.replace("      reads angebot, kunde\n", "      reads kunde\n");

/** Task_Auftrag described in Logistik's process. */
const CALLING = ORIGINAL.replace(
  "      writes kundenauftrag\n",
  "      writes kundenauftrag\n      calls ware_annehmen\n",
);

/** The drawing with one task renamed on the canvas. */
const RENAMED = XML.replace('name="Angebot erstellen"', 'name="Angebot schreiben"');

/** The drawing with Task_Auftrag made a plain task through the replace menu. */
const RETYPED = drawnAs(XML, "Task_Auftrag", "bpmn:Task");

/** The drawing with Task_Auftrag as a call activity: linked to a process. */
const CALLED = drawnAs(XML, "Task_Auftrag", "bpmn:CallActivity");

/** The BPMN type element `id` has in `xml` (the stub's `elementType`). */
function drawnType(xml: string, id: string): string | undefined {
  const tag = new RegExp(`<bpmn:(\\w+) id="${id}"`).exec(xml)?.[1];
  return tag === undefined ? undefined : `bpmn:${tag.charAt(0).toUpperCase()}${tag.slice(1)}`;
}

/** `xml` with element `id` as `type`, only its tag changed, as the modeler's `retypeTask` does. */
function drawnAs(xml: string, id: string, type: BpmnTaskType): string {
  const name = type.slice("bpmn:".length);
  const tag = `bpmn:${name.charAt(0).toLowerCase()}${name.slice(1)}`;
  return xml.replace(
    new RegExp(`<(bpmn:\\w+) id="${id}"([\\s\\S]*?)</\\1>`),
    `<${tag} id="${id}"$2</${tag}>`,
  );
}

/**
 * The drawing with Rechnung before Versand: the same flow ids reconnected, as bpmn-js keeps a flow's
 * id when an end is dragged to another shape. Task ids, names and shapes stay.
 */
const REORDERED = XML.replace(
  'id="Flow_5" sourceRef="Task_Kommissionieren" targetRef="Task_Versand"',
  'id="Flow_5" sourceRef="Task_Kommissionieren" targetRef="Task_Rechnung"',
)
  .replace(
    'id="Flow_6" sourceRef="Task_Versand" targetRef="Task_Rechnung"',
    'id="Flow_6" sourceRef="Task_Rechnung" targetRef="Task_Versand"',
  )
  .replace(
    'id="Flow_7" sourceRef="Task_Rechnung" targetRef="EndEvent_Abgeschlossen"',
    'id="Flow_7" sourceRef="Task_Versand" targetRef="EndEvent_Abgeschlossen"',
  );

/** The drawing with Task_Auftragsbestaetigung deleted (its flows joined), as bpmn-js leaves it. */
const DELETED = XML.replace(
  /\s*<bpmn:flowNodeRef>Task_Auftragsbestaetigung<\/bpmn:flowNodeRef>/,
  "",
)
  .replace(/\s*<bpmn:sendTask id="Task_Auftragsbestaetigung"[\s\S]*?<\/bpmn:sendTask>/, "")
  .replace(/\s*<bpmn:sequenceFlow id="Flow_4"[^>]*\/>/, "")
  .replace('targetRef="Task_Auftragsbestaetigung"', 'targetRef="Task_Kommissionieren"')
  .replace("<bpmn:incoming>Flow_4</bpmn:incoming>", "<bpmn:incoming>Flow_3</bpmn:incoming>")
  .replace(/\s*<bpmndi:BPMNShape id="Task_Auftragsbestaetigung_di"[\s\S]*?<\/bpmndi:BPMNShape>/, "")
  .replace(/\s*<bpmndi:BPMNEdge id="Flow_4_di"[\s\S]*?<\/bpmndi:BPMNEdge>/, "");

/** main after someone else committed another file meanwhile. */
const NOTED_FILES: ReadonlyMap<string, string> = new Map(EXAMPLE_FILES).set(
  "catalog/notes.c4v",
  "// Notiz von nebenan\n",
);

/** vertrieb.c4v once someone else declared their own messe_app in the department meanwhile. */
const TAKEN = ORIGINAL.replace(
  "  // A process with BPMN",
  '  local system messe_app "Messe-App (alt)" {}\n\n  // A process with BPMN',
);

/** The drawing with Kommissionieren renamed by someone else meanwhile. */
const THEIRS_RENAMED = XML.replace('name="Kommissionieren"', 'name="Ware kommissionieren"');

/** main once someone else gave the process another id meanwhile (F2): `o2c` is gone there. */
const RENAMED_ID_FILES: ReadonlyMap<string, string> = new Map(EXAMPLE_FILES).set(
  VERTRIEB,
  ORIGINAL.replace('process o2c "Order-to-Cash"', 'process o2c_neu "Order-to-Cash"'),
);

// --- the server ---------------------------------------------------------------------------------

interface Server {
  /** The branch head the per-ref routes answer with (a commit id answers its own tree). */
  head: string;
  readonly trees: Map<string, ReadonlyMap<string, string>>;
  readonly commits: CommitChangesRequest[];
  readonly proposals: CreateProposalRequest[];
  readonly proposalCommits: { readonly number: string; readonly body: CommitToProposalRequest }[];
}

/**
 * Each tree's compile, once per worker. Keyed by what the tree changes against the example, not by
 * the commit id: the tests give `NEXT` trees of their own, and a cache by id answered a later test
 * with an earlier test's model. Tests with the same tree share its compile.
 */
const compiles = new Map<string, Promise<CompileResult>>();

function treeKey(files: ReadonlyMap<string, string>): string {
  const changed = [...files].filter(([path, content]) => EXAMPLE_FILES.get(path) !== content);
  const deleted = [...EXAMPLE_FILES.keys()].filter((path) => !files.has(path));
  return JSON.stringify([changed.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)), deleted]);
}

function compiledAt(server: Server, commit: string): Promise<CompileResult> {
  const files = server.trees.get(commit);
  if (files === undefined) throw new Error(`no tree ${commit}`);
  return compiledTree(files);
}

/** The compile of `files`, once per worker (`compiles`). */
function compiledTree(files: ReadonlyMap<string, string>): Promise<CompileResult> {
  const key = treeKey(files);
  let result = compiles.get(key);
  if (result === undefined) {
    result = files === EXAMPLE_FILES ? compiledExample() : compile(files);
    compiles.set(key, result);
  }
  return result;
}

// The new heads the ref_changed tests serve, compiled while the file loads: on a busy CI runner
// the first test that served one spent part of its timeout on the server's compile.
for (const tree of [
  NOTED_FILES,
  new Map(EXAMPLE_FILES).set(VERTRIEB, TAKEN),
  new Map(EXAMPLE_FILES).set(BPMN_FILE, THEIRS_RENAMED),
  RENAMED_ID_FILES,
]) {
  await compiledTree(tree);
}

const REF_ROUTE =
  /^\/api\/v1\/refs\/([^/?]+)\/(model|diagnostics|workspace|files\/([^/?]+))(?:\?.*)?$/;
const PROPOSAL_COMMITS = /^\/api\/v1\/proposals\/([0-9]+)\/commits$/;

function refAnswer(server: Server, url: string): Promise<Response> | undefined {
  const match = REF_ROUTE.exec(url);
  return match === null ? undefined : refRoute(server, match);
}

async function refRoute(server: Server, match: RegExpExecArray): Promise<Response> {
  const ref = decodeURIComponent(match[1] ?? "");
  const commit = server.trees.has(ref) ? ref : server.head;
  const files = server.trees.get(commit) ?? new Map<string, string>();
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
  const result = await compiledAt(server, commit);
  if (match[2] === "diagnostics") return json(200, { commit, diagnostics: result.diagnostics });
  return json(200, {
    commit,
    model: result.model,
    stepSequences: result.stepSequences,
    bpmnCoverage: result.bpmnCoverage,
  });
}

interface OpenOptions {
  readonly url?: string;
  readonly session?: Session;
  /** The loaded commit's files, instead of the example's. */
  readonly files?: ReadonlyMap<string, string>;
  /** Answers instead of the defaults (`undefined`: the default). */
  readonly answer?: (request: ApiRequest, server: Server) => Response | undefined;
  /** The session user's open proposals (`GET /api/v1/proposals`). */
  readonly ownProposals?: number[];
  readonly i18n?: RenderAppOptions["i18n"];
  /** The stored preferences (an audience mode other than the role's default). */
  readonly preferences?: RenderAppOptions["preferences"];
}

async function openEditor(options: OpenOptions = {}) {
  surfaces.modeler = undefined;
  surfaces.drawing = undefined;
  surfaces.mounts = 0;
  surfaces.savable = [];
  surfaces.imports = [];
  const user = options.session ?? KEYUSER;
  const server: Server = {
    head: EXAMPLE_COMMIT,
    trees: new Map([[EXAMPLE_COMMIT, options.files ?? EXAMPLE_FILES]]),
    commits: [],
    proposals: [],
    proposalCommits: [],
  };
  const app = await renderApp({
    url: options.url ?? "/r/main/process/o2c/edit?task=Task_Auftrag",
    session: user,
    refs: [...REFS, refInfo("proposal/12", "proposal")],
    ...(options.i18n === undefined ? {} : { i18n: options.i18n }),
    ...(options.preferences === undefined ? {} : { preferences: options.preferences }),
    routes: (request) => {
      const own = options.answer?.(request, server);
      if (own !== undefined) return own;
      if (request.method === "GET") {
        if (request.url.startsWith("/api/v1/proposals?")) {
          return json(
            200,
            page(
              (options.ownProposals ?? []).map((number) =>
                proposal(number, { createdBy: user.user }),
              ),
            ),
          );
        }
        return refAnswer(server, request.url);
      }
      if (request.url === "/api/v1/refs/main/commits") {
        const body = request.body as CommitChangesRequest;
        server.commits.push(body);
        const tree = new Map(server.trees.get(server.head));
        for (const file of body.changes.upsert) tree.set(file.path, file.content);
        const commit = (server.commits.length + 10).toString(16).repeat(40);
        server.trees.set(commit, tree);
        server.head = commit;
        const files = body.changes.upsert.map((file) => ({ path: file.path, change: "modified" }));
        return json(201, { ref: "main", commit, files });
      }
      if (request.url === "/api/v1/proposals") {
        const body = request.body as CreateProposalRequest;
        server.proposals.push(body);
        return json(201, proposal(13, { title: body.title, origin: "bpmn", createdBy: user.user }));
      }
      const append = PROPOSAL_COMMITS.exec(request.url);
      if (append !== null) {
        const number = append[1] ?? "";
        server.proposalCommits.push({ number, body: request.body as CommitToProposalRequest });
        return json(200, proposal(Number(number), { head: NEXT, createdBy: user.user }));
      }
      return undefined;
    },
  });
  rendered = app.queryClient;
  await modelerMounts(1);
  await settled();
  return { ...app, server };
}

// --- waits on the page's state -----------------------------------------------------------

/** The query client of the page rendered last. */
let rendered: QueryClient | undefined;

/** Waits until the modeler has mounted `count` times since `openEditor` (and reported its import). */
function modelerMounts(count: number): Promise<void> {
  return until(
    () =>
      new Promise<void>((resolve) => {
        const check = () => {
          if (surfaces.mounts < count) return;
          surfaces.mounted.delete(check);
          resolve();
        };
        surfaces.mounted.add(check);
        check();
      }),
  );
}

/**
 * No request in flight (queries and the save's mutation), no save preparing and, unless `drawing`
 * is false, every drawing read.
 */
function quiet(queryClient: QueryClient, drawing = true): boolean {
  return (
    queryClient.isFetching() === 0 &&
    queryClient.isMutating() === 0 &&
    busy.preparing === 0 &&
    (!drawing || drawingsRead())
  );
}

/** The next change of a request, a drawing or a save preparation. */
function nextChange(queryClient: QueryClient): Promise<void> {
  return new Promise((resolve) => {
    const unsubscribe: (() => void)[] = [];
    const done = () => {
      for (const stop of unsubscribe) stop();
      busy.listeners.delete(done);
      resolve();
    };
    unsubscribe.push(queryClient.getQueryCache().subscribe(done));
    unsubscribe.push(queryClient.getMutationCache().subscribe(done));
    unsubscribe.push(onDrawingChange(done));
    busy.listeners.add(done);
  });
}

/** Waits until the page is `quiet`, and stays so for a turn of the event loop. */
function idle(drawing = true): Promise<void> {
  const queryClient = rendered;
  if (queryClient === undefined) throw new Error("no page rendered");
  return until(async () => {
    for (;;) {
      await macrotask();
      if (quiet(queryClient, drawing)) {
        await macrotask();
        if (quiet(queryClient, drawing)) return;
        continue;
      }
      await nextChange(queryClient);
    }
  });
}

/**
 * Waits until the modeler's last change is read and parsed: what the save bar counts of the
 * drawing (`idle`). The working copy's compile of it may still run.
 */
function drawn(): Promise<void> {
  return idle();
}

/**
 * Waits until the page has done everything it started: `idle`, and the working copy has answered
 * every load, update and apply (`workingCopySettled`), both at once. Only the test's timeout
 * bounds it. Not after a save that left the editor: its working copy is gone (`idle` there).
 */
async function settled(): Promise<void> {
  const queryClient = rendered;
  if (queryClient === undefined) throw new Error("no page rendered");
  for (;;) {
    await idle();
    await workingCopySettled();
    if (quiet(queryClient)) return;
  }
}

/**
 * Waits until the save dialog opened after `before` preparations has its save prepared (the
 * gate's verdict): the preparation and the requests, not a drawing read or the page's working copy,
 * which the dialog does not show.
 */
async function prepared(before: number): Promise<void> {
  await until(
    () =>
      new Promise<void>((resolve) => {
        const check = () => {
          if (busy.prepares <= before) return;
          busy.listeners.delete(check);
          resolve();
        };
        busy.listeners.add(check);
        check();
      }),
  );
  await idle(false);
}

function modeler(): BpmnModelerViewProps {
  if (surfaces.modeler === undefined) throw new Error("the modeler did not render");
  return surfaces.modeler;
}

/**
 * The element `tag` named `label` by its `aria-label`: a selector, not a role query, which
 * computes the role, the name and the visibility of every element in the page.
 */
function labelled(tag: string, label: string): HTMLElement {
  return selected(`${tag}[aria-label="${label}"]`);
}

/** The one element `selector` matches; throws for none or several. */
function selected(selector: string): HTMLElement {
  const found = document.querySelectorAll<HTMLElement>(selector);
  if (found.length !== 1) throw new Error(`${found.length} elements match ${selector}`);
  return found[0] as HTMLElement;
}

/** The open menu (a Radix menu renders on open, in a portal). */
function openMenu(): HTMLElement {
  return selected('[data-slot="dropdown-menu-content"]');
}

/** How many dialogs are open: a selector, polled cheaply while one closes. */
function openDialogs(): number {
  return document.querySelectorAll('[role="dialog"]').length;
}

/** Waits until no dialog is open, checked on every change of the document (`shown`). */
function dialogsClosed(): Promise<true> {
  return shown(() => (openDialogs() === 0 ? true : null));
}

/** Waits until the router is at a path `path` matches: the page there renders (`shown`). */
function atPath(router: Parameters<typeof currentPath>[0], path: RegExp): Promise<string> {
  return shown(() => {
    const at = currentPath(router);
    return path.test(at) ? at : null;
  });
}

function saveBar(): HTMLElement {
  return labelled("section", "Ungespeicherte Änderungen");
}

/** The open dialog titled `title`, by selector. */
function dialogTitled(title: string): HTMLElement | null {
  return (
    [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find(
      (dialog) => dialog.querySelector("h2")?.textContent === title,
    ) ?? null
  );
}

/** A dialog's description (`aria-describedby`). */
function describedBy(dialog: HTMLElement): string {
  return document.getElementById(dialog.getAttribute("aria-describedby") ?? "")?.textContent ?? "";
}

/** "Abmelden" in the account menu (which stays open after the user chose to stay). */
async function signOutFromMenu(app: Awaited<ReturnType<typeof renderApp>>): Promise<void> {
  const open = () => document.querySelector<HTMLElement>('[role="menu"][data-state="open"]');
  if (open() === null) {
    screen.getByRole("button", { name: / – Angemeldet als / }).focus();
    await app.user.keyboard("{Enter}");
  }
  const menu = await shown(open);
  await clickWhenReady(app.user, within(menu).getByRole("menuitem", { name: "Abmelden" }));
}

/** The task `?task=` names now. */
function urlTask(router: Awaited<ReturnType<typeof renderApp>>["router"]): string | undefined {
  return (router.state.location.search as { readonly task?: string }).task;
}

/** The page's note that starts with `lead` ("Sitzung beendet."). */
function sessionNote(lead: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>('[role="status"]')].find((note) =>
    (note.textContent ?? "").startsWith(lead),
  );
}

function panel(): HTMLElement {
  return labelled("aside", "Verknüpfung");
}

function saveButton(): HTMLButtonElement {
  return within(saveBar()).getByRole("button", { name: "Speichern" }) as HTMLButtonElement;
}

/** The drawing changed on the canvas: the stub answers `xml` and reports a change. */
function draw(xml: string) {
  surfaces.drawing = xml;
  act(() => modeler().onChange?.({ dirty: true, flowNodeIds: [], laneIds: [] }));
}

/** Removes "Angebot" from the reads of the selected Task_Auftrag and waits for the working copy. */
async function unlinkAngebot(user: Awaited<ReturnType<typeof renderApp>>["user"]) {
  await user.click(within(panel()).getByRole("button", { name: "Entfernen: Angebot" }));
  await settled();
  expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
  expect(saveButton().disabled).toBe(false);
}

/** Links the selected task to the process the search finds first for `query`. */
async function linkProcess(user: Awaited<ReturnType<typeof renderApp>>["user"], query: string) {
  within(panel())
    .getByRole("button", { name: /^Beschrieben in Prozess/ })
    .focus();
  await user.keyboard("{Enter}");
  const menu = await shown(() =>
    document.querySelector<HTMLElement>('[data-slot="dropdown-menu-content"]'),
  );
  const field = within(menu).getByRole("combobox", { name: "Prozesse suchen" });
  await shown(() => (document.activeElement === field ? true : null));
  await user.keyboard(`${query}{Enter}`);
  await settled();
}

/** Opens the save dialog with Ctrl+S, once its save is prepared (the gate's verdict is in). */
async function openDialog(name: string, gate = "Keine neuen Fehler"): Promise<HTMLElement> {
  const before = busy.prepares;
  fireEvent.keyDown(document.body, { key: "s", ctrlKey: true });
  await prepared(before);
  const dialog = screen.getByRole("dialog", { name });
  within(dialog).getByText(gate);
  return dialog;
}

/**
 * Enters `text` into a field as one paste once it takes pointer events (`clickWhenReady` of
 * test/pointer.ts: a Radix dialog that opens right after another one closed can still find
 * `pointer-events: none` on the body for a moment): one input event, not one render per character
 * as `user.type`.
 */
async function typeInto(
  user: Awaited<ReturnType<typeof renderApp>>["user"],
  field: HTMLElement,
  text: string,
): Promise<void> {
  await clickWhenReady(user, field);
  await user.paste(text);
}

/** Clicks a button of a dialog once the button takes pointer events (`clickWhenReady`). */
async function clickInDialog(
  user: Awaited<ReturnType<typeof renderApp>>["user"],
  dialog: HTMLElement,
  name: string,
): Promise<void> {
  await clickWhenReady(user, within(dialog).getByRole("button", { name }));
}

function section(dialog: HTMLElement, name: string): HTMLElement {
  return within(dialog).getByRole("region", { name });
}

/** A dialog section's text after its heading. */
function sectionText(dialog: HTMLElement, name: string): string {
  const region = section(dialog, name);
  const heading = region.querySelector("h3")?.textContent ?? "";
  return (region.textContent ?? "").slice(heading.length);
}

// The page, its lazy modeler and the working copy's compile of the example run once while the
// file loads, not inside the first editor test's timeout (as in
// process-edit-save-pending.test).
{
  const opening = openEditor({ session: EXPERT });
  await warmUpSettled(
    opening,
    "did the modeler mount (the stub's effect) and is the working copy tracked (trackWorkingCopy)?",
  );
  leaveWarmUp(await opening);
  rendered = undefined;
}

// --- the rules ----------------------------------------------------------------------------------

describe("the save's rules", () => {
  test("where a save goes: Key-Users propose, Experts commit, proposals take a commit", () => {
    const refs = [...REFS, refInfo("proposal/oben", "proposal")];
    expect(processSaveMode("keyuser", "main", refs)).toEqual({ kind: "propose", ref: "main" });
    expect(processSaveMode("expert", "scenario/erp-2027", refs)).toEqual({
      kind: "commit",
      ref: "scenario/erp-2027",
    });
    expect(processSaveMode("keyuser", "proposal/12", refs)).toEqual({
      kind: "proposal",
      ref: "proposal/12",
      number: 12,
    });
    // A pushed slug without a registered number, a snapshot, a viewer: nothing.
    expect(processSaveMode("admin", "proposal/oben", refs)).toBeUndefined();
    expect(processSaveMode("expert", "snapshot/ist-2026-q4", refs)).toBeUndefined();
    expect(processSaveMode("viewer", "main", refs)).toBeUndefined();
  });

  test("one FileChanges: only what differs from the loaded commit, sorted", () => {
    const loaded = new Map([
      [VERTRIEB, ORIGINAL],
      [BPMN_FILE, XML],
    ]);
    expect(processFileChanges(loaded, new Map(loaded).set(VERTRIEB, WITHOUT_ANGEBOT))).toEqual({
      upsert: [{ path: VERTRIEB, content: WITHOUT_ANGEBOT }],
      delete: [],
    });
    expect(
      processFileChanges(
        loaded,
        new Map(loaded).set(VERTRIEB, WITHOUT_ANGEBOT).set(BPMN_FILE, RENAMED),
      ),
    ).toEqual({
      upsert: [
        { path: BPMN_FILE, content: RENAMED },
        { path: VERTRIEB, content: WITHOUT_ANGEBOT },
      ],
      delete: [],
    });
  });

  test("orphans are the links the drawing lost, not those that pointed at nothing before", async () => {
    const { model } = await compiledExample();
    const o2c = model.elements["process:o2c"];
    if (o2c?.kind !== "process") throw new Error("no o2c");
    const before = await parseBpmn(XML);
    const after = await parseBpmn(DELETED);
    if (!before.ok || !after.ok) throw new Error("unparsable fixture");
    const orphans = orphanedLinks(
      { process: o2c, document: before.document },
      { process: o2c, document: after.document },
    );
    expect(orphans).toEqual({ steps: ["Task_Auftragsbestaetigung"], lanes: [], tasks: [] });
    expect(orphanOperations(o2c.key, orphans)).toEqual([
      { op: "removeStep", process: "process:o2c", step: "Task_Auftragsbestaetigung" },
    ]);
    // Already unknown in the loaded commit: left as it is.
    expect(
      orphanCount(
        orphanedLinks(
          { process: o2c, document: after.document },
          { process: o2c, document: after.document },
        ),
      ),
    ).toBe(0);
    expect(unsavedCounts(before.document, after.document, 1)).toEqual({
      tasksAdded: 0,
      tasksRemoved: 1,
      tasksRenamed: 0,
      tasksRetyped: 0,
      links: 1,
      total: 2,
    });
    expect(linkChanges(o2c, o2c)).toEqual([]);
    expect(laneChanges(o2c, o2c)).toEqual([]);
  });

  test("a retyped flow node is a diagram change of its own, not only the layout", async () => {
    const before = await parseBpmn(XML);
    const retyped = await parseBpmn(RETYPED);
    const both = await parseBpmn(
      RETYPED.replace('name="Auftrag erfassen"', 'name="Auftrag anlegen"'),
    );
    if (!before.ok || !retyped.ok || !both.ok) throw new Error("unparsable fixture");
    expect(RETYPED).not.toBe(XML);
    const changes = diagramChanges(before.document, retyped.document);
    expect(changes.retyped.map((node) => [node.id, node.type])).toEqual([
      ["Task_Auftrag", "bpmn:Task"],
    ]);
    expect(changes).toMatchObject({ added: [], removed: [], renamed: [], moved: [] });
    expect(changes.layoutOnly).toBe(false);
    // Renamed and retyped at once: listed under both.
    const twice = diagramChanges(before.document, both.document);
    expect(twice.renamed.map((rename) => rename.id)).toEqual(["Task_Auftrag"]);
    expect(twice.retyped.map((node) => node.name)).toEqual(["Auftrag anlegen"]);
    expect(diagramChanges(before.document, before.document).retyped).toEqual([]);
  });

  test("reconnected flows and new or deleted lanes are not only the layout", async () => {
    const before = await parseBpmn(XML);
    const reordered = await parseBpmn(REORDERED);
    const lane = await parseBpmn(
      XML.replace(
        "    </bpmn:laneSet>",
        '      <bpmn:lane id="Lane_Neu" name="Lager" />\n    </bpmn:laneSet>',
      ),
    );
    const moved = await parseBpmn(XML.replace(/(<dc:Bounds x=")(\d+)/, "$1999"));
    if (!before.ok || !reordered.ok || !lane.ok || !moved.ok) throw new Error("unparsable fixture");
    expect(REORDERED).not.toBe(XML);

    const flows = diagramChanges(before.document, reordered.document);
    expect(flows).toMatchObject({
      added: [],
      removed: [],
      renamed: [],
      retyped: [],
      moved: [],
      layoutOnly: false,
    });
    // The flows with their ends on the drawing's side, by id.
    expect(flows.flows).toEqual([
      {
        id: "Flow_5",
        change: "reconnected",
        source: {
          id: "Task_Kommissionieren",
          name: "Kommissionieren",
          type: "bpmn:UserTask",
          task: true,
        },
        target: {
          id: "Task_Rechnung",
          name: "Rechnung stellen",
          type: "bpmn:UserTask",
          task: true,
        },
      },
      {
        id: "Flow_6",
        change: "reconnected",
        source: {
          id: "Task_Rechnung",
          name: "Rechnung stellen",
          type: "bpmn:UserTask",
          task: true,
        },
        target: {
          id: "Task_Versand",
          name: "Versand an Spediteur übergeben",
          type: "bpmn:UserTask",
          task: true,
        },
      },
      {
        id: "Flow_7",
        change: "reconnected",
        source: {
          id: "Task_Versand",
          name: "Versand an Spediteur übergeben",
          type: "bpmn:UserTask",
          task: true,
        },
        target: {
          id: "EndEvent_Abgeschlossen",
          name: "Auftrag abgeschlossen",
          type: "bpmn:EndEvent",
          task: false,
        },
      },
    ]);
    const added = diagramChanges(before.document, lane.document);
    expect(added.added.map((item) => [item.id, item.name])).toEqual([["Lane_Neu", "Lager"]]);
    expect(added.layoutOnly).toBe(false);
    const removed = diagramChanges(lane.document, before.document);
    expect(removed.removed.map((item) => item.id)).toEqual(["Lane_Neu"]);
    expect(removed.layoutOnly).toBe(false);
    // A shape moved on the canvas (DI only) is still only the layout.
    expect(diagramChanges(before.document, moved.document)).toMatchObject({
      flows: [],
      layoutOnly: true,
    });
  });

  test("a renamed pool, a flow's label and an event's attachment are not only the layout", async () => {
    const parsed = async (xml: string) => {
      const result = await parseBpmn(xml);
      if (!result.ok) throw new Error("unparsable fixture");
      return result.document;
    };
    const attached = (task: string) =>
      XML.replace(
        "</bpmn:process>",
        `<bpmn:boundaryEvent id="Event_Frist" attachedToRef="${task}" /></bpmn:process>`,
      );
    const before = await parsed(XML);

    const pool = diagramChanges(
      before,
      await parsed(XML.replace('name="Order-to-Cash" processRef', "processRef")),
    );
    expect(pool.renamed).toEqual([{ id: "Participant_O2C", before: "Order-to-Cash" }]);
    expect(pool).toMatchObject({ unlisted: false, layoutOnly: false });
    const label = diagramChanges(
      before,
      await parsed(XML.replace('id="Flow_2" sourceRef', 'id="Flow_2" name="ja" sourceRef')),
    );
    expect(label).toMatchObject({ renamed: [], flows: [], unlisted: true, layoutOnly: false });
    const moved = diagramChanges(
      await parsed(attached("Task_Angebot")),
      await parsed(attached("Task_Auftrag")),
    );
    expect(moved).toMatchObject({ added: [], unlisted: true, layoutOnly: false });
    expect(diagramChanges(before, before)).toMatchObject({ unlisted: false, layoutOnly: true });
  });

  test("moving a task to another lane-less pool changes more than layout", async () => {
    const xml = (
      sales: boolean,
    ) => `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" targetNamespace="urn:save">
      <bpmn:collaboration id="Collaboration">
        <bpmn:participant id="SalesPool" processRef="Sales"/>
        <bpmn:participant id="BillingPool" processRef="Billing"/>
      </bpmn:collaboration>
      <bpmn:process id="Sales">${sales ? '<bpmn:task id="Review" name="Review"/>' : ""}</bpmn:process>
      <bpmn:process id="Billing">${sales ? "" : '<bpmn:task id="Review" name="Review"/>'}</bpmn:process>
    </bpmn:definitions>`;
    const before = await parseBpmn(xml(true));
    const after = await parseBpmn(xml(false));
    if (!before.ok || !after.ok) throw new Error("unparsable fixture");
    expect(diagramChanges(before.document, after.document)).toMatchObject({
      layoutOnly: false,
      unlisted: true,
    });
  });

  test("the save bar counts retyped tasks, not other retyped flow nodes", async () => {
    const before = await parseBpmn(XML);
    // Task_Auftrag a plain task, Task_Angebot a gateway: both were tasks.
    const two = await parseBpmn(
      RETYPED.replace(
        /<bpmn:userTask id="Task_Angebot"([\s\S]*?)<\/bpmn:userTask>/,
        '<bpmn:exclusiveGateway id="Task_Angebot"$1</bpmn:exclusiveGateway>',
      ),
    );
    // The end event made an intermediate event: no task before or after.
    const event = await parseBpmn(
      XML.replace(
        /<bpmn:endEvent id="EndEvent_Abgeschlossen"([\s\S]*?)<\/bpmn:endEvent>/,
        '<bpmn:intermediateThrowEvent id="EndEvent_Abgeschlossen"$1</bpmn:intermediateThrowEvent>',
      ),
    );
    const retyped = await parseBpmn(RETYPED);
    if (!before.ok || !two.ok || !event.ok || !retyped.ok) throw new Error("unparsable fixture");
    expect(unsavedCounts(before.document, retyped.document, 0)).toEqual({
      tasksAdded: 0,
      tasksRemoved: 0,
      tasksRenamed: 0,
      tasksRetyped: 1,
      links: 0,
      total: 1,
    });
    expect(unsavedCounts(before.document, two.document, 1)).toMatchObject({
      tasksRetyped: 2,
      total: 3,
    });
    expect(diagramChanges(before.document, event.document).retyped).toHaveLength(1);
    expect(unsavedCounts(before.document, event.document, 0)).toMatchObject({
      tasksRetyped: 0,
      total: 0,
    });
    // The chip's plurals, after "umbenannt".
    const de = createI18n("de");
    const en = createI18n("en");
    expect(de.t("processEdit.save.tasksRetyped", { count: 1 })).toBe("1 Typ geändert");
    expect(de.t("processEdit.save.tasksRetyped", { count: 2 })).toBe("2 Typen geändert");
    expect(en.t("processEdit.save.tasksRetyped", { count: 1 })).toBe("1 type changed");
    expect(en.t("processEdit.save.tasksRetyped", { count: 2 })).toBe("2 types changed");
  });

  test("a Key-User's proposal: the title on one line, origin bpmn, no empty description", () => {
    expect(
      processProposalRequest({
        target: "main",
        baseCommit: EXAMPLE_COMMIT,
        changes: { upsert: [], delete: [] },
        title: "  Bonität\n prüfen ",
        description: " ",
      }),
    ).toEqual({
      title: "Bonität prüfen",
      target: "main",
      baseCommit: EXAMPLE_COMMIT,
      changes: { upsert: [], delete: [] },
      origin: "bpmn",
    });
  });
});

// --- saving -------------------------------------------------------------------------------------

/** The Key-User's sentence on the tasks that their process links redraw, set or cleared. */
const REDRAWN =
  "Mit der Verknüpfung ändert sich die Zeichnung: Eine Aufgabe, die mit einem Prozess verknüpft wird, wird als Aufrufaktivität gezeichnet; wird eine gespeicherte Verknüpfung entfernt, wird daraus eine einfache Aufgabe. Technische Angaben, für die der neue Typ keinen Platz hat, etwa ein Skript oder eine Implementierung, werden dabei aus dem Diagramm entfernt.";

describe("saving", () => {
  test("links only: a Key-User's proposal sends the .c4v alone and opens its journey", async () => {
    const { user, router, server } = await openEditor();
    expect(saveButton().disabled).toBe(true);
    expect(within(saveBar()).getByText("Strg S")).toBeDefined();
    await unlinkAngebot(user);
    expect(saveBar().textContent).toContain("1 ungespeicherte Änderung");

    const before = busy.prepares;
    await user.click(saveButton());
    await prepared(before);
    const dialog = screen.getByRole("dialog", { name: "Als Vorschlag speichern" });
    within(dialog).getByText("Keine neuen Fehler");
    expect(dialog.textContent).toContain(
      "Ihre Änderungen an Order-to-Cash gehen als ein Vorschlag an die IT. main bleibt unverändert, bis ein Experte ihn übernimmt.",
    );
    expect(dialog.textContent).toContain("Geprüft gegen den aktuellen Stand von main");
    // No drawing change, no files (Key-User mode), nothing removed.
    expect(within(dialog).queryByRole("region", { name: "Änderungen am Diagramm" })).toBeNull();
    expect(within(dialog).queryByRole("region", { name: "Dateien" })).toBeNull();
    expect(
      within(dialog).queryByRole("region", { name: "Verknüpfungen, die entfernt werden" }),
    ).toBeNull();
    expect(sectionText(dialog, "Verknüpfungen")).toBe("Auftrag erfassenliest Angebot nicht mehr");

    const send = within(dialog).getByRole("button", { name: "Vorschlag senden" });
    expect(send).toHaveProperty("disabled", true);
    await typeInto(
      user,
      within(dialog).getByRole("textbox", { name: "Titel des Vorschlags" }),
      "Ohne Angebot",
    );
    await typeInto(
      user,
      within(dialog).getByRole("textbox", { name: "Beschreibung (optional)" }),
      "Das Angebot liegt schon vor.",
    );
    await user.click(send);

    // The page leaves for the journey: its working copy is gone, so only the requests settle.
    await idle();
    expect(server.proposals).toHaveLength(1);
    expect(server.proposals[0]).toEqual({
      title: "Ohne Angebot",
      description: "Das Angebot liegt schon vor.",
      target: "main",
      baseCommit: EXAMPLE_COMMIT,
      changes: { upsert: [{ path: VERTRIEB, content: WITHOUT_ANGEBOT }], delete: [] },
      origin: "bpmn",
    });
    // The journey of the new proposal opens, without asking about unsaved changes.
    await atPath(router, /^\/r\/proposal(%2F|\/)13\/process\/o2c$/);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("data removed and picked again is back in its place: nothing is unsaved", async () => {
    const { user } = await openEditor();
    for (const [field, name] of [
      ["Liest", "Angebot"],
      ["Schreibt", "Kundenauftrag"],
    ] as const) {
      const group = () => within(panel()).getByRole("group", { name: field });
      await user.click(within(group()).getByRole("button", { name: `Entfernen: ${name}` }));
      await settled();
      expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
      within(group()).getByRole("button", { name: "Daten hinzufügen" }).focus();
      await user.keyboard("{Enter}");
      const menu = await shown(() => document.querySelector<HTMLElement>('[role="listbox"]'));
      await user.click(within(menu).getByRole("option", { name }));
      await settled();
      // The page hears of the applied change one render later (`linksDirty`): on a busy machine that is still to come.
      await holds(() => saveButton().disabled);
      expect(document.body.textContent).not.toContain("ungespeicherte Änderung");
    }
  });

  test("a linked process draws the task as a call activity: both files, and the dialog says it in words", async () => {
    const { user, server } = await openEditor();
    await linkProcess(user, "logistik");
    // Drawn before the page shows the link as applied: no save has the link without the drawing.
    expect(surfaces.savable).toEqual([false]);
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    expect(saveBar().textContent).toContain("1 Typ geändert");
    const dialog = await openDialog("Als Vorschlag speichern");
    expect(sectionText(dialog, "Verknüpfungen")).toBe(
      "Auftrag erfassenjetzt beschrieben in Prozess Ware annehmen und einlagern",
    );
    // A Key-User has no file list: the diagram's changes say what the new type drops.
    expect(sectionText(dialog, "Änderungen am Diagramm")).toBe(
      `Typ geändert · 1Auftrag erfassen${REDRAWN}`,
    );
    await typeInto(
      user,
      within(dialog).getByRole("textbox", { name: "Titel des Vorschlags" }),
      "Wareneingang verknüpft",
    );
    await user.click(within(dialog).getByRole("button", { name: "Vorschlag senden" }));
    await idle();
    expect(server.proposals[0]?.changes).toEqual({
      upsert: [
        { path: BPMN_FILE, content: CALLED },
        { path: VERTRIEB, content: CALLING },
      ],
      delete: [],
    });
  });

  test("undoing the redraw keeps the link and its marker: the .c4v alone; redo draws it again", async () => {
    const { user, server } = await openEditor({ session: EXPERT });
    await linkProcess(user, "logistik");
    expect(saveBar().textContent).toContain("1 Typ geändert");

    // Undo on the canvas takes back the one command of the redraw: the drawing is as loaded.
    surfaces.drawing = undefined;
    act(() => modeler().onChange?.({ dirty: false, flowNodeIds: [], laneIds: [] }));
    await settled();
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    expect(saveBar().textContent).not.toContain("Typ geändert");
    expect(modeler().tasks?.Task_Auftrag?.linkedProcess).toEqual({
      label: "Ware annehmen und einlagern",
    });
    expect(
      within(panel()).getByRole("button", { name: /^Beschrieben in Prozess/ }).textContent,
    ).toContain("Ware annehmen und einlagern · Logistik");

    draw(CALLED);
    await settled();
    expect(saveBar().textContent).toContain("1 Typ geändert");
    surfaces.drawing = undefined;
    act(() => modeler().onChange?.({ dirty: false, flowNodeIds: [], laneIds: [] }));
    await settled();

    const dialog = await openDialog("Änderungen speichern");
    expect(within(dialog).queryByRole("region", { name: "Änderungen am Diagramm" })).toBeNull();
    await clickInDialog(user, dialog, "Speichern");
    await idle();
    expect(server.commits[0]?.changes).toEqual({
      upsert: [{ path: VERTRIEB, content: CALLING }],
      delete: [],
    });
  });

  test("an Expert clears the link of a call activity: a plain task, both files", async () => {
    const { user, server } = await openEditor({
      session: EXPERT,
      files: new Map(EXAMPLE_FILES).set(VERTRIEB, CALLING).set(BPMN_FILE, CALLED),
    });
    await linkProcess(user, "kein");
    const dialog = await openDialog("Änderungen speichern");
    expect(sectionText(dialog, "Verknüpfungen")).toBe(
      "Auftrag erfassennicht mehr in einem Prozess beschrieben",
    );
    expect(section(dialog, "Dateien").textContent).toContain(
      "Eine Aufgabe, die mit einem Prozess verknüpft wird, wird als Aufrufaktivität gezeichnet. Entfernen Sie die Verknüpfung noch vor dem Speichern, bekommt sie ihren früheren Typ zurück; war die Verknüpfung schon gespeichert, wird aus der Aufrufaktivität eine einfache Aufgabe. Beides ändert auch das Diagramm. Technische Angaben, für die der neue Typ keinen Platz hat, etwa ein Skript oder eine Implementierung, werden dabei aus der Datei entfernt.",
    );
    // Said once: the note on the file has it, not the list of changes too.
    expect(sectionText(dialog, "Änderungen am Diagramm")).toBe("Typ geändert · 1Auftrag erfassen");
    await clickInDialog(user, dialog, "Speichern");
    await idle();
    expect(server.commits[0]?.changes).toEqual({
      upsert: [
        { path: BPMN_FILE, content: RETYPED },
        { path: VERTRIEB, content: ORIGINAL },
      ],
      delete: [],
    });
  });

  test("a Key-User clears a saved link: the diagram's changes say the plain task and what it drops", async () => {
    const { user } = await openEditor({
      files: new Map(EXAMPLE_FILES).set(VERTRIEB, CALLING).set(BPMN_FILE, CALLED),
    });
    await linkProcess(user, "kein");
    const dialog = await openDialog("Als Vorschlag speichern");
    expect(sectionText(dialog, "Verknüpfungen")).toBe(
      "Auftrag erfassennicht mehr in einem Prozess beschrieben",
    );
    expect(sectionText(dialog, "Änderungen am Diagramm")).toBe(
      `Typ geändert · 1Auftrag erfassen${REDRAWN}`,
    );
  });

  test("a link change that redraws nothing sends the .c4v alone", async () => {
    // Another process for a call activity.
    const target = await openEditor({
      session: EXPERT,
      files: new Map(EXAMPLE_FILES).set(VERTRIEB, CALLING).set(BPMN_FILE, CALLED),
    });
    await linkProcess(target.user, "einkauf");
    await clickInDialog(target.user, await openDialog("Änderungen speichern"), "Speichern");
    await idle();
    expect(target.server.commits[0]?.changes).toEqual({
      upsert: [{ path: VERTRIEB, content: CALLING.replace("calls ware_annehmen", "calls p2p") }],
      delete: [],
    });
    target.unmount();

    // The link of a task that was linked outside the editor and kept its drawing.
    const cleared = await openEditor({
      session: EXPERT,
      files: new Map(EXAMPLE_FILES).set(VERTRIEB, CALLING),
    });
    await linkProcess(cleared.user, "kein");
    await clickInDialog(cleared.user, await openDialog("Änderungen speichern"), "Speichern");
    await idle();
    expect(cleared.server.commits[0]?.changes).toEqual({
      upsert: [{ path: VERTRIEB, content: ORIGINAL }],
      delete: [],
    });
  });

  test("a deleted task's process link is listed among the removed ones", async () => {
    await openEditor({
      files: new Map(EXAMPLE_FILES).set(
        VERTRIEB,
        ORIGINAL.replace(
          "    step Task_Auftragsbestaetigung {\n      system erp.vertrieb\n      reads kundenauftrag\n",
          "    step Task_Auftragsbestaetigung {\n      calls ware_annehmen\n",
        ),
      ),
    });
    draw(DELETED);
    await drawn();
    const dialog = await openDialog("Als Vorschlag speichern");
    expect(sectionText(dialog, "Verknüpfungen, die entfernt werden")).toBe(
      "Auftragsbestätigung senden gibt es nicht mehr. Die Verknüpfung mit Prozess Ware annehmen und einlagern wird entfernt.",
    );
  });

  test("a step's lists in another order are no link change", () => {
    const step = (reads: ProcessStep["reads"]): ProcessStep => ({
      id: "Task_Auftrag",
      manual: false,
      reads,
      writes: [],
      via: [],
      tags: [],
      properties: {},
      provenance: { file: VERTRIEB } as ProcessStep["provenance"],
    });
    const changes = (before: ProcessStep["reads"], after: ProcessStep["reads"]) =>
      linkChanges(
        { steps: [step(before)] } as unknown as Process,
        { steps: [step(after)] } as unknown as Process,
      );
    expect(changes(["data:angebot", "data:kunde"], ["data:kunde", "data:angebot"])).toEqual([]);
    expect(changes(["data:angebot", "data:kunde"], ["data:kunde"])).toHaveLength(1);
    expect(changes(["data:angebot"], ["data:kunde"])).toHaveLength(1);
  });

  test("a new step that only names a process is a link change", () => {
    const step = (calls?: "process:p2p"): ProcessStep => ({
      id: "Task_Neu",
      manual: false,
      reads: [],
      writes: [],
      via: [],
      tags: [],
      properties: {},
      provenance: { file: VERTRIEB } as ProcessStep["provenance"],
      ...(calls === undefined ? {} : { calls }),
    });
    const process = (steps: ProcessStep[]) => ({ steps }) as unknown as Process;
    expect(linkChanges(process([]), process([step("process:p2p")]))).toHaveLength(1);
    expect(linkChanges(process([]), process([step()]))).toEqual([]);
    expect(linkChanges(process([step()]), process([step("process:p2p")]))).toHaveLength(1);
  });

  test("a drawing change sends the .bpmn too; an Expert commits with the description", async () => {
    const { user, router, server } = await openEditor({ session: EXPERT });
    draw(RENAMED);
    await unlinkAngebot(user);
    expect(saveBar().textContent).toContain("2 ungespeicherte Änderungen");
    expect(saveBar().textContent).toContain("1 Aufgabe umbenannt");

    const dialog = await openDialog("Änderungen speichern");
    expect(dialog.textContent).toContain(
      "Alle Änderungen werden als ein Commit auf main gespeichert.",
    );
    const files = section(dialog, "Dateien");
    expect(files.textContent).toContain(BPMN_FILE);
    expect(files.textContent).toContain(VERTRIEB);
    expect(files.textContent).toContain("deshalb wird die .bpmn-Datei neu geschrieben");
    expect(sectionText(dialog, "Änderungen am Diagramm")).toBe(
      "Umbenannt · 1Angebot erstellen → Angebot schreiben",
    );
    await typeInto(
      user,
      within(dialog).getByRole("textbox", { name: "Beschreibung (optional)" }),
      "Angebot umbenannt",
    );
    await user.click(within(dialog).getByRole("button", { name: "Speichern" }));

    await idle();
    expect(server.commits).toHaveLength(1);
    expect(server.commits[0]).toEqual({
      expectedParent: EXAMPLE_COMMIT,
      changes: {
        upsert: [
          { path: BPMN_FILE, content: RENAMED },
          { path: VERTRIEB, content: WITHOUT_ANGEBOT },
        ],
        delete: [],
      },
      origin: "bpmn",
      message: "Angebot umbenannt",
    });
    await atPath(router, /^\/r\/main\/process\/o2c$/);
  });

  test("a drawing change alone sends only the .bpmn; an Expert may save it as a proposal", async () => {
    const { user, server } = await openEditor({ session: EXPERT });
    draw(RENAMED);
    await drawn();
    expect(saveBar().textContent).toContain("1 Aufgabe umbenannt");
    expect(saveButton().disabled).toBe(false);

    const dialog = await openDialog("Änderungen speichern");
    expect(sectionText(dialog, "Verknüpfungen")).toBe("Keine Verknüpfungen geändert.");
    await user.click(within(dialog).getByRole("button", { name: "Als Vorschlag speichern" }));
    await idle();
    expect(server.proposals).toHaveLength(1);
    expect(server.proposals[0]).toEqual({
      title: "Änderungen an Order-to-Cash",
      target: "main",
      baseCommit: EXAMPLE_COMMIT,
      changes: { upsert: [{ path: BPMN_FILE, content: RENAMED }], delete: [] },
      origin: "bpmn",
    });
  });

  test("a retyped task alone: ÄNDERUNGEN AM DIAGRAMM says 'Typ geändert'", async () => {
    const { user, server } = await openEditor();
    draw(RETYPED);
    await drawn();
    expect(saveButton().disabled).toBe(false);
    // The save bar counts it as the dialog lists it, once the drawing is parsed.
    expect(saveBar().textContent).toContain("1 Typ geändert");
    expect(saveBar().textContent).toContain("1 ungespeicherte Änderung");
    expect(saveBar().textContent).not.toContain("Ungespeicherte Änderungen am Diagramm");

    const dialog = await openDialog("Als Vorschlag speichern");
    expect(sectionText(dialog, "Änderungen am Diagramm")).toBe("Typ geändert · 1Auftrag erfassen");
    expect(dialog.textContent).not.toContain("Nur die Anordnung");
    await typeInto(
      user,
      within(dialog).getByRole("textbox", { name: "Titel des Vorschlags" }),
      "Auftrag als Aufgabe",
    );
    await user.click(within(dialog).getByRole("button", { name: "Vorschlag senden" }));
    await idle();
    expect(server.proposals).toHaveLength(1);
    expect(server.proposals[0]?.changes).toEqual({
      upsert: [{ path: BPMN_FILE, content: RETYPED }],
      delete: [],
    });
  });

  test("a reordered flow alone: the connections changed, not only the layout; the save bar stays generic", async () => {
    await openEditor();
    draw(REORDERED);
    await drawn();
    expect(saveButton().disabled).toBe(false);
    // No chip counts flows: the bar says the diagram changed, as before.
    expect(saveBar().textContent).toContain("Ungespeicherte Änderungen am Diagramm");
    expect(saveBar().textContent).not.toContain("ungespeicherte Änderung");

    const dialog = await openDialog("Als Vorschlag speichern");
    // Each flow by its ends, as the drawing has them.
    expect(sectionText(dialog, "Änderungen am Diagramm")).toBe(
      "Die Verbindungen im Ablauf haben sich geändert (3): Kommissionieren → Rechnung stellen, " +
        "Rechnung stellen → Versand an Spediteur übergeben, " +
        "Versand an Spediteur übergeben → Auftrag abgeschlossen",
    );
    expect(dialog.textContent).not.toContain("Nur die Anordnung");
  });

  test("a message flow alone: named by its ends, not only the layout; Expert adds the ids", async () => {
    // A black-box pool "Kunde" and a message flow to it: nothing else of the drawing changes.
    const messaged = XML.replace(
      "</bpmn:collaboration>",
      '  <bpmn:participant id="Participant_Kunde" name="Kunde" />\n' +
        '    <bpmn:messageFlow id="MessageFlow_AB" sourceRef="Task_Auftragsbestaetigung" targetRef="Participant_Kunde" />\n' +
        "  </bpmn:collaboration>",
    );
    expect(messaged).not.toBe(XML);
    const en = createI18n("en");
    await openEditor({ session: EXPERT, i18n: en });
    draw(messaged);
    const dialog = await openDialog(en.t("editor.save.title"), en.t("editor.save.gate.ok"));
    // The pool is listed as drawn, then the message flow by its ends.
    expect(sectionText(dialog, en.t("processEdit.saveDialog.diagram"))).toBe(
      "Added · 1Kunde" +
        "The message flows between the pools changed (1): " +
        "Auftragsbestätigung senden Task_Auftragsbestaetigung → Kunde Participant_Kunde (new)",
    );
    expect(dialog.textContent).not.toContain(en.t("processEdit.saveDialog.diagramLayout"));
    const sentence = dialog.querySelector('[data-changes="messageFlows"]');
    expect(
      Array.from(sentence?.querySelectorAll("span.font-mono") ?? [], (id) => id.textContent),
    ).toEqual(["Task_Auftragsbestaetigung", "Participant_Kunde"]);
  });

  test("a reordered flow in English, in Expert mode each end with its BPMN id", async () => {
    const en = createI18n("en");
    await openEditor({ session: EXPERT, i18n: en });
    draw(REORDERED);
    const bar = screen.getByRole("region", { name: en.t("processEdit.save.label") });
    const save = within(bar).getByRole("button", { name: en.t("editor.save.action") });
    expect((save as HTMLButtonElement).disabled).toBe(false);
    const dialog = await openDialog(en.t("editor.save.title"), en.t("editor.save.gate.ok"));
    expect(sectionText(dialog, en.t("processEdit.saveDialog.diagram"))).toBe(
      "The connections in the flow changed (3): " +
        "Kommissionieren Task_Kommissionieren → Rechnung stellen Task_Rechnung, " +
        "Rechnung stellen Task_Rechnung → Versand an Spediteur übergeben Task_Versand, " +
        "Versand an Spediteur übergeben Task_Versand → " +
        "Auftrag abgeschlossen EndEvent_Abgeschlossen",
    );
    // The ids in Plex Mono, as the review's groups write them.
    const sentence = dialog.querySelector('[data-changes="flows"]');
    expect(
      Array.from(sentence?.querySelectorAll("span.font-mono") ?? [], (id) => id.textContent),
    ).toEqual([
      "Task_Kommissionieren",
      "Task_Rechnung",
      "Task_Rechnung",
      "Task_Versand",
      "Task_Versand",
      "EndEvent_Abgeschlossen",
    ]);
  });

  test.each([
    ["Key-User", "keyuser"],
    ["Management", "management"],
  ] as const)("an Expert in %s mode: the flow sentence without BPMN ids", async (_, audience) => {
    await openEditor({ session: EXPERT, preferences: { audience } });
    draw(REORDERED);
    await drawn();
    const dialog = await openDialog("Änderungen speichern");
    expect(sectionText(dialog, "Änderungen am Diagramm")).toBe(
      "Die Verbindungen im Ablauf haben sich geändert (3): Kommissionieren → Rechnung stellen, " +
        "Rechnung stellen → Versand an Spediteur übergeben, " +
        "Versand an Spediteur übergeben → Auftrag abgeschlossen",
    );
    expect(dialog.querySelector('[data-changes="flows"] .font-mono')).toBeNull();
  });

  test("every flow with another id: five flows by their ends, then 'und 9 weitere'", async () => {
    await openEditor();
    // Each of the 7 flows deleted and drawn again under another id: 14 flow changes.
    draw(XML.replaceAll("Flow_", "Link_"));
    await drawn();

    const dialog = await openDialog("Als Vorschlag speichern");
    expect(sectionText(dialog, "Änderungen am Diagramm")).toBe(
      "Die Verbindungen im Ablauf haben sich geändert (14): " +
        "Kundenanfrage eingegangen → Angebot erstellen (entfernt), " +
        "Angebot erstellen → Auftrag erfassen (entfernt), " +
        "Auftrag erfassen → Auftragsbestätigung senden (entfernt), " +
        "Auftragsbestätigung senden → Kommissionieren (entfernt), " +
        "Kommissionieren → Versand an Spediteur übergeben (entfernt) und 9 weitere",
    );
  });

  test("a drawn flow in English: its ends and '(new)'", async () => {
    const en = createI18n("en");
    await openEditor({ session: EXPERT, i18n: en });
    // A second flow from the start event straight to Auftrag erfassen.
    draw(
      XML.replace(
        '<bpmn:sequenceFlow id="Flow_2"',
        '<bpmn:sequenceFlow id="Flow_9" sourceRef="StartEvent_Anfrage" targetRef="Task_Auftrag" />\n    <bpmn:sequenceFlow id="Flow_2"',
      ),
    );
    const dialog = await openDialog(en.t("editor.save.title"), en.t("editor.save.gate.ok"));
    expect(sectionText(dialog, en.t("processEdit.saveDialog.diagram"))).toBe(
      "The connections in the flow changed (1): Kundenanfrage eingegangen StartEvent_Anfrage → " +
        "Auftrag erfassen Task_Auftrag (new)",
    );
  });

  test("an unnamed end event drawn and connected: the chip and the sentence both say Endereignis", async () => {
    await openEditor();
    draw(
      XML.replace(
        '<bpmn:sequenceFlow id="Flow_7"',
        '<bpmn:endEvent id="EndEvent_Neu" />\n    <bpmn:sequenceFlow id="Flow_9" sourceRef="Task_Rechnung" targetRef="EndEvent_Neu" />\n    <bpmn:sequenceFlow id="Flow_7"',
      ),
    );
    await drawn();

    const dialog = await openDialog("Als Vorschlag speichern");
    expect(sectionText(dialog, "Änderungen am Diagramm")).toBe(
      "Neu · 1Endereignis" +
        "Die Verbindungen im Ablauf haben sich geändert (1): Rechnung stellen → Endereignis (neu)",
    );
    expect(dialog.textContent).not.toContain("Aufgabe ohne Namen");
  });

  test("unnamed lanes and events by their kind; a renamed pool and a flow's label are listed", async () => {
    await openEditor();
    draw(
      XML.replace(
        'id="Participant_O2C" name="Order-to-Cash"',
        'id="Participant_O2C" name="Aufträge"',
      )
        .replace('id="Lane_Versand" name="Versand"', 'id="Lane_Versand"')
        .replace("    </bpmn:laneSet>", '      <bpmn:lane id="Lane_Neu" />\n    </bpmn:laneSet>')
        .replace(
          'id="EndEvent_Abgeschlossen" name="Auftrag abgeschlossen"',
          'id="EndEvent_Abgeschlossen"',
        )
        .replace('id="Flow_2" sourceRef', 'id="Flow_2" name="ja" sourceRef'),
    );
    await drawn();

    const dialog = await openDialog("Als Vorschlag speichern");
    expect(sectionText(dialog, "Änderungen am Diagramm")).toBe(
      "Neu · 1Unbenannte Lane" +
        "Umbenannt · 3Auftrag abgeschlossen → Endereignis; Versand → Unbenannte Lane; " +
        "Order-to-Cash → Aufträge" +
        "Weitere Änderungen am Ablauf, die hier nicht einzeln aufgeführt sind, etwa " +
        "Sprungmarken (Link-Ereignisse), Beschriftungen von Verbindungen oder angeheftete Ereignisse.",
    );
    expect(dialog.textContent).not.toContain("Aufgabe ohne Namen");
    expect(dialog.textContent).not.toContain("Nur die Anordnung");
  });

  test("renamed and retyped in English: Renamed, then Type changed", async () => {
    const en = createI18n("en");
    await openEditor({ session: EXPERT, i18n: en });
    draw(RETYPED.replace('name="Auftrag erfassen"', 'name="Auftrag anlegen"'));
    await drawn();
    const bar = screen.getByRole("region", { name: en.t("processEdit.save.label") });
    const save = within(bar).getByRole("button", { name: en.t("editor.save.action") });
    expect((save as HTMLButtonElement).disabled).toBe(false);
    // The save bar's chips in the same order: renamed, then type changed.
    expect(bar.textContent).toContain("1 type changed");
    const chips = Array.from(bar.querySelectorAll("[data-tone]"), (chip) => chip.textContent);
    // The change chips come first, the live check's after them.
    expect(chips.slice(0, 2)).toEqual(["1 task renamed", "1 type changed"]);
    expect(bar.textContent).toContain("2 unsaved changes");
    const dialog = await openDialog(en.t("editor.save.title"), en.t("editor.save.gate.ok"));
    expect(sectionText(dialog, en.t("processEdit.saveDialog.diagram"))).toBe(
      "Renamed · 1Auftrag erfassen → Auftrag anlegenType changed · 1Auftrag anlegen",
    );
  });

  test("orphans: the step of a deleted task is removed before saving and listed", async () => {
    const { user, server } = await openEditor();
    draw(DELETED);
    await drawn();
    expect(saveBar().textContent).toContain("1 Aufgabe entfernt");
    expect(saveButton().disabled).toBe(false);

    const dialog = await openDialog("Als Vorschlag speichern");
    // Flow_4 is gone and Flow_3 reconnected: said beside the rows, never hidden; the
    // deleted flow by its ends in the loaded diagram, "(entfernt)".
    expect(sectionText(dialog, "Änderungen am Diagramm")).toBe(
      "Entfernt · 1Auftragsbestätigung senden" +
        "Die Verbindungen im Ablauf haben sich geändert (2): Auftrag erfassen → Kommissionieren, " +
        "Auftragsbestätigung senden → Kommissionieren (entfernt)",
    );
    // A consequence, not a finding: the neutral box names what it linked.
    expect(sectionText(dialog, "Verknüpfungen, die entfernt werden")).toBe(
      "Auftragsbestätigung senden gibt es nicht mehr. Die Verknüpfung mit ERP · Vertrieb (liest Kundenauftrag) wird entfernt.",
    );
    // Without the removal the step would point at nothing (C4V-PR-002, an error).
    expect(dialog.textContent).not.toContain("C4V-PR-002");

    await typeInto(
      user,
      within(dialog).getByRole("textbox", { name: "Titel des Vorschlags" }),
      "Ohne Bestätigung",
    );
    await user.click(within(dialog).getByRole("button", { name: "Vorschlag senden" }));
    await idle();
    expect(server.proposals).toHaveLength(1);
    const { upsert } = server.proposals[0]?.changes ?? { upsert: [] };
    expect(upsert.map((file) => file.path)).toEqual([BPMN_FILE, VERTRIEB]);
    expect(upsert[0]?.content).toBe(DELETED);
    expect(upsert[1]?.content).not.toContain("Task_Auftragsbestaetigung");
    expect(upsert[1]?.content).toContain("step Task_Kommissionieren");
  });

  test("cancelling keeps every link: the page's working copy is not touched", async () => {
    const { user } = await openEditor();
    draw(DELETED);
    expect(saveButton().disabled).toBe(false);
    const dialog = await openDialog("Als Vorschlag speichern");
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await dialogsClosed();
    // Undoing the deletion on the canvas: nothing is unsaved, the step is still linked.
    surfaces.drawing = undefined;
    act(() => modeler().onChange?.({ dirty: false, flowNodeIds: [], laneIds: [] }));
    expect(saveBar().textContent).toContain("Keine ungespeicherten Änderungen");
    expect(modeler().tasks?.Task_Auftragsbestaetigung?.mapped).toBe(true);
  });

  test("on their own proposal a Key-User adds a commit; on someone else's they read", async () => {
    const own = await openEditor({
      url: "/r/proposal%2F12/process/o2c/edit?task=Task_Auftrag",
      ownProposals: [12],
    });
    await unlinkAngebot(own.user);
    const dialog = await openDialog("Änderungen speichern");
    expect(dialog.textContent).toContain(
      "Alle geänderten Dateien werden als ein Commit auf Vorschlag #12 gespeichert.",
    );
    expect(within(dialog).queryByRole("textbox", { name: "Titel des Vorschlags" })).toBeNull();
    await own.user.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await idle();
    expect(own.server.proposalCommits).toHaveLength(1);
    expect(own.server.proposalCommits[0]).toEqual({
      number: "12",
      body: {
        expectedHead: EXAMPLE_COMMIT,
        changes: { upsert: [{ path: VERTRIEB, content: WITHOUT_ANGEBOT }], delete: [] },
        origin: "bpmn",
      },
    });
    await atPath(own.router, /^\/r\/proposal(%2F|\/)12\/process\/o2c$/);
    own.unmount();

    // Someone else's proposal: the read-only note, the viewer, no save bar.
    surfaces.modeler = undefined;
    const other = await renderApp({
      url: "/r/proposal%2F12/process/o2c/edit",
      session: KEYUSER,
      workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
      routes: (request) =>
        request.url.startsWith("/api/v1/proposals?") ? json(200, page([proposal(7)])) : undefined,
    });
    // The page mounts lazily: the wait ends on the note, not on a deadline.
    await queriesSettled(other.queryClient);
    await shown(() =>
      document.body.textContent?.includes(
        "Nur lesen. Diesen Vorschlag hat jemand anderes angelegt. Key-User ergänzen nur ihre eigenen Vorschläge, die IT jeden.",
      )
        ? true
        : null,
    );
    expect(screen.queryByRole("region", { name: "Ungespeicherte Änderungen" })).toBeNull();
    expect(surfaces.modeler).toBeUndefined();
  });

  test("on their own interview proposal a Key-User reads: Experts amend it", async () => {
    // ADR-0017: the self-started KeyUser created proposal #12 by submitting the
    // interview; the server takes its commits from Experts and admins only.
    surfaces.modeler = undefined;
    const own = await renderApp({
      url: "/r/proposal%2F12/process/o2c/edit",
      session: KEYUSER,
      workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
      routes: (request) =>
        request.url.startsWith("/api/v1/proposals?")
          ? json(200, page([proposal(12, { origin: "interview", createdBy: KEYUSER.user })]))
          : undefined,
    });
    await queriesSettled(own.queryClient);
    await shown(() =>
      document.body.textContent?.includes(
        "Nur lesen. Einen Interview-Vorschlag ergänzt nur die IT.",
      )
        ? true
        : null,
    );
    expect(screen.queryByRole("region", { name: "Ungespeicherte Änderungen" })).toBeNull();
    expect(surfaces.modeler).toBeUndefined();
  });

  test("on someone else's interview proposal a Key-User of the department reads the interview reason, on an ordinary one the proposal reason, in de and en", async () => {
    // ADR-0017, the ADR-0023 note "Interview proposals": not even its creator amends an
    // interview proposal, so "Key-User ergänzen nur ihre eigenen Vorschläge" would be wrong. The
    // user's own open proposals do not hold it; the open interview proposals do.
    const texts = {
      de: {
        interview: "Nur lesen. Einen Interview-Vorschlag ergänzt nur die IT.",
        proposal:
          "Nur lesen. Diesen Vorschlag hat jemand anderes angelegt. Key-User ergänzen nur ihre eigenen Vorschläge, die IT jeden.",
      },
      en: {
        interview: "Read-only. Only IT adds to an interview proposal.",
        proposal:
          "Read-only. Someone else created this proposal. Key users add only to their own proposals, IT to any.",
      },
    };
    const other = { id: "u-kai", displayName: "Kai Berger" };
    for (const locale of ["de", "en"] as const) {
      for (const origin of ["interview", "editor"] as const) {
        surfaces.modeler = undefined;
        const open = [proposal(12, { origin, createdBy: other })];
        const app = await renderApp({
          url: "/r/proposal%2F12/process/o2c/edit",
          session: KEYUSER,
          i18n: createI18n(locale),
          workspace: {
            result: await compiledExample(),
            files: EXAMPLE_FILES,
            commit: EXAMPLE_COMMIT,
          },
          // The server's filters: the user's own open proposals (none) and the open interview
          // proposals.
          routes: (request) => {
            if (!request.url.startsWith("/api/v1/proposals?")) return undefined;
            const query = new URL(request.url, "http://localhost").searchParams;
            const createdBy = query.get("createdBy");
            const wanted = query.get("origin");
            return json(
              200,
              page(
                open.filter(
                  (item) =>
                    (createdBy === null || item.createdBy.id === createdBy) &&
                    (wanted === null || item.origin === wanted),
                ),
              ),
            );
          },
        });
        await queriesSettled(app.queryClient);
        const [expected, unexpected] =
          origin === "interview"
            ? [texts[locale].interview, texts[locale].proposal]
            : [texts[locale].proposal, texts[locale].interview];
        await shown(() => (document.body.textContent?.includes(expected) ? true : null));
        expect(document.body.textContent).not.toContain(unexpected);
        expect(surfaces.modeler).toBeUndefined();
        app.unmount();
      }
    }
  });
});

// --- errors -------------------------------------------------------------------------------------

describe("errors", () => {
  test("compile_errors and 403 keep the work and say why", async () => {
    let answer: Response | undefined = json(422, {
      code: "compile_errors",
      message: "x",
      details: { introduced: [] },
    });
    const { user, server } = await openEditor({
      session: EXPERT,
      answer: (request) => (request.method === "POST" ? answer : undefined),
    });
    await unlinkAngebot(user);
    let dialog = await openDialog("Änderungen speichern");
    const save = within(dialog).getByRole("button", { name: "Speichern" });
    await user.click(save);
    await settled();
    expect(within(dialog).getByRole("alert")).toHaveProperty(
      "textContent",
      "Der Server lehnt das Speichern ab: Die Änderungen bringen neue Fehler. Beheben Sie sie und speichern Sie erneut.",
    );
    expect(save).toHaveProperty("disabled", true);
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));

    answer = json(403, { code: "forbidden", message: "x" });
    dialog = await openDialog("Änderungen speichern");
    await user.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await settled();
    expect(within(dialog).getByRole("alert")).toHaveProperty(
      "textContent",
      "Sie dürfen in main nicht speichern.",
    );
    // Nothing was written; the work is still unsaved.
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await dialogsClosed();
    expect(server.commits).toHaveLength(0);
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
  });

  test("the session ends under unsaved work (401): the editor stays, the dialogs say so, and the save goes through after a sign-in in another tab", async () => {
    let ended = false;
    const app = await openEditor({
      session: EXPERT,
      answer: (request) =>
        ended && request.method === "POST" ? apiErrorResponse(401, "unauthenticated") : undefined,
    });
    const { user, router, server } = app;
    draw(RENAMED);
    await unlinkAngebot(user);
    const unsaved = saveBar().textContent;
    expect(unsaved).toContain("1 Aufgabe umbenannt");
    const mounts = surfaces.mounts;

    // The session ends (its 12 hours are over, or an admin ended it); the save answers 401.
    app.endSession();
    ended = true;
    const dialog = await openDialog("Änderungen speichern");
    await user.click(within(dialog).getByRole("button", { name: "Speichern" }));
    const asked = await shown(() => dialogTitled("Sitzung beendet"));
    await settled();
    expect(describedBy(asked)).toBe(
      "Ihre Sitzung ist beendet. Melden Sie sich in einem anderen Tab erneut an und speichern Sie dann hier. Wenn Sie sich auf dieser Seite anmelden, gehen die ungespeicherten Änderungen an Order-to-Cash verloren.",
    );
    expect([...asked.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
      "Verwerfen und anmelden",
      "Weiter bearbeiten",
    ]);
    // The dialog interrupts: the focus starts on the choice that keeps the work.
    expect(document.activeElement?.textContent).toBe("Weiter bearbeiten");
    // Behind it nothing changed: the same modeler, the same unsaved work, no read-only note.
    expect(surfaces.mounts).toBe(mounts);
    expect(document.querySelectorAll('[data-testid="bpmn-modeler"]')).toHaveLength(1);
    expect(saveBar().textContent).toBe(unsaved);
    expect(document.body.textContent).not.toContain("Nur lesen");
    expect(server.commits).toHaveLength(0);

    await clickWhenReady(user, dialogButton(asked, "Weiter bearbeiten"));
    await shown(() => (dialogTitled("Sitzung beendet") === null ? true : null));
    expect(currentPath(router)).toBe("/r/main/process/o2c/edit");
    // The save dialog stayed and says what happened; a note offers the sign-in in a new tab.
    expect(within(dialog).getByRole("alert").textContent).toBe(
      "Ihre Sitzung ist beendet. Melden Sie sich in einem anderen Tab erneut an und speichern Sie dann noch einmal.",
    );
    const note = sessionNote("Sitzung beendet.");
    expect(note?.firstElementChild?.textContent).toBe(
      "Sitzung beendet. Melden Sie sich in einem anderen Tab erneut an und speichern Sie dann hier. Ihre Änderungen bleiben auf dieser Seite erhalten.",
    );
    const signIn = note?.querySelector("a");
    expect(signIn?.textContent).toBe("In neuem Tab anmelden");
    expect(signIn?.getAttribute("href")).toBe("/login");
    expect(signIn?.getAttribute("target")).toBe("_blank");

    // Back in this tab without a sign-in: the page asks, and nothing changes.
    act(() => {
      globalThis.dispatchEvent(new Event("focus"));
    });
    await idle();
    expect(sessionNote("Sitzung beendet.")).toBeDefined();
    expect(dialogTitled("Sitzung beendet")).toBeNull();

    // Signed in again in another tab, back in this one: the page finds the session, the note
    // goes, and the same button saves.
    app.startSession(EXPERT);
    ended = false;
    act(() => {
      globalThis.dispatchEvent(new Event("focus"));
    });
    await shown(() => (sessionNote("Sitzung beendet.") === undefined ? true : null));
    expect(surfaces.mounts).toBe(mounts);
    expect(saveBar().textContent).toBe(unsaved);
    await clickInDialog(user, dialog, "Speichern");
    await idle();
    expect(server.commits).toHaveLength(1);
    expect(server.commits[0]?.changes.upsert.map((file) => file.path)).toEqual([
      BPMN_FILE,
      VERTRIEB,
    ]);
    await atPath(router, /^\/r\/main\/process\/o2c$/);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  test("another user's session is not taken over under unsaved work: the note and the editor stay; once their save went through, the next page has their session", async () => {
    let ended = false;
    const app = await openEditor({
      session: EXPERT,
      answer: (request) =>
        ended && request.method === "POST" ? apiErrorResponse(401, "unauthenticated") : undefined,
    });
    const { user, router, server, fetchMock, queryClient } = app;
    const asksWho = () =>
      apiCalls(fetchMock).filter((call) => call === "GET /api/v1/identity").length;
    draw(RENAMED);
    await unlinkAngebot(user);
    const unsaved = saveBar().textContent;
    const mounts = surfaces.mounts;
    app.endSession();
    ended = true;
    const dialog = await openDialog("Änderungen speichern");
    await user.click(within(dialog).getByRole("button", { name: "Speichern" }));
    const asked = await shown(() => dialogTitled("Sitzung beendet"));
    await settled();
    await clickWhenReady(user, dialogButton(asked, "Weiter bearbeiten"));
    await shown(() => (dialogTitled("Sitzung beendet") === null ? true : null));

    // Someone else signed in in another tab of this browser, a viewer: the page asks who it is
    // and does not take the session over. Its role would close the editor over the unsaved work.
    app.startSession(
      session({ user: { id: "u-vera", displayName: "Vera Brandt" }, role: "viewer" }),
    );
    const before = asksWho();
    act(() => {
      globalThis.dispatchEvent(new Event("focus"));
    });
    await idle();
    expect(asksWho()).toBe(before + 1);
    expect(queryClient.getQueryData(["session"])).toBeUndefined();
    expect(sessionNote("Sitzung beendet.")).toBeDefined();
    expect(surfaces.mounts).toBe(mounts);
    expect(document.querySelectorAll('[data-testid="bpmn-modeler"]')).toHaveLength(1);
    expect(saveBar().textContent).toBe(unsaved);
    expect(document.body.textContent).not.toContain("Nur lesen");
    expect(dialogTitled("Sitzung beendet")).toBeNull();

    // Another Expert signed in instead and saves here: the server answers them. Their session is
    // still not taken over while the save runs, only once the work is saved and the page leaves.
    const other = session({ user: { id: "u-ines", displayName: "Ines Kraft" }, role: "expert" });
    app.startSession(other);
    ended = false;
    await clickInDialog(user, dialog, "Speichern");
    await atPath(router, /^\/r\/main\/process\/o2c$/);
    await idle(false);
    expect(server.commits).toHaveLength(1);
    expect(queryClient.getQueryData(["session"])).toEqual(other);
    expect(currentPath(router)).toBe("/r/main/process/o2c");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  test.each([
    ["same user, viewer role", EXPERT, session({ user: EXPERT.user, role: "viewer" })],
    [
      "another viewer",
      EXPERT,
      session({ user: { id: "u-vera", displayName: "Vera" }, role: "viewer" }),
    ],
    [
      "another expert",
      EXPERT,
      session({ user: { id: "u-ines", displayName: "Ines" }, role: "expert" }),
    ],
    [
      "same user, department grant removed",
      KEYUSER,
      session({ user: KEYUSER.user, role: "keyuser", departments: ["org:einkauf"] }),
    ],
  ] as const)(
    "reauthentication as %s keeps work until confirmed discard, then adopts the current session",
    async (_change, original, returned) => {
      const app = await openEditor({ session: original });
      const { user, queryClient } = app;
      draw(RENAMED);
      await unlinkAngebot(user);
      const unsaved = saveBar().textContent;
      const mounts = surfaces.mounts;

      app.endSession();
      await act(() => queryClient.invalidateQueries({ queryKey: ["refs"] }));
      const asked = await shown(() => dialogTitled("Sitzung beendet"));
      await clickWhenReady(user, dialogButton(asked, "Weiter bearbeiten"));
      await shown(() => (dialogTitled("Sitzung beendet") === null ? true : null));

      // Reauthentication can change the same user's grants. Adopting them now must not replace
      // the working modeler with a read-only diagram before the work can be saved or discarded.
      app.startSession(returned);
      act(() => {
        globalThis.dispatchEvent(new Event("focus"));
      });
      await idle();
      expect(document.querySelectorAll('[data-testid="bpmn-modeler"]')).toHaveLength(1);
      expect(surfaces.mounts).toBe(mounts);
      expect(saveBar().textContent).toBe(unsaved);
      expect(queryClient.getQueryData(["session"])).toBeUndefined();
      expect(sessionNote("Sitzung beendet.")).toBeDefined();
      expect(document.body.textContent).not.toContain("Nur lesen");

      // Explicit discard ends the protection: the current account, including reduced grants,
      // must replace the old Expert/KeyUser UI rather than leaving stale permissions on screen.
      discardConfirmed(within(saveBar()).getByRole("button", { name: "Verwerfen" }));
      await shown(() => (queryClient.getQueryData(["session"]) !== undefined ? true : null));
      await idle();
      expect(queryClient.getQueryData(["session"])).toEqual(returned);
      expect(sessionNote("Sitzung beendet.")).toBeUndefined();
      if (returned.role === "expert") {
        expect(saveButton().disabled).toBe(true);
      } else {
        expect(document.querySelectorAll('[data-testid="bpmn-modeler"]')).toHaveLength(0);
        expect(document.body.textContent).toContain("Nur lesen");
      }
    },
  );

  test("the same user's equivalent department grant set resumes the session without losing work", async () => {
    const original = session({ role: "keyuser", departments: ["org:einkauf", "org:vertrieb"] });
    const app = await openEditor({ session: original });
    const { user, queryClient } = app;
    draw(RENAMED);
    await unlinkAngebot(user);
    const unsaved = saveBar().textContent;
    const mounts = surfaces.mounts;
    app.endSession();
    await act(() => queryClient.invalidateQueries({ queryKey: ["refs"] }));
    const asked = await shown(() => dialogTitled("Sitzung beendet"));
    await clickWhenReady(user, dialogButton(asked, "Weiter bearbeiten"));
    await shown(() => (dialogTitled("Sitzung beendet") === null ? true : null));

    // Department grants are a set: ordering and duplicate entries do not change permissions.
    const returned: Session = {
      ...original,
      departments: ["org:vertrieb", "org:einkauf", "org:vertrieb"],
    };
    app.startSession(returned);
    act(() => {
      globalThis.dispatchEvent(new Event("focus"));
    });
    await shown(() => (queryClient.getQueryData(["session"]) !== undefined ? true : null));
    await idle();
    expect(queryClient.getQueryData(["session"])).toEqual(returned);
    expect(sessionNote("Sitzung beendet.")).toBeUndefined();
    expect(document.querySelectorAll('[data-testid="bpmn-modeler"]')).toHaveLength(1);
    expect(surfaces.mounts).toBe(mounts);
    expect(saveBar().textContent).toBe(unsaved);
  });

  test("after 'Weiter bearbeiten' a selection keeps the work: the URL waits for the session, and another session the query reads meanwhile is not taken over", async () => {
    const app = await openEditor({ session: EXPERT });
    const { user, router, queryClient, fetchMock } = app;
    const asksWho = () =>
      apiCalls(fetchMock).filter((call) => call === "GET /api/v1/identity").length;
    draw(RENAMED);
    await unlinkAngebot(user);
    const unsaved = saveBar().textContent;
    const mounts = surfaces.mounts;
    app.endSession();
    await act(() => queryClient.invalidateQueries({ queryKey: ["refs"] }));
    const asked = await shown(() => dialogTitled("Sitzung beendet"));
    await clickWhenReady(user, dialogButton(asked, "Weiter bearbeiten"));
    await shown(() => (dialogTitled("Sitzung beendet") === null ? true : null));

    // Another task on the canvas: the selection changes, the URL waits. A route change would ask
    // the `/r/$ref` guard for the session, whose sign-in passes the leave question.
    const before = asksWho();
    act(() => modeler().onSelect?.("Task_Versand"));
    await idle();
    expect(currentPath(router)).toBe("/r/main/process/o2c/edit");
    expect(urlTask(router)).toBe("Task_Auftrag");
    expect(asksWho()).toBe(before);
    expect(surfaces.mounts).toBe(mounts);
    expect(saveBar().textContent).toBe(unsaved);
    expect(sessionNote("Sitzung beendet.")).toBeDefined();

    // A viewer signed in in another tab, and the session query reads that session another way
    // than the page's check (a refetch once the network is back): the page holds its own.
    const viewer = session({ user: { id: "u-vera", displayName: "Vera Brandt" }, role: "viewer" });
    app.startSession(viewer);
    await act(() => queryClient.refetchQueries({ queryKey: ["session"], exact: true }));
    await idle();
    expect(queryClient.getQueryData(["session"])).toEqual(viewer);
    expect(document.querySelectorAll('[data-testid="bpmn-modeler"]')).toHaveLength(1);
    expect(surfaces.mounts).toBe(mounts);
    expect(saveBar().textContent).toBe(unsaved);
    expect(document.body.textContent).not.toContain("Nur lesen");
    expect(sessionNote("Sitzung beendet.")).toBeDefined();
    expect(urlTask(router)).toBe("Task_Auftrag");

    // The page's own user signed in again: the session is back, and the selection goes to the URL.
    app.startSession(EXPERT);
    act(() => {
      globalThis.dispatchEvent(new Event("focus"));
    });
    await shown(() => (urlTask(router) === "Task_Versand" ? true : null));
    await idle();
    expect(currentPath(router)).toBe("/r/main/process/o2c/edit");
    expect(sessionNote("Sitzung beendet.")).toBeUndefined();
    expect(surfaces.mounts).toBe(mounts);
    expect(saveBar().textContent).toBe(unsaved);
  });

  test("a session refreshed to fewer grants without a 401 keeps the work until it is discarded, then the page reads", async () => {
    const app = await openEditor({ session: EXPERT });
    const { user, queryClient } = app;
    draw(RENAMED);
    await unlinkAngebot(user);
    const unsaved = saveBar().textContent;
    const mounts = surfaces.mounts;

    // The same user's session, now a viewer, read by a refetch that answers 200: no 401 between.
    const viewer = session({ user: EXPERT.user, role: "viewer" });
    app.startSession(viewer);
    await act(() => queryClient.refetchQueries({ queryKey: ["session"], exact: true }));
    await idle();
    expect(queryClient.getQueryData(["session"])).toEqual(viewer);
    expect(document.querySelectorAll('[data-testid="bpmn-modeler"]')).toHaveLength(1);
    expect(surfaces.mounts).toBe(mounts);
    expect(saveBar().textContent).toBe(unsaved);
    expect(document.body.textContent).not.toContain("Nur lesen");
    expect(sessionNote("Sitzung beendet.")).toBeUndefined();

    // Discarded on purpose: the current grants take over, and the page reads.
    discardConfirmed(within(saveBar()).getByRole("button", { name: "Verwerfen" }));
    await shown(() => (document.body.textContent?.includes("Nur lesen") ? true : null));
    await idle();
    expect(document.querySelectorAll('[data-testid="bpmn-modeler"]')).toHaveLength(0);
  });

  test("a session refreshed to fewer grants under a drawing change: undone, the work is clean and the page takes the current access", async () => {
    const app = await openEditor({ session: EXPERT });
    const { queryClient } = app;
    draw(RENAMED);
    await drawn();
    const viewer = session({ user: EXPERT.user, role: "viewer" });
    app.startSession(viewer);
    await act(() => queryClient.refetchQueries({ queryKey: ["session"], exact: true }));
    await idle();
    expect(document.querySelectorAll('[data-testid="bpmn-modeler"]')).toHaveLength(1);
    expect(document.body.textContent).not.toContain("Nur lesen");

    // Undo on the canvas: the drawing is as loaded again, nothing is left to hold the session for.
    surfaces.drawing = undefined;
    act(() => modeler().onChange?.({ dirty: false, flowNodeIds: [], laneIds: [] }));
    await shown(() => (document.body.textContent?.includes("Nur lesen") ? true : null));
    await idle();
    expect(document.querySelectorAll('[data-testid="bpmn-modeler"]')).toHaveLength(0);
    expect(document.querySelector('section[aria-label="Ungespeicherte Änderungen"]')).toBeNull();
  });

  test("signing out under unsaved work asks first: staying keeps the session and the work, 'Verwerfen und abmelden' signs out", async () => {
    const app = await openEditor({ session: EXPERT });
    const { user, router, fetchMock } = app;
    draw(RENAMED);
    await drawn();
    const unsaved = saveBar().textContent;
    const mounts = surfaces.mounts;

    await signOutFromMenu(app);
    const asked = await shown(() => dialogTitled("Änderungen verwerfen?"));
    expect(describedBy(asked)).toBe(
      "Ungespeicherte Änderungen an Order-to-Cash gehen verloren, wenn Sie sich abmelden.",
    );
    expect([...asked.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
      "Verwerfen und abmelden",
      "Weiter bearbeiten",
    ]);
    expect(apiCalls(fetchMock)).not.toContain("POST /api/v1/auth/logout");
    await clickWhenReady(user, dialogButton(asked, "Weiter bearbeiten"));
    await dialogsClosed();
    await idle();
    expect(currentPath(router)).toBe("/r/main/process/o2c/edit");
    expect(surfaces.mounts).toBe(mounts);
    expect(saveBar().textContent).toBe(unsaved);
    expect(apiCalls(fetchMock)).not.toContain("POST /api/v1/auth/logout");

    await signOutFromMenu(app);
    const again = await shown(() => dialogTitled("Änderungen verwerfen?"));
    await clickWhenReady(user, dialogButton(again, "Verwerfen und abmelden"));
    await atPath(router, /^\/login$/);
    expect(apiCalls(fetchMock)).toContain("POST /api/v1/auth/logout");
  });

  test("Ctrl+S while a dialog is open saves nothing more: the typed title stays, nothing is prepared again; a held key opens nothing", async () => {
    const { user } = await openEditor({ session: KEYUSER });
    await unlinkAngebot(user);
    const dialog = await openDialog("Als Vorschlag speichern");
    const title = within(dialog).getByRole("textbox", {
      name: "Titel des Vorschlags",
    }) as HTMLInputElement;
    await typeInto(user, title, "Angebot entfällt");
    const prepares = busy.prepares;
    fireEvent.keyDown(document.body, { key: "s", ctrlKey: true });
    fireEvent.keyDown(document.body, { key: "s", ctrlKey: true, repeat: true });
    await idle();
    expect(busy.prepares).toBe(prepares);
    expect(openDialogs()).toBe(1);
    expect(title.isConnected).toBe(true);
    expect(title.value).toBe("Angebot entfällt");

    await clickInDialog(user, dialog, "Abbrechen");
    await dialogsClosed();
    // A held key's repeats are not presses of their own.
    fireEvent.keyDown(document.body, { key: "s", ctrlKey: true, repeat: true });
    await idle();
    expect(busy.prepares).toBe(prepares);
    expect(openDialogs()).toBe(0);
    // The save bar's "Verwerfen" asks: Ctrl+S opens no save over the question.
    fireEvent.click(within(saveBar()).getByRole("button", { name: "Verwerfen" }));
    discardDialog();
    fireEvent.keyDown(document.body, { key: "s", ctrlKey: true });
    await idle();
    expect(busy.prepares).toBe(prepares);
    expect(openDialogs()).toBe(1);
    discardDialog();
  });

  test("the session ends while drawing: 'Session ended' in English; 'Discard and sign in' opens the sign-in, which comes back here", async () => {
    const app = await openEditor({ session: EXPERT, i18n: createI18n("en") });
    const { user, router, queryClient } = app;
    draw(RENAMED);
    await drawn();
    const mounts = surfaces.mounts;

    // Any call that answers 401 ends the session for the app (`lib/query-client.ts`).
    app.endSession();
    await act(() => queryClient.invalidateQueries({ queryKey: ["refs"] }));
    const asked = await shown(() => dialogTitled("Session ended"));
    expect(describedBy(asked)).toBe(
      "Your session ended. Sign in again in another tab, then save here. If you sign in on this page, the unsaved changes to Order-to-Cash are lost.",
    );
    expect(surfaces.mounts).toBe(mounts);
    expect(document.querySelectorAll('[data-testid="bpmn-modeler"]')).toHaveLength(1);
    expect(sessionNote("Session ended.")?.firstElementChild?.textContent).toBe(
      "Session ended. Sign in again in another tab, then save here. Your changes stay on this page.",
    );
    expect(sessionNote("Session ended.")?.querySelector("a")?.textContent).toBe(
      "Sign in in a new tab",
    );

    await clickWhenReady(user, dialogButton(asked, "Discard and sign in"));
    await atPath(router, /^\/login$/);
    expect(router.state.location.search).toEqual({
      returnTo: "/r/main/process/o2c/edit?task=Task_Auftrag",
    });
  });

  test("a proposal whose head commit is gone (404 proposal_head_missing): the restore note in de and en, no reload", async () => {
    // The same text as the review page, the forms and the upload.
    const texts = {
      de: "Der Stand dieses Vorschlags fehlt im Repository (unvollständige Wiederherstellung). Ein Admin muss das Backup einspielen.",
      en: "This proposal's state is missing from the repository (incomplete restore). An admin must restore the backup.",
    };
    for (const locale of ["de", "en"] as const) {
      const { fetchMock, i18n, server, unmount } = await openEditor({
        url: "/r/proposal%2F12/process/o2c/edit?task=Task_Auftrag",
        ownProposals: [12],
        i18n: createI18n(locale),
        answer: (request) =>
          request.method === "POST" && PROPOSAL_COMMITS.test(request.url)
            ? apiErrorResponse(404, "proposal_head_missing")
            : undefined,
      });
      draw(RENAMED);
      const bar = screen.getByRole("region", { name: i18n.t("processEdit.save.label") });
      const save = within(bar).getByRole("button", { name: i18n.t("editor.save.action") });
      expect((save as HTMLButtonElement).disabled).toBe(false);
      const dialog = await openDialog(i18n.t("editor.save.title"), i18n.t("editor.save.gate.ok"));
      const before = apiCalls(fetchMock).length;
      fireEvent.click(within(dialog).getByRole("button", { name: i18n.t("editor.save.submit") }));
      await settled();
      expect(within(dialog).getByRole("alert").textContent).toBe(texts[locale]);
      // Reloading cannot bring the head back: nothing is fetched again, the dialog stays open and
      // the drawing stays unsaved.
      expect(apiCalls(fetchMock).slice(before)).toEqual(["POST /api/v1/proposals/12/commits"]);
      expect(server.proposalCommits).toEqual([]);
      expect(screen.getByRole("dialog", { name: i18n.t("editor.save.title") })).toBe(dialog);
      unmount();
    }
  });

  test("ref_changed: the link changes apply again on the new head, then the save goes there", async () => {
    let refuse = true;
    const { user, server } = await openEditor({
      session: EXPERT,
      answer: (request, current) => {
        if (request.method !== "POST" || !refuse) return undefined;
        refuse = false;
        // Someone else committed meanwhile (another file).
        current.trees.set(NEXT, NOTED_FILES);
        current.head = NEXT;
        return json(409, {
          code: "ref_changed",
          message: "x",
          details: { expected: EXAMPLE_COMMIT, actual: NEXT },
        });
      },
    });
    await unlinkAngebot(user);
    const dialog = await openDialog("Änderungen speichern");
    await user.click(within(dialog).getByRole("button", { name: "Speichern" }));

    await settled();
    const rebase = screen.getByRole("dialog", { name: "main wurde inzwischen geändert" });
    expect(rebase.textContent).toContain("main steht jetzt auf 9b31e07.");
    expect(rebase.textContent).toContain(
      "1 geänderte Verknüpfung wird auf dem neuen Stand neu angewendet.",
    );
    await clickInDialog(user, rebase, "Aktualisieren");
    await settled();
    expect(subtitle()).toContain("geladen auf Stand 9b31e07");
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    expect(saveButton().disabled).toBe(false);

    const again = await openDialog("Änderungen speichern");
    await clickInDialog(user, again, "Speichern");
    // The refused save was never written; this one is the first commit.
    await idle();
    expect(server.commits).toHaveLength(1);
    expect(server.commits[0]).toEqual({
      expectedParent: NEXT,
      changes: { upsert: [{ path: VERTRIEB, content: WITHOUT_ANGEBOT }], delete: [] },
      origin: "bpmn",
    });
  });

  test("ref_changed: a process link is counted and applied again", async () => {
    let refuse = true;
    const { user, server } = await openEditor({
      session: EXPERT,
      answer: (request, current) => {
        if (request.method !== "POST" || !refuse) return undefined;
        refuse = false;
        current.trees.set(NEXT, NOTED_FILES);
        current.head = NEXT;
        return json(409, {
          code: "ref_changed",
          message: "x",
          details: { expected: EXAMPLE_COMMIT, actual: NEXT },
        });
      },
    });
    await linkProcess(user, "logistik");
    await clickInDialog(user, await openDialog("Änderungen speichern"), "Speichern");
    await settled();
    const rebase = screen.getByRole("dialog", { name: "main wurde inzwischen geändert" });
    expect(rebase.textContent).toContain(
      "1 geänderte Verknüpfung wird auf dem neuen Stand neu angewendet.",
    );
    await clickInDialog(user, rebase, "Aktualisieren");
    await settled();
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    await clickInDialog(user, await openDialog("Änderungen speichern"), "Speichern");
    await idle();
    // The modeler kept its drawing, so the call activity goes there too.
    expect(server.commits[0]).toMatchObject({
      expectedParent: NEXT,
      changes: {
        upsert: [
          { path: BPMN_FILE, content: CALLED },
          { path: VERTRIEB, content: CALLING },
        ],
      },
    });
  });

  test("ref_changed: a lane's performer change applies again too, and the dialog lists it", async () => {
    let refuse = true;
    const { user, server } = await openEditor({
      session: EXPERT,
      answer: (request, current) => {
        if (request.method !== "POST" || !refuse) return undefined;
        refuse = false;
        current.trees.set(NEXT, NOTED_FILES);
        current.head = NEXT;
        return json(409, {
          code: "ref_changed",
          message: "x",
          details: { expected: EXAMPLE_COMMIT, actual: NEXT },
        });
      },
    });
    act(() => modeler().onSelect?.("Lane_Versand"));
    const picker = within(panel()).getByRole("button", {
      name: "Wer arbeitet hier? Versandmitarbeiter/in",
    });
    picker.focus();
    await user.keyboard("{Enter}");
    await user.click(within(openMenu()).getByRole("option", { name: /^Außendienst/ }));
    await settled();
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    expect(saveButton().disabled).toBe(false);
    const LANE = ORIGINAL.replace(
      "lane Lane_Versand { role logistik.versand }",
      "lane Lane_Versand { role aussendienst }",
    );

    const dialog = await openDialog("Änderungen speichern");
    expect(sectionText(dialog, "Verknüpfungen")).toContain("Lane Versand");
    expect(sectionText(dialog, "Verknüpfungen")).toContain("Rolle jetzt Außendienst");
    await user.click(within(dialog).getByRole("button", { name: "Speichern" }));

    await settled();
    const rebase = screen.getByRole("dialog", { name: "main wurde inzwischen geändert" });
    expect(rebase.textContent).toContain(
      "1 geänderte Verknüpfung wird auf dem neuen Stand neu angewendet.",
    );
    await clickInDialog(user, rebase, "Aktualisieren");
    await settled();
    expect(subtitle()).toContain("geladen auf Stand 9b31e07");
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    expect(saveButton().disabled).toBe(false);

    const again = await openDialog("Änderungen speichern");
    await clickInDialog(user, again, "Speichern");
    await idle();
    expect(server.commits).toHaveLength(1);
    expect(server.commits[0]).toEqual({
      expectedParent: NEXT,
      changes: { upsert: [{ path: VERTRIEB, content: LANE }], delete: [] },
      origin: "bpmn",
    });
  });

  test("ref_changed: a new tool whose id the new head took applies again with the planner's suggestion", async () => {
    let refuse = true;
    const { user, server } = await openEditor({
      session: EXPERT,
      answer: (request, current) => {
        if (request.method !== "POST" || !refuse) return undefined;
        refuse = false;
        // Someone else declared messe_app in the department meanwhile.
        current.trees.set(NEXT, new Map(EXAMPLE_FILES).set(VERTRIEB, TAKEN));
        current.head = NEXT;
        return json(409, {
          code: "ref_changed",
          message: "x",
          details: { expected: EXAMPLE_COMMIT, actual: NEXT },
        });
      },
    });
    await user.click(within(panel()).getByRole("button", { name: /^System/ }));
    await user.click(within(openMenu()).getByRole("option", { name: "Neues Werkzeug…" }));
    const create = screen.getByRole("dialog", { name: "Neues Werkzeug" });
    await typeInto(user, within(create).getByRole("textbox", { name: "Name" }), "Messe-App");
    await clickInDialog(user, create, "Anlegen und verknüpfen");
    await settled();
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    expect(saveButton().disabled).toBe(false);
    const system = () => within(panel()).getByRole("button", { name: /^System/ });
    expect(system().textContent).toContain("vertrieb.messe_app▾");

    const dialog = await openDialog("Änderungen speichern");
    await user.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await settled();
    const rebase = screen.getByRole("dialog", { name: "main wurde inzwischen geändert" });
    expect(rebase.textContent).toContain(
      "1 geänderte Verknüpfung wird auf dem neuen Stand neu angewendet.",
    );
    await clickInDialog(user, rebase, "Aktualisieren");
    await settled();
    expect(subtitle()).toContain("geladen auf Stand 9b31e07");
    // The carried batch is refused (id_taken) and applies again with messe_app_2, as one apply:
    // the step's System is the new tool under its new id (Expert mode shows the DSL path). The
    // test below reads the file such a batch writes; this one ends here, one save dialog less.
    //
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    expect(saveButton().disabled).toBe(false);
    expect(within(panel()).queryByRole("alert")).toBeNull();
    expect(system().textContent).toContain("vertrieb.messe_app_2▾");
    // The refused save was never written.
    expect(server.commits).toHaveLength(0);
  });

  test("ref_changed: a later link to a new tool whose id the new head took follows the tool's new id", async () => {
    // Someone else declares their own messe_app in the department meanwhile (`TAKEN`).
    const app = await openEditor({ session: EXPERT });
    const { user } = app;
    // Task A (Task_Auftrag): "Neues Werkzeug…" Messe-App, declared as messe_app.
    await user.click(within(panel()).getByRole("button", { name: /^System/ }));
    await user.click(within(openMenu()).getByRole("option", { name: "Neues Werkzeug…" }));
    const create = screen.getByRole("dialog", { name: "Neues Werkzeug" });
    await typeInto(user, within(create).getByRole("textbox", { name: "Name" }), "Messe-App");
    await clickInDialog(user, create, "Anlegen und verknüpfen");
    await settled();
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    expect(saveButton().disabled).toBe(false);

    // Task B (Task_Auftragsbestaetigung): linked separately to the same new tool.
    act(() => modeler().onSelect?.("Task_Auftragsbestaetigung"));
    expect(panel().textContent).toContain("Auftragsbestätigung");
    await user.click(within(panel()).getByRole("button", { name: /^System/ }));
    await user.click(within(openMenu()).getByRole("option", { name: /^Messe-App/ }));
    await settled();
    expect(saveBar().textContent).toContain("2 Verknüpfungen geändert");
    expect(saveButton().disabled).toBe(false);

    // The head moves under the work. A refetch shows it here: the links apply again as
    // after a refused save (the tests above), with one save dialog less to work out.
    app.server.trees.set(NEXT, new Map(EXAMPLE_FILES).set(VERTRIEB, TAKEN));
    app.server.head = NEXT;
    await act(() => app.queryClient.invalidateQueries({ queryKey: refQueryKey("main") }));
    await settled();
    const rebase = screen.getByRole("dialog", { name: "main wurde inzwischen geändert" });
    await clickInDialog(user, rebase, "Aktualisieren");
    await settled();
    expect(subtitle()).toContain("geladen auf Stand 9b31e07");
    expect(saveBar().textContent).toContain("2 Verknüpfungen geändert");
    expect(saveButton().disabled).toBe(false);

    // The working copy's file is what a save sends (the tests above save after "Aktualisieren"):
    // read there, not through a save dialog, whose preparation compiles the workspace once more in
    // a working copy of its own.
    const content = workingCopyFiles().get(VERTRIEB) ?? "";
    // The other user's tool stays theirs; ours was declared again as messe_app_2, and the
    // dialog's first Art, "Excel-Liste", stays on the batch applied again.
    expect(content).toContain('  local system messe_app "Messe-App (alt)" {}\n');
    expect(content).toContain(
      '  local system messe_app_2 "Messe-App" {\n    category spreadsheet\n  }\n',
    );
    expect(content).toContain("    step Task_Auftrag {\n      system messe_app_2\n");
    // Task B was linked to the tool this user created, not to the other user's messe_app.
    expect(content).toContain("    step Task_Auftragsbestaetigung {\n      system messe_app_2\n");
  });

  test("ref_changed with the .bpmn changed on both sides: the user picks a drawing", async () => {
    const THEIRS = THEIRS_RENAMED;
    let refuse = true;
    const { user, server } = await openEditor({
      session: EXPERT,
      answer: (request, current) => {
        if (request.method !== "POST" || !refuse) return undefined;
        refuse = false;
        current.trees.set(NEXT, new Map(EXAMPLE_FILES).set(BPMN_FILE, THEIRS));
        current.head = NEXT;
        return json(409, {
          code: "ref_changed",
          message: "x",
          details: { expected: EXAMPLE_COMMIT, actual: NEXT },
        });
      },
    });
    draw(RENAMED);
    await unlinkAngebot(user);
    const dialog = await openDialog("Änderungen speichern");
    await user.click(within(dialog).getByRole("button", { name: "Speichern" }));

    await settled();
    const rebase = screen.getByRole("dialog", { name: "main wurde inzwischen geändert" });
    expect(rebase.textContent).toContain("auf beiden Seiten geändert");
    expect(rebase.textContent).toContain(
      "Ein Diagramm lässt sich nicht als Text zusammenführen, daher kein Vergleich.",
    );
    const update = within(rebase).getByRole("button", { name: "Aktualisieren" });
    expect(update).toHaveProperty("disabled", true);
    const group = within(rebase).getByRole("group", { name: `Fassung für ${BPMN_FILE}` });
    expect(
      within(group)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Meine Fassung", "Fassung aus main"]);
    const mounts = surfaces.mounts;
    await clickInDialog(user, group, "Fassung aus main");
    await clickInDialog(user, rebase, "Aktualisieren");

    // The new head's drawing: the modeler loads it again, the drawing change is gone.
    await modelerMounts(mounts + 1);
    surfaces.drawing = undefined;
    expect(modeler().xml).toBe(THEIRS);
    await settled();
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    expect(saveButton().disabled).toBe(false);
    const again = await openDialog("Änderungen speichern");
    await clickInDialog(user, again, "Speichern");
    await idle();
    expect(server.commits).toHaveLength(1);
    expect(server.commits[0]?.expectedParent).toBe(NEXT);
    expect(server.commits[0]?.changes.upsert.map((file) => file.path)).toEqual([VERTRIEB]);
  });

  test("ref_changed keeping 'Meine Fassung': the save bar counts against the new head's drawing", async () => {
    const THEIRS = THEIRS_RENAMED;
    let refuse = true;
    const { user, server } = await openEditor({
      session: EXPERT,
      answer: (request, current) => {
        if (request.method !== "POST" || !refuse) return undefined;
        refuse = false;
        current.trees.set(NEXT, new Map(EXAMPLE_FILES).set(BPMN_FILE, THEIRS));
        current.head = NEXT;
        return json(409, {
          code: "ref_changed",
          message: "x",
          details: { expected: EXAMPLE_COMMIT, actual: NEXT },
        });
      },
    });
    draw(RENAMED);
    await unlinkAngebot(user);
    expect(saveBar().textContent).toContain("2 ungespeicherte Änderungen");
    expect(saveBar().textContent).toContain("1 Aufgabe umbenannt");
    const dialog = await openDialog("Änderungen speichern");
    await user.click(within(dialog).getByRole("button", { name: "Speichern" }));

    await settled();
    const rebase = screen.getByRole("dialog", { name: "main wurde inzwischen geändert" });
    const group = within(rebase).getByRole("group", { name: `Fassung für ${BPMN_FILE}` });
    const mounts = surfaces.mounts;
    await clickInDialog(user, group, "Meine Fassung");
    await clickInDialog(user, rebase, "Aktualisieren");
    await settled();
    expect(subtitle()).toContain("geladen auf Stand 9b31e07");

    // The modeler keeps the drawing and its import source; the counts are those of the diff
    // against the new head: its "Ware kommissionieren" is "Kommissionieren" again in mine.
    expect(surfaces.mounts).toBe(mounts);
    expect(modeler().xml).toBe(XML);
    const theirs = await parseBpmn(THEIRS);
    const mine = await parseBpmn(RENAMED);
    if (!theirs.ok || !mine.ok) throw new Error("unparsable fixture");
    expect(unsavedCounts(theirs.document, mine.document, 1)).toEqual({
      tasksAdded: 0,
      tasksRemoved: 0,
      tasksRenamed: 2,
      tasksRetyped: 0,
      links: 1,
      total: 3,
    });
    expect(saveBar().textContent).toContain("3 ungespeicherte Änderungen");
    expect(saveBar().textContent).toContain("2 Aufgaben umbenannt");
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    expect(saveButton().disabled).toBe(false);

    // The save lists the same diff against the new head and writes mine there.
    const again = await openDialog("Änderungen speichern");
    expect(sectionText(again, "Änderungen am Diagramm")).toBe(
      "Umbenannt · 2Angebot erstellen → Angebot schreiben; Ware kommissionieren → Kommissionieren",
    );
    await clickInDialog(user, again, "Speichern");
    await idle();
    expect(server.commits).toHaveLength(1);
    expect(server.commits[0]?.expectedParent).toBe(NEXT);
    expect(server.commits[0]?.changes.upsert.map((file) => file.path)).toEqual([
      BPMN_FILE,
      VERTRIEB,
    ]);
  });

  test("ref_changed keeping 'Meine Fassung', then everything undone: the canvas is the old commit's drawing, still unsaved, and the save writes it", async () => {
    const THEIRS = THEIRS_RENAMED;
    let refuse = true;
    const { user, server } = await openEditor({
      session: EXPERT,
      answer: (request, current) => {
        if (request.method !== "POST" || !refuse) return undefined;
        refuse = false;
        current.trees.set(NEXT, new Map(EXAMPLE_FILES).set(BPMN_FILE, THEIRS));
        current.head = NEXT;
        return json(409, {
          code: "ref_changed",
          message: "x",
          details: { expected: EXAMPLE_COMMIT, actual: NEXT },
        });
      },
    });
    draw(RENAMED);
    await unlinkAngebot(user);
    const dialog = await openDialog("Änderungen speichern");
    await user.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await settled();
    const rebase = screen.getByRole("dialog", { name: "main wurde inzwischen geändert" });
    const group = within(rebase).getByRole("group", { name: `Fassung für ${BPMN_FILE}` });
    const mounts = surfaces.mounts;
    await clickInDialog(user, group, "Meine Fassung");
    await clickInDialog(user, rebase, "Aktualisieren");
    await settled();
    expect(subtitle()).toContain("geladen auf Stand 9b31e07");

    // Ctrl+Z until the command stack is empty: the modeler shows its import source again, the
    // old commit's drawing, and reports no change. The loaded commit's is the new head's.
    surfaces.drawing = undefined;
    act(() => modeler().onChange?.({ dirty: false, flowNodeIds: [], laneIds: [] }));
    await settled();
    expect(surfaces.mounts).toBe(mounts);
    expect(modeler().xml).toBe(XML);
    // Still a drawing change against the new head: its "Ware kommissionieren" is
    // "Kommissionieren" on the canvas.
    expect(saveBar().textContent).toContain("2 ungespeicherte Änderungen");
    expect(saveBar().textContent).toContain("1 Aufgabe umbenannt");
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");

    // The save lists that change and writes the drawing on the canvas.
    const again = await openDialog("Änderungen speichern");
    expect(sectionText(again, "Änderungen am Diagramm")).toBe(
      "Umbenannt · 1Ware kommissionieren → Kommissionieren",
    );
    await clickInDialog(user, again, "Speichern");
    await idle();
    expect(server.commits).toHaveLength(1);
    expect(server.commits[0]?.expectedParent).toBe(NEXT);
    expect(server.commits[0]?.changes.upsert).toEqual([
      { path: BPMN_FILE, content: XML },
      { path: VERTRIEB, content: WITHOUT_ANGEBOT },
    ]);
  });

  test("ref_changed keeping 'Meine Fassung': the orphans, the 'neu' chips and Verwerfen use the new head's drawing", async () => {
    // The new head deleted Task_Auftragsbestaetigung (and its step) and drew Task_Neu, linked.
    const THEIRS = DELETED.replace(
      "<bpmn:flowNodeRef>Task_Versand</bpmn:flowNodeRef>",
      "<bpmn:flowNodeRef>Task_Versand</bpmn:flowNodeRef>\n        <bpmn:flowNodeRef>Task_Neu</bpmn:flowNodeRef>",
    ).replace(
      '<bpmn:startEvent id="StartEvent_Anfrage"',
      '<bpmn:task id="Task_Neu" name="Neue Aufgabe" />\n    <bpmn:startEvent id="StartEvent_Anfrage"',
    );
    const THEIRS_C4V = ORIGINAL.replace(
      / {4}step Task_Auftragsbestaetigung \{[\s\S]*?\n {4}\}\n/,
      "    step Task_Neu {\n      system wms\n    }\n",
    );
    expect(THEIRS).toContain('<bpmn:task id="Task_Neu"');
    expect(THEIRS).not.toContain('id="Task_Auftragsbestaetigung"');
    expect(THEIRS_C4V).toContain("step Task_Neu {");
    expect(THEIRS_C4V).not.toContain("step Task_Auftragsbestaetigung");
    let refuse = true;
    const { user } = await openEditor({
      session: EXPERT,
      answer: (request, current) => {
        if (request.method !== "POST" || !refuse) return undefined;
        refuse = false;
        current.trees.set(
          NEXT,
          new Map(EXAMPLE_FILES).set(BPMN_FILE, THEIRS).set(VERTRIEB, THEIRS_C4V),
        );
        current.head = NEXT;
        return json(409, {
          code: "ref_changed",
          message: "x",
          details: { expected: EXAMPLE_COMMIT, actual: NEXT },
        });
      },
    });
    draw(RENAMED);
    await unlinkAngebot(user);
    expect(saveBar().textContent).not.toContain("wird entfernt");
    const dialog = await openDialog("Änderungen speichern");
    await user.click(within(dialog).getByRole("button", { name: "Speichern" }));

    await settled();
    const rebase = screen.getByRole("dialog", { name: "main wurde inzwischen geändert" });
    const group = within(rebase).getByRole("group", { name: `Fassung für ${BPMN_FILE}` });
    const mounts = surfaces.mounts;
    await clickInDialog(user, group, "Meine Fassung");
    await clickInDialog(user, rebase, "Aktualisieren");
    await settled();
    expect(subtitle()).toContain("geladen auf Stand 9b31e07");
    expect(surfaces.mounts).toBe(mounts);
    expect(modeler().xml).toBe(XML);

    // The orphans: Task_Neu, drawn and linked by the new head, is not in my drawing, so the save
    // removes its link; the old commit's drawing had no Task_Neu either, which hid it.
    expect(saveBar().textContent).toContain("1 Verknüpfung wird entfernt");
    expect(saveButton().disabled).toBe(false);
    const again = await openDialog("Änderungen speichern");
    expect(sectionText(again, "Verknüpfungen, die entfernt werden")).toContain(
      "Neue Aufgabe gibt es nicht mehr.",
    );
    await clickInDialog(user, again, "Abbrechen");
    await dialogsClosed();

    // The 'neu' chip: Task_Auftragsbestaetigung is in the old commit's drawing, not in the new
    // head's, so the save adds it; Task_Auftrag is in both.
    expect(within(panel()).queryByText("neu")).toBeNull();
    act(() => modeler().onSelect?.("Task_Auftragsbestaetigung"));
    within(panel()).getByText("neu");

    // "Verwerfen": the one remount imports the new head's drawing, never the old commit's.
    surfaces.drawing = undefined;
    const imported = surfaces.imports.length;
    const remounts = surfaces.mounts;
    await clickWhenReady(user, within(saveBar()).getByRole("button", { name: "Verwerfen" }));
    fireEvent.click(dialogButton(discardDialog(), "Verwerfen"));
    await modelerMounts(remounts + 1);
    await settled();
    expect(saveBar().textContent).toContain("Keine ungespeicherten Änderungen");
    expect(surfaces.imports.slice(imported)).toEqual([THEIRS]);
    expect(modeler().xml).toBe(THEIRS);
    expect(saveBar().textContent).not.toContain("wird entfernt");
  });
});

// --- the ref moves -----------------------------------------------------------------------

/** Someone else commits `commit` on main (another file), and the page refetches the ref. */
async function moveHead(
  app: Awaited<ReturnType<typeof openEditor>>,
  commit: string,
  note: string,
): Promise<void> {
  const { server, queryClient } = app;
  const files = server.trees.get(server.head) ?? EXAMPLE_FILES;
  server.trees.set(commit, new Map(files).set("catalog/notes.c4v", `// ${note}\n`));
  server.head = commit;
  await act(() => queryClient.invalidateQueries({ queryKey: refQueryKey("main") }));
}

/** The requests that write: none goes out while the work sits on an old head. */
function writes(app: Awaited<ReturnType<typeof openEditor>>): string[] {
  return apiCalls(app.fetchMock).filter((call) => call.startsWith("POST "));
}

function subtitle(): string {
  const headings = document.querySelectorAll("h1");
  if (headings.length !== 1) throw new Error(`${headings.length} h1 headings`);
  return headings[0]?.parentElement?.textContent ?? "";
}

describe("the ref moves under unsaved work", () => {
  const LATER = `4c2d8aa${"0".repeat(33)}`;

  test("a refetch with a newer head opens the rebase dialog; after Abbrechen only Speichern or a newer head brings it back", async () => {
    const app = await openEditor({ session: EXPERT });
    const { user, server } = app;
    await unlinkAngebot(user);

    await moveHead(app, NEXT, "Notiz von nebenan");
    await settled();
    const rebase = screen.getByRole("dialog", { name: "main wurde inzwischen geändert" });
    expect(rebase.textContent).toContain("main steht jetzt auf 9b31e07.");
    expect(rebase.textContent).toContain(
      "1 geänderte Verknüpfung wird auf dem neuen Stand neu angewendet.",
    );
    // No save was needed to find out, and none was refused.
    expect(writes(app)).toEqual([]);

    // "Abbrechen": the work stays on the loaded commit, and a refetch of the same head is quiet.
    await clickInDialog(user, rebase, "Abbrechen");
    await dialogsClosed();
    await act(() => app.queryClient.invalidateQueries({ queryKey: refQueryKey("main") }));
    await settled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(subtitle()).toContain(`geladen auf Stand ${EXAMPLE_COMMIT.slice(0, 7)}`);
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");

    // "Speichern" opens the rebase dialog, not a save the server would refuse.
    fireEvent.keyDown(document.body, { key: "s", ctrlKey: true });
    await settled();
    const again = screen.getByRole("dialog", { name: "main wurde inzwischen geändert" });
    expect(screen.queryByRole("dialog", { name: "Änderungen speichern" })).toBeNull();
    expect(writes(app)).toEqual([]);
    await clickInDialog(user, again, "Abbrechen");
    await dialogsClosed();

    // A newer head opens it on its own again.
    await moveHead(app, LATER, "Noch eine Notiz");
    await settled();
    const later = screen.getByRole("dialog", { name: "main wurde inzwischen geändert" });
    expect(later.textContent).toContain("main steht jetzt auf 4c2d8aa.");
    await clickInDialog(user, later, "Aktualisieren");
    await settled();
    expect(subtitle()).toContain("geladen auf Stand 4c2d8aa");
    expect(saveBar().textContent).toContain("1 Verknüpfung geändert");
    expect(saveButton().disabled).toBe(false);

    const dialog = await openDialog("Änderungen speichern");
    await clickInDialog(user, dialog, "Speichern");
    await idle();
    expect(server.commits).toHaveLength(1);
    expect(server.commits[0]).toEqual({
      expectedParent: LATER,
      changes: { upsert: [{ path: VERTRIEB, content: WITHOUT_ANGEBOT }], delete: [] },
      origin: "bpmn",
    });
  });

  test("the rebase dialog replaces an open save dialog; the drawing it compares is the one on the canvas", async () => {
    const THEIRS = THEIRS_RENAMED;
    const app = await openEditor({ session: EXPERT });
    draw(RENAMED);
    expect(saveButton().disabled).toBe(false);
    await openDialog("Änderungen speichern");

    app.server.trees.set(NEXT, new Map(EXAMPLE_FILES).set(BPMN_FILE, THEIRS));
    app.server.head = NEXT;
    await act(() => app.queryClient.invalidateQueries({ queryKey: refQueryKey("main") }));
    await settled();
    const rebase = screen.getByRole("dialog", { name: "main wurde inzwischen geändert" });
    expect(screen.queryByRole("dialog", { name: "Änderungen speichern" })).toBeNull();
    expect(rebase.textContent).toContain("auf beiden Seiten geändert");
    expect(writes(app)).toEqual([]);
  });

  test("the head lost the process (its id renamed) under unsaved work: the editor and the work stay with a note, no rebase; after Verwerfen the page says so", async () => {
    const { user, server, queryClient } = await openEditor({ session: EXPERT });
    draw(RENAMED);
    await unlinkAngebot(user);
    const unsaved = saveBar().textContent;
    const mounts = surfaces.mounts;

    server.trees.set(NEXT, RENAMED_ID_FILES);
    server.head = NEXT;
    await act(() => queryClient.invalidateQueries({ queryKey: refQueryKey("main") }));
    await settled();
    expect(document.querySelectorAll('[data-testid="bpmn-modeler"]')).toHaveLength(1);
    expect(surfaces.mounts).toBe(mounts);
    expect(saveBar().textContent).toBe(unsaved);
    expect(sessionNote("Prozess nicht mehr vorhanden.")?.textContent).toBe(
      "Prozess nicht mehr vorhanden. In main hat jemand Order-to-Cash inzwischen umbenannt oder gelöscht. Ihre Änderungen bleiben auf dieser Seite, bis Sie sie verwerfen oder die Seite verlassen. Speichern erstellt einen Vorschlag auf dem Stand, den Sie geladen haben.",
    );
    expect(document.body.textContent).not.toContain(
      "Dieses Element gibt es in diesem Stand nicht.",
    );
    expect(openDialogs()).toBe(0);

    // Discarded: nothing is left to keep, and the page shows what the head has.
    discardConfirmed(within(saveBar()).getByRole("button", { name: "Verwerfen" }));
    await shown(() =>
      document.body.textContent?.includes("Dieses Element gibt es in diesem Stand nicht.")
        ? true
        : null,
    );
    await idle();
    expect(document.querySelectorAll('[data-testid="bpmn-modeler"]')).toHaveLength(0);
    expect(sessionNote("Prozess nicht mehr vorhanden.")).toBeUndefined();
  });

  test("the head lost the process: an Expert's save goes as a proposal on the loaded commit, never as a commit the head refuses", async () => {
    const { user, server, queryClient, router } = await openEditor({ session: EXPERT });
    draw(RENAMED);
    await unlinkAngebot(user);
    server.trees.set(NEXT, RENAMED_ID_FILES);
    server.head = NEXT;
    await act(() => queryClient.invalidateQueries({ queryKey: refQueryKey("main") }));
    await settled();
    expect(sessionNote("Prozess nicht mehr vorhanden.")).toBeDefined();

    // "Speichern" opens the proposal's dialog: a commit would go onto the head without the process.
    const dialog = await openDialog("Als Vorschlag speichern");
    expect(within(dialog).queryByRole("button", { name: "Speichern" })).toBeNull();
    await typeInto(
      user,
      within(dialog).getByRole("textbox", { name: "Titel des Vorschlags" }),
      "Angebot entfällt",
    );
    await clickInDialog(user, dialog, "Vorschlag senden");
    await atPath(router, /^\/r\/proposal%2F13\/process\/o2c$/);
    await idle(false);
    expect(server.commits).toHaveLength(0);
    expect(server.proposals).toHaveLength(1);
    expect(server.proposals[0]?.baseCommit).toBe(EXAMPLE_COMMIT);
    expect(server.proposals[0]?.changes.upsert.map((file) => file.path)).toEqual([
      BPMN_FILE,
      VERTRIEB,
    ]);
  });

  test("without unsaved work the editor follows the new head, no dialog", async () => {
    const app = await openEditor({ session: EXPERT });
    expect(subtitle()).toContain(`Stand ${EXAMPLE_COMMIT.slice(0, 7)}`);
    await moveHead(app, NEXT, "Notiz von nebenan");
    await settled();
    expect(subtitle()).toContain("geladen auf Stand 9b31e07");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

// --- no hard-coded strings ----------------------------------------------------------------------

function mark(node: unknown): unknown {
  return typeof node === "string"
    ? `⟦${node}⟧`
    : Object.fromEntries(Object.entries(node as object).map(([key, value]) => [key, mark(value)]));
}

function markedI18n() {
  const i18n = createInstance();
  i18n.use(initReactI18next);
  void i18n.init({
    resources: { de: { ...resources.de, ui: mark(resources.de.ui) as LocaleResources["ui"] } },
    lng: "de",
    ns: ["ui", "diagnostics", "enums", "glossary"],
    defaultNS: "ui",
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return i18n;
}

/** Company data the dialog shows as it is. */
const DATA =
  /^(?:Auftrag erfassen|Auftragsbestätigung senden|Angebot erstellen|Angebot schreiben|→|·|\d+|main)$/;

describe("no hard-coded strings", () => {
  test("the Key-User's dialog with a renamed and a deleted task", async () => {
    await openEditor({ i18n: markedI18n() });
    draw(DELETED.replace('name="Angebot erstellen"', 'name="Angebot schreiben"'));
    const button = screen
      .getAllByRole("button")
      .find((candidate) => candidate.getAttribute("aria-keyshortcuts") !== null);
    expect(button).toHaveProperty("disabled", false);
    const before = busy.prepares;
    act(() => button?.click());
    await prepared(before);
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("⟦Keine neuen Fehler⟧");

    const found: string[] = [];
    const walker = document.createTreeWalker(dialog, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.textContent?.trim() ?? "";
      const marked = text.includes("⟦") || text.includes("⟧");
      if (/\p{L}/u.test(text) && !marked && !DATA.test(text)) found.push(text);
    }
    expect(found).toEqual([]);
  });
});
