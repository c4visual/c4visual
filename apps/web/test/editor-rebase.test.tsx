// The editor when its ref moved under unsaved work, with Monaco's surface stubbed (as
// in editor-save.test.tsx) and the working copy compiled in process: a new head or a save refused
// with ref_changed opens "main wurde inzwischen geändert" with each file's state; "Abbrechen"
// keeps everything and saving waits; "Aktualisieren" moves the base to the new head, takes the
// head's files, resolves conflicts (mine, theirs, or side by side in the diff editor). No
// hard-coded strings.
//
// Every wait ends on the page's state, not on `findBy*`'s or `waitFor`'s one second:
// the file warms the editor up once at module level (`warmUpEditor`), a test waits until the
// surface has mounted and the working copy has compiled (`editorSettled`, `workingCopySettled`),
// and clicks a dialog's button only once it takes pointer events (`clickWhenReady`): a Radix
// dialog that opens or just closed blocks them while it animates. The routes compile each tree
// once.
import type { CommitChangesRequest, RefInfo } from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import { type LocaleResources, resources } from "@c4visual/i18n";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { useEffect, useRef } from "react";
import { initReactI18next } from "react-i18next";
import { describe, expect, test, vi } from "vitest";
import type { CodeEditorProps } from "../src/features/editor/monaco/code-editor";
import { dialogButton, discardDialog } from "./discard";
import { editorSettled, warmUpEditor } from "./editor-warm-up";
import { type ApiRequest, json, REFS, refInfo, renderApp, session } from "./helpers";
import { clickWhenReady } from "./pointer";
import { holds, queriesSettled, shown } from "./settle";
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

const COMMIT = `4f2c9a1${"0".repeat(33)}`;
const NEXT = `9b31e07${"0".repeat(33)}`;
const SAVED = `5d6e7f8${"0".repeat(33)}`;
const ACTORS = "catalog/actors.c4v";
const SYSTEMS = "catalog/systems.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";

/** A tiny workspace without findings: the actor uses the system, which a department owns. */
const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [ACTORS, 'actor kunde "Kunde" {\n  uses erp\n}\n'],
  ["catalog/organization.c4v", 'company muster "Muster" {\n}\n'],
  [SYSTEMS, 'system erp "ERP" {\n  owner vertrieb\n}\n'],
  [VERTRIEB, 'department vertrieb "Vertrieb" {\n}\n'],
]);

const BASE = await compile(FILES);

/**
 * The server's compile of each tree, once per tree's content: a tree's model and diagnostics
 * share it, and every test's commit elsewhere builds the same trees.
 */
const compiles = new Map<string, Promise<CompileResult>>([[treeKey(FILES), Promise.resolve(BASE)]]);

function treeKey(files: ReadonlyMap<string, string>): string {
  return JSON.stringify([...files]);
}

function compiled(files: ReadonlyMap<string, string>): Promise<CompileResult> {
  const key = treeKey(files);
  let result = compiles.get(key);
  if (result === undefined) {
    result = compile(files);
    compiles.set(key, result);
  }
  return result;
}

// The file's first editor imports the page and the working copy's compile cold.
await warmUpEditor({ result: BASE, files: FILES, commit: COMMIT });

/** My edits: a second system, a renamed department. */
const MINE_SYSTEMS =
  'system erp "ERP" {\n  owner vertrieb\n}\n\nsystem crm "CRM" {\n  owner vertrieb\n}\n';
const MINE_VERTRIEB = 'department vertrieb "Vertrieb und Service" {\n}\n';
/** Someone else's commit: another name for the ERP and for the customer. */
const THEIRS_SYSTEMS = 'system erp "ERP (SAP)" {\n  owner vertrieb\n}\n';
const THEIRS_ACTORS = 'actor kunde "Kundin" {\n  uses erp\n}\n';

function editorProps(): CodeEditorProps {
  if (surface.props === undefined) throw new Error("the editor surface did not render");
  return surface.props;
}

interface Server {
  head: string;
  /** The workspace route fails (the page keeps the files it had). */
  workspaceDown?: boolean;
  readonly trees: Map<string, ReadonlyMap<string, string>>;
  readonly commits: CommitChangesRequest[];
}

const REF_ROUTE = /^\/api\/v1\/refs\/([^/?]+)\/(workspace|model|diagnostics)(?:\?.*)?$/;

