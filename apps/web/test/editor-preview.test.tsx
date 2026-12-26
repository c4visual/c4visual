// The editor's live preview and diagnostics panel (editor-live-preview) on the editor page, with
// Monaco's surface stubbed (as in editor.test.tsx) and the working copy compiled in process (jsdom
// has no Worker): the declaration at the cursor picks the view, a compile of the working copy
// updates the preview and the panel (the delta against the loaded commit), the pin keeps the
// view, and a finding's location opens its place in the editor.
//
// Every wait ends on the page's state, not on `findBy*`'s one second: the file warms
// the editor up once at module level (`warmUpEditor`), a test waits until the surface has mounted
// and the working copy has compiled (`editorSettled`, `workingCopySettled`) and until the preview
// has drawn its view (`shown`), which ELK lays out on the main thread in jsdom.
import { compile } from "@c4visual/engine";
import type { ElementKey, RenamedKeys } from "@c4visual/model";
import { act, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useRef } from "react";
import { describe, expect, test, vi } from "vitest";
import { LSPErrorCodes, ResponseError } from "vscode-languageserver-protocol";
import {
  type CursorDeclaration,
  createDeclarationTracker,
} from "../src/features/editor/language-client/declaration-tracker";
import type { LanguageClient } from "../src/features/editor/language-client/lsp-client";
import type { CodeEditorProps } from "../src/features/editor/monaco/code-editor";
import { editorSettled, warmUpEditor } from "./editor-warm-up";
import { json, renderApp, session } from "./helpers";
import { holds, queriesSettled, shown } from "./settle";
import { workingCopySettled } from "./working-copy-probe";

/** A place the surface revealed: what CodeEditor's open effect hands the session. */
interface Revealed {
  readonly path: string;
  readonly line?: number;
  readonly column?: number;
  readonly endLine?: number;
  readonly endColumn?: number;
}

const surface = vi.hoisted(() => ({
  props: undefined as CodeEditorProps | undefined,
  revealed: [] as Revealed[],
}));

