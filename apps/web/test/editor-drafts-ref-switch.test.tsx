// The editor's draft autosave across a ref switch: `useDraftAutosave` holds one pending write
// (half a second after an edit). Switching from main with a pending write to another ref, through
// the leave dialog ("Verlassen"), must not lose main's latest work: each ref keeps its own latest
// draft. Monaco's surface stubbed and the drafts in memory, as in editor-drafts-page.test.tsx.
import { compile } from "@c4visual/engine";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useRef } from "react";
import { describe, expect, test, vi } from "vitest";
import type { CodeEditorProps } from "../src/features/editor/monaco/code-editor";
import { guardDrafts, memoryDraftAdapter, type StoredDraft } from "../src/lib/drafts";
import { currentPath, json, renderApp, session } from "./helpers";

const surface = vi.hoisted(() => ({ props: undefined as CodeEditorProps | undefined }));

vi.mock("../src/features/editor/monaco/code-editor", () => ({
  CodeEditor: function StubEditor(props: CodeEditorProps) {
    surface.props = props;
    const first = useRef(props);
    useEffect(() => first.current.onReady({ locale: first.current.locale }), []);
    return <textarea aria-label={props.ariaLabel} readOnly={props.readOnly} />;
  },
}));

const COMMIT = `4f2c9a1${"0".repeat(33)}`;
const SYSTEMS = "catalog/systems.c4v";
const SCENARIO = "scenario/erp-2027";
const USER = "u-dirk";

const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/actors.c4v", 'actor kunde "Kunde" {\n  uses erp\n}\n'],
  ["catalog/organization.c4v", 'company muster "Muster" {\n}\n'],
  [SYSTEMS, 'system erp "ERP" {\n  owner vertrieb\n}\n'],
  ["departments/vertrieb/vertrieb.c4v", 'department vertrieb "Vertrieb" {\n}\n'],
]);

const BASE = await compile(FILES);

const CRM = 'system erp "ERP" {\n  owner vertrieb\n}\n\nsystem crm "CRM" {\n  owner vertrieb\n}\n';
const MES = 'system erp "ERP" {\n  owner vertrieb\n}\n\nsystem mes "MES" {\n  owner vertrieb\n}\n';

const REF_ROUTE = /^\/api\/v1\/refs\/([^/?]+)\/(workspace|model|diagnostics)(?:\?.*)?$/;

/** Every ref (main, the scenario) answers with the same commit and files. */
function refAnswer(url: string): Response | undefined {
  const match = REF_ROUTE.exec(url);
  if (match === null) return undefined;
  if (match[2] === "workspace") {
    return json(200, {
      commit: COMMIT,
      files: [...FILES].map(([path, content]) => ({ path, content })),
    });
  }
  if (match[2] === "diagnostics") {
    return json(200, { commit: COMMIT, diagnostics: BASE.diagnostics });
  }
  return json(200, {
    commit: COMMIT,
    model: BASE.model,
    stepSequences: BASE.stepSequences,
    bpmnCoverage: BASE.bpmnCoverage,
  });
}

function editorProps(): CodeEditorProps {
  if (surface.props === undefined) throw new Error("the editor surface did not render");
  return surface.props;
}

async function openEditor(stored: readonly StoredDraft[] = []) {
  surface.props = undefined;
  const adapter = memoryDraftAdapter();
  for (const draft of stored) await adapter.replace(draft.user, draft.ref, draft);
  const app = await renderApp({
    url: "/r/main/editor",
    session: session({ role: "expert" }),
    workspace: { result: BASE, files: FILES, commit: COMMIT },
    drafts: guardDrafts(() => adapter),
    routes: (request) => (request.method === "GET" ? refAnswer(request.url) : undefined),
  });
  await screen.findByRole("textbox", { name: /^(?:Quelltext|Source) / });
  return { ...app, adapter };
}

function edit(path: string, text: string) {
  act(() => editorProps().onChange(path, text));
}

