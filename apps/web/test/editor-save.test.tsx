// The editor's save with Monaco's surface stubbed (as in editor.test.tsx) and the working copy
// compiled in process (jsdom has no Worker): "Speichern" and Ctrl+S, the save dialog's content
// (files, model changes, findings delta, the gate), the commit and what it invalidates, the error
// texts, and where the save is hidden; "Als Vorschlag speichern" (createProposal, then the review
// page) and saves on a proposal ref (commitToProposal; a gone head commit says the restore note in
// de and en), with mocked routes. No hard-coded strings.
//
// Every wait on the editor ends on its state, not on `findBy*`'s one second: the
// file warms the editor up once at module level (`warmUpEditor`), a test waits until the surface
// has mounted and the working copy has compiled (`editorSettled`, `workingCopySettled`) before it
// looks at the page or opens the save dialog, and the routes compile each tree once.
import type {
  CommitChangesRequest,
  CommitToProposalRequest,
  CreateProposalRequest,
} from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import { type LocaleResources, resources } from "@c4visual/i18n";
import type { Diagnostic } from "@c4visual/model";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { useEffect, useRef } from "react";
import { initReactI18next } from "react-i18next";
import { describe, expect, test, vi } from "vitest";
import { diagnosticLabels, diagnosticMessage } from "../src/features/diagnostics/render";
import type { CodeEditorProps } from "../src/features/editor/monaco/code-editor";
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
import { CODE_NAMES } from "./marked-i18n";
import { proposal } from "./proposal-fixtures";
import { shown } from "./settle";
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

/** A tiny workspace without findings: the actor uses the system, which a department owns. */
const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/actors.c4v", 'actor kunde "Kunde" {\n  uses erp\n}\n'],
  ["catalog/organization.c4v", 'company muster "Muster" {\n}\n'],
  [SYSTEMS, 'system erp "ERP" {\n  owner vertrieb\n}\n'],
  [VERTRIEB, 'department vertrieb "Vertrieb" {\n}\n'],
]);

// The server's compile of the loaded commit (the save dialog's base side).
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

/** A second system nobody uses yet (C4V-SYS-002, an info) and a renamed department. */
const CRM = 'system erp "ERP" {\n  owner vertrieb\n}\n\nsystem crm "CRM" {\n  owner vertrieb\n}\n';
const RENAMED = 'department vertrieb "Vertrieb und Service" {\n}\n';

function editorProps(): CodeEditorProps {
  if (surface.props === undefined) throw new Error("the editor surface did not render");
  return surface.props;
}

interface Server {
  /** The branch head the per-ref routes answer with. */
  head: string;
  /** The files of every commit. */
  readonly trees: Map<string, ReadonlyMap<string, string>>;
  readonly commits: CommitChangesRequest[];
  /** Bodies of `createProposal` and of `commitToProposal` (with the number in the path). */
  readonly proposals: CreateProposalRequest[];
  readonly proposalCommits: { number: string; body: CommitToProposalRequest }[];
}

const REF_ROUTE = /^\/api\/v1\/refs\/([^/?]+)\/(workspace|model|diagnostics)(?:\?.*)?$/;

/** The workspace, model and diagnostics routes, like the server. */
function refRoute(server: Server, url: string): Promise<Response> | undefined {
  const match = REF_ROUTE.exec(url);
  return match === null ? undefined : refAnswer(server, match);
}

