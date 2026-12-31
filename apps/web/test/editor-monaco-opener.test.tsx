// The editor surface's opener (`CodeEditor` → `bindLanguageFeatures`' `onOpen`): Monaco goes on in
// the editor it opened from as soon as the opener returns (F8 and Umschalt+F8 into another file
// navigate again at once and take the marker at that editor's cursor), so the surface shows the
// file at the requested place before it tells the page, whose tab and URL follow later. Monaco,
// the session and the language features are stubbed; the real marker navigation is
// e2e/writes/editor.spec.ts's.
import { render, waitFor } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { CodeEditor, type CodeEditorProps } from "../src/features/editor/monaco/code-editor";
import type { CursorPosition } from "../src/features/editor/monaco/editor-session";
import type { LanguageFeatureOptions } from "../src/features/editor/monaco/language-features";
import { ThemeProvider } from "../src/theme/theme-provider";

const calls = vi.hoisted(() => ({
  log: [] as string[],
  options: undefined as LanguageFeatureOptions | undefined,
}));

vi.mock("../src/features/editor/monaco/load-monaco", () => ({
  loadMonaco: async () => ({ monaco: {}, locale: "en" }),
}));

vi.mock("../src/features/editor/monaco/editor-session", () => ({
  createEditorSession: () => ({
    editor: { getModel: () => null },
    editors: () => [],
    syncFiles: () => undefined,
    open: (path: string, reveal?: { line?: number; column?: number }) => {
      if (reveal?.line !== undefined) {
        calls.log.push(`session.open ${path} ${reveal.line}:${reveal.column}`);
      }
    },
    compare: () => undefined,
    update: () => undefined,
    applyTheme: () => undefined,
    goToProblem: () => undefined,
    remeasureFonts: () => undefined,
    dispose: () => undefined,
  }),
}));

vi.mock("../src/features/editor/monaco/error-marks", () => ({
  bindErrorMarks: () => ({ dispose: () => undefined }),
}));

vi.mock("../src/features/editor/monaco/language-features", () => ({
  bindLanguageFeatures: (_monaco: unknown, _editors: unknown, options: LanguageFeatureOptions) => {
    calls.options = options;
    return { connect: () => undefined, dispose: () => undefined };
  },
}));

// The real language client needs the browser's message ports, which Node tests do not have.
vi.mock("../src/features/editor/language-client/browser-connection", () => ({
  browserConnection: () => {
    throw new Error("no language server in this test");
  },
}));

describe("the editor opener", () => {
  test("shows the file at the place in the editor first, then tells the page", async () => {
    const props: CodeEditorProps = {
      origins: undefined,
      files: new Map([
        ["departments/einkauf/einkauf.c4v", "department einkauf\n"],
        ["departments/vertrieb/vertrieb.c4v", "department vertrieb\n"],
      ]),
      path: "departments/vertrieb/vertrieb.c4v",
      readOnly: false,
      readOnlyMessage: "read-only",
      ariaLabel: "Source departments/vertrieb/vertrieb.c4v",
      locale: "en",
      onChange: () => undefined,
      onCursor: () => undefined,
      onReady: () => undefined,
      languageServer: () => () => undefined,
      onOpenFile: (path: string, position: CursorPosition) =>
        calls.log.push(`page ${path} ${position.line}:${position.column}`),
      onRenamed: () => undefined,
      onCreateFile: () => undefined,
      onDeleteFile: () => undefined,
      onDeclaration: () => undefined,
    };
    const view = render(
      <ThemeProvider>
        <CodeEditor {...props} />
      </ThemeProvider>,
    );
    await waitFor(() => expect(calls.options).toBeDefined());
    calls.log.length = 0;

    calls.options?.onOpen("departments/einkauf/einkauf.c4v", { line: 7, column: 3 });

    expect(calls.log).toEqual([
      "session.open departments/einkauf/einkauf.c4v 7:3",
      "page departments/einkauf/einkauf.c4v 7:3",
    ]);
    view.unmount();
  });
});
