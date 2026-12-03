// The editor's lasting drafts on the page, with Monaco's surface stubbed (as in
// editor.test.tsx) and the drafts in memory (`memoryDraftAdapter`): unsaved work is written as the
// user's draft and removed once saved or discarded, restored with a note, opened in the "Stand
// geändert" dialog when the ref moved on, removed on sign-out; and the leave guards (the
// browser's beforeunload, the leave dialog for in-app navigation). No hard-coded strings.
//
// Every wait ends on the page's state, not on `findBy*`'s or `waitFor`'s one second:
// the file warms the editor up once at module level (`warmUpEditor`), a test waits until the
// surface has mounted and the working copy has compiled (`editorSettled`, `workingCopySettled`),
// until a draft is written (`listed`), and clicks a dialog's or menu's button only once it takes
// pointer events (`clickWhenReady`): a Radix dialog that opens or just closed blocks them while it
// animates. The routes compile each tree once.
import type { CommitChangesRequest } from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import { type LocaleResources, resources } from "@c4visual/i18n";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { useEffect, useRef } from "react";
import { initReactI18next } from "react-i18next";
import { describe, expect, test, vi } from "vitest";
import type { CodeEditorProps } from "../src/features/editor/monaco/code-editor";
import { browserNavigation } from "../src/lib/auth";
import {
  channelDraftSignal,
  type DraftAdapter,
  type DraftSignal,
  guardDrafts,
  memoryDraftAdapter,
  type StoredDraft,
} from "../src/lib/drafts";
import { dialogButton, discardConfirmed, discardDialog } from "./discard";
import { fakeChannels } from "./draft-channels";
import { editorSettled, warmUpEditor } from "./editor-warm-up";
import {
  type ApiRequest,
  apiCalls,
  apiErrorResponse,
  currentPath,
  json,
  renderApp,
  session,
} from "./helpers";
import { clickWhenReady } from "./pointer";
import { proposal } from "./proposal-fixtures";
import { holds, macrotask, shown, until } from "./settle";
import { workingCopySettled } from "./working-copy-probe";

const surface = vi.hoisted(() => ({ props: undefined as CodeEditorProps | undefined }));

vi.mock("../src/features/editor/monaco/code-editor", () => ({
  CodeEditor: function StubEditor(props: CodeEditorProps) {
    surface.props = props;
    const first = useRef(props);
    useEffect(() => first.current.onReady({ locale: first.current.locale }), []);
    return <textarea aria-label={props.ariaLabel} readOnly={props.readOnly} />;
  },
}));

// Every working copy the page starts is tracked, so a test waits until it has compiled.
vi.mock("../src/features/working-copy/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/features/working-copy/client")>();
  const { trackWorkingCopy } = await import("./working-copy-probe");
  return {
    ...actual,
    createWorkingCopyClient: (...args: Parameters<typeof actual.createWorkingCopyClient>) =>
      trackWorkingCopy(actual.createWorkingCopyClient(...args)),
  };
});

// The in-process working copy compiles an edit on the next turn, not after the worker's
// `UPDATE_DEBOUNCE_MS`: a test that waits for the compile of an edit does not wait the debounce
// too (as editor-save.test). Edits made in one turn are still folded into one compile.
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

const OLD = `1a2b3c4${"0".repeat(33)}`;
const COMMIT = `4f2c9a1${"0".repeat(33)}`;
const NEXT = `9b31e07${"0".repeat(33)}`;
/** A commit whose files the server no longer has. */
const GONE = `7c8d9e0${"0".repeat(33)}`;
const SYSTEMS = "catalog/systems.c4v";
const ACTORS = "catalog/actors.c4v";

const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [ACTORS, 'actor kunde "Kunde" {\n  uses erp\n}\n'],
  ["catalog/organization.c4v", 'company muster "Muster" {\n}\n'],
  [SYSTEMS, 'system erp "ERP" {\n  owner vertrieb\n}\n'],
  ["departments/vertrieb/vertrieb.c4v", 'department vertrieb "Vertrieb" {\n}\n'],
]);

/** The files of an older commit of main: the systems file without the owner. */
const OLD_FILES: ReadonlyMap<string, string> = new Map([...FILES, [SYSTEMS, 'system erp "ERP"\n']]);

const BASE = await compile(FILES);

/** The server's compile of each tree, once per file: a tree's model and diagnostics share it. */
const compiles = new Map<ReadonlyMap<string, string>, Promise<CompileResult>>([
  [FILES, Promise.resolve(BASE)],
]);

function compiled(files: ReadonlyMap<string, string>): Promise<CompileResult> {
  let result = compiles.get(files);
  if (result === undefined) {
    result = compile(files);
    compiles.set(files, result);
  }
  return result;
}

// The file's first editor imports the page and the working copy's compile cold.
await warmUpEditor({ result: BASE, files: FILES, commit: COMMIT });

const CRM = 'system erp "ERP" {\n  owner vertrieb\n}\n\nsystem crm "CRM" {\n  owner vertrieb\n}\n';

const USER = "u-dirk";

function editorProps(): CodeEditorProps {
  if (surface.props === undefined) throw new Error("the editor surface did not render");
  return surface.props;
}

