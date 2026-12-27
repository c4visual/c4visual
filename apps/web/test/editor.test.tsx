// The editor page (/r/$ref/editor) with Monaco's surface stubbed: the stub records its props and
// stands in with a textarea, as jsdom cannot run Monaco (the E2E suite covers the real editor).
// Route and search, read-only rules, editing and discarding, the shortcuts, the language reload,
// the sidebar and palette entries, and no hard-coded strings.
import type { CompileResult } from "@c4visual/engine";
import { type LocaleResources, resources } from "@c4visual/i18n";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { useEffect, useRef } from "react";
import { initReactI18next } from "react-i18next";
import { describe, expect, test, vi } from "vitest";
import type { CodeEditorProps } from "../src/features/editor/monaco/code-editor";
import { workspaceQuery } from "../src/features/editor/queries";
import { browserNavigation } from "../src/lib/auth";
import { editorSettled, warmUpEditor } from "./editor-warm-up";
import { apiCalls, apiErrorResponse, currentPath, json, renderApp, session } from "./helpers";
import { clickWhenReady } from "./pointer";
import { shown } from "./settle";
import { workingCopySettled } from "./working-copy-probe";

const surface = vi.hoisted(() => ({
  props: undefined as CodeEditorProps | undefined,
  // Like a Monaco whose chunks did not download: the surface reports it instead of being ready.
  unavailable: false,
}));

