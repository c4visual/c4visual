// The editor's status line with the open file's findings, Monaco's surface stubbed
// (as in editor.test.tsx): the counts in words with their icons and colours (zeros muted), the
// same counts as the file tree's chips, ↑ and ↓ (and a click on the counts) going through
// Monaco's marker navigation, and the tab hint that shortens where the editor is narrow. The
// navigation itself and the error mark beside the line number are editor-monaco.test.ts's; the
// real Monaco's F8 is e2e/writes/editor.spec.ts's.
import type { CompileResult } from "@c4visual/engine";
import { act, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useRef } from "react";
import { describe, expect, test, vi } from "vitest";
import type { CodeEditorProps } from "../src/features/editor/monaco/code-editor";
import type { ProblemDirection } from "../src/features/editor/monaco/editor-session";
import { editorSettled, warmUpEditor } from "./editor-warm-up";
import { renderApp, session } from "./helpers";
import { workingCopySettled } from "./working-copy-probe";

const surface = vi.hoisted(() => ({
  props: undefined as CodeEditorProps | undefined,
  navigated: [] as string[],
}));

vi.mock("../src/features/editor/monaco/code-editor", () => ({
  CodeEditor: function StubEditor(props: CodeEditorProps) {
    surface.props = props;
    const first = useRef(props);
    useEffect(() => first.current.onReady({ locale: first.current.locale }), []);
    useEffect(() => {
      const report = first.current.onProblemNavigation;
      report?.((direction: ProblemDirection) => surface.navigated.push(direction));
      return () => report?.(undefined);
    }, []);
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

const COMMIT = `5a3d8b2${"0".repeat(33)}`;
const ACTORS = "catalog/actors.c4v";
const SYSTEMS = "catalog/systems.c4v";

const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [ACTORS, 'actor kunde "Kunde" {\n  uses erp\n}\n'],
  [SYSTEMS, 'system erp "ERP"\n'],
]);

const WORKSPACE = { result: {} as CompileResult, files: FILES, commit: COMMIT };

await warmUpEditor(WORKSPACE);

function editorProps(): CodeEditorProps {
  if (surface.props === undefined) throw new Error("the editor surface did not render");
  return surface.props;
}

async function openEditor(path: string) {
  surface.props = undefined;
  surface.navigated = [];
  const app = await renderApp({
    workspace: WORKSPACE,
    url: `/r/main/editor?file=${encodeURIComponent(path)}`,
    session: session({ role: "expert" }),
  });
  await editorSettled();
  await workingCopySettled();
  return app;
}

/** The status line's counts: the button that goes to the next finding. */
function counts(): HTMLElement {
  return screen.getByRole("button", { name: /^\d+ Fehler, \d+ Warnung(en)?, \d+ Hinweise?$/ });
}

/** Each severity's text in the counts, with whether it is muted (its count is 0). */
function countParts(): { text: string; muted: boolean; icon: string | null }[] {
  return [...counts().querySelectorAll<HTMLElement>("[data-severity]")].map((part) => ({
    text: part.textContent ?? "",
    muted: part.className.includes("text-text-muted"),
    icon: part.querySelector("[data-severity-icon]")?.getAttribute("data-severity-icon") ?? null,
  }));
}

/** The file tree's chips of `path`, as their accessible names („1 Fehler“). */
function treeChips(path: string): string[] {
  const row = screen
    .getByRole("tree")
    .querySelector<HTMLElement>(`[role="treeitem"][data-path="${path}"]`);
  if (row === null) throw new Error(`no tree row for ${path}`);
  return within(row)
    .queryAllByRole("img")
    .map((chip) => chip.getAttribute("aria-label") ?? "")
    .filter((label) => /\d/.test(label));
}

describe("the status line's findings", () => {
  test("counts the open file's findings in words with their icons; a zero is muted", async () => {
    await openEditor(ACTORS);
    // A reference that does not resolve: one error in this file.
    act(() => editorProps().onChange(ACTORS, 'actor kunde "Kunde" {\n  uses nix\n}\n'));
    await workingCopySettled();
    await waitFor(() => expect(countParts()[0]?.text).toBe("1 Fehler"));
    const parts = countParts();
    expect(parts.map((part) => part.icon)).toEqual(["error", "warning", "info"]);
    expect(parts[0]?.muted).toBe(false);
    expect(counts().querySelector('[data-severity="error"]')?.className).toContain(
      "text-error-text",
    );
    // Each count is muted exactly when it is zero, and the tree's chips of the file agree.
    for (const part of parts) expect(part.muted).toBe(part.text.startsWith("0 "));
    const chips = treeChips(ACTORS);
    for (const part of parts.filter((each) => !each.muted)) expect(chips).toContain(part.text);
    expect(counts().getAttribute("title")).toBe("Zum nächsten Befund (F8)");
    expect(counts().textContent).toContain("·");
    expect(counts().getAttribute("aria-label")).toBe(parts.map((part) => part.text).join(", "));
  });

  test("each file shows its own counts, as its tree chips; a file without findings is all muted", async () => {
    const { user } = await openEditor(SYSTEMS);
    // The tiny workspace's own findings sit in the systems file (no company, no departments).
    const systems = treeChips(SYSTEMS);
    expect(systems.length).toBeGreaterThan(0);
    expect(
      countParts()
        .filter((part) => !part.muted)
        .map((part) => part.text),
    ).toEqual(systems);

    const row = screen
      .getByRole("tree")
      .querySelector<HTMLElement>(`[role="treeitem"][data-path="${ACTORS}"]`);
    if (row === null) throw new Error("no actors row");
    await user.click(row);
    await waitFor(() => expect(editorProps().path).toBe(ACTORS));
    expect(treeChips(ACTORS)).toEqual([]);
    expect(countParts()).toEqual([
      { text: "0 Fehler", muted: true, icon: "error" },
      { text: "0 Warnungen", muted: true, icon: "warning" },
      { text: "0 Hinweise", muted: true, icon: "info" },
    ]);
  });

  test("↑ and ↓ and a click on the counts go through Monaco's marker navigation", async () => {
    const { user } = await openEditor(ACTORS);
    const previous = screen.getByRole("button", { name: "Vorheriger Befund (Umschalt+F8)" });
    const next = screen.getByRole("button", { name: "Nächster Befund (F8)" });
    expect(previous.getAttribute("aria-keyshortcuts")).toBe("Shift+F8");
    expect(next.getAttribute("aria-keyshortcuts")).toBe("F8");
    expect(previous.getAttribute("title")).toBe("Vorheriger Befund (Umschalt+F8)");

    await user.click(next);
    await user.click(previous);
    await user.click(counts());
    expect(surface.navigated).toEqual(["next", "previous", "next"]);
  });

  test("the full tab hint describes the editor; the short one is for a narrow editor only", async () => {
    await openEditor(ACTORS);
    const full = document.querySelector<HTMLElement>('span[id$="-tab-hint"]');
    if (full === null) throw new Error("no tab hint");
    expect(editorProps().describedBy).toBe(full.id);
    expect(full.textContent).toContain("Strg+M");
    expect(full.textContent).toContain("Control+Shift+M");
    expect(full.className).toContain("@max-[1200px]:hidden");
    expect(full.className).toContain("whitespace-nowrap");
    const short = screen.getByText((_, element) => element?.textContent === "Tab-Fokus: Strg+M");
    expect(short.getAttribute("aria-hidden")).toBe("true");
    expect(short.id).toBe("");
    expect(short.className).toContain("@max-[1200px]:inline");
    expect(short.className).toContain("whitespace-nowrap");
    // The status line is the container its width is measured on, and one line: the
    // position gives way with an ellipsis, the counts and the hint never wrap.
    const row = short.parentElement;
    expect(row?.className).toContain("@container");
    expect(row?.className).not.toContain("flex-wrap");
    expect(row?.querySelector("[data-status-position]")?.className).toContain("truncate");
  });
});