interface Server {
  head: string;
  readonly trees: Map<string, ReadonlyMap<string, string>>;
  readonly commits: CommitChangesRequest[];
}

const REF_ROUTE = /^\/api\/v1\/refs\/([^/?]+)\/(workspace|model|diagnostics)(?:\?.*)?$/;

/** The workspace, model and diagnostics routes, like the server: a commit id has its own tree. */
function refRoute(server: Server, url: string): Promise<Response> | undefined {
  const match = REF_ROUTE.exec(url);
  return match === null ? undefined : refAnswer(server, match);
}

async function refAnswer(server: Server, match: RegExpExecArray): Promise<Response> {
  const ref = decodeURIComponent(match[1] ?? "");
  if (ref === GONE) return apiErrorResponse(404, "ref_not_found");
  const commit = server.trees.has(ref) ? ref : server.head;
  const files = server.trees.get(commit) ?? FILES;
  if (match[2] === "workspace") {
    return json(200, { commit, files: [...files].map(([path, content]) => ({ path, content })) });
  }
  const result = await compiled(files);
  if (match[2] === "diagnostics") return json(200, { commit, diagnostics: result.diagnostics });
  return json(200, {
    commit,
    model: result.model,
    stepSequences: result.stepSequences,
    bpmnCoverage: result.bpmnCoverage,
  });
}

function commitAnswer(server: Server, request: ApiRequest): Response {
  const body = request.body as CommitChangesRequest;
  server.commits.push(body);
  const next = new Map(server.trees.get(server.head));
  for (const file of body.changes.upsert) next.set(file.path, file.content);
  for (const path of body.changes.delete) next.delete(path);
  server.trees.set(NEXT, new Map([...next].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))));
  server.head = NEXT;
  return json(201, {
    ref: "main",
    commit: NEXT,
    files: body.changes.upsert.map((file) => ({ path: file.path, change: "modified" })),
  });
}

/**
 * The editor of main for an expert, with `stored` drafts in memory (or, with `drafts: false`,
 * none: a browser that keeps no drafts, as jsdom's). It waits until the editor has settled, unless
 * `settled` is false (a page that shows no editor).
 */
async function openEditor(
  options: {
    readonly stored?: readonly StoredDraft[];
    readonly drafts?: false;
    readonly url?: string;
    readonly logout?: () => Response;
    /** The tab's signal to the other tabs. */
    readonly signal?: DraftSignal;
    readonly locale?: "de" | "en";
    readonly i18n?: ReturnType<typeof markedI18n>;
    readonly settled?: false;
  } = {},
) {
  surface.props = undefined;
  const adapter = memoryDraftAdapter();
  for (const draft of options.stored ?? []) await adapter.replace(draft.user, draft.ref, draft);
  const server: Server = {
    head: COMMIT,
    trees: new Map([
      [OLD, OLD_FILES],
      [COMMIT, FILES],
    ]),
    commits: [],
  };
  const app = await renderApp({
    url: options.url ?? "/r/main/editor",
    session: session({ role: "expert" }),
    workspace: { result: BASE, files: FILES, commit: COMMIT },
    drafts: options.drafts === false ? undefined : guardDrafts(() => adapter, options.signal),
    logout: options.logout,
    locale: options.locale,
    i18n: options.i18n,
    routes: (request) => {
      if (request.method === "GET") return refRoute(server, request.url);
      if (request.method === "POST" && request.url === "/api/v1/refs/main/commits") {
        return commitAnswer(server, request);
      }
      if (request.method === "POST" && request.url === "/api/v1/proposals") {
        return json(201, proposal(13, { base: COMMIT, head: NEXT }));
      }
      return undefined;
    },
  });
  if (options.i18n !== undefined) {
    // The marked texts name the surface "⟦Quelltext⟧ …", so this waits on its props.
    await holds(() => surface.props?.readOnly === false);
    await workingCopySettled();
  } else if (options.settled !== false) await editorSettled();
  return { ...app, adapter, server };
}

/**
 * Waits until `user`'s drafts of `ref` number `count`: a write follows an edit after
 * `WRITE_DELAY` (use-editor-drafts.ts), a removal follows a save or a discard. Only the test's
 * timeout bounds the wait.
 */
function listed(
  adapter: DraftAdapter,
  count: number,
  user = USER,
  ref = "main",
): Promise<StoredDraft[]> {
  return until(async () => {
    for (;;) {
      const drafts = await adapter.list(user, ref);
      if (drafts.length === count) return drafts;
      await macrotask();
    }
  });
}

/** The open dialog (named `name`), once it is shown. */
function dialogShown(name?: string): Promise<HTMLElement> {
  return shown(() => screen.queryByRole("dialog", name === undefined ? {} : { name }));
}

/** Waits until no dialog is open. */
function dialogClosed(): Promise<true> {
  return shown(() => (screen.queryByRole("dialog") === null ? true : null));
}

/** The note that starts with `lead`, once it is shown. */
function noteShown(lead: string): Promise<HTMLElement> {
  return shown(() => noteWith(lead));
}

/**
 * Opens the save dialog with Ctrl+S once the working copy has compiled the edits, and waits for
 * the gate's verdict.
 */