vi.mock("../src/features/editor/monaco/code-editor", () => ({
  CodeEditor: function StubEditor(props: CodeEditorProps) {
    surface.props = props;
    const first = useRef(props);
    useEffect(() => first.current.onReady({ locale: first.current.locale }), []);
    // Runs when CodeEditor's open effect runs (the same dependencies) and records the place.
    const { path = "", line, column, endLine, endColumn, reveal } = props;
    useEffect(() => {
      void reveal;
      if (line !== undefined) surface.revealed.push({ path, line, column, endLine, endColumn });
    }, [path, line, column, endLine, endColumn, reveal]);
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

const BASE = await compile(FILES);

/** What the per-ref routes serve: the loaded commit and the server's compile of it. */
const WORKSPACE = { result: BASE, files: FILES, commit: COMMIT };

// The file's first editor imports the page and the working copy's compile cold.
await warmUpEditor(WORKSPACE);

/** The ERP renamed for display, and a second system nobody uses (C4V-SYS-002, an info). */
const EDITED =
  'system erp "ERP-System" {\n  owner vertrieb\n}\n\nsystem crm "CRM" {\n  owner vertrieb\n}\n';

function editorProps(): CodeEditorProps {
  if (surface.props === undefined) throw new Error("the editor surface did not render");
  return surface.props;
}

async function openEditor(url = `/r/main/editor?file=${encodeURIComponent(SYSTEMS)}`) {
  surface.props = undefined;
  surface.revealed = [];
  const app = await renderApp({ url, session: session({ role: "expert" }), workspace: WORKSPACE });
  await editorSettled();
  // The panel compared the working copy's compile with the loaded commit.
  await inPanel("Keine neuen und keine behobenen Befunde.");
  return app;
}

/** The panel's text `text` (or a match of it), once it is shown. */
function inPanel(text: string | RegExp): Promise<HTMLElement> {
  return shown(() => {
    const region = screen.queryByRole("region", { name: "Diagnosen" });
    return region === null ? null : within(region).queryByText(text);
  });
}

/** The panel's location button `name` of a finding, once it is shown. */
function locationShown(name: string): Promise<HTMLElement> {
  return shown(() => {
    const region = screen.queryByRole("region", { name: "Diagnosen" });
    return region === null ? null : within(region).queryByRole("button", { name });
  });
}

/** The preview's drawn view `name` ("Vorschau: …"), once ELK has laid it out. */
function canvasShown(name: string): Promise<HTMLElement> {
  return shown(() => {
    const region = screen.queryByRole("region", { name: /^Vorschau/ });
    return region === null ? null : within(region).queryByLabelText(name);
  });
}

/** The working copy compiles `text` as `path`'s new content; waits until it has. */
async function edited(path: string, text: string): Promise<void> {
  act(() => editorProps().onChange(path, text));
  await workingCopySettled();
}

/** The stub reports the declaration at the cursor, as the tracker in the real surface does. */
function cursorIn(path: string, key: ElementKey, kind: string) {
  const range = { start: { line: 0, character: 0 }, end: { line: 2, character: 1 } };
  act(() => editorProps().onDeclaration({ path, declaration: { key, kind, range } }));
}

function preview(): HTMLElement {
  return screen.getByRole("region", { name: /^Vorschau/ });
}

function panel(): HTMLElement {
  return screen.getByRole("region", { name: "Diagnosen" });
}

/** The meta line under the preview's header. */
function meta(): string {
  return within(preview()).getByText(/·/, { selector: "p" }).textContent ?? "";
}

describe("the live preview", () => {
  test("the declaration at the cursor picks the view; a compile updates preview and panel", async () => {
    await openEditor();
    expect(within(preview()).getByText(/Setzen Sie den Cursor in eine Deklaration/)).toBeTruthy();
    expect(within(panel()).getByText("0 neue Fehler").getAttribute("data-tone")).toBe("ok");
    expect(within(panel()).getByText("0 neu")).toBeTruthy();
    expect(within(panel()).getByText("0 behoben")).toBeTruthy();
    expect(within(panel()).getByText("4f2c9a1").parentElement?.textContent).toBe(
      "gegenüber Stand 4f2c9a1",
    );

    cursorIn(SYSTEMS, "element:erp", "system");
    expect(within(preview()).getByText("element:erp")).toBeTruthy();
    expect(meta()).toBe("Systemkontext ERP · folgt dem Cursor");
    // The breadcrumb under the tabs names the declaration.
    const panelOfTabs = screen.getByRole("tabpanel", { name: "systems.c4v" });
    expect(within(panelOfTabs).getByText("system erp")).toBeTruthy();
    const canvas = await canvasShown("Vorschau: Systemkontext ERP");
    expect(within(canvas).getByText("ERP")).toBeTruthy();
    expect(within(preview()).getByText("Auswahl").nextElementSibling?.textContent).toBe("erp");

    // The working copy compiles the edit: a new finding in the panel, the new name in the view.
    await edited(SYSTEMS, EDITED);
    await inPanel("1 neu");
    expect(within(panel()).getByText("0 neue Fehler")).toBeTruthy();
    const row = within(panel()).getByText("C4V-SYS-002").closest("tr");
    expect(row?.getAttribute("data-state")).toBe("introduced");
    expect(within(row as HTMLElement).getByText("neu")).toBeTruthy();
    expect(meta()).toBe("Systemkontext ERP-System · folgt dem Cursor");
    // The previous graph stays while the next one is derived.
    expect(within(preview()).queryByText("Ansicht wird berechnet …")).toBeNull();
    const updated = await canvasShown("Vorschau: Systemkontext ERP-System");
    await shown(() => within(updated).queryByText("ERP-System"));

    // Alle: every finding of the working copy, the new one marked.
    await act(async () =>
      within(panel())
        .getByRole("button", { name: `Alle · ${BASE.diagnostics.length + 1}` })
        .click(),
    );
    expect(within(panel()).getAllByRole("row").length).toBeGreaterThan(1);
  });

  test("a pin keeps the view while the cursor moves on; unpinned it follows again", async () => {
    await openEditor();
    cursorIn(SYSTEMS, "element:erp", "system");
    const pin = within(preview()).getByRole("button", { name: "Anheften" });
    expect(pin.getAttribute("aria-pressed")).toBe("false");
    await act(async () => pin.click());

    expect(screen.getByRole("region", { name: "Vorschau, angeheftet" })).toBeTruthy();
    const pinned = within(preview()).getByRole("button", { name: "Angeheftet" });
    expect(pinned.getAttribute("aria-pressed")).toBe("true");
    expect(meta()).toBe("Systemkontext ERP · angeheftet, der Cursor steht in systems.c4v");

    cursorIn(VERTRIEB, "org:vertrieb", "department");
    expect(within(preview()).getByText("element:erp")).toBeTruthy();
    expect(meta()).toMatch(/^Systemkontext ERP · angeheftet/);

    await act(async () => pinned.click());
    expect(within(preview()).getByText("org:vertrieb")).toBeTruthy();
    expect(meta()).toBe("Landschaft Vertrieb · folgt dem Cursor");
  });

  test("outside a declaration the preview stays with the last one", async () => {
    await openEditor();
    cursorIn(SYSTEMS, "element:erp", "system");
    act(() => editorProps().onDeclaration({ path: "c4visual.json", declaration: null }));
    expect(meta()).toBe("Systemkontext ERP · folgt dem Cursor");
    // A key the model does not have yet (typed): still the last view.
    cursorIn(SYSTEMS, "element:er" as ElementKey, "system");
    expect(within(preview()).getByText("element:erp")).toBeTruthy();
  });

  test("after a ref switch the preview never keeps the other ref's declaration", async () => {
    // The scenario has no `erp`: its system is `sap`.
    const scenario = "scenario/soll";
    const files = new Map([
      ...FILES,
      ["catalog/actors.c4v", 'actor kunde "Kunde" {\n  uses sap\n}\n'],
      [SYSTEMS, 'system sap "SAP" {\n  owner vertrieb\n}\n'],
    ]);
    const result = await compile(files);
    const commit = `9b3d0e2${"0".repeat(33)}`;
    const route = `/api/v1/refs/${encodeURIComponent(scenario)}/`;
    surface.props = undefined;
    const app = await renderApp({
      url: `/r/main/editor?file=${encodeURIComponent(SYSTEMS)}`,
      session: session({ role: "expert" }),
      workspace: WORKSPACE,
      routes: ({ method, url }) => {
        if (method !== "GET" || !url.startsWith(route)) return undefined;
        const rest = url.slice(route.length).split("?")[0];
        if (rest === "workspace") {
          return json(200, {
            commit,
            files: [...files].map(([path, content]) => ({ path, content })),
          });
        }
        if (rest === "diagnostics") return json(200, { commit, diagnostics: result.diagnostics });
        if (rest === "model") {
          const { model, stepSequences, bpmnCoverage } = result;
          return json(200, { commit, model, stepSequences, bpmnCoverage });
        }
        return undefined;
      },
    });
    await editorSettled();
    await inPanel("Keine neuen und keine behobenen Befunde.");
    cursorIn(SYSTEMS, "element:erp", "system");
    expect(meta()).toBe("Systemkontext ERP · folgt dem Cursor");

    // A clean working copy: the switch asks nothing.
    act(() => void app.router.navigate({ to: "/r/$ref/editor", params: { ref: scenario } }));
    await waitFor(() => expect(editorProps().files.get(SYSTEMS)).toBe(files.get(SYSTEMS)));
    await workingCopySettled();
    await queriesSettled(app.queryClient);
    expect(within(preview()).queryByText("element:erp")).toBeNull();
    expect(within(preview()).getByText(/Setzen Sie den Cursor in eine Deklaration/)).toBeTruthy();
  });
  test("an answer that is no declaration shows no breadcrumb instead of crashing", async () => {
    await openEditor();
    // The surface's tracker, on a client whose answers are a declaration, then the cancelled
    // request's error object Langium returns as a result, then an object without a key.
    const answers: unknown[] = [
      {
        key: "element:erp",
        kind: "system",
        range: { start: { line: 0, character: 0 }, end: { line: 2, character: 1 } },
      },
      new ResponseError(LSPErrorCodes.RequestCancelled, "The request has been cancelled."),
      { kind: "system" },
    ];
    const client = {
      declarationAt: async () => answers.shift(),
    } as unknown as LanguageClient;
    const reported: CursorDeclaration[] = [];
    const tracker = createDeclarationTracker(
      (found) => {
        reported.push(found);
        editorProps().onDeclaration(found);
      },
      { delayMs: 1 },
    );
    const at = (line: number) => ({
      uri: `c4visual:/${SYSTEMS}`,
      path: SYSTEMS,
      position: { line, character: 0 },
      c4v: true,
    });
    const tabPanel = () => screen.getByRole("tabpanel", { name: "systems.c4v" });
    tracker.connect(client);

    await act(async () => tracker.move(at(0)));
    await shown(() => within(tabPanel()).queryByText("system erp"));
    for (const line of [1, 2]) {
      await act(async () => tracker.move(at(line)));
      await holds(() => reported.length === line + 1);
      expect(reported[line]?.declaration).toBeNull();
      expect(within(tabPanel()).queryByText("system erp")).toBeNull();
      expect(screen.queryByText(/Etwas ist schiefgelaufen/)).toBeNull();
      // The preview stays with the last declaration.
      expect(meta()).toBe("Systemkontext ERP · folgt dem Cursor");
    }
    tracker.dispose();
  });

  test("a pin stays on its view when the pinned declaration leaves the newest model", async () => {
    const app = await openEditor();
    cursorIn(SYSTEMS, "element:erp", "system");
    await canvasShown("Vorschau: Systemkontext ERP");
    await act(async () => within(preview()).getByRole("button", { name: "Anheften" }).click());

    // The id is being typed: the newest compile has `element:erpx`, not the pinned `element:erp`.
    await edited(SYSTEMS, 'system erpx "ERP" {\n  owner vertrieb\n}\n');
    await inPanel(/^[1-9]\d* neu$/);
    // Whatever the preview derives for that compile has settled.
    await queriesSettled(app.queryClient);
    expect(within(preview()).getByText("element:erp")).toBeTruthy();
    expect(meta()).toMatch(/^Systemkontext ERP · angeheftet/);
    const canvas = within(preview()).getByLabelText("Vorschau: Systemkontext ERP");
    expect(within(canvas).getByText("ERP")).toBeTruthy();
    expect(
      within(preview()).queryByText(/gibt es in diesem Stand nicht|konnte nicht geladen/),
    ).toBeNull();
    expect(within(preview()).queryByRole("alert")).toBeNull();
  });

  test("a rename (F2) moves the pin to the new key", async () => {
    await openEditor();
    cursorIn(SYSTEMS, "element:erp", "system");
    await act(async () => within(preview()).getByRole("button", { name: "Anheften" }).click());
    cursorIn(VERTRIEB, "org:vertrieb", "department");

    act(() => {
      editorProps().onChange(SYSTEMS, 'system erpx "ERP X" {\n  owner vertrieb\n}\n');
      editorProps().onRenamed({ "element:erp": "element:erpx" } as RenamedKeys);
    });
    await workingCopySettled();
    expect(await shown(() => within(preview()).queryByText("element:erpx"))).toBeTruthy();
    expect(meta()).toMatch(/^Systemkontext ERP X · angeheftet/);
    await canvasShown("Vorschau: Systemkontext ERP X");
  });
});

describe("the diagnostics panel", () => {
  test("a click on a finding's location opens its file and selects the whole range", async () => {
    await openEditor("/r/main/editor");
    expect(editorProps().path).toBe("c4visual.json");
    await edited(SYSTEMS, EDITED);
    const location = await locationShown(`${SYSTEMS}:5`);
    await act(async () => location.click());

    // The new system's id `crm`.
    await holds(() => editorProps().line === 5);
    expect(editorProps()).toMatchObject({
      path: SYSTEMS,
      line: 5,
      column: 8,
      endLine: 5,
      endColumn: 11,
    });
    expect(screen.getByRole("tab", { name: /^systems\.c4v/, selected: true })).toBeTruthy();
  });

  test("a second click on the same finding selects its range again", async () => {
    await openEditor("/r/main/editor");
    await edited(SYSTEMS, EDITED);
    const location = await locationShown(`${SYSTEMS}:5`);
    const crm = { path: SYSTEMS, line: 5, column: 8, endLine: 5, endColumn: 11 };
    await act(async () => location.click());
    await holds(() => surface.revealed.length === 1);
    expect(surface.revealed).toEqual([crm]);
    const first = editorProps().reveal;
    expect(first).toEqual(expect.any(Number));
    // A click: Monaco takes the focus after it selects the range.
    expect(editorProps().revealFocus).toBe(true);

    // The cursor moves away; the URL still names the finding's range.
    act(() => editorProps().onCursor({ line: 1, column: 1 }));
    await act(async () => location.click());

    // The same URL, a new reveal: the range is selected again.
    await holds(() => surface.revealed.length === 2);
    expect(surface.revealed).toEqual([crm, crm]);
    expect(editorProps()).toMatchObject(crm);
    expect(editorProps().reveal).not.toBe(first);
    expect(editorProps().revealFocus).toBe(true);
  });

  test("a pasted link with ?line reveals the place but does not take the focus", async () => {
    await openEditor(`/r/main/editor?file=${encodeURIComponent(SYSTEMS)}&line=1&column=8`);
    await holds(() => surface.revealed.length === 1);
    expect(surface.revealed).toEqual([{ path: SYSTEMS, line: 1, column: 8 }]);
    expect(editorProps().reveal).toBeUndefined();
    expect(editorProps().revealFocus).toBe(false);
  });
});

test("a collapsed legend and large live view preserve the unsaved working copy", async () => {
  const { user } = await openEditor();
  cursorIn(SYSTEMS, "element:erp", "system");
  await canvasShown("Vorschau: Systemkontext ERP");
  const toggle = within(preview()).getByRole("button", { name: "Legende anzeigen" });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(preview().querySelector("[data-legend]")).toBeNull();
  await user.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(preview().querySelector("[data-legend]")).not.toBeNull();
  await user.click(toggle);
  await edited(SYSTEMS, EDITED);
  await canvasShown("Vorschau: Systemkontext ERP-System");
  const opener = within(preview()).getByRole("button", { name: "Vorschau groß öffnen" });
  await user.click(opener);
  const dialog = screen.getByRole("dialog", { name: "Systemkontext ERP-System" });
  expect(within(dialog).getByLabelText("Große Vorschau: Systemkontext ERP-System")).toBeTruthy();
  expect(within(dialog).queryByText("Systemkontext ERP")).toBeNull();
  await user.keyboard("{Escape}");
  await holds(() => document.activeElement === opener);
  expect(editorProps().files.get(SYSTEMS)).toBe(EDITED);
});

test.each(["https://preview.example.invalid/docs", "javascript:alert(1)"])(
  "preview facts show maintained URL safely: %s",
  async (url) => {
    await openEditor();
    cursorIn(SYSTEMS, "element:erp", "system");
    const initial = FILES.get(SYSTEMS);
    if (initial === undefined) throw new Error("missing systems fixture");
    await edited(SYSTEMS, initial.replace("{", `{\n  url "${url}"`));
    await shown(() => within(preview()).queryByText(url));
    const link = within(preview()).queryByRole("link", { name: url });
    expect(link !== null).toBe(url.startsWith("https:"));
    if (link !== null) expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  },
);