/** Waits for longer than the autosave's delay (500 ms), so any pending write has gone. */
async function pastWriteDelay() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 900)));
}

/** The editor at `ref`, through the leave dialog ("Verlassen"), with its files loaded. */
async function switchRef(app: Awaited<ReturnType<typeof openEditor>>, ref: string) {
  act(() => void app.router.navigate({ to: "/r/$ref/editor", params: { ref } }));
  const dialog = await screen.findByRole("dialog", { name: "Editor verlassen?" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Verlassen" }));
  await waitFor(() => expect(currentPath(app.router)).toBe(`/r/${encodeURIComponent(ref)}/editor`));
}

function scenarioDraft(): StoredDraft {
  return {
    user: USER,
    ref: SCENARIO,
    base: COMMIT,
    savedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
    changes: { upsert: [[SYSTEMS, MES]], delete: [], moves: [], renamedKeys: [] },
  };
}

function changesOf(drafts: readonly StoredDraft[]): unknown {
  return drafts.map((draft) => draft.changes);
}

describe("switching the ref while a draft write is pending", () => {
  test("control: with main's write already done before the switch, main keeps its draft", async () => {
    const app = await openEditor();
    edit(SYSTEMS, CRM);
    await pastWriteDelay();

    await switchRef(app, SCENARIO);
    await waitFor(() => expect(editorProps().files.get(SYSTEMS)).toBe(FILES.get(SYSTEMS)));
    await pastWriteDelay();

    expect(changesOf(await app.adapter.list(USER, "main"))).toEqual([
      { upsert: [[SYSTEMS, CRM]], delete: [], moves: [], renamedKeys: [] },
    ]);
  });

  test("from a dirty main to a clean scenario: main keeps its latest draft", async () => {
    const app = await openEditor();
    edit(SYSTEMS, CRM);
    // The write of main's draft is pending (half a second); nothing is stored yet.
    expect(await app.adapter.list(USER, "main")).toEqual([]);

    await switchRef(app, SCENARIO);
    await waitFor(() => expect(editorProps().files.get(SYSTEMS)).toBe(FILES.get(SYSTEMS)));
    await pastWriteDelay();

    expect(changesOf(await app.adapter.list(USER, "main"))).toEqual([
      { upsert: [[SYSTEMS, CRM]], delete: [], moves: [], renamedKeys: [] },
    ]);
    expect(await app.adapter.list(USER, SCENARIO)).toEqual([]);
  });

  test("from a dirty main to a scenario with its own draft: each ref keeps its latest", async () => {
    const app = await openEditor([scenarioDraft()]);
    edit(SYSTEMS, CRM);
    expect(await app.adapter.list(USER, "main")).toEqual([]);

    await switchRef(app, SCENARIO);
    await waitFor(() => expect(editorProps().files.get(SYSTEMS)).toBe(MES));
    await pastWriteDelay();

    expect(changesOf(await app.adapter.list(USER, "main"))).toEqual([
      { upsert: [[SYSTEMS, CRM]], delete: [], moves: [], renamedKeys: [] },
    ]);
    expect(changesOf(await app.adapter.list(USER, SCENARIO))).toEqual([
      { upsert: [[SYSTEMS, MES]], delete: [], moves: [], renamedKeys: [] },
    ]);
  });
});

describe("switching the ref with the save dialog open", () => {
  test("the dialog of the ref left closes; the next ref's save starts from its own work", async () => {
    const app = await openEditor();
    edit(SYSTEMS, CRM);
    const save = await waitFor(() => {
      const button = screen.getByRole("button", { name: "Speichern" });
      expect(button.hasAttribute("disabled")).toBe(false);
      return button;
    });
    fireEvent.click(save);
    await screen.findByRole("dialog", { name: "Änderungen speichern" });

    await switchRef(app, SCENARIO);
    await waitFor(() => expect(editorProps().files.get(SYSTEMS)).toBe(FILES.get(SYSTEMS)));
    expect(screen.queryByRole("dialog", { name: "Änderungen speichern" })).toBeNull();
  });
});
