// Links from the views and the diagnostics list into the editor: in Expert mode the
// properties panel's source line, its "Im Editor öffnen" and the diagnostics list's `file:line`
// open the editor on the same ref and select the whole range there: for an element
// the whole declaration block, not only its name, with a reveal request of their own.
// The Stammdaten check result uses the same two components;
// master-data.test.tsx checks its links in the render that already waits for the layout. Monaco's
// surface is stubbed as in editor.test.tsx (jsdom cannot run it): the stub records the props the
// page gives it.
import type { Diagnostic, ElementKey, SourceLocation, SourceRange } from "@c4visual/model";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import type { CodeEditorProps } from "../src/features/editor/monaco/code-editor";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { currentPath, renderApp, session } from "./helpers";

const surface = vi.hoisted(() => ({ props: undefined as CodeEditorProps | undefined }));

vi.mock("../src/features/editor/monaco/code-editor", () => ({
  CodeEditor: function StubEditor(props: CodeEditorProps) {
    surface.props = props;
    return <textarea aria-label={props.ariaLabel} readOnly={props.readOnly} />;
  },
}));

const compiled = await compiledExample();
const WORKSPACE = { result: compiled, files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
const EXPERT = session({ role: "expert" });
const SCENARIO = "scenario%2Ferp-2027";

/** The editor's URL for `source` on the (encoded) ref: its whole range, 1-based. */
function editorHref(ref: string, source: SourceLocation): string {
  const { start, end } = source.range;
  const file = encodeURIComponent(source.file);
  return (
    `/r/${ref}/editor?file=${file}&line=${start.line + 1}&column=${start.character + 1}` +
    `&endLine=${end.line + 1}&endColumn=${end.character + 1}`
  );
}

/** The text of `text` within `range` (zero-based lines and UTF-16 characters, end exclusive). */
function textIn(text: string, range: SourceRange): string {
  const lines = text.split("\n");
  const offset = (position: SourceRange["start"]) =>
    lines.slice(0, position.line).reduce((sum, line) => sum + line.length + 1, 0) +
    position.character;
  return text.slice(offset(range.start), offset(range.end));
}

function locationText(source: SourceLocation): string {
  return `${source.file}:${source.range.start.line + 1}`;
}

/** The editor surface shows `source`'s file and selects its whole range. */
async function expectRevealed(source: SourceLocation) {
  await screen.findByRole("textbox", { name: `Quelltext ${source.file}` });
  const { start, end } = source.range;
  // The example's ranges have text: the editor selects them.
  expect(end.line > start.line || end.character > start.character).toBe(true);
  expect(surface.props).toMatchObject({
    path: source.file,
    line: start.line + 1,
    column: start.character + 1,
    endLine: end.line + 1,
    endColumn: end.character + 1,
    // The link counts the reveal up: a second click selects the range again.
    reveal: 1,
    // A click of this page load: Monaco takes the focus.
    revealFocus: true,
  });
}

const INTERFACE: ElementKey = "interface:sps_erp_direkt";

function declared(key: ElementKey): SourceLocation {
  const element = compiled.model.elements[key];
  if (element === undefined) throw new Error(`the example lacks ${key}`);
  return element.provenance;
}

/** The example's Medienbruch in Order-to-Cash, which has a source. */
function medienbruch(): Diagnostic & { readonly source: SourceLocation } {
  const found = compiled.diagnostics.find((diagnostic) => diagnostic.code === "C4V-PR-003");
  if (found?.source === undefined) throw new Error("the example's Medienbruch has no source");
  return { ...found, source: found.source };
}

describe("properties panel", () => {
  test("Expert mode: the source line and Im Editor öffnen open the editor at that line", async () => {
    const source = declared(INTERFACE);
    const { user, router } = await renderApp({
      url: `/r/${SCENARIO}/e/${encodeURIComponent(INTERFACE)}`,
      workspace: WORKSPACE,
      session: EXPERT,
    });
    await screen.findByRole("complementary", { name: "Befunde" });

    const line = screen.getByRole("link", { name: locationText(source) });
    expect(line.getAttribute("href")).toBe(editorHref(SCENARIO, source));
    expect(line.className).toContain("font-mono");
    // The designs show the panel's source in text-3; the button carries the action.
    expect(line.className).toContain("text-text-3");
    const button = screen.getByRole("link", { name: "Im Editor öffnen" });
    expect(button.getAttribute("href")).toBe(editorHref(SCENARIO, source));

    await user.click(button);

    await waitFor(() => expect(currentPath(router)).toBe(`/r/${SCENARIO}/editor`));
    await expectRevealed(source);
  });

  test("the links select the whole declaration block, not only its name", async () => {
    const source = declared(INTERFACE);
    const element = compiled.model.elements[INTERFACE];
    if (element === undefined) throw new Error(`the example lacks ${INTERFACE}`);
    const text = EXAMPLE_FILES.get(source.file);
    if (text === undefined) throw new Error(`the example lacks ${source.file}`);
    // The links' range runs from the keyword to the closing brace; the name's range
    // (`selectionRange`, what go to definition selects) lies inside it.
    const block = textIn(text, source.range);
    expect(block.startsWith('interface sps_erp_direkt sps_montage -> erp "Stückzahlen')).toBe(true);
    expect(block.endsWith("  owner produktion\n}")).toBe(true);
    expect(textIn(text, element.provenance.selectionRange)).toBe("sps_erp_direkt");

    await renderApp({
      url: `/r/main/e/${encodeURIComponent(INTERFACE)}`,
      workspace: WORKSPACE,
      session: EXPERT,
    });
    await screen.findByRole("complementary", { name: "Befunde" });
    for (const name of [locationText(source), "Im Editor öffnen"]) {
      const href = screen.getByRole("link", { name }).getAttribute("href") ?? "";
      const search = new URL(href, "http://localhost").searchParams;
      const at = (line: string, column: string) => ({
        line: Number(search.get(line)) - 1,
        character: Number(search.get(column)) - 1,
      });
      expect({ start: at("line", "column"), end: at("endLine", "endColumn") }).toEqual(
        source.range,
      );
    }
  });

  test("Management and KeyUser modes have no links into the editor", async () => {
    const { user } = await renderApp({
      url: `/r/main/e/${encodeURIComponent(INTERFACE)}`,
      workspace: WORKSPACE,
      session: EXPERT,
    });
    await screen.findByRole("complementary", { name: "Befunde" });

    for (const mode of ["Management", "Key-User"]) {
      await user.click(screen.getByRole("button", { name: mode }));
      expect(screen.queryByRole("link", { name: "Im Editor öffnen" })).toBeNull();
      expect(document.querySelector('a[href*="/editor"]')).toBeNull();
    }
  });

  test("in English", async () => {
    await renderApp({
      url: `/r/main/e/${encodeURIComponent(INTERFACE)}`,
      workspace: WORKSPACE,
      session: EXPERT,
      locale: "en",
    });
    await screen.findByRole("complementary", { name: "Findings" });
    expect(screen.getByRole("link", { name: "Open in editor" }).getAttribute("href")).toBe(
      editorHref("main", declared(INTERFACE)),
    );
  });
});

describe("diagnostics list", () => {
  test("Expert mode: a file:line opens the editor on the same ref and reveals the line", async () => {
    const { source } = medienbruch();
    const { user, router } = await renderApp({
      url: `/r/${SCENARIO}/diagnostics`,
      workspace: WORKSPACE,
      session: EXPERT,
    });
    const table = await screen.findByRole("table");

    const row = within(table)
      .getAllByRole("row")
      .find((each) => each.getAttribute("data-code") === "C4V-PR-003");
    if (row === undefined) throw new Error("no Medienbruch row");
    const link = within(row).getByRole("link", { name: locationText(source) });
    expect(link.getAttribute("href")).toBe(editorHref(SCENARIO, source));
    // Every finding with a source links; the ones without (a workspace finding) do not.
    const withSource = compiled.diagnostics.filter((each) => each.source !== undefined);
    expect(
      within(table)
        .getAllByRole("link")
        .filter((each) => each.getAttribute("href")?.includes("/editor?")),
    ).toHaveLength(withSource.length);

    await user.click(link);

    await waitFor(() => expect(currentPath(router)).toBe(`/r/${SCENARIO}/editor`));
    await expectRevealed(source);
  });

  test("Management mode has no source column and no links into the editor", async () => {
    await renderApp({ url: "/r/main/diagnostics", workspace: WORKSPACE });
    const table = await screen.findByRole("table");

    expect(within(table).queryByRole("columnheader", { name: "Quelle" })).toBeNull();
    expect(table.querySelector('a[href*="/editor"]')).toBeNull();
  });
});