vi.mock("../src/features/editor/monaco/code-editor", () => ({
  CodeEditor: function StubEditor(props: CodeEditorProps) {
    surface.props = props;
    // Like Monaco: the language of the first load stays for the page.
    const first = useRef(props);
    useEffect(() => {
      if (surface.unavailable) first.current.onUnavailable?.();
      else first.current.onReady({ locale: first.current.locale });
    }, []);
    // Like the editor: the file picked in the file search takes the focus once it is shown, and
    // the request ends.
    const area = useRef<HTMLTextAreaElement>(null);
    const { focusRequest, path, onFocusTaken } = props;
    useEffect(() => {
      if (focusRequest === undefined || focusRequest.path !== path) return;
      area.current?.focus();
      onFocusTaken?.();
    }, [focusRequest, path, onFocusTaken]);
    // No text of the file: the tests read `props.files`, and the text is company data.
    return <textarea ref={area} aria-label={props.ariaLabel} readOnly={props.readOnly} />;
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

const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "company": "muster" }\n'],
  ["catalog/systems.c4v", 'system erp "ERP" {\n  owner it\n}\n'],
  ["departments/vertrieb/processes/order-to-cash.bpmn", "<definitions/>\n"],
]);

// The editor reads only the workspace route; the model and diagnostics routes stay unused.
const WORKSPACE = { result: {} as CompileResult, files: FILES, commit: COMMIT };

// The file's first editor imports the page and the working copy's compile cold.
await warmUpEditor(WORKSPACE);

function editorProps(): CodeEditorProps {
  if (surface.props === undefined) throw new Error("the editor surface did not render");
  return surface.props;
}

async function openEditor(
  options: { url?: string; role?: "viewer" | "keyuser" | "expert" | "admin" } & Parameters<
    typeof renderApp
  >[0] = {},
) {
  surface.props = undefined;
  const app = await renderApp({
    workspace: WORKSPACE,
    url: "/r/main/editor",
    ...options,
    session: session({ role: options.role ?? "expert" }),
  });
  await editorSettled();
  return app;
}

function subtitle(): string {
  const heading = screen.getByRole("heading", { level: 1 });
  return heading.parentElement?.querySelector(":scope > h1 ~ p")?.textContent ?? "";
}

function note(): HTMLElement | null {
  return (
    screen
      .queryAllByRole("status")
      .find((element) => /^(?:Nur lesen|Read-only)\./.test(element.textContent ?? "")) ?? null
  );
}

/** The note's text without its action. */
function noteText(): string | undefined {
  return note()?.firstElementChild?.textContent ?? undefined;
}

describe("route", () => {
  test("opens c4visual.json of main in the Monaco surface, with the page header and status row", async () => {
    const { fetchMock } = await openEditor();

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Editor");
    expect(screen.getByText("Architektur · Editor")).toBeTruthy();
    expect(subtitle()).toBe("Arbeitskopie von main, geladen auf Stand 4f2c9a1");
    expect(apiCalls(fetchMock)).toContain("GET /api/v1/refs/main/workspace");
    const props = editorProps();
    expect(props.path).toBe("c4visual.json");
    expect([...props.files.keys()]).toEqual([...FILES.keys()].sort());
    expect(props).toMatchObject({ readOnly: false, locale: "de", line: undefined });
    const panel = screen.getByRole("region", { name: "Editor" });
    expect(within(panel).getByRole("tab", { name: "c4visual.json", selected: true })).toBeTruthy();
    expect(within(panel).getByRole("tabpanel", { name: "c4visual.json" }).textContent).toMatch(
      /^c4visual.json/,
    );
    expect(within(panel).getByText("Zeile 1, Spalte 1 · Text · LF · UTF-8")).toBeTruthy();
    // The full hint, and the short one a narrow editor shows instead.
    expect(
      within(panel)
        .getAllByText("Strg+M")
        .map((key) => key.parentElement?.textContent),
    ).toEqual([
      "Tab-Fokus/Einrücken: Strg+M (Windows/Linux), Control+Shift+M (macOS).",
      "Tab-Fokus: Strg+M",
    ]);
  });

  test("?file, ?line and ?column open a file and reveal the position; .c4v is c4v", async () => {
    const { router } = await openEditor({
      url: "/r/main/editor?file=catalog%2Fsystems.c4v&line=2&column=3",
    });

    // Without an end, only the cursor moves.
    expect(editorProps()).toMatchObject({
      path: "catalog/systems.c4v",
      line: 2,
      column: 3,
      endLine: undefined,
      endColumn: undefined,
    });
    expect(screen.getByRole("textbox", { name: "Quelltext catalog/systems.c4v" })).toBeTruthy();
    act(() => editorProps().onCursor({ line: 2, column: 3 }));
    expect(screen.getByText("Zeile 2, Spalte 3 · c4v · LF · UTF-8")).toBeTruthy();

    // ?endLine and ?endColumn give the end of the range to select.
    await act(() =>
      router.navigate({
        to: "/r/$ref/editor",
        params: { ref: "main" },
        search: { file: "catalog/systems.c4v", line: 2, column: 3, endLine: 4, endColumn: 6 },
      }),
    );
    await waitFor(() =>
      expect(editorProps()).toMatchObject({ line: 2, column: 3, endLine: 4, endColumn: 6 }),
    );
  });

  test("invalid search values are dropped", async () => {
    await openEditor({ url: "/r/main/editor?line=zero&column=-1&endLine=0&endColumn=x" });

    expect(editorProps()).toMatchObject({
      path: "c4visual.json",
      line: undefined,
      column: undefined,
      endLine: undefined,
      endColumn: undefined,
    });
  });

  test("a file the ref lacks gets a message", async () => {
    await renderApp({
      workspace: WORKSPACE,
      url: "/r/main/editor?file=catalog%2Fnope.c4v",
      session: session({ role: "expert" }),
    });
    expect((await screen.findByText("catalog/nope.c4v")).parentElement?.textContent).toBe(
      "Die Datei catalog/nope.c4v gibt es in main nicht.",
    );
  });

  test("an empty main has no files yet", async () => {
    await renderApp({
      workspace: "ref_not_found",
      url: "/r/main/editor",
      session: session({ role: "expert" }),
    });
    expect(await screen.findByText("main hat noch keine Dateien.")).toBeTruthy();
    expect(subtitle()).toBe("Arbeitskopie von main, noch ohne Stand");
  });

  test("an unknown version is named", async () => {
    await renderApp({
      workspace: "ref_not_found",
      url: "/r/scenario%2Ferp-2027/editor",
      session: session({ role: "expert" }),
    });
    expect(await screen.findByText("Die Version scenario/erp-2027 gibt es nicht.")).toBeTruthy();
  });
});

describe("when loading fails", () => {
  test("a failed refetch keeps the editor and its work; a note offers to fetch again", async () => {
    let failing = false;
    const { user, queryClient } = await openEditor({
      url: "/r/main/editor?file=catalog%2Fsystems.c4v",
      routes: (request) =>
        failing && request.method === "GET" && request.url === "/api/v1/refs/main/workspace"
          ? apiErrorResponse(500, "internal_error")
          : undefined,
    });
    act(() => editorProps().onChange("catalog/systems.c4v", "// draft\n"));

    failing = true;
    await act(() =>
      queryClient.refetchQueries({ queryKey: workspaceQuery("main").queryKey }).catch(() => {}),
    );
    const retry = await shown(() => screen.queryByRole("button", { name: "Erneut versuchen" }));
    expect(retry.closest('[role="status"]')?.textContent).toBe(
      "Der neueste Stand von main ließ sich nicht laden. Der Editor bleibt beim geladenen Stand.Erneut versuchen",
    );
    // The editor stays, with the unsaved work: no load error, no remount.
    expect(screen.queryByText("Die Dateien konnten nicht geladen werden.")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Quelltext catalog/systems.c4v" })).toBeTruthy();
    expect(editorProps().files.get("catalog/systems.c4v")).toBe("// draft\n");
    expect(subtitle()).toBe(
      "Arbeitskopie von main, geladen auf Stand 4f2c9a1 · 1 Datei ungespeichert",
    );

    failing = false;
    await user.click(retry);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Erneut versuchen" })).toBeNull(),
    );
    expect(editorProps().files.get("catalog/systems.c4v")).toBe("// draft\n");
  });

  test("Monaco that cannot be loaded: the panel says so and reloads keeping the work", async () => {
    const reload = vi.spyOn(browserNavigation, "reload").mockImplementation(() => {});
    surface.unavailable = true;
    try {
      const { user } = await openEditor({ url: "/r/main/editor?file=catalog%2Fsystems.c4v" });
      const button = await shown(() => screen.queryByRole("button", { name: "Neu laden" }));
      expect(screen.getByRole("alert").textContent).toBe(
        "Der Editor konnte nicht geladen werden. „Neu laden“ versucht es noch einmal; Ihre Änderungen bleiben erhalten.",
      );
      act(() => editorProps().onChange("catalog/systems.c4v", "// draft\n"));
      await user.click(button);
      expect(reload).toHaveBeenCalledOnce();
      expect(sessionStorage.length).toBe(1);
      sessionStorage.clear();
    } finally {
      surface.unavailable = false;
    }
  });
});

describe("read-only rules", () => {
  test.each([
    ["expert", "/r/main/editor"],
    ["admin", "/r/main/editor"],
    ["expert", "/r/scenario%2Ferp-2027/editor"],
    ["expert", "/r/proposal%2F42/editor"],
  ] as const)("%s at %s edits", async (role, url) => {
    await openEditor({ role, url });

    expect(editorProps().readOnly).toBe(false);
    expect(note()).toBeNull();
    expect(screen.getByRole("button", { name: "Verwerfen" })).toBeTruthy();
    expect(subtitle()).toMatch(/^Arbeitskopie von /);
  });

  test("a viewer reads, without an action", async () => {
    await openEditor({ role: "viewer" });

    expect(editorProps().readOnly).toBe(true);
    expect(noteText()).toBe("Nur lesen. Sie sind als Betrachter angemeldet.");
    expect(within(note() as HTMLElement).queryByRole("button")).toBeNull();
    expect(within(note() as HTMLElement).queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button", { name: "Verwerfen" })).toBeNull();
    expect(subtitle()).toBe("main, Stand 4f2c9a1 · nur lesen");
  });

  test("a keyuser reads and goes to Mein Bereich", async () => {
    await openEditor({ role: "keyuser" });

    expect(editorProps().readOnly).toBe(true);
    expect(noteText()).toBe(
      "Nur lesen. Sie sind als Key-User angemeldet. Änderungen schlagen Sie in Ihrem Bereich mit „Änderung vorschlagen“ vor.",
    );
    expect(
      within(note() as HTMLElement)
        .getByRole("link", { name: "Zu Mein Bereich" })
        .getAttribute("href"),
    ).toBe("/r/main/my-area");
    expect(screen.queryByRole("button", { name: "Verwerfen" })).toBeNull();
  });

  test("a snapshot is read-only for experts, and the note switches to main", async () => {
    const { user, router } = await openEditor({ url: "/r/snapshot%2Fist-2026-q4/editor" });

    expect(editorProps().readOnly).toBe(true);
    expect(noteText()).toBe(
      "Nur lesen. snapshot/ist-2026-q4 ist ein Snapshot. Zum Bearbeiten wechseln Sie zu main oder einem Szenario.",
    );
    expect(subtitle()).toBe("snapshot/ist-2026-q4, Stand 4f2c9a1 · nur lesen");

    await user.click(screen.getByRole("button", { name: "Zu main wechseln" }));
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/editor"));
    await waitFor(() => expect(editorProps().readOnly).toBe(false));
  });

  test("a snapshot's note in English", async () => {
    await openEditor({ locale: "en", url: "/r/snapshot%2Fist-2026-q4/editor" });

    expect(noteText()).toBe(
      "Read-only. snapshot/ist-2026-q4 is a snapshot. To edit, switch to main or a scenario.",
    );
  });

  test("a commit id is read-only for admins: a fixed commit, not a snapshot (ADR-0004)", async () => {
    await openEditor({ role: "admin", url: `/r/${COMMIT}/editor` });

    expect(editorProps().readOnly).toBe(true);
    expect(noteText()).toBe(
      "Nur lesen. 4f2c9a1 ist ein fester Stand (Commit). Zum Bearbeiten wechseln Sie zu main oder einem Szenario.",
    );
    expect(screen.getByRole("button", { name: "Zu main wechseln" })).toBeTruthy();
  });

  test("an archived scenario's head is named by its scenario and generation in the note and the subtitle", async () => {
    await openEditor({
      role: "admin",
      url: `/r/${COMMIT}/editor`,
      routes: ({ url }) =>
        url === "/api/v1/scenarios/archived"
          ? json(200, {
              archives: [
                {
                  name: "scenario/erp-2027",
                  archiveRef: "refs/archive/scenario/erp-2027",
                  commit: COMMIT,
                  generation: 1,
                  archivedAt: "2026-11-15T12:00:00.000Z",
                },
              ],
            })
          : undefined,
    });

    await waitFor(() =>
      expect(noteText()).toBe(
        "Nur lesen. scenario/erp-2027 · Archiv 1 ist ein fester Stand (Commit). Zum Bearbeiten wechseln Sie zu main oder einem Szenario.",
      ),
    );
    expect(subtitle()).toBe("scenario/erp-2027 · Archiv 1, Stand 4f2c9a1 · nur lesen");
  });

  test("a commit id's note in English", async () => {
    await openEditor({ locale: "en", url: `/r/${COMMIT}/editor` });

    expect(noteText()).toBe(
      "Read-only. 4f2c9a1 is a fixed commit. To edit, switch to main or a scenario.",
    );
    expect(screen.getByRole("button", { name: "Switch to main" })).toBeTruthy();
  });
});

describe("editing", () => {
  test("changes count as unsaved until Verwerfen restores the loaded texts", async () => {
    const { user } = await openEditor({ url: "/r/main/editor?file=catalog%2Fsystems.c4v" });
    const discard = screen.getByRole("button", { name: "Verwerfen" });
    expect((discard as HTMLButtonElement).disabled).toBe(true);

    act(() => editorProps().onChange("catalog/systems.c4v", 'system erp "ERP 2" {}\n'));

    expect(subtitle()).toBe(
      "Arbeitskopie von main, geladen auf Stand 4f2c9a1 · 1 Datei ungespeichert",
    );
    expect(editorProps().files.get("catalog/systems.c4v")).toBe('system erp "ERP 2" {}\n');
    act(() => editorProps().onChange("c4visual.json", "{}\n"));
    expect(subtitle()).toMatch(/· 2 Dateien ungespeichert$/);

    // "Verwerfen" asks first: "Weiter bearbeiten" and Escape keep everything.
    await user.click(discard);
    let dialog = await screen.findByRole("dialog", { name: "Änderungen verwerfen?" });
    expect(
      within(dialog).getByText("Ungespeicherte Änderungen an 2 Dateien gehen verloren."),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Weiter bearbeiten" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(subtitle()).toMatch(/· 2 Dateien ungespeichert$/);
    expect(editorProps().files.get("c4visual.json")).toBe("{}\n");
    // The focus is back on the button that asked.
    await waitFor(() => expect(document.activeElement).toBe(discard));

    await clickWhenReady(user, discard);
    dialog = await screen.findByRole("dialog", { name: "Änderungen verwerfen?" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(subtitle()).toMatch(/· 2 Dateien ungespeichert$/);

    await clickWhenReady(user, discard);
    dialog = await screen.findByRole("dialog", { name: "Änderungen verwerfen?" });
    await user.click(within(dialog).getByRole("button", { name: "Verwerfen" }));

    expect(subtitle()).toBe("Arbeitskopie von main, geladen auf Stand 4f2c9a1");
    expect(editorProps().files).toEqual(FILES);
    expect((discard as HTMLButtonElement).disabled).toBe(true);
    // "Verwerfen" is off now: the focus goes to the file tree, not to <body>.
    await waitFor(() => expect(document.activeElement?.getAttribute("role")).toBe("treeitem"));
  });

  test("the question in English, with one file", async () => {
    const { user } = await openEditor({ locale: "en" });
    act(() => editorProps().onChange("c4visual.json", "{}\n"));

    await user.click(screen.getByRole("button", { name: "Discard" }));

    const dialog = await screen.findByRole("dialog", { name: "Discard changes?" });
    expect(within(dialog).getByText("Unsaved changes to 1 file are lost.")).toBeTruthy();
    expect(
      within(dialog)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Discard", "Keep editing"]);
  });
});

describe("shortcuts", () => {
  test("Ctrl+K in the editor opens the app's palette, not Monaco's chord", async () => {
    await openEditor();
    const textbox = screen.getByRole("textbox", { name: "Quelltext c4visual.json" });

    const handled = !fireEvent.keyDown(textbox, { key: "k", ctrlKey: true });

    expect(handled).toBe(true);
    expect(await screen.findByRole("dialog", { name: "Befehlspalette" })).toBeTruthy();
  });

  test("Ctrl+S is the editor's, in Monaco and anywhere on the page, never the browser's", async () => {
    await openEditor();
    const textbox = screen.getByRole("textbox", { name: "Quelltext c4visual.json" });

    expect(fireEvent.keyDown(textbox, { key: "s", ctrlKey: true })).toBe(false);
    expect(fireEvent.keyDown(document.body, { key: "s", metaKey: true })).toBe(false);
    // Other pages leave Ctrl+S to the browser.
    cleanup();
    await renderApp({ url: "/r/main/diagnostics" });
    expect(fireEvent.keyDown(document.body, { key: "s", ctrlKey: true })).toBe(true);
  });
});

describe("Datei öffnen (Ctrl+P)", () => {
  test("Ctrl+P in Monaco opens a file by path, never the browser's print", async () => {
    const { user, router } = await openEditor({ url: "/r/main/editor?line=1" });
    const textbox = screen.getByRole("textbox", { name: "Quelltext c4visual.json" });

    expect(fireEvent.keyDown(textbox, { key: "p", ctrlKey: true })).toBe(false);

    const dialog = await screen.findByRole("dialog", { name: "Datei öffnen" });
    const options = within(dialog).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([...FILES.keys()].sort());
    expect(options[0]?.getAttribute("aria-current")).toBe("true");
    await user.keyboard("systems{Enter}");

    await waitFor(() => expect(editorProps().path).toBe("catalog/systems.c4v"));
    expect(screen.queryByRole("dialog", { name: "Datei öffnen" })).toBeNull();
    expect(router.state.location.search).toEqual({ file: "catalog/systems.c4v" });
    const panel = screen.getByRole("region", { name: "Editor" });
    expect(within(panel).getByRole("tab", { name: /^systems\.c4v/, selected: true })).toBeTruthy();
    // The focus goes into the opened file, not to <body>; the request is taken once.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("textbox", { name: "Quelltext catalog/systems.c4v" }),
      ),
    );
    expect(editorProps().focusRequest).toBeUndefined();
  });

  test("the file search opened from the tree: the picked file's editor takes the focus, also the shown one; Escape gives it back", async () => {
    const { user } = await openEditor();
    const row = screen.getByRole("treeitem", { name: /^c4visual\.json/ });
    act(() => row.focus());

    // The file already shown: nothing to switch, the editor still takes the focus.
    fireEvent.keyDown(row, { key: "p", ctrlKey: true });
    await screen.findByRole("dialog", { name: "Datei öffnen" });
    await user.keyboard("c4visual{Enter}");
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("textbox", { name: "Quelltext c4visual.json" }),
      ),
    );
    expect(editorProps().focusRequest).toBeUndefined();

    // Escape opens nothing: the focus goes back to where it was.
    act(() => row.focus());
    fireEvent.keyDown(row, { key: "p", ctrlKey: true });
    await screen.findByRole("dialog", { name: "Datei öffnen" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(row));
    expect(editorProps().focusRequest).toBeUndefined();
  });

  test("Cmd+P works anywhere on the page; a path nothing matches says so", async () => {
    const { user } = await openEditor({ locale: "en" });

    expect(fireEvent.keyDown(document.body, { key: "p", metaKey: true })).toBe(false);
    const dialog = await screen.findByRole("dialog", { name: "Open file" });
    await user.keyboard("nope.c4v");

    expect(within(dialog).getByText("No file matches.")).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Open file" })).toBeNull();
    expect(editorProps().path).toBe("c4visual.json");
  });

  test("the palette lists Datei öffnen with its key here only; it opens the same file search", async () => {
    const { user } = await openEditor();
    await user.keyboard("{Control>}k{/Control}");
    const palette = await screen.findByRole("dialog", { name: "Befehlspalette" });
    const entry = within(palette).getByRole("option", { name: /^Datei öffnen/ });
    expect(entry.textContent).toBe("Datei öffnenStrg P");
    expect(palette.querySelector("[cmdk-group-heading]")?.textContent).toBe("Editor");

    await user.click(entry);

    const dialog = await screen.findByRole("dialog", { name: "Datei öffnen" });
    expect(screen.queryByRole("dialog", { name: "Befehlspalette" })).toBeNull();
    expect(
      within(dialog)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual([...FILES.keys()].sort());
    await user.keyboard("systems{Enter}");
    await waitFor(() => expect(editorProps().path).toBe("catalog/systems.c4v"));

    // Other pages do not list it.
    cleanup();
    const other = await renderApp({
      url: "/r/main/diagnostics",
      session: session({ role: "expert" }),
    });
    await other.user.keyboard("{Control>}k{/Control}");
    const elsewhere = await screen.findByRole("dialog", { name: "Befehlspalette" });
    expect(within(elsewhere).queryByRole("option", { name: /^Datei öffnen/ })).toBeNull();
  });

  test.each([
    ["Win32", "en", "Command palette", "Open file", "Ctrl P"],
    ["MacIntel", "de", "Befehlspalette", "Datei öffnen", "⌘ P"],
  ] as const)("the palette entry's key on %s, %s", async (platform, locale, title, label, key) => {
    const spy = vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
    try {
      const { user } = await openEditor({ locale });
      await user.keyboard("{Control>}k{/Control}");
      const palette = await screen.findByRole("dialog", { name: title });

      const entry = within(palette).getByRole("option", { name: new RegExp(`^${label}`) });
      expect(entry.textContent).toBe(`${label}${key}`);
    } finally {
      spy.mockRestore();
    }
  });

  test("not over another dialog, and other pages leave Ctrl+P to the browser", async () => {
    await openEditor();
    const textbox = screen.getByRole("textbox", { name: "Quelltext c4visual.json" });
    fireEvent.keyDown(textbox, { key: "k", ctrlKey: true });
    await screen.findByRole("dialog", { name: "Befehlspalette" });

    fireEvent.keyDown(document.body, { key: "p", ctrlKey: true });
    expect(screen.queryByRole("dialog", { name: "Datei öffnen" })).toBeNull();

    cleanup();
    await renderApp({ url: "/r/main/diagnostics" });
    expect(fireEvent.keyDown(document.body, { key: "p", ctrlKey: true })).toBe(true);
  });
});

describe("language", () => {
  test("after a switch, a reload keeps the unsaved texts and loads Monaco in the new language", async () => {
    const reload = vi.spyOn(browserNavigation, "reload").mockImplementation(() => {});
    const { user } = await openEditor({ url: "/r/main/editor?file=catalog%2Fsystems.c4v" });
    expect(editorProps().locale).toBe("de");
    expect(screen.queryByRole("button", { name: "Neu laden" })).toBeNull();
    act(() => editorProps().onChange("catalog/systems.c4v", "// draft\n"));

    await user.click(screen.getByRole("button", { name: "DE / EN – Sprache wechseln: English" }));

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Editor");
    expect(
      screen.getByText(/The editor's menus and hints change language after a reload/),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Reload" }));
    expect(reload).toHaveBeenCalledOnce();

    // The reloaded page: English from the stored choice, the draft restored once.
    cleanup();
    surface.props = undefined;
    await renderApp({
      workspace: WORKSPACE,
      url: "/r/main/editor?file=catalog%2Fsystems.c4v",
      session: session({ role: "expert" }),
      locale: "en",
    });
    await editorSettled();
    expect(screen.getByRole("textbox", { name: "Source catalog/systems.c4v" })).toBeTruthy();
    expect(editorProps().locale).toBe("en");
    expect(editorProps().files.get("catalog/systems.c4v")).toBe("// draft\n");
    expect(subtitle()).toBe("Working copy of main, loaded at 4f2c9a1 · 1 file unsaved");
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });

  test("after the reload, another account signed in in this tab does not get the stashed work", async () => {
    vi.spyOn(browserNavigation, "reload").mockImplementation(() => {});
    const { user } = await openEditor({ url: "/r/main/editor?file=catalog%2Fsystems.c4v" });
    act(() => editorProps().onChange("catalog/systems.c4v", "// draft\n"));
    await user.click(screen.getByRole("button", { name: "DE / EN – Sprache wechseln: English" }));
    await user.click(screen.getByRole("button", { name: "Reload" }));
    expect(sessionStorage.length).toBe(1);

    cleanup();
    surface.props = undefined;
    await renderApp({
      workspace: WORKSPACE,
      url: "/r/main/editor?file=catalog%2Fsystems.c4v",
      session: session({ role: "expert", user: { id: "u-eva", displayName: "Eva Kranz" } }),
      locale: "en",
    });
    await editorSettled();
    expect(editorProps().files.get("catalog/systems.c4v")).not.toBe("// draft\n");
    expect(subtitle()).toBe("Working copy of main, loaded at 4f2c9a1");
    expect(sessionStorage.length).toBe(0);
  });

  test("a reload without unsaved texts stashes nothing", async () => {
    const reload = vi.spyOn(browserNavigation, "reload").mockImplementation(() => {});
    const { user } = await openEditor({ locale: "en" });

    await user.click(screen.getByRole("button", { name: "EN / DE – Switch language: Deutsch" }));
    await user.click(screen.getByRole("button", { name: "Neu laden" }));

    expect(reload).toHaveBeenCalledOnce();
    expect(sessionStorage.length).toBe(0);
  });
});

describe("entries", () => {
  function navLabels(): string[] {
    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    return within(nav)
      .getAllByRole("link")
      .map((link) => link.getAttribute("aria-label") ?? link.textContent ?? "");
  }

  test("Expert mode shows the sidebar entry after Architektur and the palette command", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/landscape",
      session: session({ role: "viewer" }),
    });
    expect(navLabels()).not.toContain("Editor");
    await user.keyboard("{Control>}k{/Control}");
    expect(within(screen.getByRole("dialog")).queryByText("Editor öffnen")).toBeNull();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(screen.getByRole("button", { name: "Expert" }));

    expect(navLabels()).toEqual([
      "Landschaft",
      "Mein Bereich",
      "Prozesse",
      "Anleitungen",
      "Stammdaten",
      "Kennzahlen",
      "Fähigkeiten",
      "Architektur",
      "Editor",
      "Diagnosen",
      "Prüfung",
    ]);
    await user.keyboard("{Control>}k{/Control}");
    await user.click(within(screen.getByRole("dialog")).getByText("Editor öffnen"));
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/editor"));
  });

  test("the editor route follows the menu setting: the wide sidebar, the rail once collapsed", async () => {
    const { user, unmount } = await openEditor();
    const wide = within(screen.getByRole("navigation", { name: "Hauptnavigation" }));
    expect(wide.getAllByRole("link").map((link) => link.textContent)).toEqual(navLabels());
    expect(wide.getByRole("button", { name: "Menü einklappen" })).toBeTruthy();
    // Ctrl+B in Monaco stays Monaco's: the menu keeps its width.
    const monaco = document.createElement("div");
    monaco.className = "monaco-editor";
    const input = monaco.appendChild(document.createElement("textarea"));
    document.body.append(monaco);
    input.focus();
    await user.keyboard("{Control>}b{/Control}");
    expect(wide.queryByRole("button", { name: "Menü einklappen" })).toBeTruthy();
    monaco.remove();
    unmount();

    localStorage.setItem("c4v.navigation", "collapsed");
    await openEditor();

    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    expect(within(nav).getByRole("button", { name: "Menü ausklappen" })).toBeTruthy();
    const links = within(nav).getAllByRole("link");
    expect(links.every((link) => link.textContent === "")).toBe(true);
    expect(links.map((link) => link.getAttribute("title"))).toEqual(navLabels());
    const current = links.filter((link) => link.getAttribute("aria-current") === "page");
    expect(current.map((link) => link.getAttribute("aria-label"))).toEqual(["Editor"]);
  });

  test("on the rail, 'Prüfung' carries its badge at the icon's top right and the count in its name", async () => {
    localStorage.setItem("c4v.navigation", "collapsed");
    await openEditor({
      routes: (request) =>
        new URL(request.url, "http://localhost").pathname === "/api/v1/proposals/activity"
          ? json(200, { awaitingReview: 2, mineWithNews: 0 })
          : undefined,
    });

    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    const link = await within(nav).findByRole("link", { name: "Prüfung, 2 neu" });
    expect(link.getAttribute("title")).toBe("Prüfung");
    expect(link.className).toContain("relative");
    const badge = link.querySelector<HTMLElement>("[data-activity-badge]");
    expect(badge?.textContent).toBe("2");
    expect(badge?.getAttribute("aria-hidden")).toBe("true");
    expect(badge?.className).toContain("absolute");
    expect(badge?.className).not.toContain("ml-auto");
  });
});

// --- no hard-coded strings ---------------------------------------------------------------------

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

/**
 * Company data, refs, commits, paths and the tree's folder names that the page shows as they are,
 * and the key name that `<Trans>` cuts out of the marked status text (`<key>Strg+M</key>`).
 */
const DATA =
  /^(?:main|DM|C4visual|4f2c9a1|snapshot\/ist-2026-q4|[\w./-]+\.(?:c4v|bpmn|json)|catalog|departments|vertrieb|processes|Strg\+M|\(Windows\/Linux\),|Control\+Shift\+M)$/;

/**
 * A finding row's code, message and location: the message comes from the `diagnostics`
 * namespace (`@c4visual/diagnostic-text`, tested there), code and location are data.
 */
function findingData(node: Node): boolean {
  const cell = node.parentElement?.closest("td");
  const row = cell?.closest("tr[data-code]");
  if (cell === null || cell === undefined || row === null || row === undefined) return false;
  return cell !== row.firstElementChild && cell !== row.lastElementChild;
}

function unmarkedTexts(root: HTMLElement): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (findingData(node)) continue;
    const text = node.textContent?.trim() ?? "";
    // A marked text that `<Trans>` split around an element keeps a bracket in each part.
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

describe("no hard-coded strings", () => {
  test.each([
    ["expert", "/r/main/editor?file=catalog%2Fsystems.c4v"],
    ["keyuser", "/r/main/editor"],
    ["viewer", "/r/main/editor"],
    ["expert", "/r/snapshot%2Fist-2026-q4/editor"],
  ] as const)("%s at %s", async (role, url) => {
    surface.props = undefined;
    await renderApp({ i18n: markedI18n(), workspace: WORKSPACE, url, session: session({ role }) });
    await shown(() => surface.props);
    await workingCopySettled();
    // The diagnostics panel has compared the working copy's compile with the loaded commit.
    const panel = screen.getByRole("region", { name: "⟦Diagnosen⟧" });
    const computed = () =>
      expect(within(panel).queryByText("⟦Diagnosen werden berechnet …⟧")).toBeNull();
    await waitFor(computed);
    if (role === "expert") act(() => editorProps().onChange("c4visual.json", "changed\n"));
    await workingCopySettled();
    await waitFor(computed);

    expect(unmarkedTexts(document.body)).toEqual([]);
  });
});
