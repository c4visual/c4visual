// The editor's full screen with Monaco's surface stubbed (as in editor.test.tsx):
// „Vollbild“ first in the header's actions, the slim header without the app shell, Umschalt+Alt+V,
// Esc (not while a dialog has it), `?full=1` in the URL and kept while files open, and the full
// screen's layout classes. The pixel layout at 1920 and 1280 is e2e/writes/editor-layout.spec.ts's;
// its breakpoints are editor-layout.test.ts's. The working copy compiles in process.
import type { CompileResult } from "@c4visual/engine";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useRef } from "react";
import { describe, expect, test, vi } from "vitest";
import { EDITOR_FULL_LAYOUT } from "../src/features/editor/editor-layout";
import { escapeLeaves, isFullScreenShortcut } from "../src/features/editor/full-screen";
import type { CodeEditorProps } from "../src/features/editor/monaco/code-editor";
import { editorSettled, warmUpEditor } from "./editor-warm-up";
import { renderApp, session } from "./helpers";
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

const COMMIT = `4f2c9a1${"0".repeat(33)}`;
const SYSTEMS = "catalog/systems.c4v";

/** A tiny workspace (it has findings of its own: no company, no departments). */
const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/actors.c4v", 'actor kunde "Kunde" {\n  uses erp\n}\n'],
  [SYSTEMS, 'system erp "ERP"\n'],
]);

const WORKSPACE = { result: {} as CompileResult, files: FILES, commit: COMMIT };

await warmUpEditor(WORKSPACE);

function editorProps(): CodeEditorProps {
  if (surface.props === undefined) throw new Error("the editor surface did not render");
  return surface.props;
}

async function openEditor(url = "/r/main/editor", role: "viewer" | "expert" = "expert") {
  surface.props = undefined;
  const app = await renderApp({ workspace: WORKSPACE, url, session: session({ role }) });
  await editorSettled();
  return app;
}

function enterButton(): HTMLElement {
  return screen.getByRole("button", { name: "Vollbild" });
}

function leaveButton(): HTMLElement {
  return screen.getByRole("button", { name: "Vollbild verlassen (Esc)" });
}

function workspaceRoom(): HTMLElement {
  const room = document.querySelector<HTMLElement>("[data-editor-workspace]");
  if (room === null) throw new Error("no editor workspace");
  return room;
}

/** The app shell's sidebar and top bar: their navigation and the search. */
function shellShown(): boolean {
  return screen.queryByRole("navigation", { name: "Hauptnavigation" }) !== null;
}

function shiftAltV(target: Element = document.body) {
  fireEvent.keyDown(target, { key: "V", code: "KeyV", shiftKey: true, altKey: true });
}

function pressEscape(target: Element = document.body) {
  fireEvent.keyDown(target, { key: "Escape", code: "Escape" });
}