async function openSaveDialog(): Promise<HTMLElement> {
  await workingCopySettled();
  fireEvent.keyDown(document.body, { key: "s", ctrlKey: true });
  const dialog = await dialogShown("Änderungen speichern");
  await shown(() => within(dialog).queryByText("Keine neuen Fehler"));
  return dialog;
}

function edit(path: string, text: string) {
  act(() => editorProps().onChange(path, text));
}

/** The page going away (a reload, the tab closed): pending draft writes go at once. */
function pageHide() {
  act(() => {
    globalThis.dispatchEvent(new Event("pagehide"));
  });
}

/** "Abmelden" in the account menu. */
async function signOutFromMenu(app: Awaited<ReturnType<typeof openEditor>>) {
  const trigger = screen.getByRole("button", { name: /^\S+ – Angemeldet als / });
  trigger.focus();
  await app.user.keyboard("{Enter}");
  const menu = await shown(() => screen.queryByRole("menu"));
  await clickWhenReady(app.user, within(menu).getByRole("menuitem", { name: "Abmelden" }));
}

/** A link of the sidebar (the Editor's icon rail names its links). */
function navLink(name: string, navigation = "Hauptnavigation"): HTMLElement {
  return within(screen.getByRole("navigation", { name: navigation })).getByRole("link", { name });
}

function subtitle(): string {
  return (
    screen.getByRole("heading", { level: 1 }).parentElement?.querySelector(":scope > h1 ~ p")
      ?.textContent ?? ""
  );
}

function noteWith(lead: string): HTMLElement | undefined {
  return screen
    .queryAllByRole("status")
    .find((element) => element.firstElementChild?.textContent?.startsWith(lead) === true);
}

function draft(overrides: Partial<StoredDraft> = {}): StoredDraft {
  return {
    user: USER,
    ref: "main",
    base: COMMIT,
    savedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
    changes: { upsert: [[SYSTEMS, CRM]], delete: [], moves: [], renamedKeys: [] },
    ...overrides,
  };
}

describe("the draft", () => {
  test("unsaved work becomes the user's draft of the ref, on the loaded commit", async () => {
    const { adapter } = await openEditor();
    edit(SYSTEMS, CRM);
    pageHide();

    expect(await listed(adapter, 1)).toEqual([
      expect.objectContaining({
        user: USER,
        ref: "main",
        base: COMMIT,
        changes: { upsert: [[SYSTEMS, CRM]], delete: [], moves: [], renamedKeys: [] },
      }),
    ]);
  });

  test("written half a second after an edit, without the page going away", async () => {
    const { adapter } = await openEditor();
    edit(SYSTEMS, CRM);
    expect(await adapter.list(USER, "main")).toEqual([]);
    await listed(adapter, 1);
  });

  test("removed once saved", async () => {
    const { adapter, server } = await openEditor();
    edit(SYSTEMS, CRM);
    pageHide();
    await listed(adapter, 1);

    const dialog = await openSaveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await holds(() => server.commits.length === 1);

    await listed(adapter, 0);
    await holds(() => subtitle().endsWith("9b31e07"));
    expect(subtitle()).toBe("Arbeitskopie von main, geladen auf Stand 9b31e07");
  });

  test("removed once saved as a proposal, whose review page opens without asking", async () => {
    const { adapter, router } = await openEditor();
    edit(SYSTEMS, CRM);
    pageHide();
    await listed(adapter, 1);
    // A write still pending when the proposal is made.
    edit(
      SYSTEMS,
      `${CRM}
`,
    );

    const dialog = await openSaveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Als Vorschlag speichern" }));

    await holds(() => currentPath(router) === "/r/main/review/proposals/13");
    expect(screen.queryByRole("dialog", { name: /verlassen|verwerfen/ })).toBeNull();
    pageHide();
    await listed(adapter, 0);
  });

  test("removed once discarded", async () => {
    const { adapter } = await openEditor();
    edit(SYSTEMS, CRM);
    pageHide();
    await listed(adapter, 1);

    discardConfirmed(screen.getByRole("button", { name: "Verwerfen" }));

    await listed(adapter, 0);
  });

  test("kept while the question is open: Weiter bearbeiten and Escape drop nothing", async () => {
    const { adapter } = await openEditor();
    edit(SYSTEMS, CRM);
    pageHide();
    await listed(adapter, 1);
    const discard = screen.getByRole("button", { name: "Verwerfen" });

    fireEvent.click(discard);
    let dialog = discardDialog();
    expect(describedBy(dialog)).toBe("Ungespeicherte Änderungen an 1 Datei gehen verloren.");
    fireEvent.click(dialogButton(dialog, "Weiter bearbeiten"));
    await dialogClosed();
    expect(editorProps().files.get(SYSTEMS)).toBe(CRM);

    fireEvent.click(discard);
    dialog = discardDialog();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await dialogClosed();
    expect(editorProps().files.get(SYSTEMS)).toBe(CRM);
    expect(subtitle()).toMatch(/· 1 Datei ungespeichert$/);
    await listed(adapter, 1);
  });

  test("restored on the next visit with a note, which hides on request", async () => {
    await openEditor({ stored: [draft()] });

    expect(editorProps().files.get(SYSTEMS)).toBe(CRM);
    expect(subtitle()).toBe(
      "Arbeitskopie von main, geladen auf Stand 4f2c9a1 · 1 Datei ungespeichert",
    );
    const note = noteWith("Entwurf wiederhergestellt.");
    expect(note?.firstElementChild?.textContent).toBe(
      "Entwurf wiederhergestellt. Ungespeicherte Änderungen an 1 Datei, in diesem Browser aufbewahrt (zuletzt vor 20 Min.).",
    );

    fireEvent.click(within(note as HTMLElement).getByRole("button", { name: "Ausblenden" }));
    expect(noteWith("Entwurf wiederhergestellt.")).toBeUndefined();
    expect(editorProps().files.get(SYSTEMS)).toBe(CRM);
  });

  test("the restored note is done once the draft is discarded: new work does not bring it back", async () => {
    await openEditor({ stored: [draft()] });
    expect(noteWith("Entwurf wiederhergestellt.")).toBeDefined();

    discardConfirmed(screen.getByRole("button", { name: "Verwerfen" }));
    await holds(() => noteWith("Entwurf wiederhergestellt.") === undefined);
    expect(editorProps().files.get(SYSTEMS)).toBe(FILES.get(SYSTEMS));

    // Work made after the discard is not the restored draft's.
    edit(ACTORS, LIEFERANT);
    await holds(() => /· 1 Datei ungespeichert$/.test(subtitle()));
    expect(noteWith("Entwurf wiederhergestellt.")).toBeUndefined();
  });

  test("the restored note is done once its work is typed back, too", async () => {
    await openEditor({ stored: [draft()] });
    expect(noteWith("Entwurf wiederhergestellt.")).toBeDefined();

    edit(SYSTEMS, FILES.get(SYSTEMS) ?? "");
    await holds(() => noteWith("Entwurf wiederhergestellt.") === undefined);
    edit(SYSTEMS, CRM);
    await holds(() => /· 1 Datei ungespeichert$/.test(subtitle()));
    expect(noteWith("Entwurf wiederhergestellt.")).toBeUndefined();
  });

  test("only the user's own: another user's draft of the ref is not restored", async () => {
    await openEditor({ stored: [draft({ user: "u-sabine" })] });
    expect(editorProps().files.get(SYSTEMS)).toBe(FILES.get(SYSTEMS));
    expect(noteWith("Entwurf wiederhergestellt.")).toBeUndefined();
  });

  test("viewers never get a draft", async () => {
    surface.props = undefined;
    const adapter = memoryDraftAdapter();
    await adapter.replace(USER, "main", draft());
    await renderApp({
      url: "/r/main/editor",
      session: session({ role: "viewer" }),
      workspace: { result: BASE, files: FILES, commit: COMMIT },
      drafts: guardDrafts(() => adapter),
    });
    await editorSettled();
    expect(editorProps().files.get(SYSTEMS)).toBe(FILES.get(SYSTEMS));
    expect(await adapter.list(USER, "main")).toHaveLength(1);
  });
});

