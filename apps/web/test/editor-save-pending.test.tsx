// A save whose answer arrives after the user closed the dialog and went on editing: the work edited after the submit must survive the late answer. A direct
// commit already keeps it (`committedStore` rebases the newer edits onto the saved snapshot);
// "Als Vorschlag speichern" must keep it too, and must not leave the page past the leave guard.
// A dialog opened again while the request is pending cannot send it a second time.
// Monaco's surface is stubbed and the working copy compiled in process and tracked, as in
// editor-save.test: the file warms the editor up once at module level, and every wait ends on the
// page's state (the surface, the working copy, the requests), not on `waitFor`'s one second.
//
import type { CommitChangesRequest, CreateProposalRequest } from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { useEffect, useRef } from "react";
import { describe, expect, test, vi } from "vitest";
import type { CodeEditorProps } from "../src/features/editor/monaco/code-editor";
import { editorSettled, warmUpEditor } from "./editor-warm-up";
import { apiErrorResponse, currentPath, json, renderApp, session } from "./helpers";
import { proposal } from "./proposal-fixtures";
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
// `UPDATE_DEBOUNCE_MS`: a test that waits for the compile of an edit does not wait the debounce too
// (as process-edit-save.test). Edits made in one turn are still folded into one compile.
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
const SYSTEMS = "catalog/systems.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";

const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/actors.c4v", 'actor kunde "Kunde" {\n  uses erp\n}\n'],
  ["catalog/organization.c4v", 'company muster "Muster" {\n}\n'],
  [SYSTEMS, 'system erp "ERP" {\n  owner vertrieb\n}\n'],
  [VERTRIEB, 'department vertrieb "Vertrieb" {\n}\n'],
]);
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

// The page, its lazy surface and the working copy's compile load with this file, not inside the
// first test's timeout: on a busy CI runner the first test spent it there.
await warmUpEditor({ result: BASE, files: FILES, commit: COMMIT });

/** The edit that is submitted. */
const CRM = 'system erp "ERP" {\n  owner vertrieb\n}\n\nsystem crm "CRM" {\n  owner vertrieb\n}\n';
/** The edit made after the submit, while the request is still pending. */
const RENAMED = 'department vertrieb "Vertrieb und Service" {\n}\n';

