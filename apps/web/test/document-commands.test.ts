// What the toolbar and the keys of the visual editor do to a document (#568), without a browser: each case starts from a
// text and ends with the Markdown that is saved.
import { EditorState, NodeSelection, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { expect, test } from "vitest";
import {
  describePicture,
  editorPlugins,
  insertPicture,
  insertTable,
  linkAt,
  listKind,
  removeLink,
  setLine,
  setLink,
  TABLE_COMMANDS,
  toggleCodeBlock,
  toggleList,
  toggleQuote,
  toggleStrong,
} from "../src/features/document-editor/commands";
import { linkAddress } from "../src/features/document-editor/link-dialog";
import { docOf, treeOf } from "../src/features/document-editor/schema";
import { parseMarkdown } from "../src/features/documents/markdown-tree";
import { writeMarkdown } from "../src/features/documents/write-markdown";

const HASH = "ab".repeat(32);

/** An editor without a page; the cursor stands behind `at`, `to` selects up to there. */
function editor(text: string, at: string, to = at) {
  const doc = docOf(parseMarkdown(text));
  const place = (word: string) => {
    let found = 1;
    doc.descendants((node, pos) => {
      const index = node.text?.indexOf(word) ?? -1;
      if (index >= 0 && word !== "") found = pos + index + word.length;
    });
    return found;
  };
  const from = to === at ? place(at) : place(at) - at.length;
  const view = {
    state: EditorState.create({
      doc,
      plugins: editorPlugins(),
      selection: TextSelection.create(doc, from, place(to)),
    }),
    dispatch(transaction: EditorState["tr"]) {
      view.state = view.state.apply(transaction);
    },
  };
  return {
    get state() {
      return view.state;
    },
    set selection(selection: EditorState["selection"]) {
      view.dispatch(view.state.tr.setSelection(selection));
    },
    run: (command: (typeof TABLE_COMMANDS)["rowBelow"]) =>
      command(view.state, view.dispatch, view as unknown as EditorView),
    key(key: string, more: Partial<KeyboardEvent> = {}) {
      const event = { key, keyCode: 0, ...more } as KeyboardEvent;
      return view.state.plugins.some((plugin) =>
        plugin.props.handleKeyDown?.call(plugin, view as unknown as EditorView, event),
      );
    },
    type: (words: string) => view.dispatch(view.state.tr.insertText(words)),
    get text() {
      view.state.doc.check();
      return writeMarkdown(treeOf(view.state.doc));
    },
  };
}

test("lines become lists, other lists and lines again", () => {
  const one = editor("eins\n\nzwei\n", "eins", "zwei");
  one.run(toggleList("ordered"));
  expect(one.text).toBe("1. eins\n2. zwei\n");
  one.run(toggleList("task"));
  expect([one.text, listKind(one.state)]).toEqual(["- [ ] eins\n- [ ] zwei\n", "task"]);
  one.run(toggleList("bullet"));
  expect(one.text).toBe("- eins\n- zwei\n");
  one.run(toggleList("bullet"));
  expect(one.text).toBe("eins\n\nzwei\n");
  expect(listKind(one.state)).toBeUndefined();
});

test("Enter starts the next entry, an empty one ends the list; Tab moves an entry in and out", () => {
  const list = editor("- [x] eins\n", "eins");
  list.key("Enter");
  list.type("zwei");
  // The new entry has nothing done yet.
  expect(list.text).toBe("- [x] eins\n- [ ] zwei\n");
  list.key("Tab");
  expect(list.text).toBe("- [x] eins\n  - [ ] zwei\n");
  list.key("Tab", { shiftKey: true });
  list.key("Enter");
  list.key("Enter");
  list.type("danach");
  expect(list.text).toBe("- [x] eins\n- [ ] zwei\n\ndanach\n");
});

test("nobody is caught in a list or a table: Escape lets the next Tab go", () => {
  const list = editor("- eins\n- zwei\n", "zwei");
  list.key("Escape");
  expect(list.key("Tab")).toBe(false);
  expect(list.text).toBe("- eins\n- zwei\n");
  list.key("a");
  expect(list.key("Tab")).toBe(true);
});

test("headings, bold, a note and a message", () => {
  const line = editor("Wofür es ist\n", "Wofür", "Wofür");
  line.run(setLine(2));
  expect(line.text).toBe("## Wofür es ist\n");
  line.run(setLine(0));
  line.run(toggleQuote);
  expect(line.text).toBe("> Wofür es ist\n");
  line.run(toggleQuote);
  line.run(toggleCodeBlock);
  expect(line.text).toBe("```\nWofür es ist\n```\n");
  const word = editor("Auf Sichern drücken\n", "Sichern", "Sichern ");
  word.run(toggleStrong);
  expect(word.text).toBe("Auf **Sichern** drücken\n");
});

test("a picture stands under the step it belongs to, and gets another description", () => {
  const step = editor("1. Maske öffnen\n2. Sichern\n", "öffnen");
  step.run(insertPicture({ hash: HASH, alt: "Maske" }));
  expect(step.text).toBe(`1. Maske öffnen\n\n   ![Maske](picture:${HASH})\n\n2. Sichern\n`);
  step.type("!");
  expect(step.text).toContain(`![Maske](picture:${HASH})!`);
  let at = 0;
  step.state.doc.descendants((node, pos) => {
    if (node.type.name === "picture") at = pos;
  });
  step.selection = NodeSelection.create(step.state.doc, at);
  step.run(describePicture("Maske „Bestellung“"));
  expect(step.text).toContain("![Maske „Bestellung“]");
});

test("links: made of a selection, changed as a whole, taken away, and only where they may lead", () => {
  const text = editor("Zum Portal gehen\n", "Portal", "Portal");
  text.run(setLink("https://a.example/", "Seite"));
  expect(text.text).toBe("Zum Portal[Seite](https://a.example/) gehen\n");
  text.selection = TextSelection.create(text.state.doc, 14);
  expect(linkAt(text.state)?.href).toBe("https://a.example/");
  text.run(setLink("https://b.example/", ""));
  expect(text.text).toBe("Zum Portal[Seite](https://b.example/) gehen\n");
  text.run(removeLink);
  expect(text.text).toBe("Zum PortalSeite gehen\n");
  expect(linkAddress("www.example.com/a b")).toBe("https://www.example.com/a%20b");
  expect(linkAddress("it@example.com")).toBe("mailto:it@example.com");
  for (const refused of ["", "javascript:alert(1)", "file:///c:/x"])
    expect(linkAddress(refused)).toBeUndefined();
});

test("a table: filled with Tab and Enter, rows and columns, always with a head", () => {
  const table = editor("Vorher\n", "Vorher");
  table.run(insertTable(["Schritt", "Erwartet"], 1));
  table.type("Sichern");
  table.key("Tab");
  table.type("Nummer | da");
  // Behind the last cell there is a new row, and Enter goes down in the column.
  table.key("Tab");
  table.type("Drucken");
  expect(table.text).toBe(
    "Vorher\n\n| Schritt | Erwartet |\n| --- | --- |\n| Sichern | Nummer \\| da |\n| Drucken |  |\n",
  );
  table.key("Enter");
  table.type("Ablegen");
  expect(table.text).toContain("| Ablegen |  |\n");
  table.run(TABLE_COMMANDS.columnRight);
  table.run(TABLE_COMMANDS.removeRow);
  expect(table.text).toContain("| Schritt |  | Erwartet |");
  // The head goes, the next row takes its place.
  table.selection = TextSelection.create(table.state.doc, 13);
  table.run(TABLE_COMMANDS.removeRow);
  expect(table.state.doc.child(1).firstChild?.firstChild?.type.name).toBe("table_header");
  table.run(TABLE_COMMANDS.removeTable);
  expect(table.text).toBe("Vorher\n");
});
