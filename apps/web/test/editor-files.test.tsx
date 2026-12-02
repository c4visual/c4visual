// The editor's file tree, tabs and file dialogs with Monaco's surface stubbed (as in
// editor.test.tsx): the ARIA tree and its keys, the tabs, new, rename/move and delete with the
// path checks, and the markers (unsaved, findings from the working copy compile, ignored files).
// The working copy compiles in process (jsdom has no Worker). No hard-coded strings.
import type { CompileResult } from "@c4visual/engine";
import { type LocaleResources, resources } from "@c4visual/i18n";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { useEffect, useRef } from "react";
import { initReactI18next } from "react-i18next";
import { describe, expect, test, vi } from "vitest";
import type { CodeEditorProps } from "../src/features/editor/monaco/code-editor";
import { discardConfirmed } from "./discard";
import { editorSettled, warmUpEditor } from "./editor-warm-up";
import { currentPath, renderApp, session } from "./helpers";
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

const COMMIT = `4f2c9a1${"0".repeat(33)}`;
const SYSTEMS = "catalog/systems.c4v";
const ACTORS = "catalog/actors.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";

/** A tiny workspace: the actor uses a system of another file; one file outside the layout. */
const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [ACTORS, 'actor kunde "Kunde" {\n  uses erp\n}\n'],
  [SYSTEMS, 'system erp "ERP"\n'],
  ["departments/einkauf/einkauf.c4v", 'department einkauf "Einkauf"\n'],
  ["departments/vertrieb/processes/o2c.bpmn", "<definitions/>\n"],
  [VERTRIEB, 'department vertrieb "Vertrieb"\n'],
  ["notes/old.c4v", "// not part of the model\n"],
]);

const WORKSPACE = { result: {} as CompileResult, files: FILES, commit: COMMIT };

// The file's first editor imports the page and the working copy's compile cold.
await warmUpEditor(WORKSPACE);

function editorProps(): CodeEditorProps {
  if (surface.props === undefined) throw new Error("the editor surface did not render");
  return surface.props;
}

