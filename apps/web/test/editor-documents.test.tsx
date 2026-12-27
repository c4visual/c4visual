// The texts of documents (`.md`, ADR-0049) on the editor page, with Monaco's surface stubbed: a text
// loads when its file opens, is edited and saved as plain text, and moves only once it is loaded.
// What the working copy does with them is in editor-documents-rules.test.ts.
import { type CompileResult, compile } from "@c4visual/engine";
import { documentFileOf } from "@c4visual/model";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useRef } from "react";
import { describe, expect, test, vi } from "vitest";
import type { CodeEditorProps } from "../src/features/editor/monaco/code-editor";
import { discardConfirmed } from "./discard";
import { editorSettled, warmUpEditor } from "./editor-warm-up";
import { apiErrorResponse, json, renderApp, session } from "./helpers";
import { queriesSettled, shown } from "./settle";
import { workingCopySettled } from "./working-copy-probe";

const surface = vi.hoisted(() => ({
  props: undefined as CodeEditorProps | undefined,
  mounts: 0,
}));

vi.mock("../src/features/editor/monaco/code-editor", () => ({
  CodeEditor: function StubEditor(props: CodeEditorProps) {
    surface.props = props;
    const first = useRef(props);
    useEffect(() => {
      surface.mounts += 1;
      first.current.onReady({ locale: first.current.locale });
    }, []);
    return <textarea aria-label={props.ariaLabel} readOnly={props.readOnly} />;
  },
}));

vi.mock("../src/features/working-copy/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/features/working-copy/client")>();
  const { trackWorkingCopy } = await import("./working-copy-probe");
  return {
    ...actual,
    createWorkingCopyClient: (...args: Parameters<typeof actual.createWorkingCopyClient>) =>
      trackWorkingCopy(actual.createWorkingCopyClient(...args)),
  };
});

const COMMIT = `4f2c9a1${"0".repeat(33)}`;
const NEXT = `9b31e07${"0".repeat(33)}`;
const SYSTEMS = "catalog/systems.c4v";
const EDI = "catalog/edi.md";
const LATIN = "catalog/latin1.md";
const TEXT = "# EDI\n\nNeustart im Fehlerfall.  \n\tEnde\n";

const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [
    SYSTEMS,
    'system erp "ERP" {\n}\ndocument edi "EDI" {\n  kind system_guide\n  file "edi.md"\n  describes erp\n}\n',
  ],
]);
const TEXTS: ReadonlyMap<string, string | null> = new Map([
  [EDI, TEXT],
  [LATIN, null],
]);
const RESULT: CompileResult = await compile(FILES, [
  documentFileOf(EDI, TEXT),
  { path: LATIN, id: null, unreadable: "encoding" },
]);
const WORKSPACE = { result: RESULT, files: FILES, documents: TEXTS, commit: COMMIT };

await warmUpEditor(WORKSPACE);

function editorProps(): CodeEditorProps {
  if (surface.props === undefined) throw new Error("the editor surface did not render");
  return surface.props;
}

async function openEditor(file: string, options: Parameters<typeof renderApp>[0] = {}) {
  surface.props = undefined;
  surface.mounts = 0;
  const app = await renderApp({
    workspace: WORKSPACE,
    url: `/r/main/editor?file=${encodeURIComponent(file)}`,
    ...options,
    session: session({ role: "expert" }),
  });
  await editorSettled();
  return app;
}

function row(path: string): HTMLElement {
  // By its attribute: an open dialog hides the tree from the accessibility tree.
  const element = document.querySelector<HTMLElement>(`[role="treeitem"][data-path="${path}"]`);
  if (element === null) throw new Error(`no tree row ${path}`);
  return element;
}

function rename(path: string, to: string): HTMLElement {
  act(() => row(path).focus());
  fireEvent.keyDown(row(path), { key: "F2" });
  const dialog = screen.getByRole("dialog", { name: "Umbenennen oder verschieben" });
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Pfad" }), {
    target: { value: to },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Umbenennen" }));
  return dialog;
}

/** The server's answer to a save of `EDI`. */
const SAVED = () =>
  json(201, { ref: "main", commit: NEXT, files: [{ path: EDI, change: "modified" }] });

const FILE_ROUTE = new RegExp(`/files/${encodeURIComponent(EDI)}$`);

