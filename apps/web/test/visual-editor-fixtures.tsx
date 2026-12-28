// The visual editor of a document alone, for `visual-editor.test.tsx` and `picture-problems.test.tsx`: it starts from a
// Markdown text and answers the Markdown that would be saved.
import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Node } from "prosemirror-model";
import { TextSelection } from "prosemirror-state";
import { I18nextProvider } from "react-i18next";
import { docOf, treeOf } from "../src/features/document-editor/schema";
import { type EditorHandle, VisualEditor } from "../src/features/document-editor/visual-editor";
import { parseMarkdown } from "../src/features/documents/markdown-tree";
import { writeMarkdown } from "../src/features/documents/write-markdown";
import { createI18n } from "../src/i18n";
import { createQueryClient } from "../src/lib/query-client";

export function openEditor(start: string, options: { readonly disabled?: boolean } = {}) {
  let doc: Node = docOf(parseMarkdown(start));
  const handle: { current: EditorHandle | undefined } = { current: undefined };
  render(
    <QueryClientProvider client={createQueryClient()}>
      <I18nextProvider i18n={createI18n("de")}>
        <VisualEditor
          doc={doc}
          pictures={new Map()}
          disabled={options.disabled ?? false}
          label="Text des Dokuments"
          language="de"
          handle={handle}
          empty={null}
          onChange={(next) => {
            doc = next;
          }}
        />
      </I18nextProvider>
    </QueryClientProvider>,
  );
  /** Selects `words`, or puts the cursor behind them. */
  const place = (words: string, only: "all" | "end") => {
    let at = -1;
    doc.descendants((node, pos) => {
      const index = node.text?.indexOf(words) ?? -1;
      if (index >= 0) at = pos + index;
    });
    if (at === -1) throw new Error(`"${words}" is not in the text`);
    const end = at + words.length;
    act(() =>
      handle.current?.run((state, dispatch) => {
        const selection = TextSelection.create(state.doc, only === "all" ? at : end, end);
        dispatch?.(state.tr.setSelection(selection));
        return true;
      }),
    );
  };
  return {
    user: userEvent.setup({ delay: null }),
    editor: () => screen.getByRole("textbox", { name: "Text des Dokuments" }),
    /** A button of the toolbar by the name it is read out with. */
    tool: (name: string) =>
      within(screen.getByRole("toolbar", { name: "Text gestalten" })).getByRole<HTMLButtonElement>(
        "button",
        { name },
      ),
    select: (words: string) => place(words, "all"),
    cursorBehind: (words: string) => place(words, "end"),
    text: () => writeMarkdown(treeOf(doc)),
  };
}

/** What a paste event carries: jsdom has no clipboard of its own. */
export const clipboard = (data: Readonly<Record<string, string>>, files: readonly File[] = []) => ({
  clipboardData: { files, getData: (type: string) => data[type] ?? "" },
});

export const pictureFile = (name: string) => new File([name], name, { type: "image/png" });