function sorted(files: ReadonlyMap<string, string>): ReadonlyMap<string, string> {
  return new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** The tree of `NEXT`, the commit of `CRM`: compiled while the file loads, not in a test. */
const COMMITTED = sorted(new Map(FILES).set(SYSTEMS, CRM));
compiles.set(COMMITTED, Promise.resolve(await compile(COMMITTED)));

const REF_ROUTE = /^\/api\/v1\/refs\/([^/?]+)\/(workspace|model|diagnostics)(?:\?.*)?$/;

function editorProps(): CodeEditorProps {
  if (surface.props === undefined) throw new Error("the editor surface did not render");
  return surface.props;
}

/** A request the test answers later: `release` sends the answer. */
function deferred() {
  let release: (response: Response) => void = () => undefined;
  const answer = new Promise<Response>((resolve) => {
    release = resolve;
  });
  return { answer, release: (response: Response) => release(response) };
}

async function openEditor(answers: {
  commit?: () => Promise<Response>;
  propose?: () => Promise<Response>;
}) {
  surface.props = undefined;
  const trees = new Map<string, ReadonlyMap<string, string>>([[COMMIT, FILES]]);
  let head = COMMIT;
  const commits: CommitChangesRequest[] = [];
  const proposals: CreateProposalRequest[] = [];
  const app = await renderApp({
    url: "/r/main/editor",
    session: session({ role: "expert" }),
    workspace: { result: BASE, files: FILES, commit: COMMIT },
    routes: async (request) => {
      if (request.method === "GET") {
        const match = REF_ROUTE.exec(request.url);
        if (match === null) return undefined;
        const ref = decodeURIComponent(match[1] ?? "");
        const commit = trees.has(ref) ? ref : head;
        const files = trees.get(commit);
        if (files === undefined) return apiErrorResponse(404, "ref_not_found");
        if (match[2] === "workspace") {
          return json(200, {
            commit,
            files: [...files].map(([path, content]) => ({ path, content })),
          });
        }
        const result = await compiled(files);
        if (match[2] === "diagnostics")
          return json(200, { commit, diagnostics: result.diagnostics });
        return json(200, {
          commit,
          model: result.model,
          stepSequences: result.stepSequences,
          bpmnCoverage: result.bpmnCoverage,
        });
      }
      if (request.url === "/api/v1/refs/main/commits" && answers.commit !== undefined) {
        const body = request.body as CommitChangesRequest;
        commits.push(body);
        const response = await answers.commit();
        const next = new Map(trees.get(head));
        for (const file of body.changes.upsert) next.set(file.path, file.content);
        // The commit of `CRM` is the tree compiled while the file loaded.
        trees.set(NEXT, sameFiles(next, COMMITTED) ? COMMITTED : sorted(next));
        head = NEXT;
        return response;
      }
      if (request.url === "/api/v1/proposals" && answers.propose !== undefined) {
        proposals.push(request.body as CreateProposalRequest);
        return answers.propose();
      }
      return undefined;
    },
  });
  await editorSettled();
  return { ...app, commits, proposals };
}

function sameFiles(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean {
  return a.size === b.size && [...a].every(([path, content]) => b.get(path) === content);
}

/** Waits until no dialog is open. */
function dialogClosed(): Promise<true> {
  return shown(() => (screen.queryByRole("dialog") === null ? true : null));
}

/**
 * Waits until the page has done what the late answer started: no request in flight (the save's
 * and the refetches), and the working copy has answered everything.
 */
async function pageSettled(queryClient: Awaited<ReturnType<typeof openEditor>>["queryClient"]) {
  await queriesSettled(queryClient);
  await holds(() => queryClient.isMutating() === 0);
  await workingCopySettled();
  await queriesSettled(queryClient);
}

function edit(path: string, text: string) {
  act(() => editorProps().onChange(path, text));
}

/** Opens the save dialog once the working copy has compiled the edits: its verdict is in. */
async function openDialog(): Promise<HTMLElement> {
  await workingCopySettled();
  fireEvent.keyDown(screen.getByRole("textbox", { name: /^Quelltext / }), {
    key: "s",
    ctrlKey: true,
  });
  const dialog = await shown(() => screen.queryByRole("dialog", { name: "Änderungen speichern" }));
  await shown(() => within(dialog).queryByText("Keine neuen Fehler"));
  return dialog;
}

describe("a save answered after the dialog was closed", () => {
  test("Speichern: the edits made after the submit stay unsaved in the working copy", async () => {
    const pending = deferred();
    const { user, queryClient, commits } = await openEditor({ commit: () => pending.answer });
    edit(SYSTEMS, CRM);
    const dialog = await openDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await holds(() => commits.length === 1);
    // "Abbrechen" stays enabled while the request is pending: the dialog closes.
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();
    edit(VERTRIEB, RENAMED);

    pending.release(
      json(201, { ref: "main", commit: NEXT, files: [{ path: SYSTEMS, change: "modified" }] }),
    );
    await pageSettled(queryClient);
    expect(screen.getByText("Gespeichert: main steht jetzt auf 9b31e07.")).toBeTruthy();

    expect(editorProps().files.get(SYSTEMS)).toBe(CRM);
    expect(editorProps().files.get(VERTRIEB)).toBe(RENAMED);
    // The newer edit is still unsaved: "Speichern" can save it.
    expect((screen.getByRole("button", { name: "Speichern" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  test("Als Vorschlag speichern: the late answer neither discards the newer edits nor leaves the page", async () => {
    const pending = deferred();
    const { user, router, queryClient, proposals } = await openEditor({
      propose: () => pending.answer,
    });
    edit(SYSTEMS, CRM);
    const dialog = await openDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Als Vorschlag speichern" }));
    await holds(() => proposals.length === 1);
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();
    // The user goes on editing while the proposal request is still on its way.
    edit(VERTRIEB, RENAMED);
    expect(editorProps().files.get(VERTRIEB)).toBe(RENAMED);

    pending.release(json(201, proposal(13, { base: COMMIT, head: NEXT })));
    // The stale completion callback has run (the discard and the navigation it must not do).
    await pageSettled(queryClient);

    // The page with unsaved work is not left unasked, and the edit made after the submit is kept.
    expect(currentPath(router)).toBe("/r/main/editor");
    expect(editorProps().files.get(VERTRIEB)).toBe(RENAMED);
    // The proposed edit stays too, unsaved; a note links the new proposal's review page.
    expect(editorProps().files.get(SYSTEMS)).toBe(CRM);
    expect((screen.getByRole("button", { name: "Speichern" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    const note = screen.getByText("Vorschlag #13 angelegt.").closest('[role="status"]');
    if (!(note instanceof HTMLElement)) throw new Error("no note");
    expect(note.textContent).toContain("Was Sie danach geändert haben, ist nicht darin.");
    expect(within(note).getByRole("link", { name: "Vorschlag öffnen" }).getAttribute("href")).toBe(
      "/r/main/review/proposals/13",
    );
  });

  test("Als Vorschlag speichern without later edits: the late answer opens the review page", async () => {
    const pending = deferred();
    const { user, router, queryClient, proposals } = await openEditor({
      propose: () => pending.answer,
    });
    edit(SYSTEMS, CRM);
    const dialog = await openDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Als Vorschlag speichern" }));
    await holds(() => proposals.length === 1);
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();

    pending.release(json(201, proposal(13, { base: COMMIT, head: NEXT })));
    // As when the dialog stays open: the work is in the proposal, its review page opens.
    await holds(() => currentPath(router) === "/r/main/review/proposals/13");
    expect(queryClient.isMutating()).toBe(0);
  });

  test("a dialog opened again while the proposal is pending cannot send it a second time", async () => {
    const pending = deferred();
    const { user, router, queryClient, proposals } = await openEditor({
      propose: () => pending.answer,
    });
    edit(SYSTEMS, CRM);
    const first = await openDialog();
    fireEvent.click(within(first).getByRole("button", { name: "Als Vorschlag speichern" }));
    await holds(() => proposals.length === 1);
    await user.click(within(first).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();

    // The same working copy, opened again: both save buttons wait for the pending request.
    const again = await openDialog();
    const propose = within(again).getByRole("button", { name: "Vorschlag wird angelegt …" });
    expect((propose as HTMLButtonElement).disabled).toBe(true);
    expect(
      (within(again).getByRole("button", { name: "Speichern" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(propose);
    expect(proposals).toHaveLength(1);

    pending.release(json(201, proposal(13, { base: COMMIT, head: NEXT })));
    await holds(() => currentPath(router) === "/r/main/review/proposals/13");
    expect(queryClient.isMutating()).toBe(0);
    expect(proposals).toHaveLength(1);
  });
});
