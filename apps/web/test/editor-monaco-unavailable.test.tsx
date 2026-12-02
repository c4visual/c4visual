// Monaco that cannot be loaded (a chunk did not download): `loadMonaco` keeps no failed load, so
// the next mount tries again, and the editor surface reports the failure (`onUnavailable`)
// instead of staying empty with an unhandled rejection. The page's message is editor.test.tsx's.
import { render, waitFor } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import type { CodeEditorProps } from "../src/features/editor/monaco/code-editor";

const chunks = vi.hoisted(() => ({ failing: true, imported: 0 }));

// The first module `load()` imports: it fails while `failing` holds, as a chunk that did not
// download does.
vi.mock("../src/features/editor/monaco/features", () => {
  chunks.imported += 1;
  if (chunks.failing) throw new Error("Failed to fetch dynamically imported module");
  return {};
});

// The real language client needs the browser's message ports, which Node tests do not have.
vi.mock("../src/features/editor/language-client/browser-connection", () => ({
  browserConnection: () => {
    throw new Error("no language server in this test");
  },
}));

describe("Monaco that cannot be loaded", () => {
  test("loadMonaco keeps no failed load: the next call imports again", async () => {
    const { loadMonaco } = await import("../src/features/editor/monaco/load-monaco");
    await expect(loadMonaco("en")).rejects.toThrow();
    const before = chunks.imported;
    await expect(loadMonaco("en")).rejects.toThrow();
    expect(chunks.imported).toBeGreaterThan(before);
  });

  test("the editor surface reports it, without an unhandled rejection", async () => {
    const { CodeEditor } = await import("../src/features/editor/monaco/code-editor");
    const onUnavailable = vi.fn();
    const onReady = vi.fn();
    const props: CodeEditorProps = {
      files: new Map([["catalog/systems.c4v", 'system erp "ERP"\n']]),
      path: "catalog/systems.c4v",
      readOnly: false,
      readOnlyMessage: "read-only",
      ariaLabel: "Quelltext catalog/systems.c4v",
      locale: "en",
      onChange: () => undefined,
      onCursor: () => undefined,
      onReady,
      onUnavailable,
      languageServer: () => () => undefined,
      onOpenFile: () => undefined,
      onRenamed: () => undefined,
      onCreateFile: () => undefined,
      onDeclaration: () => undefined,
    };
    const { ThemeProvider } = await import("../src/theme/theme-provider");
    const view = render(
      <ThemeProvider>
        <CodeEditor {...props} />
      </ThemeProvider>,
    );
    await waitFor(() => expect(onUnavailable).toHaveBeenCalledOnce());
    expect(onReady).not.toHaveBeenCalled();
    view.unmount();
  });
});
