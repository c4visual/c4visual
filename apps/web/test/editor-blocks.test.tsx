// biome-ignore-all lint/suspicious/noTemplateCurlyInString: snippet tab stops, not template literals.
// The editor's „Bausteine | Elemente“ panel with Monaco's surface stubbed (as
// in editor.test.tsx): the rail and the open panel, remembered per browser; the groups at the
// cursor's place with the notes where a group belongs; the hover card; a click inserts the
// template's snippet (with the placeholders' words) or an element's path through the surface's
// `insertRequest`; what fits the reference position at the cursor comes first. Readers and full
// screen have no panel. The layout's breakpoints are editor-layout.test.ts's, the pixel layout at
// 1920 and 1280 e2e/writes/editor-layout.spec.ts's. The working copy compiles in process.
import type { CompileResult } from "@c4visual/engine";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useRef } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  EDITOR_BLOCKS_OPEN_LAYOUT,
  EDITOR_BLOCKS_RAIL_LAYOUT,
} from "../src/features/editor/editor-layout";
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
const CONTROLLING = "departments/controlling/kennzahlen.c4v";

const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [SYSTEMS, 'system erp "ERP" {\n  module vertrieb "Vertrieb"\n}\n\nsystem crm "CRM"\n'],
  [CONTROLLING, 'department controlling "Controlling" {\n\n}\n'],
]);

const WORKSPACE = { result: {} as CompileResult, files: FILES, commit: COMMIT };

await warmUpEditor(WORKSPACE);

const STORAGE_KEY = "c4v.editorBlocks";

beforeEach(() => localStorage.removeItem(STORAGE_KEY));
afterEach(() => localStorage.removeItem(STORAGE_KEY));

function editorProps(): CodeEditorProps {
  if (surface.props === undefined) throw new Error("the editor surface did not render");
  return surface.props;
}

async function openEditor(path: string, role: "viewer" | "expert" = "expert", extra = "") {
  surface.props = undefined;
  const url = `/r/main/editor?file=${encodeURIComponent(path)}${extra}`;
  const app = await renderApp({ workspace: WORKSPACE, url, session: session({ role }) });
  await editorSettled();
  return app;
}

function workspace(): HTMLElement {
  const element = document.querySelector<HTMLElement>("[data-editor-workspace] > div:last-of-type");
  if (element === null) throw new Error("no workspace");
  return element;
}

function panel(): HTMLElement {
  return screen.getByRole("complementary", { name: "Bausteine und Elemente" });
}

/** The group headings and rows of „Bausteine“, with each group's note. */
function blockRows(): string[] {
  return [...panel().querySelectorAll<HTMLElement>("[data-block-group]")].flatMap((group) => [
    `# ${group.querySelector("[data-group-heading]")?.textContent ?? ""}`,
    ...[...group.querySelectorAll<HTMLElement>("[cmdk-item] b")].map((row) => row.textContent),
    ...[...group.querySelectorAll<HTMLElement>("p")].map((note) => `(${note.textContent})`),
  ]) as string[];
}