/** The stale drafts' work: an actor added in a file main did not change since `OLD`. */
const LIEFERANT =
  'actor kunde "Kunde" {\n  uses erp\n}\n\nactor lieferant "Lieferant" {\n  uses erp\n}\n';

function staleDraft(overrides: Partial<StoredDraft> = {}): StoredDraft {
  return draft({
    base: OLD,
    changes: { upsert: [[ACTORS, LIEFERANT]], delete: [], moves: [], renamedKeys: [] },
    ...overrides,
  });
}

/** The "Stand geändert" dialog's text under its title. */
function describedBy(dialog: HTMLElement): string {
  return document.getElementById(dialog.getAttribute("aria-describedby") ?? "")?.textContent ?? "";
}

/** Waits until `user`'s one draft of main matches `done`. */
function draftWhere(adapter: DraftAdapter, done: (draft: StoredDraft) => boolean) {
  return until(async () => {
    for (;;) {
      const [kept] = await adapter.list(USER, "main");
      if (kept !== undefined && done(kept)) return kept;
      await macrotask();
    }
  });
}

/**
 * The "Stand geändert" dialog once it is shown and the working copy has compiled: it opens with
 * the page, which hides the editor behind it (so `editorSettled` would not see the surface).
 */
async function rebaseShown(): Promise<HTMLElement> {
  const dialog = await dialogShown("main wurde inzwischen geändert");
  await workingCopySettled();
  return dialog;
}