async function refAnswer(server: Server, match: RegExpExecArray): Promise<Response> {
  const ref = decodeURIComponent(match[1] ?? "");
  // A commit id answers its own tree; every branch and tag stands on the head.
  const commit = server.trees.has(ref) ? ref : server.head;
  const files = server.trees.get(commit);
  if (files === undefined) return apiErrorResponse(404, "ref_not_found");
  if (match[2] === "workspace") {
    return json(200, {
      commit,
      files: [...files].map(([path, content]) => ({ path, content })),
    });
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

const PROPOSAL_COMMITS = /^\/api\/v1\/proposals\/([0-9]+)\/commits$/;

/**
 * The editor at `url` with a server whose workspace route follows the head, whose commit route
 * answers `commit` (default: 201 with `NEXT`, moving the head), and whose proposal routes answer
 * `propose` (default: 201 with proposal #13 on `main`) and `appendToProposal` (default: 200 with
 * the proposal at `NEXT`).
 */
async function openEditor(
  options: {
    url?: string;
    role?: "viewer" | "keyuser" | "expert" | "admin";
    commit?: (request: ApiRequest) => Response;
    /** Answer of `requestOutcome`; default: the server knows nothing of the save. */
    outcome?: () => Response;
    propose?: (request: ApiRequest) => Response;
    appendToProposal?: (request: ApiRequest) => Response;
    /** The loaded commit's files (default `FILES`). */
    files?: ReadonlyMap<string, string>;
    /** The UI language (default German). */
    locale?: "de" | "en";
  } = {},
) {
  surface.props = undefined;
  const files = options.files ?? FILES;
  const result = await compiled(files);
  const server: Server = {
    head: COMMIT,
    trees: new Map([[COMMIT, files]]),
    commits: [],
    proposals: [],
    proposalCommits: [],
  };
  const app = await renderApp({
    url: options.url ?? "/r/main/editor",
    session: session({ role: options.role ?? "expert" }),
    ...(options.locale === undefined ? {} : { locale: options.locale }),
    workspace: { result, files, commit: COMMIT },
    routes: (request) => {
      if (request.url.startsWith("/api/v1/requests/"))
        return options.outcome?.() ?? apiErrorResponse(404, "not_found");
      if (request.method === "GET") return refRoute(server, request.url);
      if (request.method === "POST" && request.url === "/api/v1/refs/main/commits") {
        const body = request.body as CommitChangesRequest;
        server.commits.push(body);
        if (options.commit !== undefined) return options.commit(request);
        const next = new Map(server.trees.get(server.head));
        for (const file of body.changes.upsert) next.set(file.path, file.content);
        for (const path of body.changes.delete) next.delete(path);
        const commit = server.commits.length === 1 ? NEXT : `${server.commits.length}`.repeat(40);
        server.trees.set(
          commit,
          new Map([...next].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
        );
        server.head = commit;
        const files = body.changes.upsert.map((file) => ({
          path: file.path,
          change: FILES.has(file.path) ? "modified" : "added",
        }));
        return json(201, { ref: "main", commit, files });
      }
      if (request.method === "POST" && request.url === "/api/v1/proposals") {
        const body = request.body as CreateProposalRequest;
        server.proposals.push(body);
        if (options.propose !== undefined) return options.propose(request);
        return json(201, proposal(13, { title: body.title, base: COMMIT, head: NEXT }));
      }
      const append = request.method === "POST" ? PROPOSAL_COMMITS.exec(request.url) : null;
      if (append !== null) {
        const number = append[1] ?? "";
        server.proposalCommits.push({ number, body: request.body as CommitToProposalRequest });
        if (options.appendToProposal !== undefined) return options.appendToProposal(request);
        return json(200, proposal(Number(number), { head: NEXT }));
      }
      return undefined;
    },
  });
  await editorSettled();
  return { ...app, server };
}

function edit(path: string, text: string) {
  act(() => editorProps().onChange(path, text));
}

function saveButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "Speichern" }) as HTMLButtonElement;
}

/** The open dialog named `name`, once it is shown. */
function dialogShown(name: string): Promise<HTMLElement> {
  return shown(() => screen.queryByRole("dialog", { name }));
}

/** Waits until no dialog is open. */
function dialogClosed(): Promise<true> {
  return shown(() => (screen.queryByRole("dialog") === null ? true : null));
}

/**
 * Opens the save dialog with Ctrl+S in Monaco once the working copy has compiled the edits: the
 * gate's verdict renders with the dialog, and no compile runs on into the test's next step.
 */
async function openDialog(): Promise<HTMLElement> {
  await workingCopySettled();
  fireEvent.keyDown(screen.getByRole("textbox", { name: /^Quelltext / }), {
    key: "s",
    ctrlKey: true,
  });
  return dialogShown("Änderungen speichern");
}

/** The dialog's text `text` (the gate's verdict), once it is shown. */
function inDialog(dialog: HTMLElement, text: string): Promise<HTMLElement> {
  return shown(() => within(dialog).queryByText(text));
}

function section(dialog: HTMLElement, name: RegExp | string): HTMLElement {
  return within(dialog).getByRole("region", { name });
}

function subtitle(): string {
  return (
    screen.getByRole("heading", { level: 1 }).parentElement?.querySelector(":scope > h1 ~ p")
      ?.textContent ?? ""
  );
}