describe("full screen", () => {
  test("„Vollbild“ is first in the header's actions; a click hides the shell, the URL keeps it, the other button takes the focus", async () => {
    const { user, router } = await openEditor(`/r/main/editor?file=${encodeURIComponent(SYSTEMS)}`);
    expect(shellShown()).toBe(true);
    const enter = enterButton();
    expect(enter.getAttribute("aria-keyshortcuts")).toBe("Shift+Alt+V");
    expect(enter.getAttribute("title")).toBe("Vollbild (Umschalt+Alt+V)");
    const actions = enter.parentElement;
    expect(actions?.firstElementChild).toBe(enter);
    expect(within(actions as HTMLElement).getByRole("button", { name: "Speichern" })).toBeDefined();
    expect(workspaceRoom().className).not.toContain("overflow-y-auto");

    await user.click(enter);
    await waitFor(() => expect(router.state.location.search).toEqual({ file: SYSTEMS, full: 1 }));
    expect(shellShown()).toBe(false);
    expect(screen.queryByText("Architektur · Editor")).toBeNull();
    const leave = leaveButton();
    expect(document.activeElement).toBe(leave);
    expect(leave.getAttribute("aria-keyshortcuts")).toBe("Escape Shift+Alt+V");
    // The slim header: the page's h1, the ref, the open file and the save actions.
    const header = document.querySelector<HTMLElement>("[data-full-screen-header]");
    if (header === null) throw new Error("no slim header");
    expect(within(header).getByRole("heading", { level: 1 }).textContent).toBe("Editor");
    expect(within(header).getByText(SYSTEMS)).toBeDefined();
    expect(within(header).getByRole("button", { name: "Speichern" })).toBeDefined();
    expect(within(header).getByRole("button", { name: "Verwerfen" })).toBeDefined();
    // The panels take the full screen's layout; the editor is the same surface.
    expect(workspaceRoom().className).toContain(EDITOR_FULL_LAYOUT.room);
    expect(screen.getByRole("textbox", { name: /^Quelltext / })).toBeDefined();

    await user.click(leave);
    await waitFor(() => expect(router.state.location.search).toEqual({ file: SYSTEMS }));
    expect(shellShown()).toBe(true);
    expect(document.activeElement).toBe(enterButton());
  });

  test("the slim header counts the unsaved files and the working copy's findings", async () => {
    await openEditor("/r/main/editor?full=1");
    act(() =>
      editorProps().onChange(SYSTEMS, 'system erp "ERP"\nsystem crm "CRM" {\n  uses x\n}\n'),
    );
    await workingCopySettled();
    const header = document.querySelector<HTMLElement>("[data-full-screen-header]");
    if (header === null) throw new Error("no slim header");
    await waitFor(() => expect(within(header).getByText("1 ungespeichert")).toBeDefined());
    expect(within(header).getByText("Arbeitskopie")).toBeDefined();
    // The whole working copy's counts, as the polite summary says them.
    const chips = within(header)
      .getAllByRole("img")
      .map((chip) => chip.getAttribute("aria-label"));
    expect(chips[0]).toMatch(/^\d+ Fehler$/);
    expect(screen.getByText(/^Befunde der Arbeitskopie: /).textContent).toBe(
      `Befunde der Arbeitskopie: ${chips.join(", ")}`,
    );
  });

  test("Umschalt+Alt+V toggles, also from the editor; not while a dialog is open", async () => {
    const { router } = await openEditor();
    shiftAltV(screen.getByRole("textbox", { name: /^Quelltext / }));
    await waitFor(() => expect(router.state.location.search).toEqual({ full: 1 }));
    expect(shellShown()).toBe(false);
    // „Datei öffnen“ (Ctrl+P) is open: the shortcut does nothing.
    fireEvent.keyDown(document.body, { key: "p", code: "KeyP", ctrlKey: true });
    const dialog = await screen.findByRole("dialog");
    // The key is left alone in a dialog (on macOS Option+Shift+V types a character).
    expect(
      fireEvent.keyDown(dialog, { key: "V", code: "KeyV", shiftKey: true, altKey: true }),
    ).toBe(true);
    expect(router.state.location.search).toEqual({ full: 1 });
    // Esc closes the dialog and stays in full screen.
    pressEscape(document.activeElement ?? dialog);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(router.state.location.search).toEqual({ full: 1 });
    shiftAltV();
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(shellShown()).toBe(true);
  });

  test("the slim header has „Vollbild verlassen“ also when the working copy fails to load", async () => {
    surface.props = undefined;
    const { router } = await renderApp({
      workspace: "internal_error",
      url: "/r/main/editor?full=1",
      session: session({ role: "expert" }),
    });
    const leave = await screen.findByRole("button", { name: "Vollbild verlassen (Esc)" });
    expect(shellShown()).toBe(false);
    fireEvent.click(leave);
    await waitFor(() => expect(router.state.location.search).toEqual({}));
  });

  test("Esc leaves full screen; outside it Esc does nothing", async () => {
    const { router } = await openEditor("/r/main/editor?full=1");
    expect(shellShown()).toBe(false);
    pressEscape(screen.getByRole("textbox", { name: /^Quelltext / }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(shellShown()).toBe(true);
    pressEscape();
    expect(router.state.location.search).toEqual({});
  });

  test("the URL keeps full screen while files open; another value is the page as usual", async () => {
    const { user, router } = await openEditor("/r/main/editor?full=1");
    const tree = screen.getByRole("tree");
    const row = tree.querySelector<HTMLElement>(`[role="treeitem"][data-path="${SYSTEMS}"]`);
    if (row === null) throw new Error("no systems row");
    await user.click(row);
    await waitFor(() => expect(router.state.location.search).toEqual({ file: SYSTEMS, full: 1 }));
    expect(shellShown()).toBe(false);
  });

  test("?full=2 is not full screen; readers get „Vollbild“ too", async () => {
    await openEditor("/r/main/editor?full=2", "viewer");
    expect(shellShown()).toBe(true);
    expect(enterButton()).toBeDefined();
    expect(screen.queryByRole("button", { name: "Speichern" })).toBeNull();
  });
});

describe("keys", () => {
  test("Umschalt+Alt+V by the key's code, never with Ctrl or Meta", () => {
    const key = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);
    expect(
      isFullScreenShortcut(key({ code: "KeyV", key: "◊", shiftKey: true, altKey: true })),
    ).toBe(true);
    expect(isFullScreenShortcut(key({ code: "KeyV", key: "V", shiftKey: true }))).toBe(false);
    expect(
      isFullScreenShortcut(
        key({ code: "KeyV", key: "V", shiftKey: true, altKey: true, ctrlKey: true }),
      ),
    ).toBe(false);
  });

  test("Esc leaves unless it was handled or a widget, menu or dialog has the focus", () => {
    const plain = () => new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    expect(escapeLeaves(plain())).toBe(true);
    const handled = plain();
    handled.preventDefault();
    expect(escapeLeaves(handled)).toBe(false);
    expect(escapeLeaves(new KeyboardEvent("keydown", { key: "Escape", shiftKey: true }))).toBe(
      false,
    );
    const widget = document.createElement("div");
    widget.className = "monaco-editor";
    widget.innerHTML = '<div class="find-widget"><textarea></textarea></div>';
    document.body.append(widget);
    try {
      widget.querySelector("textarea")?.focus();
      expect(escapeLeaves(plain())).toBe(false);
    } finally {
      widget.remove();
    }
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    menu.tabIndex = -1;
    document.body.append(menu);
    try {
      menu.focus();
      expect(escapeLeaves(plain())).toBe(false);
    } finally {
      menu.remove();
    }
  });
});