describe("the „Bausteine | Elemente“ panel", () => {
  test("a rail at first; open and collapsed as the user left it, remembered per browser", async () => {
    const { user, unmount } = await openEditor(SYSTEMS);
    const rail = screen.getByRole("navigation", { name: "Bausteine und Elemente" });
    expect(workspace().className).toBe(EDITOR_BLOCKS_RAIL_LAYOUT.workspace);
    expect(within(rail).getByRole("button", { name: "Elemente suchen" })).toBeDefined();
    await user.click(within(rail).getByRole("button", { name: "Bausteine öffnen" }));
    expect(localStorage.getItem(STORAGE_KEY)).toBe("open");
    expect(workspace().className).toBe(EDITOR_BLOCKS_OPEN_LAYOUT.workspace);
    // The tabs are the diagnostics panel's segmented control; the filter takes the focus.
    const tabs = within(panel()).getByRole("group", { name: "Bausteine oder Elemente" });
    expect(
      within(tabs).getByRole("button", { name: "Bausteine" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(document.activeElement).toBe(
      within(panel()).getByRole("combobox", { name: "Bausteine filtern" }),
    );
    unmount();

    // A new page in the same browser opens it again.
    await openEditor(SYSTEMS);
    await user.click(within(panel()).getByRole("button", { name: "Bausteine einklappen" }));
    expect(localStorage.getItem(STORAGE_KEY)).toBe("closed");
    expect(screen.getByRole("navigation", { name: "Bausteine und Elemente" })).toBeDefined();
  });

  test("a rail button's focus is taken once: a tab switch or leaving full screen keeps the focus", async () => {
    const { user, router } = await openEditor(SYSTEMS);
    const rail = screen.getByRole("navigation", { name: "Bausteine und Elemente" });
    await user.click(within(rail).getByRole("button", { name: "Bausteine öffnen" }));
    expect(document.activeElement).toBe(
      within(panel()).getByRole("combobox", { name: "Bausteine filtern" }),
    );
    // The tab toggle keeps the focus on itself.
    const elementsTab = within(panel()).getByRole("button", { name: "Elemente" });
    await user.click(elementsTab);
    expect(document.activeElement).toBe(elementsTab);
    const blocksTab = within(panel()).getByRole("button", { name: "Bausteine" });
    await user.click(blocksTab);
    expect(document.activeElement).toBe(blocksTab);

    // Full screen from the keys and back: the focus stays in the editor.
    const source = screen.getByRole("textbox", { name: /^Quelltext / });
    act(() => source.focus());
    const shiftAltV = () =>
      fireEvent.keyDown(document.activeElement ?? document.body, {
        key: "V",
        code: "KeyV",
        shiftKey: true,
        altKey: true,
      });
    shiftAltV();
    await waitFor(() => expect(router.state.location.search).toMatchObject({ full: 1 }));
    expect(screen.queryByRole("complementary", { name: "Bausteine und Elemente" })).toBeNull();
    shiftAltV();
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty("full"));
    expect(document.activeElement).not.toBe(
      within(panel()).getByRole("combobox", { name: "Bausteine filtern" }),
    );
  });

  test("at a catalog file's top level: what fits there, a note where the rest belongs", async () => {
    localStorage.setItem(STORAGE_KEY, "open");
    await openEditor(SYSTEMS);
    act(() => editorProps().onCursor({ line: 4, column: 1 }));
    expect(within(panel()).getByText("Am Cursor: Katalogdatei, oberste Ebene")).toBeDefined();
    expect(blockRows()).toEqual([
      "# Systeme",
      "System",
      "Zone und Anlage (OT)",
      "Anlage (OT)",
      "Bewertungsskala",
      "Systemanleitung",
      "# Schnittstellen",
      "Schnittstelle",
      "# Prozesse",
      "Fähigkeit",
      "Wertstrom",
      "(Prozesse selbst stehen in einer Abteilungsdatei.)",
      "# Stammdaten",
      "Stammdaten",
      "Bewegungsdaten",
      "# Kennzahlen und Berichte",
      "(Kennzahlen und Berichte stehen in einer Abteilungsdatei.)",
      "# Datenquellen",
      "Schema mit Tabelle",
      "# Organisation",
      "Unternehmen",
      "Akteur",
    ]);
    // Inside the system: its parts.
    act(() => editorProps().onCursor({ line: 2, column: 3 }));
    expect(within(panel()).getByText("system erp")).toBeDefined();
    expect(blockRows()).toContain("Modul");
    expect(blockRows()).toContain("Container");
    expect(blockRows()).not.toContain("System");
  });

  test("the hover card describes the filter, Esc dismisses it, and the pointer can move onto it", async () => {
    localStorage.setItem(STORAGE_KEY, "open");
    const { user } = await openEditor(SYSTEMS);
    act(() => editorProps().onCursor({ line: 4, column: 1 }));
    const filter = within(panel()).getByRole("combobox", { name: "Bausteine filtern" });
    await user.click(filter);
    const card = await screen.findByRole("tooltip");
    expect(filter.getAttribute("aria-describedby")).toBe(card.id);
    expect(card.textContent).toContain("system");

    // Esc hides it; the focus stays in the filter. Another row shows it again.
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(filter.hasAttribute("aria-describedby")).toBe(false);
    expect(document.activeElement).toBe(filter);
    await user.keyboard("{ArrowDown}");
    expect(await screen.findByRole("tooltip")).toBeDefined();

    // With the focus elsewhere, the pointer crosses from the list onto the card: it stays.
    act(() => screen.getByRole("textbox", { name: /^Quelltext / }).focus());
    const list = panel().querySelector<HTMLElement>("[cmdk-list]");
    if (list === null) throw new Error("no list");
    fireEvent.pointerEnter(list);
    fireEvent.pointerLeave(list);
    fireEvent.pointerEnter(screen.getByRole("tooltip"));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(screen.getByRole("tooltip")).toBeDefined();
    fireEvent.pointerLeave(screen.getByRole("tooltip"));
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  test("Escape dismisses the pointer-opened card with focus in the source editor", async () => {
    localStorage.setItem(STORAGE_KEY, "open");
    const { user } = await openEditor(SYSTEMS);
    act(() => editorProps().onCursor({ line: 4, column: 1 }));
    const filter = within(panel()).getByRole("combobox", { name: "Bausteine filtern" });
    await user.click(filter);
    await screen.findByRole("tooltip");
    const source = screen.getByRole("textbox", { name: /^Quelltext / });
    act(() => source.focus());
    const list = panel().querySelector<HTMLElement>("[cmdk-list]");
    if (list === null) throw new Error("no list");
    fireEvent.pointerEnter(list);
    expect(screen.getByRole("tooltip")).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(document.activeElement).toBe(source);
  });

  test("in a department block a click inserts the template with its words at the cursor's depth", async () => {
    localStorage.setItem(STORAGE_KEY, "open");
    const { user } = await openEditor(CONTROLLING);
    act(() => editorProps().onCursor({ line: 2, column: 1 }));
    expect(within(panel()).getByText("department controlling")).toBeDefined();
    const rows = blockRows();
    expect(rows.slice(0, 3)).toEqual(["# Systeme", "Lokales System", "# Schnittstellen"]);
    expect(rows).toContain("(Schemas und Tabellen stehen im Katalog (catalog/).)");
    expect(rows).toContain("Kennzahl aus Daten");
    expect(rows).toContain("Rolle");

    // The hover card: the template in the token colours, its tab stops marked.
    const item = within(panel())
      .getByText("Kennzahl aus Daten")
      .closest<HTMLElement>("[cmdk-item]");
    if (item === null) throw new Error("no row");
    fireEvent.pointerMove(item);
    fireEvent.pointerEnter(item.closest("[cmdk-list]") as HTMLElement);
    const card = await screen.findByRole("tooltip");
    expect(card.getAttribute("data-template-card")).toBe("measureFromData");
    expect(card.textContent).toContain('measure id "Name" {');
    expect(card.textContent).toContain("from daten.feld");
    expect(card.querySelector('[data-tab-stop="1"]')?.className).toContain("outline-accent-line");
    expect(card.querySelector('[data-tab-stop="6"]')?.className).toContain(
      "text-palette-pink-border",
    );

    await user.click(item);
    const request = editorProps().insertRequest;
    expect(request?.path).toBe(CONTROLLING);
    expect(request?.depth).toBe(1);
    expect(request?.snippet).toBe(
      'measure ${1:id} "${2:Name}" {\n\tdescription "${3:Was die Kennzahl misst}"\n\tunit "${4:EUR}"\n\tdirection ${5:up}\n\tfrom ${6:daten.feld}\n\taggregation ${7:sum}\n\ttime ${8:daten.datum}\n}',
    );
    // Another click is another request.
    await user.click(item);
    expect(editorProps().insertRequest?.id).toBe((request?.id ?? 0) + 1);
  });

  test("„Elemente“: what fits the reference at the cursor first; a click inserts the path", async () => {
    localStorage.setItem(STORAGE_KEY, "open");
    const { user } = await openEditor(SYSTEMS);
    await workingCopySettled();
    await user.click(within(panel()).getByRole("button", { name: "Elemente" }));
    expect(within(panel()).getByText("Am Cursor: keine Referenz")).toBeDefined();
    const search = within(panel()).getByRole("combobox", { name: "Elemente suchen" });
    await user.type(search, "vertrieb");
    await waitFor(() => expect(within(panel()).getByText("erp.vertrieb")).toBeDefined());
    expect(within(panel()).getByText("1 Treffer")).toBeDefined();

    // In a `system` statement the systems and modules fit: they come first, „passen hier“.
    act(() =>
      editorProps().onDeclaration({
        path: SYSTEMS,
        declaration: {
          key: "element:erp",
          kind: "system",
          range: { start: { line: 0, character: 0 }, end: { line: 2, character: 1 } },
          reference: { keyword: "system", accepts: ["system", "module"] },
        },
      }),
    );
    await user.clear(search);
    await user.type(search, "r");
    const headings = [...panel().querySelectorAll("[data-element-group] [data-group-heading]")].map(
      (heading) => heading.textContent,
    );
    expect(headings[0]).toBe("Systeme · passen hier");
    expect(within(panel()).getByText(/Treffer · was hier passt, steht oben/)).toBeDefined();
    await user.click(within(panel()).getByRole("option", { name: "crm einfügen" }));
    expect(editorProps().insertRequest).toMatchObject({ path: SYSTEMS, text: "crm" });
  });

  test("readers and the full screen have no panel", async () => {
    const { unmount } = await openEditor(SYSTEMS, "viewer");
    expect(screen.queryByRole("navigation", { name: "Bausteine und Elemente" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Bausteine und Elemente" })).toBeNull();
    unmount();
    localStorage.setItem(STORAGE_KEY, "open");
    await openEditor(SYSTEMS, "expert", "&full=1");
    expect(screen.queryByRole("complementary", { name: "Bausteine und Elemente" })).toBeNull();
  });
});