describe("the save action", () => {
  test("“Speichern” and the Strg S hint in the header; disabled until something changed", async () => {
    await openEditor();

    expect(screen.getByText("Strg S")).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
    expect(saveButton().getAttribute("aria-keyshortcuts")).toBe("Control+S Meta+S");
    // Nothing to save: Ctrl+S still keeps the browser's "Save page" away, and opens nothing.
    expect(fireEvent.keyDown(document.body, { key: "s", ctrlKey: true })).toBe(false);
    expect(screen.queryByRole("dialog")).toBeNull();

    edit(SYSTEMS, CRM);
    expect(saveButton().disabled).toBe(false);
  });

  test("the button and Ctrl+S open the same dialog", async () => {
    const { user } = await openEditor();
    edit(SYSTEMS, CRM);

    await workingCopySettled();
    await user.click(saveButton());
    const dialog = await dialogShown("Änderungen speichern");
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();

    // Anywhere on the page, also in Monaco (the capture phase comes first).
    expect(await openDialog()).toBeTruthy();
  });

  test("Ctrl+S while a dialog is open, and a held key's repeats, open no save dialog", async () => {
    const { user } = await openEditor();
    edit(SYSTEMS, CRM);
    await workingCopySettled();
    await user.click(screen.getByRole("button", { name: "Verwerfen" }));
    const question = await dialogShown("Änderungen verwerfen?");
    // The key stays the page's, never the browser's "Save page".
    expect(fireEvent.keyDown(document.body, { key: "s", ctrlKey: true })).toBe(false);
    await workingCopySettled();
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    await user.click(within(question).getByRole("button", { name: "Weiter bearbeiten" }));
    await dialogClosed();

    fireEvent.keyDown(document.body, { key: "s", ctrlKey: true, repeat: true });
    await workingCopySettled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(await openDialog()).toBeTruthy();
  });

  test("hidden for viewers and keyusers, on snapshots and commit ids", async () => {
    const cases = [
      { role: "viewer", url: "/r/main/editor" },
      { role: "keyuser", url: "/r/proposal%2F12/editor" },
      { role: "admin", url: "/r/snapshot%2F2026-q3/editor" },
      { role: "expert", url: `/r/${COMMIT}/editor` },
    ] as const;
    for (const { role, url } of cases) {
      const { unmount } = await openEditor({ role, url });
      expect(screen.queryByRole("button", { name: "Speichern" }), `${role} ${url}`).toBeNull();
      expect(screen.queryByText("Strg S"), `${role} ${url}`).toBeNull();
      expect(editorProps().readOnly, `${role} ${url}`).toBe(true);
      fireEvent.keyDown(document.body, { key: "s", ctrlKey: true });
      expect(screen.queryByRole("dialog"), `${role} ${url}`).toBeNull();
      unmount();
    }
  });
});