describe("opening", () => {
  test("the tree lists documents; a text loads when it opens, and Monaco stays mounted", async () => {
    let answer: (response: Response) => void = () => {};
    const held = new Promise<Response>((resolve) => {
      answer = resolve;
    });
    const { user } = await openEditor(SYSTEMS, {
      routes: ({ url }) => (FILE_ROUTE.test(url) ? held : undefined),
    });
    expect(editorProps().files.has(EDI)).toBe(false);
    await user.click(row(EDI));
    expect(await shown(() => screen.queryByText("Text wird geladen …"))).toBeTruthy();
    // No empty text stands in for the one still loading.
    expect(editorProps().path).toBeUndefined();
    expect(editorProps().files.has(EDI)).toBe(false);
    // The covered editor takes no key, and the status line says nothing about another file.
    const covered = document.querySelector("textarea")?.closest("[inert]");
    expect(covered).toBeTruthy();
    expect(document.querySelector("[data-status-position]")?.textContent).toBe("");

    answer(json(200, { commit: COMMIT, path: EDI, content: TEXT }));
    await waitFor(() => expect(editorProps().path).toBe(EDI));
    expect(editorProps().files.get(EDI)).toBe(TEXT);
    expect(screen.queryByText("Text wird geladen …")).toBeNull();
    expect(document.querySelector("[inert]")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Bausteine öffnen" }));
    expect(await shown(() => screen.queryByText("Am Cursor: keine C4V-Datei"))).toBeTruthy();
    expect(surface.mounts).toBe(1);
    expect(screen.queryByText(/\d Dateien? ungespeichert/)).toBeNull();
  });

  test("a text that does not load says so and tries again; nothing is editable meanwhile", async () => {
    let failing = true;
    await openEditor(EDI, {
      routes: ({ url }) =>
        failing && FILE_ROUTE.test(url) ? apiErrorResponse(404, "file_not_found") : undefined,
    });
    const alert = await shown(() => screen.queryByText("Der Text konnte nicht geladen werden."));
    expect(alert.getAttribute("role")).toBe("alert");
    expect(editorProps().path).toBeUndefined();
    failing = false;
    fireEvent.click(screen.getByRole("button", { name: "Erneut versuchen" }));
    await waitFor(() => expect(editorProps().path).toBe(EDI));
  });

  test("a text that is not UTF-8 says why it does not show", async () => {
    await openEditor(LATIN);
    expect(screen.getByText(/nicht als UTF-8 gespeichert/)).toBeTruthy();
    expect(editorProps().path).toBeUndefined();
  });
});

describe("changing", () => {
  test("a save sends the edited text whole, unchanged outside the edited line", async () => {
    const commits: unknown[] = [];
    await openEditor(EDI, {
      routes: ({ method, url, body }) => {
        if (method !== "POST" || !url.endsWith("/commits")) return undefined;
        commits.push(body);
        return SAVED();
      },
    });
    await waitFor(() => expect(editorProps().path).toBe(EDI));
    const edited = TEXT.replace("Neustart", "Sofortiger Neustart");
    act(() => editorProps().onChange(EDI, edited));
    await workingCopySettled();
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    const dialog = await shown(() => screen.queryByRole("dialog"));
    const save = within(dialog).getByRole("button", { name: "Speichern" }) as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(false));
    expect(within(dialog).getByText(EDI)).toBeTruthy();
    fireEvent.click(save);
    await waitFor(() => expect(commits).toHaveLength(1));
    expect(commits[0]).toMatchObject({
      expectedParent: COMMIT,
      changes: { upsert: [{ path: EDI, content: edited }], delete: [] },
    });
    // The text it sent is the loaded one now.
    await waitFor(() => expect(screen.queryByText(/\d Dateien? ungespeichert/)).toBeNull());
    expect(editorProps().files.get(EDI)).toBe(edited);
  });

  test("a discard while the save runs: the loaded text is an unsaved change, as for a .c4v", async () => {
    let answer: (response: Response) => void = () => {};
    const held = new Promise<Response>((resolve) => {
      answer = resolve;
    });
    const { user } = await openEditor(EDI, {
      routes: ({ method, url }) => {
        if (method === "POST" && url.endsWith("/commits")) return held;
        return undefined;
      },
    });
    await waitFor(() => expect(editorProps().path).toBe(EDI));
    act(() => editorProps().onChange(EDI, "neu\n"));
    await user.click(row(SYSTEMS));
    await workingCopySettled();
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    const dialog = await shown(() => screen.queryByRole("dialog"));
    const save = within(dialog).getByRole("button", { name: "Speichern" }) as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    discardConfirmed(await shown(() => screen.queryByRole("button", { name: "Verwerfen" })));
    await act(async () => {
      answer(SAVED());
      await held;
    });
    await workingCopySettled();
    await user.click(row(EDI));
    await waitFor(() => expect(editorProps().path).toBe(EDI));
    expect(editorProps().files.get(EDI)).toBe(TEXT);
    expect(screen.getByText(/1 Datei ungespeichert/)).toBeTruthy();
  });

  test("a move loads the text first; without it nothing moves", async () => {
    let failing = true;
    await openEditor(SYSTEMS, {
      routes: ({ url }) =>
        failing && FILE_ROUTE.test(url) ? apiErrorResponse(500, "internal_error") : undefined,
    });
    const target = "catalog/edi-stoerungen.md";
    const dialog = rename(EDI, target);
    expect(await shown(() => within(dialog).queryByText(/ließen sich nicht laden/))).toBeTruthy();
    expect(row(EDI)).toBeTruthy();
    expect(screen.queryByText(/\d Dateien? ungespeichert/)).toBeNull();

    failing = false;
    fireEvent.click(within(dialog).getByRole("button", { name: "Umbenennen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(row(target)).toBeTruthy();
    expect(editorProps().files.get(target)).toBe(TEXT);
    expect(screen.getByText(/1 Datei ungespeichert/)).toBeTruthy();
  });

  test("a folder moves with all its texts or not at all", async () => {
    const paths = Array.from({ length: 8 }, (_, at) => `catalog/viele/${at}.md`);
    const documents = new Map<string, string | null>([
      ...TEXTS,
      ...paths.map((p) => [p, `${p}\n`] as const),
    ]);
    let failing = true;
    // In the second batch: the first six are there already when it fails.
    const last = `/files/${encodeURIComponent(paths[7] as string)}`;
    await openEditor(SYSTEMS, {
      workspace: { ...WORKSPACE, documents },
      routes: ({ url }) =>
        failing && url.endsWith(last) ? apiErrorResponse(500, "internal_error") : undefined,
    });
    const dialog = rename("catalog/viele", "catalog/alle");
    expect(await shown(() => within(dialog).queryByText(/ließen sich nicht laden/))).toBeTruthy();
    expect(row("catalog/viele")).toBeTruthy();
    expect(document.querySelector('[data-path="catalog/alle"]')).toBeNull();
    expect(screen.queryByText(/\d Dateien? ungespeichert/)).toBeNull();

    failing = false;
    fireEvent.click(within(dialog).getByRole("button", { name: "Umbenennen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.querySelector('[data-path="catalog/viele"]')).toBeNull();
    for (const path of paths) {
      expect(editorProps().files.get(path.replace("viele", "alle"))).toBe(`${path}\n`);
    }
    expect(screen.getByText(/8 Dateien ungespeichert/)).toBeTruthy();
  });

  test("a move that is cancelled while its text loads moves nothing", async () => {
    let answer: (response: Response) => void = () => {};
    const held = new Promise<Response>((resolve) => {
      answer = resolve;
    });
    const { queryClient } = await openEditor(SYSTEMS, {
      routes: ({ url }) => (FILE_ROUTE.test(url) ? held : undefined),
    });
    const dialog = rename(EDI, "catalog/edi-stoerungen.md");
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => {
      answer(json(200, { commit: COMMIT, path: EDI, content: TEXT }));
      await held;
    });
    await queriesSettled(queryClient);
    expect(row(EDI)).toBeTruthy();
    expect(document.querySelector('[data-path="catalog/edi-stoerungen.md"]')).toBeNull();
    expect(screen.queryByText(/\d Dateien? ungespeichert/)).toBeNull();
  });

  test("a server before 0.6 lists no documents: the editor shows none and creates none", async () => {
    await openEditor(SYSTEMS, { workspace: { ...WORKSPACE, documents: "before-0.6" } });
    expect(row(SYSTEMS)).toBeTruthy();
    expect(document.querySelector('[role="treeitem"][data-path$=".md"]')).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Neue Datei" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByRole("textbox", { name: "Pfad" }), {
      target: { value: "catalog/neu.md" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Anlegen" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(document.querySelector('[data-path="catalog/neu.md"]')).toBeNull();
  });

  test("a new document starts empty and can be typed at once", async () => {
    await openEditor(SYSTEMS);
    act(() => editorProps().onCreateFile("catalog/neu.md", ""));
    fireEvent.click(row("catalog/neu.md"));
    await waitFor(() => expect(editorProps().path).toBe("catalog/neu.md"));
    expect(editorProps().files.get("catalog/neu.md")).toBe("");
  });
});