async function openEditor(
  options: { url?: string; role?: "viewer" | "expert" } & Parameters<typeof renderApp>[0] = {},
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

function tree(): HTMLElement {
  return screen.getByRole("tree");
}

/** The tree row of a path (rows carry their path; names repeat across folders). */
function row(path: string): HTMLElement {
  const element = tree().querySelector<HTMLElement>(`[role="treeitem"][data-path="${path}"]`);
  if (element === null) throw new Error(`no tree row ${path}`);
  return element;
}

function rowPaths(): string[] {
  return within(tree())
    .getAllByRole("treeitem")
    .map((item) => item.dataset.path ?? "");
}

function tabbable(): string[] {
  return within(tree())
    .getAllByRole("treeitem")
    .filter((item) => item.tabIndex === 0)
    .map((item) => item.dataset.path ?? "");
}

function tabs(): string[] {
  return screen.queryAllByRole("tab").map((tab) => tab.textContent?.replace(/[●×]/g, "") ?? "");
}

function subtitle(): string {
  return (
    screen.getByRole("heading", { level: 1 }).parentElement?.querySelector(":scope > h1 ~ p")
      ?.textContent ?? ""
  );
}

function key(target: HTMLElement, name: string) {
  fireEvent.keyDown(target, { key: name });
}

describe("tree", () => {
  test("c4visual.json, catalog/ and departments/ first; levels, sizes, one row in the tab order", async () => {
    await openEditor();
    expect(screen.getByRole("tree", { name: "Dateien von main" })).toBe(tree());

    expect(rowPaths()).toEqual([
      "c4visual.json",
      "catalog",
      ACTORS,
      SYSTEMS,
      "departments",
      "departments/einkauf",
      "departments/vertrieb",
      "notes",
    ]);
    expect(row("c4visual.json").getAttribute("aria-selected")).toBe("true");
    expect(row(SYSTEMS).getAttribute("aria-selected")).toBe("false");
    expect(row("catalog").getAttribute("aria-expanded")).toBe("true");
    expect(row("departments/einkauf").getAttribute("aria-expanded")).toBe("false");
    expect(row("catalog").hasAttribute("aria-selected")).toBe(false);
    expect(
      ["aria-level", "aria-posinset", "aria-setsize"].map((name) =>
        row(SYSTEMS).getAttribute(name),
      ),
    ).toEqual(["2", "2", "2"]);
    expect(tabbable()).toEqual(["c4visual.json"]);
    const legend = screen.getByRole("complementary", { name: "Dateien" }).lastElementChild;
    expect(legend?.textContent?.replace(/ /g, " ")).toBe(
      "● ungespeichert · F Fehler · W Warnung · H HinweisIgnorierte Dateien gehören nicht zum Modell.",
    );
  });

  test("arrow keys move and open, Home and End jump, Enter opens a file, typeahead finds a row", async () => {
    const { router } = await openEditor();
    const start = row("c4visual.json");
    act(() => start.focus());

    key(start, "ArrowDown");
    expect(document.activeElement).toBe(row("catalog"));
    expect(tabbable()).toEqual(["catalog"]);
    key(row("catalog"), "ArrowRight");
    expect(document.activeElement).toBe(row(ACTORS));
    key(row(ACTORS), "ArrowLeft");
    expect(document.activeElement).toBe(row("catalog"));
    key(row("catalog"), "ArrowLeft");
    expect(row("catalog").getAttribute("aria-expanded")).toBe("false");
    expect(rowPaths()).not.toContain(ACTORS);
    // The deleted row had the focus: it goes back to the tree, not to the page.
    await waitFor(() => expect(document.activeElement?.getAttribute("role")).toBe("treeitem"));
    key(row("catalog"), "Enter");
    expect(rowPaths()).toContain(ACTORS);

    key(row("catalog"), "End");
    expect(document.activeElement).toBe(row("notes"));
    key(row("notes"), "ArrowRight");
    expect(rowPaths()).toContain("notes/old.c4v");
    key(row("notes"), "Home");
    expect(document.activeElement).toBe(row("c4visual.json"));

    key(row("c4visual.json"), "s");
    expect(document.activeElement).toBe(row(SYSTEMS));
    // Another key ends the word; then "v", "e" is one word that still matches its row.
    key(row(SYSTEMS), "Home");
    key(row("c4visual.json"), "v");
    expect(document.activeElement).toBe(row("departments/vertrieb"));
    key(row("departments/vertrieb"), "e");
    expect(document.activeElement).toBe(row("departments/vertrieb"));
    key(row("departments/vertrieb"), "x");
    expect(document.activeElement).toBe(row("departments/vertrieb"));
    key(row("departments/vertrieb"), "ArrowRight");
    key(row("departments/vertrieb"), "ArrowRight");
    expect(document.activeElement).toBe(row("departments/vertrieb/processes"));

    key(row("departments/vertrieb/processes"), "ArrowUp");
    key(row("departments/vertrieb"), "ArrowDown");
    key(row("departments/vertrieb/processes"), "ArrowDown");
    expect(document.activeElement).toBe(row(VERTRIEB));
    key(row(VERTRIEB), "Enter");
    await waitFor(() => expect(editorProps().path).toBe(VERTRIEB));
    expect(currentPath(router)).toBe("/r/main/editor");
    expect(router.state.location.search).toEqual({ file: VERTRIEB });
    expect(row(VERTRIEB).getAttribute("aria-selected")).toBe("true");
    expect(tabs()).toEqual(["c4visual.json", "vertrieb.c4v"]);
  });

  test("a click opens a file or toggles a folder; ?file opens its folders", async () => {
    const { user } = await openEditor({ url: "/r/main/editor?file=notes%2Fold.c4v" });
    // The URL's file becomes the active tab in an effect, and its folders open in the next one.
    await waitFor(() => expect(row("notes").getAttribute("aria-expanded")).toBe("true"));
    expect(row("notes/old.c4v").getAttribute("aria-selected")).toBe("true");

    await user.click(row("departments/einkauf"));
    expect(row("departments/einkauf").getAttribute("aria-expanded")).toBe("true");
    await user.click(row("departments/einkauf/einkauf.c4v"));
    await waitFor(() => expect(editorProps().path).toBe("departments/einkauf/einkauf.c4v"));
  });
});

describe("narrow layout", () => {
  test("the Dateien button opens and closes the file list it controls", async () => {
    const { user } = await openEditor();
    const button = screen.getByRole("button", { name: "Dateien" });
    const list = document.getElementById(button.getAttribute("aria-controls") ?? "");
    expect(list?.contains(tree())).toBe(true);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(list?.classList.contains("hidden")).toBe(true);

    await user.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(list?.classList.contains("hidden")).toBe(false);

    // Wider, the button is not drawn (jsdom draws nothing): a pick keeps the list.
    await user.click(row(SYSTEMS));
    expect(tabs()).toContain("systems.c4v");
    expect(button.getAttribute("aria-expanded")).toBe("true");

    await user.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(list?.classList.contains("hidden")).toBe(true);
  });
});

describe("tabs", () => {
  test("open files are tabs; arrows switch, Delete and × close", async () => {
    const { user } = await openEditor();
    await user.click(row(SYSTEMS));
    await user.click(row(ACTORS));
    await waitFor(() => expect(editorProps().path).toBe(ACTORS));
    expect(tabs()).toEqual(["c4visual.json", "systems.c4v", "actors.c4v"]);
    const selected = screen.getByRole("tab", { selected: true });
    expect(selected.textContent).toContain("actors.c4v");
    expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(selected.id);

    key(selected, "ArrowLeft");
    await waitFor(() => expect(editorProps().path).toBe(SYSTEMS));
    expect(document.activeElement).toBe(screen.getByRole("tab", { selected: true }));
    key(screen.getByRole("tab", { selected: true }), "Home");
    await waitFor(() => expect(editorProps().path).toBe("c4visual.json"));
    key(screen.getByRole("tab", { selected: true }), "Delete");
    await waitFor(() => expect(tabs()).toEqual(["systems.c4v", "actors.c4v"]));
    await waitFor(() => expect(editorProps().path).toBe(SYSTEMS));

    await user.click(screen.getByTitle("Schließen"));
    expect(tabs()).toEqual(["actors.c4v"]);
    await waitFor(() => expect(editorProps().path).toBe(ACTORS));
    await user.click(screen.getByTitle("Schließen"));
    expect(tabs()).toEqual([]);
    expect(screen.getByText("Keine Datei geöffnet. Wählen Sie eine unter Dateien.")).toBeTruthy();
    await user.click(row(SYSTEMS));
    expect(tabs()).toEqual(["systems.c4v"]);
  });

  test("Delete on the last tab hands the focus to the file list", async () => {
    await openEditor();
    expect(tabs()).toEqual(["c4visual.json"]);
    const tab = screen.getByRole("tab", { selected: true });
    act(() => tab.focus());
    key(tab, "Delete");
    await waitFor(() => expect(tabs()).toEqual([]));
    expect(document.activeElement).toBe(
      tree().querySelector('[role="treeitem"][tabindex="0"]'),
    );
  });

  test("a path with a space: the tab panel is still labelled by its tab", async () => {
    const spaced = "catalog/Mein System.c4v";
    await openEditor({
      url: `/r/main/editor?file=${encodeURIComponent(spaced)}`,
      workspace: { ...WORKSPACE, files: new Map([...FILES, [spaced, 'system mes "MES"\n']]) },
    });
    await waitFor(() => expect(editorProps().path).toBe(spaced));
    const tab = screen.getByRole("tab", { selected: true });
    const labelledBy = screen.getByRole("tabpanel").getAttribute("aria-labelledby") ?? "";
    expect(labelledBy).not.toMatch(/\s/);
    expect(document.getElementById(labelledBy)).toBe(tab);
    expect(screen.getByRole("tabpanel", { name: "Mein System.c4v" })).toBeDefined();
  });
});

describe("new, rename and delete", () => {
  test("a new file: the folder is suggested, invalid paths are refused, the file opens", async () => {
    const { user } = await openEditor();
    act(() => row(SYSTEMS).focus());
    await user.click(screen.getByRole("button", { name: "Neue Datei" }));
    const dialog = screen.getByRole("dialog", { name: "Neue Datei" });
    const field = within(dialog).getByRole("textbox", { name: "Pfad" }) as HTMLInputElement;
    expect(field.value).toBe("catalog/");

    // Typed as a whole (the keystrokes are user-event's business), checked as typed.
    const refused = async (path: string, text: string | RegExp) => {
      fireEvent.change(field, { target: { value: path } });
      expect(field.getAttribute("aria-invalid")).toBe("true");
      expect(within(dialog).getByRole("alert").textContent).toMatch(text);
    };
    await refused("../evil.c4v", /^Dieser Pfad ist nicht erlaubt/);
    await refused("catalog/.git/hooks.c4v", /^Dieser Pfad ist nicht erlaubt/);
    await refused("C:/catalog/x.c4v", /^Dieser Pfad ist nicht erlaubt/);
    await refused("README.md", /^Diese Datei gehört nicht zum Workspace/);
    await refused("catalog/x.bpmn", /^Diese Datei gehört nicht zum Workspace/);
    await refused(SYSTEMS, "Diese Datei gibt es schon.");
    await refused("catalog/systems.c4v/x.c4v", /^Unter diesem Pfad liegt schon ein Ordner/);
    await user.click(within(dialog).getByRole("button", { name: "Anlegen" }));
    expect(screen.getByRole("dialog", { name: "Neue Datei" })).toBeTruthy();
    expect(editorProps().files.has("catalog/systems.c4v/x.c4v")).toBe(false);

    await user.clear(field);
    await user.type(field, " catalog/it/interfaces.c4v {Enter}");

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const created = "catalog/it/interfaces.c4v";
    await waitFor(() => expect(editorProps().path).toBe(created));
    expect(editorProps().files.get(created)).toBe("");
    expect(rowPaths()).toContain(created);
    expect(within(row(created)).getByRole("img", { name: "ungespeichert" })).toBeTruthy();
    expect(within(row("catalog/it")).getByRole("img", { name: "ungespeichert" })).toBeTruthy();
    expect(tabs()).toEqual(["c4visual.json", "interfaces.c4v"]);
    expect(subtitle()).toMatch(/· 1 Datei ungespeichert$/);
  });

  test("F2 renames or moves the focused file; its tab follows; it counts once", async () => {
    const { user } = await openEditor({ url: "/r/main/editor?file=catalog%2Fsystems.c4v" });
    act(() => row(SYSTEMS).focus());
    key(row(SYSTEMS), "F2");
    const dialog = screen.getByRole("dialog", { name: "Umbenennen oder verschieben" });
    expect(dialog.textContent).toContain("catalog/systems.c4v bekommt einen neuen Pfad.");
    const field = within(dialog).getByRole("textbox", { name: "Pfad" }) as HTMLInputElement;
    expect(field.value).toBe(SYSTEMS);
    await user.click(within(dialog).getByRole("button", { name: "Umbenennen" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("Das ist der bisherige Pfad.");
    await user.clear(field);
    await user.type(field, ACTORS);
    expect(within(dialog).getByRole("alert").textContent).toBe("Diese Datei gibt es schon.");

    await user.clear(field);
    await user.type(field, "catalog/it/systems.c4v{Enter}");

    const moved = "catalog/it/systems.c4v";
    await waitFor(() => expect(editorProps().path).toBe(moved));
    expect(editorProps().files.get(moved)).toBe(FILES.get(SYSTEMS));
    expect(editorProps().files.has(SYSTEMS)).toBe(false);
    expect(tabs()).toEqual(["systems.c4v"]);
    expect(row(moved).getAttribute("aria-selected")).toBe("true");
    expect(subtitle()).toMatch(/· 1 Datei ungespeichert$/);

    // The editor shows the file again once its tab is back at the loaded path.
    discardConfirmed(screen.getByRole("button", { name: "Verwerfen" }));
    await waitFor(() => expect(editorProps().files).toEqual(FILES));
    expect(subtitle()).toBe("Arbeitskopie von main, geladen auf Stand 4f2c9a1");
  });

  test("the actions menu renames and deletes the open file; delete asks first", async () => {
    const { user } = await openEditor({ url: "/r/main/editor?file=catalog%2Factors.c4v" });
    await user.click(screen.getByRole("button", { name: "Dateiaktionen" }));
    await user.click(await screen.findByRole("menuitem", { name: /^Löschen/ }));
    const dialog = await screen.findByRole("dialog", { name: "Datei löschen?" });
    expect(dialog.textContent).toContain("catalog/actors.c4v wird mit dem nächsten Speichern");
    // A short confirm dialog's footer: the 1px top border of the leave dialogs.
    const cancel = within(dialog).getByRole("button", { name: "Abbrechen" });
    expect(cancel.parentElement?.className).toContain("border-t");
    await user.click(cancel);
    expect(editorProps().files.has(ACTORS)).toBe(true);

    act(() => row(ACTORS).focus());
    key(row(ACTORS), "Delete");
    await user.click(
      within(screen.getByRole("dialog", { name: "Datei löschen?" })).getByRole("button", {
        name: "Löschen",
      }),
    );
    await waitFor(() => expect(editorProps().files.has(ACTORS)).toBe(false));
    expect(rowPaths()).not.toContain(ACTORS);
    // The deleted file's tab is gone; the editor shows the default file again.
    await waitFor(() => expect(editorProps().path).toBe("c4visual.json"));
    expect(tabs()).toEqual(["c4visual.json"]);
    expect(subtitle()).toMatch(/· 1 Datei ungespeichert$/);

    await user.click(screen.getByRole("button", { name: "Dateiaktionen" }));
    await user.click(await screen.findByRole("menuitem", { name: /^Umbenennen oder verschieben/ }));
    expect(
      (
        within(screen.getByRole("dialog", { name: "Umbenennen oder verschieben" })).getByRole(
          "textbox",
          { name: "Pfad" },
        ) as HTMLInputElement
      ).value,
    ).toBe("c4visual.json");
  });

  test("F2 on a folder row renames the folder: every file moves, their tabs follow", async () => {
    const { user } = await openEditor({
      url: "/r/main/editor?file=departments%2Fvertrieb%2Fvertrieb.c4v",
    });
    act(() => row("departments/vertrieb").focus());
    key(row("departments/vertrieb"), "F2");
    const dialog = screen.getByRole("dialog", { name: "Umbenennen oder verschieben" });
    expect(dialog.textContent).toContain(
      "Der Ordner departments/vertrieb bekommt einen neuen Pfad, mit den 2 Dateien darin.",
    );
    const field = within(dialog).getByRole("textbox", { name: "Pfad" }) as HTMLInputElement;
    expect(field.value).toBe("departments/vertrieb");
    expect(within(dialog).getByText(/^Der neue Pfad des Ordners/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Umbenennen" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("Das ist der bisherige Pfad.");
    // Each file's new path is checked as a new file's path would be.
    fireEvent.change(field, { target: { value: "vertrieb" } });
    expect(within(dialog).getByRole("alert").textContent).toMatch(
      /^vertrieb\/processes\/o2c\.bpmn gehörte dann nicht zum Workspace/,
    );
    fireEvent.change(field, { target: { value: "departments/einkauf/einkauf.c4v" } });
    expect(within(dialog).getByRole("alert").textContent).toMatch(
      /^Für departments\/einkauf\/einkauf\.c4v\/processes\/o2c\.bpmn liegt am neuen Pfad/,
    );
    await user.click(within(dialog).getByRole("button", { name: "Umbenennen" }));
    expect(screen.getByRole("dialog", { name: "Umbenennen oder verschieben" })).toBeTruthy();

    await user.clear(field);
    await user.type(field, "departments/sales{Enter}");

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const moved = "departments/sales/vertrieb.c4v";
    await waitFor(() => expect(editorProps().path).toBe(moved));
    expect(editorProps().files.get(moved)).toBe(FILES.get(VERTRIEB));
    expect(editorProps().files.get("departments/sales/processes/o2c.bpmn")).toBe(
      "<definitions/>\n",
    );
    expect(rowPaths().filter((path) => path.includes("vertrieb/"))).toEqual([]);
    expect(tabs()).toEqual(["vertrieb.c4v"]);
    expect(row(moved).getAttribute("aria-selected")).toBe("true");
    expect(subtitle()).toMatch(/· 2 Dateien ungespeichert$/);

    discardConfirmed(screen.getByRole("button", { name: "Verwerfen" }));
    await waitFor(() => expect(editorProps().files).toEqual(FILES));
  });

  test("Delete on a folder row and the actions menu delete the folder; it asks once and lists its files", async () => {
    const { user } = await openEditor({
      url: "/r/main/editor?file=departments%2Fvertrieb%2Fvertrieb.c4v",
    });
    // The menu offers the focused folder besides the open file.
    act(() => row("departments/einkauf").focus());
    await user.click(screen.getByRole("button", { name: "Dateiaktionen" }));
    expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual([
      "Umbenennen oder verschiebenF2",
      "LöschenEntf",
      "Ordner einkauf umbenennen oder verschieben",
      "Ordner einkauf löschen",
    ]);
    await user.click(screen.getByRole("menuitem", { name: "Ordner einkauf löschen" }));
    let dialog = await screen.findByRole("dialog", { name: "Ordner löschen?" });
    expect(dialog.textContent).toContain(
      "departments/einkauf wird mit dem nächsten Speichern gelöscht, mit der Datei darin.",
    );
    const listed = (element: HTMLElement) =>
      within(within(element).getByRole("list", { name: "Dateien im Ordner" }))
        .getAllByRole("listitem")
        .map((item) => item.textContent);
    expect(listed(dialog)).toEqual(["departments/einkauf/einkauf.c4v"]);
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    expect(editorProps().files.has("departments/einkauf/einkauf.c4v")).toBe(true);

    act(() => row("departments/vertrieb").focus());
    key(row("departments/vertrieb"), "Delete");
    dialog = screen.getByRole("dialog", { name: "Ordner löschen?" });
    expect(dialog.textContent).toContain("mit den 2 Dateien darin.");
    expect(listed(dialog)).toEqual(["departments/vertrieb/processes/o2c.bpmn", VERTRIEB]);
    await user.click(within(dialog).getByRole("button", { name: "Löschen" }));

    await waitFor(() => expect(editorProps().files.has(VERTRIEB)).toBe(false));
    expect(editorProps().files.has("departments/vertrieb/processes/o2c.bpmn")).toBe(false);
    expect(rowPaths().filter((path) => path.startsWith("departments/vertrieb"))).toEqual([]);
    // The open file was in it: its tab is gone, the editor shows the default file again.
    await waitFor(() => expect(editorProps().path).toBe("c4visual.json"));
    expect(tabs()).toEqual(["c4visual.json"]);
    expect(subtitle()).toMatch(/· 2 Dateien ungespeichert$/);
  });

  test("viewers get no file actions, and F2 and Delete do nothing", async () => {
    await openEditor({ role: "viewer" });
    expect(screen.queryByRole("button", { name: "Neue Datei" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Dateiaktionen" })).toBeNull();
    act(() => row(SYSTEMS).focus());
    key(row(SYSTEMS), "F2");
    key(row(SYSTEMS), "Delete");
    act(() => row("catalog").focus());
    key(row("catalog"), "F2");
    key(row("catalog"), "Delete");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("on an empty main the first file is c4visual.json", async () => {
    // The warm-up and earlier tests opened main's c4visual.json, whose props would pass below.
    surface.props = undefined;
    const { user } = await renderApp({
      workspace: "ref_not_found",
      url: "/r/main/editor",
      session: session({ role: "expert" }),
    });
    await screen.findByText("main hat noch keine Dateien.");
    expect(screen.getByText("Noch keine Dateien.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Neue Datei" }));
    const dialog = screen.getByRole("dialog", { name: "Neue Datei" });
    expect((within(dialog).getByRole("textbox", { name: "Pfad" }) as HTMLInputElement).value).toBe(
      "c4visual.json",
    );
    await user.click(within(dialog).getByRole("button", { name: "Anlegen" }));

    await waitFor(() => expect(surface.props?.path).toBe("c4visual.json"));
    await workingCopySettled();
    expect(JSON.parse(editorProps().files.get("c4visual.json") ?? "")).toEqual({
      dslVersion: "0",
    });
    expect(subtitle()).toBe("Arbeitskopie von main, noch ohne Stand · 1 Datei ungespeichert");
  });
});

describe("markers", () => {
  test("findings of the working copy as letter chips, summed into folders; ignored files", async () => {
    await openEditor();
    key(row("notes"), "ArrowRight");
    expect(row("notes/old.c4v").className).toMatch(/text-text-muted/);
    expect(within(row("notes/old.c4v")).getByText("ignoriert")).toBeTruthy();
    expect(within(row(ACTORS)).queryByText("ignoriert")).toBeNull();

    // Deleting the system leaves the actor's `uses erp` unresolved (C4V-REF-001, an error).
    act(() => editorProps().onChange(SYSTEMS, "// gone\n"));
    await workingCopySettled();
    const chip = within(row(ACTORS)).getByRole("img", { name: "1 Fehler" });
    expect(chip.textContent).toBe("F 1");
    expect(chip.className).toMatch(/text-error-text/);
    expect(within(row("catalog")).getByRole("img", { name: "1 Fehler" })).toBeTruthy();
    expect(within(row(SYSTEMS)).getByRole("img", { name: "ungespeichert" })).toBeTruthy();
    expect(within(row("catalog")).getByRole("img", { name: "ungespeichert" })).toBeTruthy();
    expect(within(row("departments")).queryByRole("img", { name: "ungespeichert" })).toBeNull();
    // Not by colour alone: the row's name says it.
    expect(row(ACTORS).textContent).toBe("actors.c4vF 1");

    act(() => editorProps().onChange(SYSTEMS, FILES.get(SYSTEMS) ?? ""));
    await workingCopySettled();
    expect(within(row(ACTORS)).queryByRole("img", { name: "1 Fehler" })).toBeNull();
    expect(within(row("catalog")).queryByRole("img", { name: "ungespeichert" })).toBeNull();
  });

  test("a polite live region says the working copy's findings when they change", async () => {
    await openEditor();
    // The tiny workspace has findings of its own (also one without a file, which the tree omits;
    // `notes/old.c4v` is C4V-FILE-006, the `.bpmn` no process names C4V-PR-008).
    const before = "Befunde der Arbeitskopie: 4 Fehler, 2 Warnungen, 1 Hinweis";
    const region = screen.getByText(before);
    expect(region.getAttribute("role")).toBe("status");
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.className).toMatch(/sr-only/);

    // Without the system, its warning goes and the actor's `uses erp` is unresolved.
    act(() => editorProps().onChange(SYSTEMS, "// gone\n"));
    await workingCopySettled();
    await waitFor(() =>
      expect(region.textContent).toBe("Befunde der Arbeitskopie: 4 Fehler, 1 Warnung, 1 Hinweis"),
    );
    act(() => editorProps().onChange(SYSTEMS, FILES.get(SYSTEMS) ?? ""));
    await workingCopySettled();
    await waitFor(() => expect(region.textContent).toBe(before));
  });
});

describe("language client", () => {
  test("the surface gets the worker's language server; another file opens in a tab at its line", async () => {
    const { router } = await openEditor({
      url: `/r/main/editor?file=${encodeURIComponent(ACTORS)}`,
    });
    expect(typeof editorProps().languageServer).toBe("function");
    act(() => editorProps().onOpenFile(SYSTEMS, { line: 1, column: 8 }));
    await waitFor(() => expect(editorProps().path).toBe(SYSTEMS));
    expect(tabs()).toEqual(["actors.c4v", "systems.c4v"]);
    expect(editorProps()).toMatchObject({ line: 1, column: 8 });
    expect(router.state.location.search).toEqual({ file: SYSTEMS, line: 1, column: 8 });
  });

  test("a rename's keys are unsaved work of the working copy", async () => {
    await openEditor();
    const discard = screen.getByRole("button", { name: "Verwerfen" }) as HTMLButtonElement;
    expect(discard.disabled).toBe(true);
    // What F2 does: the keys first, then Monaco's edits, in one task.
    act(() => {
      editorProps().onRenamed({ "element:erp": "element:sap" });
      editorProps().onChange(SYSTEMS, 'system sap "ERP"\n');
      editorProps().onChange(ACTORS, 'actor kunde "Kunde" {\n  uses sap\n}\n');
    });
    await waitFor(() => expect(discard.disabled).toBe(false));
    discardConfirmed(discard);
    await waitFor(() => expect(discard.disabled).toBe(true));
  });

  test("a rename undone, or never applied, leaves no renamed keys behind", async () => {
    await openEditor();
    const discard = screen.getByRole("button", { name: "Verwerfen" }) as HTMLButtonElement;
    act(() => {
      editorProps().onRenamed({ "element:erp": "element:sap" });
      editorProps().onChange(SYSTEMS, 'system sap "ERP"\n');
      editorProps().onChange(ACTORS, 'actor kunde "Kunde" {\n  uses sap\n}\n');
    });
    await waitFor(() => expect(discard.disabled).toBe(false));
    // Ctrl+Z in both files: the texts are the loaded ones again, and so is the model.
    act(() => {
      editorProps().onChange(SYSTEMS, FILES.get(SYSTEMS) ?? "");
      editorProps().onChange(ACTORS, FILES.get(ACTORS) ?? "");
    });
    await waitFor(() => expect(discard.disabled).toBe(true));

    // The server answered, but Monaco applied nothing (the rename was cancelled).
    act(() => editorProps().onRenamed({ "element:erp": "element:sap" }));
    await waitFor(() => expect(discard.disabled).toBe(true));
  });
});

// --- no hard-coded strings ---------------------------------------------------------------------

function mark(node: unknown): unknown {
  return typeof node === "string"
    ? `⟦${node}⟧`
    : Object.fromEntries(
        Object.entries(node as object).map(([name, value]) => [name, mark(value)]),
      );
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

/** Paths, folder names, refs and commits are data; `<Trans>` cuts `Strg+M` out of its text. */
const DATA =
  /^(?:main|DM|C4visual|4f2c9a1|[\w./-]+\.(?:c4v|bpmn|json)|catalog|departments|einkauf|vertrieb|notes|Strg\+M|\(Windows\/Linux\),|Control\+Shift\+M|●|×)$/;

/**
 * A finding row's code, message and location in the diagnostics panel: the message comes from the
 * `diagnostics` namespace (`@c4visual/diagnostic-text`, tested there), code and location are data.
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
  test("tree, tabs, the actions menu and the file dialogs", async () => {
    surface.props = undefined;
    const { user } = await renderApp({
      i18n: markedI18n(),
      workspace: WORKSPACE,
      url: "/r/main/editor",
      session: session({ role: "expert" }),
    });
    await shown(() => surface.props);
    await workingCopySettled();
    act(() => editorProps().onChange(SYSTEMS, "// gone\n"));
    await workingCopySettled();
    await waitFor(() => expect(row(ACTORS).querySelector('[role="img"]')).not.toBeNull());
    expect(unmarkedTexts(document.body)).toEqual([]);

    await user.click(screen.getByRole("button", { name: /Dateiaktionen/ }));
    await screen.findAllByRole("menuitem");
    expect(unmarkedTexts(document.body)).toEqual([]);
    await user.keyboard("{Escape}");

    // A folder row's menu entries and dialogs; `notes` is data.
    act(() => row("notes").focus());
    await user.click(screen.getByRole("button", { name: /Dateiaktionen/ }));
    await screen.findAllByRole("menuitem");
    expect(unmarkedTexts(document.body)).toEqual([]);
    await user.keyboard("{Escape}");

    for (const [path, shortcut] of [
      [SYSTEMS, "F2"],
      [SYSTEMS, "Delete"],
      ["notes", "F2"],
      ["notes", "Delete"],
    ] as const) {
      act(() => row(path).focus());
      key(row(path), shortcut);
      const dialog = await screen.findByRole("dialog");
      const field = within(dialog).queryByRole("textbox");
      if (field !== null) fireEvent.change(field, { target: { value: "../x.c4v" } });
      expect(unmarkedTexts(document.body)).toEqual([]);
      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
    await user.click(screen.getByRole("button", { name: /Neue Datei/ }));
    await screen.findByRole("dialog");
    expect(unmarkedTexts(document.body)).toEqual([]);
  });
});