describe("the save dialog", () => {
  test("files, model changes with field lines, the findings delta, the gate's verdict, the message", async () => {
    await openEditor();
    edit(SYSTEMS, CRM);
    edit(VERTRIEB, RENAMED);
    const dialog = await openDialog();

    expect(
      within(dialog).getByText(
        "Alle geänderten Dateien werden als ein Commit auf main gespeichert.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByText("4f2c9a1").parentElement?.textContent).toBe(
      "Geprüft gegen main, Stand 4f2c9a1",
    );
    const verdict = await inDialog(dialog, "Keine neuen Fehler");
    expect(verdict.getAttribute("data-tone")).toBe("ok");

    const files = section(dialog, "Dateien");
    expect(
      within(files)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([`${SYSTEMS}geändert`, `${VERTRIEB}geändert`]);

    // Expert mode (the expert's default): DSL paths in Plex Mono, a translated field line per
    // change (the arrow carries its words for screen readers).
    const model = section(dialog, "Änderungen am Modell");
    const added = model.querySelector<HTMLElement>('[data-changes="added"]');
    expect(added?.textContent).toBe("Neu · 1crm");
    const changed = model.querySelector<HTMLElement>('[data-changes="changed"]');
    expect(changed?.textContent).toBe(
      "Geändert · 1vertriebName: Vertrieb →wird zu Vertrieb und Service",
    );
    expect(within(changed as HTMLElement).getByText("vertrieb").className).toMatch(/font-mono/);
    expect(model.querySelector('[data-changes="removed"]')).toBeNull();

    // The new system nobody uses yet: one new info, nothing fixed.
    const diagnostics = section(dialog, "Diagnosen · 1 neu · 0 behoben");
    const rows = within(diagnostics).getAllByRole("row").slice(1);
    expect(rows.map((row) => row.dataset.code)).toEqual(["C4V-SYS-002"]);
    expect(rows[0]?.dataset.state).toBe("introduced");
    expect(
      within(rows[0] as HTMLElement)
        .getByText("neu")
        .getAttribute("data-tone"),
    ).toBe("neutral");

    expect(
      within(dialog).getByRole("textbox", { name: "Beschreibung der Änderung (optional)" }),
    ).toBeTruthy();
    expect(
      (within(dialog).getByRole("button", { name: "Speichern" }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  test("relationship additions and removals name their endpoints in the Expert field line", async () => {
    const before = `system erp "ERP" {
  owner vertrieb
  container app "App"
  container db "DB"
  container reports "Reports"
  app -> reports "Auswertung" { technology "JDBC" }
}
`;
    const files = new Map(FILES);
    files.set(SYSTEMS, before);
    await openEditor({ files });
    edit(
      SYSTEMS,
      before.replace(
        'app -> reports "Auswertung" { technology "JDBC" }',
        'app -> db "Aufträge" { technology "REST" }',
      ),
    );
    const dialog = await openDialog();
    await inDialog(dialog, "Keine neuen Fehler");
    const changed = section(dialog, "Änderungen am Modell").querySelector(
      '[data-changes="changed"]',
    );
    expect(changed?.textContent).toContain(
      "Beziehungen: erp.app → erp.db (Aufträge, REST) hinzugefügt, " +
        "erp.app → erp.reports (Auswertung, JDBC) entfernt",
    );
    expect(changed?.textContent).not.toContain("{");
  });

  test("a save that changes only a value scale lists it under “Werteskalen”", async () => {
    const scales = "catalog/scales.c4v";
    const before =
      'propertyScale criticality "niedrig", "hoch"\npropertyScale lifecycle "plan", "active"\n';
    const files = new Map(
      [...FILES, [scales, before] as const].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    );
    await openEditor({ files });
    edit(scales, 'propertyScale criticality "niedrig", "mittel", "hoch"\n');
    const dialog = await openDialog();
    await inDialog(dialog, "Keine neuen Fehler");

    // No element changed, yet the model did: no "Keine Elemente geändert.", one more group.
    const model = section(dialog, "Änderungen am Modell");
    expect(model.textContent).not.toContain("Keine Elemente geändert.");
    expect(model.querySelector('[data-changes="changed"]')).toBeNull();
    const group = model.querySelector<HTMLElement>('[data-changes="propertyScales"]');
    expect(group?.textContent).toBe(
      "Werteskalen · 2" +
        "criticalityWerte, niedrigster zuerst: niedrig, hoch →wird zu niedrig, mittel, hoch" +
        "lifecycleWerte, niedrigster zuerst: plan, active entfernt",
    );
    expect(within(group as HTMLElement).getByText("criticality").className).toMatch(/font-mono/);
  });

  test("Key-User mode lists the field lines too, by name; English translates them", async () => {
    // An Expert who switched to Key-User mode (the field lines in every audience mode).
    localStorage.setItem("c4v.audience.u-dirk", "keyuser");
    const uses = 'actor kunde "Kunde" {\n  uses erp, crm\n}\n';
    const { unmount } = await openEditor();
    edit(SYSTEMS, CRM);
    edit("catalog/actors.c4v", uses);
    const dialog = await openDialog();
    await inDialog(dialog, "Keine neuen Fehler");
    const model = section(dialog, "Änderungen am Modell");
    const changed = model.querySelector<HTMLElement>('[data-changes="changed"]');
    expect(changed?.textContent).toBe("Geändert · 1KundeNutzt: CRM hinzugefügt");
    expect(changed?.querySelector(".font-mono")).toBeNull();
    unmount();

    await openEditor({ locale: "en" });
    edit(SYSTEMS, CRM);
    edit("catalog/actors.c4v", uses);
    await workingCopySettled();
    fireEvent.keyDown(screen.getByRole("textbox", { name: /^Source / }), {
      key: "s",
      ctrlKey: true,
    });
    const english = await dialogShown("Save changes");
    await inDialog(english, "No new errors");
    const line = within(english)
      .getByRole("region", { name: "Changes to the model" })
      .querySelector<HTMLElement>('[data-changes="changed"]');
    expect(line?.textContent).toBe("Changed · 1KundeUses: CRM added");
  });

  test("a fixed finding is listed as behoben", async () => {
    await openEditor();
    edit(SYSTEMS, CRM);
    // First save the unused system, then use it: its C4V-SYS-002 is fixed.
    const dialog = await openDialog();
    await inDialog(dialog, "Keine neuen Fehler");
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await dialogClosed();

    edit("catalog/actors.c4v", 'actor kunde "Kunde" {\n  uses erp, crm\n}\n');
    const next = await openDialog();
    await inDialog(next, "Keine neuen Fehler");
    const diagnostics = section(next, "Diagnosen · 0 neu · 1 behoben");
    const row = within(diagnostics).getAllByRole("row")[1] as HTMLElement;
    expect(row.dataset.state).toBe("resolved");
    expect(row.className).toMatch(/text-text-3/);
    expect(within(row).getByText("behoben").getAttribute("data-tone")).toBe("ok");
  });

  test("the gate refuses a new error: the note names it, “Speichern” is disabled", async () => {
    await openEditor();
    // The actor's `uses erp` no longer resolves (C4V-REF-001, an error).
    edit(SYSTEMS, "// gone\n");
    const dialog = await openDialog();

    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toMatch(/^Ein neuer Fehler verhindert das Speichern: /);
    expect(alert.textContent).toContain("erp");
    expect(within(dialog).queryByText("Keine neuen Fehler")).toBeNull();
    expect(
      (within(dialog).getByRole("button", { name: "Speichern" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    // The gate covers proposals too (ADR-0021): no way around it.
    expect(
      (within(dialog).getByRole("button", { name: "Als Vorschlag speichern" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    const model = section(dialog, "Änderungen am Modell");
    expect(model.querySelector('[data-changes="removed"]')?.textContent).toBe("Entfernt · 1erp");
    const rows = within(section(dialog, /^Diagnosen · 1 neu/))
      .getAllByRole("row")
      .slice(1);
    expect(rows.map((row) => [row.dataset.code, row.dataset.state])).toContainEqual([
      "C4V-REF-001",
      "introduced",
    ]);
  });
});

describe("saving", () => {
  test("commitChanges with origin editor; the page moves to the new commit and refetches", async () => {
    const { fetchMock, server } = await openEditor();
    edit(SYSTEMS, CRM);
    const dialog = await openDialog();
    await inDialog(dialog, "Keine neuen Fehler");
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: "Beschreibung der Änderung (optional)" }),
      { target: { value: " CRM dokumentiert " } },
    );
    const before = apiCalls(fetchMock).length;

    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));

    await dialogClosed();
    expect(server.commits).toEqual([
      {
        expectedParent: COMMIT,
        changes: { upsert: [{ path: SYSTEMS, content: CRM }], delete: [] },
        origin: "editor",
        message: "CRM dokumentiert",
      },
    ]);
    expect(subtitle()).toBe("Arbeitskopie von main, geladen auf Stand 9b31e07");
    expect(saveButton().disabled).toBe(true);
    expect(screen.getByText("Gespeichert: main steht jetzt auf 9b31e07.")).toBeTruthy();
    // The ref's queries (the editor's workspace among them) and the ref list are refetched.
    await waitFor(() => {
      const after = apiCalls(fetchMock).slice(before);
      expect(after).toContain("GET /api/v1/refs/main/workspace");
      expect(after).toContain("GET /api/v1/refs");
    });
    // The working copy is the saved state: nothing unsaved, the text kept.
    expect(editorProps().files.get(SYSTEMS)).toBe(CRM);
    expect(subtitle()).toBe("Arbeitskopie von main, geladen auf Stand 9b31e07");
  });

  test("ref_changed: the text, the work stays, the ref is refetched, “Speichern” stays off", async () => {
    const { fetchMock } = await openEditor({
      commit: () =>
        json(409, {
          code: "ref_changed",
          message: "main moved",
          details: { expected: COMMIT, actual: NEXT },
        }),
    });
    edit(SYSTEMS, CRM);
    const dialog = await openDialog();
    await inDialog(dialog, "Keine neuen Fehler");
    const before = apiCalls(fetchMock).length;

    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));

    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "main wurde inzwischen geändert. Ihre Änderungen bleiben erhalten; gespeichert werden kann erst auf dem neuen Stand.",
    );
    expect(
      (within(dialog).getByRole("button", { name: "Speichern" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await waitFor(() =>
      expect(apiCalls(fetchMock).slice(before)).toContain("GET /api/v1/refs/main/workspace"),
    );
    expect(editorProps().files.get(SYSTEMS)).toBe(CRM);
  });

  test("compile_errors, forbidden, invalid_changes and 413 get their texts", async () => {
    const answers: [Response, string][] = [
      [
        json(422, { code: "compile_errors", message: "x", details: { introduced: [] } }),
        "Der Server lehnt das Speichern ab: Die Änderungen bringen neue Fehler. Beheben Sie sie und speichern Sie erneut.",
      ],
      [apiErrorResponse(403, "forbidden"), "Sie dürfen in main nicht speichern."],
      [
        json(422, {
          code: "invalid_changes",
          message: "x",
          details: { reason: "missing-delete", path: SYSTEMS },
        }),
        `${SYSTEMS} gibt es in main nicht mehr.`,
      ],
      [
        json(413, {
          code: "payload_too_large",
          message: "x",
          details: { limit: "maxBytes", maxBytes: 20 * 1024 * 1024, maxFiles: 2000 },
        }),
        "Die Änderungen sind zu groß (höchstens 20 MB).",
      ],
    ];
    let answer = 0;
    const { user } = await openEditor({
      commit: () => (answers[answer] as [Response, string])[0],
    });
    edit(SYSTEMS, CRM);
    for (const [index, [, text]] of answers.entries()) {
      answer = index;
      const dialog = await openDialog();
      await inDialog(dialog, "Keine neuen Fehler");
      fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
      await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toBe(text));
      await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
      await dialogClosed();
    }
    // A refused save keeps the work.
    expect(editorProps().files.get(SYSTEMS)).toBe(CRM);
  });

  test.each([
    [
      "Speichern",
      "Ob die Änderungen in main angekommen sind, ist nicht bekannt: Die Verbindung zum Server ist abgebrochen. Hier bleiben sie erhalten. Sehen Sie in main nach, bevor Sie noch einmal speichern.",
    ],
    [
      "Als Vorschlag speichern",
      "Ob der Vorschlag angelegt wurde, ist nicht bekannt: Die Verbindung zum Server ist abgebrochen. Sehen Sie in der Prüfung nach, ob er dort steht, bevor Sie es noch einmal versuchen.",
    ],
  ])(
    "nobody knows whether „%s“ came in: it says so and keeps the work (#961)",
    async (name, text) => {
      const timeOut = () => new Response("<h1>504</h1>", { status: 504 });
      const { server } = await openEditor({ commit: timeOut, propose: timeOut });
      edit(SYSTEMS, CRM);
      const dialog = await openDialog();
      await inDialog(dialog, "Keine neuen Fehler");
      fireEvent.click(within(dialog).getByRole("button", { name }));
      const note = await within(dialog).findByRole("alert");
      expect(note.textContent).toBe(text);
      // Not at the end of the scrolled list, where nobody sees it.
      expect(dialog.querySelector(".overflow-y-auto")?.contains(note)).toBe(false);
      expect(editorProps().files.get(SYSTEMS)).toBe(CRM);
      expect([...server.commits, ...server.proposals]).toHaveLength(1);
    },
  );

  test("a save whose answer got lost is no change of somebody else (#961)", async () => {
    const { server } = await openEditor({
      commit: () => new Response("<h1>504</h1>", { status: 504 }),
      outcome: () =>
        json(200, { state: "ended", status: 201, body: { ref: "main", commit: NEXT, files: [] } }),
    });
    edit(SYSTEMS, CRM);
    const dialog = await openDialog();
    await inDialog(dialog, "Keine neuen Fehler");
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await dialogClosed();
    expect(server.commits).toHaveLength(1);
  });

  test("compile_errors lists the server's introduced errors in DIAGNOSEN with their texts", async () => {
    // Errors the browser's check did not see (the server compiled another tree): a system whose
    // owner nobody declares, with the shared diagnostic text the table renders.
    const broken = new Map(FILES);
    broken.set(SYSTEMS, 'system erp "ERP" {\n  owner einkauf\n}\n');
    const introduced = (await compile(broken)).diagnostics.filter(
      (diagnostic) => diagnostic.severity === "error",
    );
    expect(introduced.length).toBeGreaterThan(0);
    const { user } = await openEditor({
      commit: () => json(422, { code: "compile_errors", message: "x", details: { introduced } }),
    });
    edit(SYSTEMS, CRM);
    const dialog = await openDialog();
    await inDialog(dialog, "Keine neuen Fehler");
    const before = within(section(dialog, "Diagnosen · 1 neu · 0 behoben"))
      .getAllByRole("row")
      .slice(1)
      .map((row) => [row.dataset.code, row.dataset.state]);
    expect(before).toHaveLength(1);

    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));

    await waitFor(() =>
      expect(within(dialog).getByRole("alert").textContent).toBe(
        "Der Server lehnt das Speichern ab: Die Änderungen bringen neue Fehler. Beheben Sie sie und speichern Sie erneut.",
      ),
    );
    // The server's errors come first; the browser's earlier new finding (no error: its check
    // passed) stays beside them. Expert mode shows the code.
    const diagnostics = section(dialog, `Diagnosen · ${introduced.length + 1} neu · 0 behoben`);
    const all = within(diagnostics).getAllByRole("row").slice(1);
    expect(all.map((row) => [row.dataset.code, row.dataset.state])).toEqual([
      ...introduced.map((diagnostic) => [diagnostic.code, "introduced"]),
      ...before,
    ]);
    const rows = all.slice(0, introduced.length);
    const labels = diagnosticLabels(undefined, "expert");
    for (const [index, row] of rows.entries()) {
      const diagnostic = introduced[index] as Diagnostic;
      expect(within(row).getByText("Fehler")).toBeTruthy();
      expect(within(row).getByText(diagnosticMessage("de", diagnostic, labels))).toBeTruthy();
    }
    // Saving again waits for the edit that fixes them.
    expect(
      (within(dialog).getByRole("button", { name: "Speichern" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await dialogClosed();
    expect(editorProps().files.get(SYSTEMS)).toBe(CRM);
  });
});

describe("change proposals", () => {
  function proposeButton(dialog: HTMLElement): HTMLButtonElement {
    return within(dialog).getByRole("button", {
      name: "Als Vorschlag speichern",
    }) as HTMLButtonElement;
  }

  test("“Als Vorschlag speichern” calls createProposal (origin editor) and opens the review page", async () => {
    const { fetchMock, router, server } = await openEditor();
    edit(SYSTEMS, CRM);
    const dialog = await openDialog();
    await inDialog(dialog, "Keine neuen Fehler");
    // The footer of the Editor design: Abbrechen, Als Vorschlag speichern, Speichern.
    const footer = within(dialog)
      .getAllByRole("button")
      .slice(-3)
      .map((button) => button.textContent);
    expect(footer).toEqual(["Abbrechen", "Als Vorschlag speichern", "Speichern"]);
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: "Beschreibung der Änderung (optional)" }),
      { target: { value: " CRM dokumentiert " } },
    );
    const before = apiCalls(fetchMock).length;

    fireEvent.click(proposeButton(dialog));

    await waitFor(() => expect(currentPath(router)).toBe("/r/main/review/proposals/13"));
    expect(server.proposals).toEqual([
      {
        title: "CRM dokumentiert",
        target: "main",
        baseCommit: COMMIT,
        changes: { upsert: [{ path: SYSTEMS, content: CRM }], delete: [] },
        origin: "editor",
        message: "CRM dokumentiert",
      },
    ]);
    // Nothing was committed on main; the ref list (the new branch) is refetched.
    expect(server.commits).toEqual([]);
    expect(server.head).toBe(COMMIT);
    await waitFor(() => expect(apiCalls(fetchMock).slice(before)).toContain("GET /api/v1/refs"));
  });

  test("without a message the title names the file; a refusal keeps the work", async () => {
    const { router, server } = await openEditor({
      propose: () =>
        json(422, { code: "compile_errors", message: "x", details: { introduced: [] } }),
    });
    edit(SYSTEMS, CRM);
    const dialog = await openDialog();
    await inDialog(dialog, "Keine neuen Fehler");

    fireEvent.click(proposeButton(dialog));

    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "Der Server lehnt das Speichern ab: Die Änderungen bringen neue Fehler. Beheben Sie sie und speichern Sie erneut.",
    );
    expect(server.proposals.map((body) => [body.title, body.message])).toEqual([
      [`Änderung an ${SYSTEMS}`, undefined],
    ]);
    expect(proposeButton(dialog).disabled).toBe(true);
    expect(currentPath(router)).toBe("/r/main/editor");
    expect(editorProps().files.get(SYSTEMS)).toBe(CRM);
  });

  test("on a proposal ref “Speichern” calls commitToProposal on the loaded head", async () => {
    const { fetchMock, server } = await openEditor({ url: "/r/proposal%2F12/editor" });
    edit(SYSTEMS, CRM);
    const dialog = await openDialog();
    expect(
      within(dialog).getByText(
        "Alle geänderten Dateien werden als ein Commit auf Vorschlag #12 gespeichert.",
      ),
    ).toBeTruthy();
    await inDialog(dialog, "Keine neuen Fehler");
    // Already a proposal: no second one from here.
    expect(within(dialog).queryByRole("button", { name: "Als Vorschlag speichern" })).toBeNull();
    const before = apiCalls(fetchMock).length;

    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));

    await dialogClosed();
    expect(server.proposalCommits).toEqual([
      {
        number: "12",
        body: {
          expectedHead: COMMIT,
          changes: { upsert: [{ path: SYSTEMS, content: CRM }], delete: [] },
          origin: "editor",
        },
      },
    ]);
    expect(server.commits).toEqual([]);
    expect(screen.getByText("Gespeichert: proposal/12 steht jetzt auf 9b31e07.")).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
    await waitFor(() => {
      const after = apiCalls(fetchMock).slice(before);
      expect(after).toContain("GET /api/v1/refs/proposal%2F12/workspace");
      expect(after).toContain("GET /api/v1/refs");
    });
  });

  test("on a proposal ref: proposal_changed and a closed proposal get their texts", async () => {
    const answers: [Response, string][] = [
      [
        json(409, {
          code: "proposal_changed",
          message: "x",
          details: { expected: COMMIT, actual: NEXT },
        }),
        "proposal/12 wurde inzwischen geändert. Ihre Änderungen bleiben erhalten; gespeichert werden kann erst auf dem neuen Stand.",
      ],
      [
        apiErrorResponse(409, "proposal_not_open"),
        "proposal/12 ist abgeschlossen und nimmt keine Änderungen mehr an. Ihre Änderungen bleiben erhalten.",
      ],
    ];
    let answer = 0;
    const { user } = await openEditor({
      url: "/r/proposal%2F12/editor",
      appendToProposal: () => (answers[answer] as [Response, string])[0],
    });
    edit(SYSTEMS, CRM);
    for (const [index, [, text]] of answers.entries()) {
      answer = index;
      const dialog = await openDialog();
      await inDialog(dialog, "Keine neuen Fehler");
      fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
      await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toBe(text));
      await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
      await dialogClosed();
    }
    expect(editorProps().files.get(SYSTEMS)).toBe(CRM);
  });

  test("on a proposal whose head commit is gone (404 proposal_head_missing): the restore note in de and en, no reload", async () => {
    // The same text as the review page, the forms and the upload.
    const texts = {
      de: "Der Stand dieses Vorschlags fehlt im Repository (unvollständige Wiederherstellung). Ein Admin muss das Backup einspielen.",
      en: "This proposal's state is missing from the repository (incomplete restore). An admin must restore the backup.",
    };
    for (const locale of ["de", "en"] as const) {
      const { fetchMock, i18n, unmount } = await openEditor({
        url: "/r/proposal%2F12/editor",
        locale,
        appendToProposal: () => apiErrorResponse(404, "proposal_head_missing"),
      });
      edit(SYSTEMS, CRM);
      await workingCopySettled();
      fireEvent.keyDown(screen.getByRole("textbox", { name: /^(?:Quelltext|Source) / }), {
        key: "s",
        ctrlKey: true,
      });
      const dialog = await dialogShown(i18n.t("editor.save.title"));
      await inDialog(dialog, i18n.t("editor.save.gate.ok"));
      const before = apiCalls(fetchMock).length;
      fireEvent.click(within(dialog).getByRole("button", { name: i18n.t("editor.save.submit") }));
      await waitFor(() =>
        expect(within(dialog).getByRole("alert").textContent).toBe(texts[locale]),
      );
      // Reloading cannot bring the head back: nothing is fetched again, the work stays unsaved.
      expect(apiCalls(fetchMock).slice(before)).toEqual(["POST /api/v1/proposals/12/commits"]);
      expect(editorProps().files.get(SYSTEMS)).toBe(CRM);
      unmount();
    }
  });

  // An inherited error (the actor uses a system that does not exist) on an element F2 renames:
  // the dialog maps it through the renamed keys, and so must the server's gate (ADR-0021).
  const ACTORS = "catalog/actors.c4v";
  const INHERITED = new Map([...FILES, [ACTORS, 'actor kunde "Kunde" {\n  uses mes\n}\n']]);
  const KUNDIN = 'actor kundin "Kunde" {\n  uses mes\n}\n';

  async function renameOverInheritedError(url: string) {
    const opened = await openEditor({ url, files: INHERITED });
    act(() => {
      editorProps().onRenamed({ "element:kunde": "element:kundin" });
      editorProps().onChange(ACTORS, KUNDIN);
    });
    const dialog = await openDialog();
    await inDialog(dialog, "Keine neuen Fehler");
    return { ...opened, dialog };
  }

  test("after a rename over an inherited error, createProposal carries the renamed keys", async () => {
    const { dialog, router, server } = await renameOverInheritedError("/r/main/editor");

    fireEvent.click(proposeButton(dialog));

    await waitFor(() => expect(currentPath(router)).toBe("/r/main/review/proposals/13"));
    expect(server.proposals).toEqual([
      {
        title: `Änderung an ${ACTORS}`,
        target: "main",
        baseCommit: COMMIT,
        changes: { upsert: [{ path: ACTORS, content: KUNDIN }], delete: [] },
        origin: "editor",
        renamedKeys: { "element:kunde": "element:kundin" },
      },
    ]);
  });

  test("after a rename over an inherited error, commitToProposal carries the renamed keys", async () => {
    const { dialog, server } = await renameOverInheritedError("/r/proposal%2F12/editor");

    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));

    await dialogClosed();
    expect(server.proposalCommits).toEqual([
      {
        number: "12",
        body: {
          expectedHead: COMMIT,
          changes: { upsert: [{ path: ACTORS, content: KUNDIN }], delete: [] },
          origin: "editor",
          renamedKeys: { "element:kunde": "element:kundin" },
        },
      },
    ]);
  });
});

// --- no hard-coded strings ---------------------------------------------------------------------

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
    resources: {
      de: {
        ...de,
        ui: mark(de.ui) as LocaleResources["ui"],
      },
    },
    lng: "de",
    ns: ["ui", "diagnostics", "enums", "glossary"],
    defaultNS: "ui",
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return i18n;
}

/** Refs, commits, paths, DSL paths and field names that the dialog shows as they are. */
const DATA =
  /^(?:main|4f2c9a1|[\w./-]+\.(?:c4v|bpmn|json)|crm|vertrieb|Vertrieb(?: und Service)?|C4V-[A-Z]+-\d+)$/;

function unmarkedTexts(root: HTMLElement): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    // A finding's message is rendered by @c4visual/diagnostic-text, outside i18next.
    if (node.parentElement?.matches("tr[data-code] > td > div") === true) continue;
    const text = node.textContent?.trim() ?? "";
    // A marked text that `<Trans>` split around an element keeps a bracket in each part.
    const marked = text.includes("⟦") || text.includes("⟧");
    if (/\p{L}/u.test(text) && !marked && !DATA.test(text) && !CODE_NAMES.has(text))
      found.push(text);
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
    const { user } = await openEditor();
    await user.click(screen.getByRole("button", { name: "DE / EN – Sprache wechseln: English" }));
    edit(SYSTEMS, CRM);
    expect(screen.getByText("Ctrl S")).toBeTruthy();
    await workingCopySettled();
    fireEvent.keyDown(document.body, { key: "s", ctrlKey: true });
    const dialog = await dialogShown("Save changes");
    expect(await inDialog(dialog, "No new errors")).toBeTruthy();
    expect(section(dialog, "Diagnostics · 1 new · 0 fixed")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Save as proposal" })).toBeTruthy();
  });

  test("no hard-coded strings in the dialog", async () => {
    surface.props = undefined;
    await renderApp({
      i18n: markedI18n(),
      url: "/r/main/editor",
      session: session({ role: "expert" }),
      workspace: { result: BASE, files: FILES, commit: COMMIT },
    });
    // The surface's name is marked too: it is waited for by its props.
    await shown(() => surface.props);
    edit(SYSTEMS, CRM);
    edit(VERTRIEB, RENAMED);
    await workingCopySettled();
    fireEvent.keyDown(document.body, { key: "s", ctrlKey: true });
    const dialog = await shown(() => screen.queryByRole("dialog"));
    await inDialog(dialog, "⟦Keine neuen Fehler⟧");

    expect(unmarkedTexts(dialog)).toEqual([]);
  });
});