/** The workspace, model and diagnostics routes, like the server; `undefined` for other routes. */
function refAnswer(server: Server, url: string): Promise<Response> | undefined {
  const match = REF_ROUTE.exec(url);
  return match === null ? undefined : refRoute(server, match);
}

async function refRoute(server: Server, match: RegExpExecArray): Promise<Response> {
  const ref = decodeURIComponent(match[1] ?? "");
  const commit = server.trees.has(ref) ? ref : server.head;
  const files = server.trees.get(commit) ?? new Map();
  if (match[2] === "workspace") {
    if (server.workspaceDown === true) return json(500, { code: "internal", message: "down" });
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

function sorted(files: Iterable<readonly [string, string]>): ReadonlyMap<string, string> {
  return new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * The editor on main with a server whose per-ref routes follow `head`. Its commit route answers
 * `commit`, by default 201 on the head it was given (CAS, as the server: else 409 ref_changed).
 * The ref list answers `refs` (default `REFS`, an older head of main).
 */
async function openEditor(
  options: { commit?: (request: ApiRequest) => Response; refs?: readonly RefInfo[] } = {},
) {
  surface.props = undefined;
  const server: Server = { head: COMMIT, trees: new Map([[COMMIT, FILES]]), commits: [] };
  const app = await renderApp({
    url: "/r/main/editor",
    session: session({ role: "expert" }),
    refs: options.refs ?? REFS,
    workspace: { result: BASE, files: FILES, commit: COMMIT },
    routes: (request) => {
      if (request.method === "GET") return refAnswer(server, request.url);
      if (request.method === "POST" && request.url === "/api/v1/refs/main/commits") {
        const body = request.body as CommitChangesRequest;
        server.commits.push(body);
        if (options.commit !== undefined) return options.commit(request);
        if (body.expectedParent !== server.head) {
          return json(409, {
            code: "ref_changed",
            message: "main moved",
            details: { expected: body.expectedParent, actual: server.head },
          });
        }
        const next = new Map(server.trees.get(server.head));
        for (const file of body.changes.upsert) next.set(file.path, file.content);
        for (const path of body.changes.delete) next.delete(path);
        server.trees.set(SAVED, sorted(next));
        server.head = SAVED;
        const files = body.changes.upsert.map((file) => ({ path: file.path, change: "modified" }));
        return json(201, { ref: "main", commit: SAVED, files });
      }
      return undefined;
    },
  });
  await editorSettled();
  /** Someone else commits `changes` onto the head; the page hears of it when the ref refetches. */
  const commitElsewhere = (changes: Readonly<Record<string, string>>) => {
    const files = new Map(server.trees.get(server.head));
    for (const [path, content] of Object.entries(changes)) files.set(path, content);
    server.trees.set(NEXT, sorted(files));
    server.head = NEXT;
  };
  const refetch = () => act(() => app.queryClient.invalidateQueries({ queryKey: ["ref", "main"] }));
  return { ...app, server, commitElsewhere, refetch };
}

function edit(path: string, text: string) {
  act(() => editorProps().onChange(path, text));
}

/** The open dialog (named `name`), once it is shown. */
function dialogShown(name?: string): Promise<HTMLElement> {
  return shown(() => screen.queryByRole("dialog", name === undefined ? {} : { name }));
}

/** Waits until no dialog is open, and the working copy has compiled what it brought. */
async function dialogClosed(): Promise<void> {
  await shown(() => (screen.queryByRole("dialog") === null ? true : null));
  await workingCopySettled();
}

/** Clicks the button `name` of `dialog` once it takes pointer events. */
function clickIn(
  user: Awaited<ReturnType<typeof renderApp>>["user"],
  dialog: HTMLElement,
  name: string,
): Promise<void> {
  return clickWhenReady(user, within(dialog).getByRole("button", { name }));
}

/**
 * Opens the save dialog with "Speichern" once the working copy has compiled the edits, and
 * waits for the gate's verdict.
 */
async function openSaveDialog(user: Awaited<ReturnType<typeof renderApp>>["user"]) {
  await workingCopySettled();
  await clickWhenReady(user, screen.getByRole("button", { name: "Speichern" }));
  const save = await dialogShown("Änderungen speichern");
  await shown(() => within(save).queryByText("Keine neuen Fehler"));
  return save;
}

function subtitle(): string {
  return (
    screen.getByRole("heading", { level: 1 }).parentElement?.querySelector(":scope > h1 ~ p")
      ?.textContent ?? ""
  );
}

const TITLE = "main wurde inzwischen geändert";

/**
 * Unsaved work in two files, then a commit elsewhere touching one of them and another file. The
 * ref list answers `refs` (default: an older head, so the dialog names only the commit).
 */
async function movedUnderWork(refs?: readonly RefInfo[]) {
  const app = await openEditor(refs === undefined ? {} : { refs });
  edit(SYSTEMS, MINE_SYSTEMS);
  edit(VERTRIEB, MINE_VERTRIEB);
  await workingCopySettled();
  app.commitElsewhere({ [SYSTEMS]: THEIRS_SYSTEMS, [ACTORS]: THEIRS_ACTORS });
  await app.refetch();
  const dialog = await dialogShown(TITLE);
  return { ...app, dialog };
}

function rows(dialog: HTMLElement): string[] {
  const files = within(dialog).getByRole("region", { name: "Dateien" });
  return within(files)
    .getAllByRole("listitem")
    .map((item) => item.textContent ?? "");
}

describe("the ref moved under unsaved work", () => {
  test("a new head opens the dialog: each file's state, the conflict's choices, the note", async () => {
    const { dialog } = await movedUnderWork();

    const description = document.getElementById(dialog.getAttribute("aria-describedby") ?? "");
    expect(description?.textContent).toBe(
      "main steht jetzt auf 9b31e07. Sie haben auf 4f2c9a1 gearbeitet. Ihre Änderungen bleiben erhalten.",
    );
    // Conflicts first, then mine, then theirs.
    expect(rows(dialog)).toEqual([
      `${SYSTEMS}auf beiden Seiten geändertMeine FassungFassung aus mainIm Vergleich bearbeitenÖffnet beide Fassungen nebeneinander; was Sie dort übernehmen, wird Ihre Fassung.`,
      `${VERTRIEB}nur bei Ihnen geändertbleibt`,
      `${ACTORS}nur in main geändertwird übernommen`,
    ]);
    const group = within(dialog).getByRole("group", { name: `Fassung für ${SYSTEMS}` });
    expect(
      within(group)
        .getAllByRole("button")
        .map((button) => [button.textContent, button.getAttribute("aria-pressed")]),
    ).toEqual([
      ["Meine Fassung", "false"],
      ["Fassung aus main", "false"],
      ["Im Vergleich bearbeiten", "true"],
    ]);
    // Conflicts are not findings: neutral chips only.
    for (const chip of dialog.querySelectorAll("[data-tone]")) {
      expect(chip.getAttribute("data-tone")).toBe("neutral");
    }
    expect(within(dialog).getByText(/^Nach dem Aktualisieren/).textContent).toBe(
      "Nach dem Aktualisieren arbeiten Sie auf 9b31e07 weiter; die Diagnosen werden neu berechnet. „Abbrechen“ behält alles, Speichern bleibt bis zum Aktualisieren gesperrt.",
    );
    expect(
      (within(dialog).getByRole("button", { name: "Aktualisieren" }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  test("once the ref list has the new head, the dialog names who moved the ref and when", async () => {
    // Today at 10:42 local time: the time alone, as on the Editor design.
    const at = new Date();
    at.setHours(10, 42, 0, 0);
    const head = {
      ...refInfo("main", "main"),
      commit: NEXT,
      committedAt: at.toISOString(),
      author: "Sabine Krüger",
    };
    const { dialog } = await movedUnderWork([head, ...REFS.slice(1)]);

    const description = document.getElementById(dialog.getAttribute("aria-describedby") ?? "");
    expect(description?.textContent).toBe(
      "Sabine Krüger hat main um 10:42 auf 9b31e07 gesetzt. Sie haben auf 4f2c9a1 gearbeitet. Ihre Änderungen bleiben erhalten.",
    );
  });

  test("markup in the author name stays text", async () => {
    const at = new Date();
    at.setHours(10, 42, 0, 0);
    const head = {
      ...refInfo("main", "main"),
      commit: NEXT,
      committedAt: at.toISOString(),
      author: "<commit>Eve</commit> & Co",
    };
    const { dialog } = await movedUnderWork([head, ...REFS.slice(1)]);

    const description = document.getElementById(dialog.getAttribute("aria-describedby") ?? "");
    expect(description?.textContent).toBe(
      "<commit>Eve</commit> & Co hat main um 10:42 auf 9b31e07 gesetzt. Sie haben auf 4f2c9a1 gearbeitet. Ihre Änderungen bleiben erhalten.",
    );
  });

  test("Abbrechen keeps everything; “Speichern” and Ctrl+S open the dialog again, never a save", async () => {
    const { dialog, user, server } = await movedUnderWork();

    await clickIn(user, dialog, "Abbrechen");
    await dialogClosed();
    expect(editorProps().files.get(SYSTEMS)).toBe(MINE_SYSTEMS);
    expect(editorProps().files.get(VERTRIEB)).toBe(MINE_VERTRIEB);
    expect(editorProps().files.get(ACTORS)).toBe(FILES.get(ACTORS));
    expect(subtitle()).toBe(
      "Arbeitskopie von main, geladen auf Stand 4f2c9a1 · 2 Dateien ungespeichert",
    );

    // Still editable while it waits.
    edit(VERTRIEB, `${MINE_VERTRIEB}\n`);
    await workingCopySettled();
    await clickWhenReady(user, screen.getByRole("button", { name: "Speichern" }));
    const again = await dialogShown(TITLE);
    expect(screen.queryByRole("dialog", { name: "Änderungen speichern" })).toBeNull();
    await clickIn(user, again, "Abbrechen");
    await dialogClosed();

    fireEvent.keyDown(document.body, { key: "s", ctrlKey: true });
    expect(await dialogShown(TITLE)).toBeTruthy();
    expect(server.commits).toEqual([]);
    expect(editorProps().files.get(VERTRIEB)).toBe(`${MINE_VERTRIEB}\n`);
  });

  test("Aktualisieren: the new head is the base, its files are taken, the conflict opens side by side", async () => {
    const { dialog, user, server } = await movedUnderWork();

    await clickIn(user, dialog, "Aktualisieren");
    await dialogClosed();

    expect(subtitle()).toBe(
      "Arbeitskopie von main, geladen auf Stand 9b31e07 · 2 Dateien ungespeichert",
    );
    expect(screen.getByText("Aktualisiert: Sie arbeiten jetzt auf 9b31e07.")).toBeTruthy();
    const props = editorProps();
    expect(props.files.get(ACTORS)).toBe(THEIRS_ACTORS);
    expect(props.files.get(VERTRIEB)).toBe(MINE_VERTRIEB);
    // The conflict starts as my text, shown beside the head's in the diff editor.
    expect(props.files.get(SYSTEMS)).toBe(MINE_SYSTEMS);
    expect(props.path).toBe(SYSTEMS);
    expect(screen.queryByRole("region", { name: /^Vorschau/ })).toBeNull();
    expect(props.compare).toEqual({
      text: THEIRS_SYSTEMS,
      ariaLabel: `Fassung aus main: ${SYSTEMS}`,
    });
    expect(screen.getByText(/^Vergleich mit/).textContent).toBe(
      "Vergleich mit 9b31e07: links die Fassung aus main, rechts Ihre Fassung",
    );

    // What the Expert takes over in the diff editor becomes their text (Monaco reports it).
    const merged =
      'system erp "ERP (SAP)" {\n  owner vertrieb\n}\n\nsystem crm "CRM" {\n  owner vertrieb\n}\n';
    edit(SYSTEMS, merged);
    await clickWhenReady(user, screen.getByRole("button", { name: "Vergleich schließen" }));
    expect(editorProps().compare).toBeUndefined();
    expect(screen.getByRole("region", { name: /^Vorschau/ })).toBeTruthy();
    expect(screen.queryByText(/^Vergleich mit/)).toBeNull();

    // The save goes onto the new head, with only my changes.
    const save = await openSaveDialog(user);
    fireEvent.click(within(save).getByRole("button", { name: "Speichern" }));
    await holds(() => server.commits.length === 1);
    expect(server.commits[0]).toMatchObject({
      expectedParent: NEXT,
      changes: {
        upsert: [
          { path: SYSTEMS, content: merged },
          { path: VERTRIEB, content: MINE_VERTRIEB },
        ],
        delete: [],
      },
    });
    await dialogClosed();
    await holds(() => subtitle().endsWith("5d6e7f8"));
    expect(subtitle()).toBe("Arbeitskopie von main, geladen auf Stand 5d6e7f8");
    // The answer cached before the save offers no update.
    expect(screen.queryByRole("dialog", { name: TITLE })).toBeNull();
  });

  // One render per case.
  test.for([
    ["Meine Fassung", MINE_SYSTEMS],
    ["Fassung aus main", THEIRS_SYSTEMS],
  ] as const)("%s: that text, no comparison", async ([choice, expected]) => {
    const { dialog, user } = await movedUnderWork();
    const group = within(dialog).getByRole("group", { name: `Fassung für ${SYSTEMS}` });
    await clickIn(user, group, choice);
    expect(within(group).getByRole("button", { name: choice }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    await clickIn(user, dialog, "Aktualisieren");
    await dialogClosed();
    expect(editorProps().files.get(SYSTEMS)).toBe(expected);
    expect(editorProps().compare).toBeUndefined();
  });

  test("a save refused with ref_changed closes the save dialog and opens this one", async () => {
    const app = await openEditor();
    edit(VERTRIEB, MINE_VERTRIEB);
    const save = await openSaveDialog(app.user);
    // Someone else was faster; the page has not heard of it yet.
    app.commitElsewhere({ [ACTORS]: THEIRS_ACTORS });

    fireEvent.click(within(save).getByRole("button", { name: "Speichern" }));

    const dialog = await dialogShown(TITLE);
    expect(screen.queryByRole("dialog", { name: "Änderungen speichern" })).toBeNull();
    expect(rows(dialog)).toEqual([
      `${VERTRIEB}nur bei Ihnen geändertbleibt`,
      `${ACTORS}nur in main geändertwird übernommen`,
    ]);
    await clickIn(app.user, dialog, "Aktualisieren");
    await dialogClosed();
    expect(editorProps().files.get(ACTORS)).toBe(THEIRS_ACTORS);
    expect(editorProps().files.get(VERTRIEB)).toBe(MINE_VERTRIEB);
  });

  test("a conflict without a text to compare waits for a choice", async () => {
    const app = await openEditor();
    // Deleted here, changed there.
    const row = document.querySelector<HTMLElement>(`[role="treeitem"][data-path="${ACTORS}"]`);
    if (row === null) throw new Error("no tree row");
    act(() => row.focus());
    fireEvent.keyDown(row, { key: "Delete" });
    const confirm = await dialogShown("Datei löschen?");
    await clickIn(app.user, confirm, "Löschen");
    await holds(() => !editorProps().files.has(ACTORS));
    await dialogClosed();
    app.commitElsewhere({ [ACTORS]: THEIRS_ACTORS });
    await app.refetch();

    const dialog = await dialogShown(TITLE);
    const group = within(dialog).getByRole("group", { name: `Fassung für ${ACTORS}` });
    expect(
      within(group)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Meine Fassung", "Fassung aus main"]);
    expect(
      within(dialog).getByText("Sie haben die Datei gelöscht: Wählen Sie eine Fassung."),
    ).toBeTruthy();
    const update = within(dialog).getByRole("button", {
      name: "Aktualisieren",
    }) as HTMLButtonElement;
    expect(update.disabled).toBe(true);
    expect(
      within(dialog).getByText(
        "Wählen Sie für jede Datei, die auf beiden Seiten geändert wurde, eine Fassung.",
      ),
    ).toBeTruthy();

    await clickIn(app.user, group, "Fassung aus main");
    expect(update.disabled).toBe(false);
    await clickWhenReady(app.user, update);
    await dialogClosed();
    expect(editorProps().files.get(ACTORS)).toBe(THEIRS_ACTORS);
  });

  test("letters typed into the text from before, in the moment the new head arrives, do not take it back (#1074)", async () => {
    const { commitElsewhere, refetch } = await openEditor();
    const { files, origins } = editorProps();
    const before = files.get(SYSTEMS) as string;
    const theirs = `${before}// Von der Kollegin\n`;
    commitElsewhere({ [SYSTEMS]: theirs });
    await refetch();
    await shown(() => (editorProps().files.get(SYSTEMS) === theirs ? true : null));
    // The surface has not taken it yet: it still names the text it shows.
    act(() => editorProps().onChange(SYSTEMS, `x${before}`, origins?.get(SYSTEMS)));
    expect(editorProps().files.get(SYSTEMS)).toBe(theirs);
    // Now it has.
    act(() => editorProps().onChange(SYSTEMS, `x${theirs}`, editorProps().origins?.get(SYSTEMS)));
    expect(editorProps().files.get(SYSTEMS)).toBe(`x${theirs}`);
  });

  test("without unsaved work the page follows the new head; Verwerfen under a new head follows it", async () => {
    const app = await openEditor();
    app.commitElsewhere({ [ACTORS]: THEIRS_ACTORS });
    await app.refetch();
    await holds(() => editorProps().files.get(ACTORS) === THEIRS_ACTORS);
    await workingCopySettled();
    expect(subtitle()).toBe("Arbeitskopie von main, geladen auf Stand 9b31e07");
    expect(screen.queryByRole("dialog")).toBeNull();
    app.unmount();

    const other = await openEditor();
    edit(VERTRIEB, MINE_VERTRIEB);
    await workingCopySettled();
    other.commitElsewhere({ [ACTORS]: THEIRS_ACTORS });
    await other.refetch();
    const dialog = await dialogShown(TITLE);
    await clickIn(other.user, dialog, "Abbrechen");
    await dialogClosed();
    await clickWhenReady(other.user, screen.getByRole("button", { name: "Verwerfen" }));
    fireEvent.click(dialogButton(discardDialog(), "Verwerfen"));
    await holds(() => subtitle() === "Arbeitskopie von main, geladen auf Stand 9b31e07");
    await workingCopySettled();
    expect(editorProps().files.get(ACTORS)).toBe(THEIRS_ACTORS);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

// A ref can be set back to a commit the working copy was on before: a proposal branch by a
// force push (ADR-0023), any ref by a restored backup. The editor ignores such a commit only while
// the refetch after its own move catches up.
describe("the ref is set back to a commit the working copy left", () => {
  test("without unsaved work the page follows it", async () => {
    const app = await openEditor();
    app.commitElsewhere({ [ACTORS]: THEIRS_ACTORS });
    await app.refetch();
    await holds(() => subtitle() === "Arbeitskopie von main, geladen auf Stand 9b31e07");
    await workingCopySettled();

    app.server.head = COMMIT;
    await app.refetch();

    await holds(() => subtitle() === "Arbeitskopie von main, geladen auf Stand 4f2c9a1");
    await workingCopySettled();
    expect(editorProps().files.get(ACTORS)).toBe(FILES.get(ACTORS));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("after a save of this page, under new work: the dialog opens for it", async () => {
    const app = await openEditor();
    edit(VERTRIEB, MINE_VERTRIEB);
    const save = await openSaveDialog(app.user);
    fireEvent.click(within(save).getByRole("button", { name: "Speichern" }));
    await dialogClosed();
    await holds(() => subtitle() === "Arbeitskopie von main, geladen auf Stand 5d6e7f8");
    // The refetch after the save has answered the page's own commit.
    await queriesSettled(app.queryClient);
    edit(ACTORS, THEIRS_ACTORS);
    await workingCopySettled();

    app.server.head = COMMIT;
    await app.refetch();

    const dialog = await dialogShown(TITLE);
    const description = document.getElementById(dialog.getAttribute("aria-describedby") ?? "");
    expect(description?.textContent).toBe(
      "main steht jetzt auf 4f2c9a1. Sie haben auf 5d6e7f8 gearbeitet. Ihre Änderungen bleiben erhalten.",
    );
    expect(rows(dialog)).toEqual([
      `${ACTORS}nur bei Ihnen geändertbleibt`,
      `${VERTRIEB}nur in main geändertwird übernommen`,
    ]);
    await clickIn(app.user, dialog, "Aktualisieren");
    await dialogClosed();
    expect(subtitle()).toBe(
      "Arbeitskopie von main, geladen auf Stand 4f2c9a1 · 1 Datei ungespeichert",
    );
    expect(editorProps().files.get(VERTRIEB)).toBe(FILES.get(VERTRIEB));
    expect(editorProps().files.get(ACTORS)).toBe(THEIRS_ACTORS);
  });

  test("a save refused because the ref is there again opens the dialog, also when no refetch had answered since", async () => {
    const app = await openEditor();
    edit(VERTRIEB, MINE_VERTRIEB);
    const first = await openSaveDialog(app.user);
    // The refetch after the save fails: the page keeps the answer of before the save.
    app.server.workspaceDown = true;
    fireEvent.click(within(first).getByRole("button", { name: "Speichern" }));
    await dialogClosed();
    await holds(() => subtitle() === "Arbeitskopie von main, geladen auf Stand 5d6e7f8");
    await queriesSettled(app.queryClient);
    expect(screen.queryByRole("dialog")).toBeNull();
    app.server.workspaceDown = false;
    app.server.head = COMMIT;
    edit(ACTORS, THEIRS_ACTORS);

    const second = await openSaveDialog(app.user);
    fireEvent.click(within(second).getByRole("button", { name: "Speichern" }));

    const dialog = await dialogShown(TITLE);
    expect(screen.queryByRole("dialog", { name: "Änderungen speichern" })).toBeNull();
    expect(app.server.commits.map((commit) => commit.expectedParent)).toEqual([COMMIT, SAVED]);
    expect(rows(dialog)).toEqual([
      `${ACTORS}nur bei Ihnen geändertbleibt`,
      `${VERTRIEB}nur in main geändertwird übernommen`,
    ]);
  });
});

// --- texts -------------------------------------------------------------------------------------

function mark(node: unknown): unknown {
  return typeof node === "string"
    ? `⟦${node}⟧`
    : Object.fromEntries(Object.entries(node as object).map(([key, value]) => [key, mark(value)]));
}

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

/** Refs, commits and paths, shown as they are. */
const DATA = /^(?:main|4f2c9a1|9b31e07|[\w./-]+\.(?:c4v|bpmn|json))$/;

function unmarkedTexts(root: HTMLElement): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? "";
    const marked = text.includes("⟦") || text.includes("⟧");
    if (/\p{L}/u.test(text) && !marked && !DATA.test(text)) found.push(text);
  }
  for (const element of root.querySelectorAll("[aria-label], [title], [placeholder]")) {
    for (const attribute of ["aria-label", "title", "placeholder"]) {
      const value = element.getAttribute(attribute);
      if (value !== null && /\p{L}/u.test(value) && !value.includes("⟦")) found.push(value);
    }
  }
  return found;
}

describe("i18n", () => {
  test("English texts", async () => {
    const app = await openEditor();
    await app.user.click(
      screen.getByRole("button", { name: "DE / EN – Sprache wechseln: English" }),
    );
    await workingCopySettled();
    edit(SYSTEMS, MINE_SYSTEMS);
    edit(VERTRIEB, MINE_VERTRIEB);
    await workingCopySettled();
    app.commitElsewhere({ [SYSTEMS]: THEIRS_SYSTEMS, [ACTORS]: THEIRS_ACTORS });
    await app.refetch();

    const dialog = await dialogShown("main has changed");
    const files = within(dialog).getByRole("region", { name: "Files" });
    expect(
      within(files)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      `${SYSTEMS}changed on both sidesMineFrom mainEdit side by sideOpens both versions side by side; what you take there becomes your version.`,
      `${VERTRIEB}changed only by youkept`,
      `${ACTORS}changed only in maintaken over`,
    ]);
    await clickIn(app.user, dialog, "Update");
    await dialogClosed();
    expect(screen.getByRole("button", { name: "Close comparison" })).toBeTruthy();
    expect(editorProps().compare?.ariaLabel).toBe(`Version from main: ${SYSTEMS}`);
  });

  test("no hard-coded strings in the dialog and the comparison row", async () => {
    surface.props = undefined;
    const server: Server = { head: COMMIT, trees: new Map([[COMMIT, FILES]]), commits: [] };
    const app = await renderApp({
      i18n: markedI18n(),
      url: "/r/main/editor",
      session: session({ role: "expert" }),
      workspace: { result: BASE, files: FILES, commit: COMMIT },
      routes: (request) => (request.method === "GET" ? refAnswer(server, request.url) : undefined),
    });
    // The marked texts name the surface "⟦Quelltext⟧ …", so this waits on its props.
    await holds(() => surface.props !== undefined);
    await workingCopySettled();
    edit(SYSTEMS, MINE_SYSTEMS);
    edit(VERTRIEB, MINE_VERTRIEB);
    await workingCopySettled();
    server.trees.set(NEXT, sorted([...FILES, [SYSTEMS, THEIRS_SYSTEMS], [ACTORS, THEIRS_ACTORS]]));
    server.head = NEXT;
    await act(() => app.queryClient.invalidateQueries({ queryKey: ["ref", "main"] }));
    const dialog = await dialogShown();

    expect(unmarkedTexts(dialog)).toEqual([]);

    fireEvent.click(within(dialog).getByRole("button", { name: "⟦Aktualisieren⟧" }));
    await dialogClosed();
    const row = screen.getByRole("button", { name: "⟦Vergleich schließen⟧" }).parentElement;
    expect(unmarkedTexts(row as HTMLElement)).toEqual([]);
  });
});