describe("a stale draft", () => {
  test("opens writable on its own commit in “Stand geändert”; “Aktualisieren” carries it to main's head, and the draft follows", async () => {
    const { adapter, fetchMock, user } = await openEditor({
      stored: [staleDraft()],
      settled: false,
    });
    const dialog = await rebaseShown();

    expect(apiCalls(fetchMock)).toContain(`GET /api/v1/refs/${OLD}/workspace`);
    expect(editorProps().readOnly).toBe(false);
    expect(editorProps().files.get(ACTORS)).toBe(LIEFERANT);
    expect(editorProps().files.get(SYSTEMS)).toBe(OLD_FILES.get(SYSTEMS));
    expect(describedBy(dialog)).toBe(
      "main steht jetzt auf 4f2c9a1. Sie haben auf 1a2b3c4 gearbeitet. Ihre Änderungen bleiben erhalten.",
    );
    expect(within(dialog).getByText(ACTORS).parentElement?.textContent).toBe(
      `${ACTORS}nur bei Ihnen geändertbleibt`,
    );
    expect(within(dialog).getByText(SYSTEMS).parentElement?.textContent).toBe(
      `${SYSTEMS}nur in main geändertwird übernommen`,
    );
    expect(noteWith("Entwurf")).toBeUndefined();

    await clickWhenReady(user, within(dialog).getByRole("button", { name: "Aktualisieren" }));
    await dialogClosed();
    await workingCopySettled();

    expect(editorProps().files.get(ACTORS)).toBe(LIEFERANT);
    expect(editorProps().files.get(SYSTEMS)).toBe(FILES.get(SYSTEMS));
    expect(subtitle()).toBe(
      "Arbeitskopie von main, geladen auf Stand 4f2c9a1 · 1 Datei ungespeichert",
    );
    expect(screen.getByRole("button", { name: "Speichern" })).toBeTruthy();
    // The draft is written again, now on main's head: the next visit restores it.
    pageHide();
    expect(await draftWhere(adapter, (kept) => kept.base === COMMIT)).toMatchObject({
      base: COMMIT,
      changes: { upsert: [[ACTORS, LIEFERANT]], delete: [], moves: [], renamedKeys: [] },
    });
    expect(await adapter.list(USER, "main")).toHaveLength(1);
  });

  test("a stale draft and a newer head that change the same file can be reconciled in the comparison editor", async () => {
    const mine = 'system erp "ERP Suite"\n';
    const merged = FILES.get(SYSTEMS)?.replace('"ERP"', '"ERP Suite"');
    if (merged === undefined) throw new Error("Missing systems fixture");
    const { adapter, fetchMock, user } = await openEditor({
      stored: [
        staleDraft({
          changes: { upsert: [[SYSTEMS, mine]], delete: [], moves: [], renamedKeys: [] },
        }),
      ],
      settled: false,
    });
    const dialog = await rebaseShown();
    expect(within(dialog).getByRole("group", { name: `Fassung für ${SYSTEMS}` })).toBeTruthy();
    await clickWhenReady(user, within(dialog).getByRole("button", { name: "Aktualisieren" }));
    await dialogClosed();

    expect(editorProps().path).toBe(SYSTEMS);
    expect(editorProps().files.get(SYSTEMS)).toBe(mine);
    expect(editorProps().compare?.text).toBe(FILES.get(SYSTEMS));
    edit(SYSTEMS, merged);
    pageHide();
    expect(await draftWhere(adapter, (kept) => kept.base === COMMIT)).toMatchObject({
      base: COMMIT,
      changes: { upsert: [[SYSTEMS, merged]], delete: [], moves: [], renamedKeys: [] },
    });
    expect(apiCalls(fetchMock)).not.toContain("POST /api/v1/refs/main/commits");
  });

  test("“Abbrechen” keeps working on its own commit: the draft stays there, “Speichern” asks again", async () => {
    const { adapter, user } = await openEditor({
      stored: [staleDraft()],
      settled: false,
    });
    const dialog = await rebaseShown();
    await clickWhenReady(user, within(dialog).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();

    expect(subtitle()).toBe(
      "Arbeitskopie von main, geladen auf Stand 1a2b3c4 · 1 Datei ungespeichert",
    );
    edit(SYSTEMS, CRM);
    pageHide();
    expect(
      await draftWhere(
        adapter,
        (kept) => (kept.changes as { upsert: unknown[] }).upsert.length === 2,
      ),
    ).toMatchObject({ base: OLD });

    await workingCopySettled();
    fireEvent.keyDown(document.body, { key: "s", ctrlKey: true });
    await dialogShown("main wurde inzwischen geändert");
  });

  test("a draft begun on an empty main", async () => {
    await openEditor({
      stored: [draft({ base: null, changes: { upsert: [["c4visual.json", "{}\n"]], delete: [] } })],
      settled: false,
    });
    const dialog = await rebaseShown();
    expect(describedBy(dialog)).toBe(
      "main steht jetzt auf 4f2c9a1. Sie haben ohne Stand begonnen. Ihre Änderungen bleiben erhalten.",
    );
    expect([...editorProps().files]).toEqual([["c4visual.json", "{}\n"]]);
  });

  test("whose own commit cannot be loaded: “Verwerfen” removes it and opens main", async () => {
    const { adapter, user } = await openEditor({
      stored: [staleDraft({ base: GONE })],
      settled: false,
    });
    const discard = await shown(() => screen.queryByRole("button", { name: "Verwerfen" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Speichern" })).toBeNull();
    // The panel names the draft and its commit; main itself exists.
    const panel = screen.getByRole("region", { name: "Editor" });
    expect(panel.textContent).toBe(
      "Entwurf lässt sich nicht öffnen. Ein Entwurf dieses Browsers beruht auf dem Stand 7c8d9e0 von main, der sich nicht laden lässt. „Verwerfen“ entfernt den Entwurf; dann öffnet main wie gewohnt.",
    );

    await clickWhenReady(user, discard);
    await holds(() => editorProps().files.get(SYSTEMS) === FILES.get(SYSTEMS));
    await workingCopySettled();
    expect(subtitle()).toBe("Arbeitskopie von main, geladen auf Stand 4f2c9a1");
    await listed(adapter, 0);
  });
});

describe("leaving", () => {
  test("the browser asks before unloading while something is unsaved", async () => {
    await openEditor();
    const unload = () => {
      const event = new Event("beforeunload", { cancelable: true });
      globalThis.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(unload()).toBe(false);
    edit(SYSTEMS, CRM);
    await holds(() => unload());
    discardConfirmed(screen.getByRole("button", { name: "Verwerfen" }));
    await holds(() => !unload());
  });

  test("another page asks first; the draft keeps the work and comes back", async () => {
    const { router, user } = await openEditor();
    edit(SYSTEMS, CRM);
    await workingCopySettled();

    await clickWhenReady(user, navLink("Diagnosen"));
    let dialog = await dialogShown("Editor verlassen?");
    expect(within(dialog).getByText(/^Ungespeicherte Änderungen/).textContent).toBe(
      "Ungespeicherte Änderungen an 1 Datei bleiben als Entwurf in diesem Browser und sind wieder da, wenn Sie den Editor von main öffnen.",
    );
    // The leave dialog's footer: a 1px top border over the two buttons.
    const keep = within(dialog).getByRole("button", { name: "Weiter bearbeiten" });
    expect(keep.parentElement?.className).toContain("border-t");
    await clickWhenReady(user, keep);
    await dialogClosed();
    expect(currentPath(router)).toBe("/r/main/editor");

    // The closed dialog's overlay may still hold the pointer for a moment.
    await clickWhenReady(user, navLink("Diagnosen"));
    dialog = await dialogShown("Editor verlassen?");
    await clickWhenReady(user, within(dialog).getByRole("button", { name: "Verlassen" }));
    await holds(() => currentPath(router) === "/r/main/diagnostics");

    surface.props = undefined;
    act(() => void router.navigate({ to: "/r/$ref/editor", params: { ref: "main" } }));
    await noteShown("Entwurf wiederhergestellt.");
    await editorSettled();
    expect(editorProps().files.get(SYSTEMS)).toBe(CRM);
  });

  test("another file of the editor does not ask", async () => {
    const { router } = await openEditor();
    edit(SYSTEMS, CRM);
    await act(() =>
      router.navigate({ to: "/r/$ref/editor", params: { ref: "main" }, search: { file: SYSTEMS } }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(router.state.location.search).toEqual({ file: SYSTEMS });
  });

  test("without drafts in this browser, leaving discards the changes", async () => {
    const { user } = await openEditor({ drafts: false });
    edit(SYSTEMS, CRM);
    await clickWhenReady(user, navLink("Diagnosen"));
    const dialog = await dialogShown("Änderungen verwerfen?");
    expect(within(dialog).getByText(/^Ungespeicherte Änderungen/).textContent).toBe(
      "Ungespeicherte Änderungen an 1 Datei gehen verloren, wenn Sie die Seite verlassen.",
    );
    expect(
      within(dialog).getByRole("button", { name: "Verwerfen" }).parentElement?.className,
    ).toContain("border-t");
  });

  test("an ended session opens the sign-in without asking; the draft stays", async () => {
    const app = await openEditor();
    edit(SYSTEMS, CRM);
    app.endSession();
    await act(() => app.queryClient.invalidateQueries({ queryKey: ["refs"] }));

    await shown(() => screen.queryByRole("heading", { level: 1, name: "Anmelden" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await listed(app.adapter, 1);
  });

  test("signing out asks before the session ends; staying keeps the session and the draft", async () => {
    const app = await openEditor();
    edit(SYSTEMS, CRM);
    pageHide();
    await listed(app.adapter, 1);

    await signOutFromMenu(app);
    const dialog = await dialogShown("Änderungen verwerfen?");
    expect(apiCalls(app.fetchMock)).not.toContain("POST /api/v1/auth/logout");
    await clickWhenReady(
      app.user,
      within(dialog).getByRole("button", { name: "Weiter bearbeiten" }),
    );

    await dialogClosed();
    expect(apiCalls(app.fetchMock)).not.toContain("POST /api/v1/auth/logout");
    expect(currentPath(app.router)).toBe("/r/main/editor");
    expect(app.queryClient.getQueryData(["session"])).toBeDefined();
    expect(await app.adapter.list(USER, "main")).toHaveLength(1);
    expect(editorProps().files.get(SYSTEMS)).toBe(CRM);
  });

  test("an OIDC sign-out forgets the drafts only once confirmed, and the browser asks no more", async () => {
    const endSessionUrl = "https://login.example.com/logout?id_token_hint=t";
    const assign = vi.spyOn(browserNavigation, "assign").mockImplementation(() => {});
    try {
      const app = await openEditor({ logout: () => json(200, { endSessionUrl }) });
      edit(SYSTEMS, CRM);
      pageHide();
      await listed(app.adapter, 1);
      // A write still pending when the session ends.
      edit(
        SYSTEMS,
        `${CRM}
`,
      );

      await signOutFromMenu(app);
      const dialog = await dialogShown("Änderungen verwerfen?");
      expect(assign).not.toHaveBeenCalled();
      expect(await app.adapter.list(USER, "main")).toHaveLength(1);
      await clickWhenReady(app.user, within(dialog).getByRole("button", { name: "Verwerfen" }));

      await holds(() => assign.mock.calls.length > 0);
      expect(assign).toHaveBeenCalledWith(endSessionUrl);
      expect(await app.adapter.list(USER, "main")).toEqual([]);
      const event = new Event("beforeunload", { cancelable: true });
      globalThis.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      pageHide();
      expect(await app.adapter.list(USER, "main")).toEqual([]);
    } finally {
      assign.mockRestore();
    }
  });

  test("signing out asks, then removes every draft of the user", async () => {
    const other = draft({ ref: "scenario/erp-2027" });
    const sabine = draft({ user: "u-sabine" });
    const app = await openEditor({ stored: [other, sabine] });
    edit(SYSTEMS, CRM);
    pageHide();
    await listed(app.adapter, 1);

    await signOutFromMenu(app);
    const dialog = await dialogShown("Änderungen verwerfen?");
    expect(apiCalls(app.fetchMock)).not.toContain("POST /api/v1/auth/logout");
    expect(within(dialog).getByText(/^Ungespeicherte Änderungen/).textContent).toBe(
      "Ungespeicherte Änderungen an 1 Datei gehen beim Abmelden verloren: Entwürfe bleiben nur bis zum Abmelden in diesem Browser.",
    );
    await clickWhenReady(app.user, within(dialog).getByRole("button", { name: "Verwerfen" }));

    await shown(() => screen.queryByRole("heading", { level: 1, name: "Anmelden" }));
    await listed(app.adapter, 0);
    expect(await app.adapter.list(USER, "scenario/erp-2027")).toEqual([]);
    expect(await app.adapter.list("u-sabine", "main")).toEqual([sabine]);
  });
});

// --- texts ---------------------------------------------------------------------------------------

function mark(node: unknown): unknown {
  return typeof node === "string"
    ? `⟦${node}⟧`
    : Object.fromEntries(Object.entries(node as object).map(([key, value]) => [key, mark(value)]));
}

/** The UI texts marked, so an unmarked text is hard-coded. */
function markedI18n() {
  const i18n = createInstance();
  i18n.use(initReactI18next);
  const de = resources.de as LocaleResources;
  void i18n.init({
    resources: { de: { ...de, ui: mark(de.ui) as LocaleResources["ui"] } },
    lng: "de",
    ns: ["ui", "diagnostics", "enums", "glossary"],
    defaultNS: "ui",
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return i18n;
}

function unmarkedTexts(root: HTMLElement): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? "";
    const marked = text.includes("⟦") || text.includes("⟧");
    if (/\p{L}/u.test(text) && !marked && !/^(?:main|1a2b3c4|4f2c9a1)$/.test(text)) {
      found.push(text);
    }
  }
  return found;
}

describe("another tab on the same ref", () => {
  const LEAD = "Entwurf in einem anderen Tab ersetzt.";

  /** This tab's editor and another tab of the same browser, on one fake hub of channels. */
  async function twoTabs(options: Parameters<typeof openEditor>[0] = {}) {
    const channels = fakeChannels();
    const app = await openEditor({ ...options, signal: channelDraftSignal(channels.open) });
    const other = guardDrafts(() => app.adapter, channelDraftSignal(channels.open));
    const heard: string[] = [];
    const stop = other.watch(USER, "main", () => heard.push("replaced"));
    return { ...app, other, heard, stop, channels };
  }

  /** The other tab's work: an edit of the actors file. */
  function otherDraft(): StoredDraft {
    return draft({
      savedAt: new Date().toISOString(),
      changes: {
        upsert: [["catalog/actors.c4v", 'actor kunde "Kunde"\n']],
        delete: [],
        moves: [],
        renamedKeys: [],
      },
    });
  }

  test("its write over this tab's draft shows a note; “Hier behalten” writes this tab's work again", async () => {
    const tabs = await twoTabs();
    edit(SYSTEMS, CRM);
    await listed(tabs.adapter, 1);
    await holds(() => tabs.heard.length === 1);

    await tabs.other.replace(USER, "main", otherDraft());
    const note = await noteShown(LEAD);
    expect(note.firstElementChild?.textContent).toBe(
      "Entwurf in einem anderen Tab ersetzt. main ist auch in einem anderen Tab geöffnet, und der hat den Entwurf dieses Browsers ersetzt: nach einem Neuladen wären Ihre Änderungen von hier nicht mehr da. In diesem Tab bleiben sie; mit der nächsten Änderung oder „Hier behalten“ sind sie wieder der Entwurf.",
    );
    // The work stays in this tab.
    expect(editorProps().files.get(SYSTEMS)).toBe(CRM);

    fireEvent.click(within(note).getByRole("button", { name: "Hier behalten" }));
    await shown(() => (noteWith(LEAD) === undefined ? true : null));
    const [kept] = await until(async () => {
      for (;;) {
        const drafts = await tabs.adapter.list(USER, "main");
        if (drafts[0]?.changes !== undefined && JSON.stringify(drafts[0].changes).includes("crm")) {
          return drafts;
        }
        await macrotask();
      }
    });
    expect(kept?.changes).toEqual({
      upsert: [[SYSTEMS, CRM]],
      delete: [],
      moves: [],
      renamedKeys: [],
    });
    // The other tab hears that write in turn.
    await holds(() => tabs.heard.length === 2);
    tabs.stop();
  });

  test("this tab's next edit makes its work the draft again, which ends the note", async () => {
    const tabs = await twoTabs();
    edit(SYSTEMS, CRM);
    await listed(tabs.adapter, 1);
    await tabs.other.replace(USER, "main", undefined);
    await noteShown(LEAD);

    edit(
      SYSTEMS,
      `${CRM}
`,
    );
    await shown(() => (noteWith(LEAD) === undefined ? true : null));
    await listed(tabs.adapter, 1);
    tabs.stop();
  });

  test("without unsaved work here, another tab's draft is no news", async () => {
    const tabs = await twoTabs();
    await tabs.other.replace(USER, "main", otherDraft());
    // The channel delivers on a later task; a few turns later still no note.
    for (let turn = 0; turn < 5; turn += 1) await macrotask();
    expect(noteWith(LEAD)).toBeUndefined();

    // This tab's first edit after it: nothing of it was replaced, so no note until it is written.
    edit(SYSTEMS, CRM);
    const seen = await until(async () => {
      let shownOnce = false;
      while (tabs.heard.length === 0) {
        if (noteWith(LEAD) !== undefined) shownOnce = true;
        await macrotask();
      }
      return shownOnce || noteWith(LEAD) !== undefined;
    });
    expect(seen).toBe(false);
    const [written] = await listed(tabs.adapter, 1);
    expect(written?.changes).toEqual({
      upsert: [[SYSTEMS, CRM]],
      delete: [],
      moves: [],
      renamedKeys: [],
    });
    tabs.stop();
  });

  test("English, and no hard-coded strings", async () => {
    const english = await twoTabs({ locale: "en" });
    edit(SYSTEMS, CRM);
    await listed(english.adapter, 1);
    await english.other.replace(USER, "main", otherDraft());
    const note = await noteShown("Draft replaced in another tab.");
    expect(note.firstElementChild?.textContent).toBe(
      "Draft replaced in another tab. main is also open in another tab, which replaced this browser's draft: after a reload, your changes from here would be missing. They stay in this tab; your next change or “Keep here” makes them the draft again.",
    );
    expect(within(note).getByRole("button").textContent).toBe("Keep here");
    english.stop();
    english.unmount();

    const marked = await twoTabs({ i18n: markedI18n() });
    edit(SYSTEMS, CRM);
    await listed(marked.adapter, 1);
    await marked.other.replace(USER, "main", otherDraft());
    const markedNote = await noteShown("⟦Entwurf in einem anderen Tab ersetzt.⟧");
    expect(unmarkedTexts(markedNote)).toEqual([]);
    marked.stop();
  });
});

describe("i18n", () => {
  test("English texts", async () => {
    const { user } = await openEditor({ stored: [draft()] });
    await user.click(screen.getByRole("button", { name: "DE / EN – Sprache wechseln: English" }));
    const note = await noteShown("Draft restored.");
    expect(note.firstElementChild?.textContent).toBe(
      "Draft restored. Unsaved changes to 1 file, kept in this browser (saved 20 min ago).",
    );
    await clickWhenReady(user, navLink("Diagnostics", "Main navigation"));
    const dialog = await dialogShown("Leave the editor?");
    expect(within(dialog).getByRole("button", { name: "Keep editing" })).toBeTruthy();
    expect(within(dialog).getByText(/^Unsaved changes/).textContent).toBe(
      "Unsaved changes to 1 file stay in this browser as a draft and come back when you open the editor of main.",
    );
  });

  test("no hard-coded strings in the note and the leave dialog", async () => {
    surface.props = undefined;
    const adapter = memoryDraftAdapter();
    await adapter.replace(USER, "main", draft());
    const app = await renderApp({
      i18n: markedI18n(),
      url: "/r/main/editor",
      session: session({ role: "expert" }),
      workspace: { result: BASE, files: FILES, commit: COMMIT },
      drafts: guardDrafts(() => adapter),
    });
    // The marked texts name the surface "⟦Quelltext⟧ …", so this waits on its props.
    await holds(() => surface.props?.files.get(SYSTEMS) === CRM);
    await workingCopySettled();
    const restored = await shown(() =>
      screen
        .queryAllByRole("status")
        .find((element) => element.textContent?.includes("⟦Entwurf wiederhergestellt.⟧")),
    );
    expect(restored.firstElementChild?.textContent).toMatch(/^⟦Entwurf wiederhergestellt.⟧ ⟦.+⟧$/);
    expect(within(restored).getByRole("button").textContent).toBe("⟦Ausblenden⟧");
    await clickWhenReady(app.user, navLink("⟦Diagnosen⟧", "⟦Hauptnavigation⟧"));
    const dialog = await dialogShown();
    expect(unmarkedTexts(dialog)).toEqual([]);
  });
});
