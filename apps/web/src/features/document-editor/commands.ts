/**
 * What the visual editor does (#568): the commands of its toolbar and its keys. Pure ProseMirror, without React, so the
 * tests run them on a document alone.
 */
import {
  baseKeymap,
  chainCommands,
  exitCode,
  lift,
  setBlockType,
  toggleMark,
  wrapIn,
} from "prosemirror-commands";
import { history, redo, undo } from "prosemirror-history";
import { InputRule, inputRules, wrappingInputRule } from "prosemirror-inputrules";
import { keymap } from "prosemirror-keymap";
import { type Node, type NodeType, Slice } from "prosemirror-model";
import { liftListItem, sinkListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import {
  type Command,
  type EditorState,
  NodeSelection,
  Plugin,
  TextSelection,
} from "prosemirror-state";
import {
  addColumnAfter,
  addRowAfter,
  addRowBefore,
  cellAround,
  deleteColumn,
  deleteRow,
  deleteTable,
  goToNextCell,
  isInTable,
  nextCell,
  tableEditing,
} from "prosemirror-tables";
import { inOneLine, isBlank as isEmptyBlock, lineOf, withMarks } from "./cell-line";
import { schema } from "./schema";
import { wordLists } from "./word-lists";

const { nodes, marks } = schema;

// ---------------------------------------------------------------------------------------- lists

export type ListKind = "bullet" | "ordered" | "task";

/** The innermost list around the selection. */
function listAround(state: EditorState): { readonly node: Node; readonly pos: number } | undefined {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (node.type === nodes.bullet_list || node.type === nodes.ordered_list)
      return { node, pos: $from.before(depth) };
  }
  return undefined;
}

export function listKind(state: EditorState): ListKind | undefined {
  const list = listAround(state)?.node;
  if (list === undefined) return undefined;
  if (list.firstChild?.attrs.checked !== null) return "task";
  return list.type === nodes.ordered_list ? "ordered" : "bullet";
}

/** Makes a list of the lines, another kind of the list around them, or lines again of the same kind. */
export function toggleList(kind: ListKind): Command {
  const type = kind === "ordered" ? nodes.ordered_list : nodes.bullet_list;
  const checked = kind === "task" ? false : null;
  return (state, dispatch) => {
    const list = listAround(state);
    if (list !== undefined && listKind(state) === kind)
      return liftListItem(nodes.list_item)(state, dispatch);
    if (list !== undefined) {
      const { tr } = state;
      tr.setNodeMarkup(list.pos, type, { tight: list.node.attrs.tight });
      list.node.forEach((_, offset) => {
        tr.setNodeMarkup(list.pos + 1 + offset, null, { checked });
      });
      dispatch?.(tr.scrollIntoView());
      return true;
    }
    return wrapInList(type)(
      state,
      dispatch &&
        ((tr) => {
          if (checked !== null) {
            const { $from, $to } = tr.selection;
            tr.doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
              if (node.type === nodes.list_item) tr.setNodeMarkup(pos, null, { checked });
            });
          }
          dispatch(tr);
        }),
    );
  };
}

/** A new entry of a task list starts with an empty box. */
const splitItem: Command = (state, dispatch) =>
  splitListItem(nodes.list_item, listKind(state) === "task" ? { checked: false } : undefined)(
    state,
    dispatch,
  );

// ---------------------------------------------------------------------------------------- lines

/** What the line at the cursor is: `0` for text, else the level of the heading. */
export function lineLevel(state: EditorState): number {
  const { parent } = state.selection.$from;
  return parent.type === nodes.heading ? parent.attrs.level : 0;
}

export const setLine = (level: number): Command =>
  level === 0 ? setBlockType(nodes.paragraph) : setBlockType(nodes.heading, { level });

export const isIn = (state: EditorState, type: NodeType): boolean => {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--)
    if ($from.node(depth).type === type) return true;
  return false;
};

export const toggleQuote: Command = (state, dispatch) =>
  isIn(state, nodes.quote) ? lift(state, dispatch) : wrapIn(nodes.quote)(state, dispatch);

export const toggleCodeBlock: Command = (state, dispatch) =>
  isIn(state, nodes.code_block)
    ? setBlockType(nodes.paragraph)(state, dispatch)
    : setBlockType(nodes.code_block)(state, dispatch);

export const toggleStrong = toggleMark(marks.strong);
export const toggleEmphasis = toggleMark(marks.emphasis);

export type MarkName = "strong" | "emphasis" | "link";

export function hasMark(state: EditorState, name: MarkName): boolean {
  const { from, to, empty, $from } = state.selection;
  return empty
    ? marks[name].isInSet(state.storedMarks ?? $from.marks()) !== undefined
    : state.doc.rangeHasMark(from, to, marks[name]);
}

const breakLine: Command = (state, dispatch) => {
  if (state.selection.$from.parent.type !== nodes.paragraph || isInTable(state)) return false;
  dispatch?.(state.tr.replaceSelectionWith(nodes.line_break.create()).scrollIntoView());
  return true;
};

// ---------------------------------------------------------------------------------------- links

/** The link at the cursor or in the selection, with the whole stretch it covers. */
export function linkAt(
  state: EditorState,
): { readonly href: string; readonly from: number; readonly to: number } | undefined {
  const { from, to, $from } = state.selection;
  let found: { href: string; from: number; to: number } | undefined;
  const { parent } = $from;
  if (!parent.inlineContent) return undefined;
  const start = $from.start();
  parent.forEach((node, offset) => {
    const mark = marks.link.isInSet(node.marks);
    const begin = start + offset;
    const end = begin + node.nodeSize;
    if (mark === undefined) return;
    if (found?.to === begin && found.href === mark.attrs.href) found.to = end;
    else if (found === undefined || found.to < from)
      found = { href: mark.attrs.href, from: begin, to: end };
  });
  return found !== undefined && found.from <= to && found.to >= from ? found : undefined;
}

/** Makes a link of the selection, changes the one there, or writes `label` as a new one. */
export function setLink(href: string, label: string): Command {
  return (state, dispatch) => {
    const link = marks.link.create({ href });
    const there = linkAt(state);
    const { from, to } = there ?? state.selection;
    const { tr } = state;
    if (from === to) tr.insert(from, schema.text(label || href, [link]));
    else tr.removeMark(from, to, marks.link).addMark(from, to, link);
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

export const removeLink: Command = (state, dispatch) => {
  const there = linkAt(state);
  if (there === undefined) return false;
  dispatch?.(state.tr.removeMark(there.from, there.to, marks.link));
  return true;
};

// ------------------------------------------------------------------------------------- pictures

export interface PictureValue {
  readonly hash: string;
  readonly alt: string;
}

/**
 * Puts a picture at the cursor: in an empty line and in a cell there, else in a line of its own under the text, so that a
 * picture stands below the step it belongs to.
 */
export function insertPicture({ hash, alt }: PictureValue): Command {
  return (state, dispatch) => {
    const { tr } = state;
    if (!state.selection.empty) tr.deleteSelection();
    const { $from } = tr.selection;
    const picture = nodes.picture.create({ hash, alt });
    const inline =
      $from.parent.type === nodes.paragraph &&
      ($from.parent.content.size === 0 || isInTable(state));
    if (inline) tr.insert($from.pos, picture);
    else {
      // At the end of the block the cursor is in, in the list entry or the quote it belongs to.
      const at = $from.depth === 0 ? $from.pos : $from.after($from.depth);
      tr.insert(at, nodes.paragraph.create(null, picture));
      tr.setSelection(TextSelection.create(tr.doc, at + 2));
    }
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/** The picture that is selected. */
export function selectedPicture(state: EditorState): PictureValue | undefined {
  const { selection } = state;
  return selection instanceof NodeSelection && selection.node.type === nodes.picture
    ? { hash: selection.node.attrs.hash, alt: selection.node.attrs.alt }
    : undefined;
}

export function describePicture(alt: string): Command {
  return (state, dispatch) => {
    if (selectedPicture(state) === undefined) return false;
    const { from } = state.selection;
    const { attrs } = (state.selection as NodeSelection).node;
    const tr = state.tr.setNodeMarkup(from, null, { ...attrs, alt });
    dispatch?.(tr.setSelection(NodeSelection.create(tr.doc, from)));
    return true;
  };
}

// --------------------------------------------------------------------------------------- tables

/** A table with a head and empty rows; `head` names its columns. The cursor goes into its first empty cell. */
export function insertTable(head: readonly string[], rows: number): Command {
  return (state, dispatch) => {
    if (isInTable(state)) return false;
    const { tr } = state;
    const { $from } = state.selection;
    if ($from.depth === 0) return false;
    const cell = (type: NodeType, text: string) =>
      type.create(null, nodes.paragraph.create(null, text === "" ? [] : schema.text(text)));
    const table = nodes.table.create(null, [
      nodes.table_row.create(
        null,
        head.map((text) => cell(nodes.table_header, text)),
      ),
      ...Array.from({ length: rows }, () =>
        nodes.table_row.create(
          null,
          head.map(() => cell(nodes.table_cell, "")),
        ),
      ),
    ]);
    const empty = $from.parent.type === nodes.paragraph && $from.parent.content.size === 0;
    const at = empty ? $from.before() : $from.after();
    tr.replaceWith(at, empty ? $from.after() : at, [
      table,
      // Behind the table somebody goes on writing.
      ...(tr.doc.resolve(empty ? $from.after() : at).nodeAfter === null
        ? [nodes.paragraph.create()]
        : []),
    ]);
    const first = head[0] === "" ? at + 4 : at + 2 + (table.firstChild?.nodeSize ?? 0) + 2;
    tr.setSelection(TextSelection.near(tr.doc.resolve(first)));
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/** One cell on, with a new row behind the last one. */
const nextOrNewRow: Command = (state, dispatch, view) => {
  if (!isInTable(state)) return false;
  if (goToNextCell(1)(state, dispatch)) return true;
  if (dispatch === undefined) return true;
  addRowAfter(state, dispatch);
  return view === undefined || goToNextCell(1)(view.state, dispatch);
};

/** One row down in the same column: a cell is one line, so Enter leads on instead of breaking it. */
const rowDown: Command = (state, dispatch, view) => {
  const cell = isInTable(state) ? cellAround(state.selection.$head) : null;
  if (cell === null) return false;
  if (dispatch === undefined) return true;
  let current = state;
  let next = nextCell(cell, "vert", 1);
  if (next === null) {
    addRowAfter(state, dispatch);
    if (view === undefined) return true;
    current = view.state;
    next = nextCell(current.doc.resolve(cell.pos), "vert", 1);
  }
  if (next !== null)
    dispatch(
      current.tr
        .setSelection(TextSelection.near(current.doc.resolve(next.pos + 1)))
        .scrollIntoView(),
    );
  return true;
};

export const TABLE_COMMANDS = {
  rowAbove: addRowBefore,
  rowBelow: addRowAfter,
  columnRight: addColumnAfter,
  removeRow: deleteRow,
  removeColumn: deleteColumn,
  removeTable: deleteTable,
} as const satisfies Record<string, Command>;

/** The first row of a table is its head, whatever was taken away or put before it. */
const headRow = new Plugin({
  appendTransaction(transactions, _before, state) {
    if (!transactions.some(({ docChanged }) => docChanged)) return null;
    const { tr } = state;
    state.doc.descendants((node, pos) => {
      if (node.type !== nodes.table) return !node.inlineContent;
      node.forEach((row, rowOffset, index) => {
        const type = index === 0 ? nodes.table_header : nodes.table_cell;
        row.forEach((cell, cellOffset) => {
          if (cell.type !== type)
            tr.setNodeMarkup(pos + 1 + rowOffset + 1 + cellOffset, type, cell.attrs);
        });
      });
      return false;
    });
    return tr.docChanged ? tr : null;
  },
});

/**
 * What is pasted into a cell becomes one line, or a part of it would stand outside the table. Rows and a table alone go
 * into the cells there. (Several paragraphs come as cells, since ProseMirror fits them to where the cursor stands.)
 */
function pastedLine(slice: Slice): Slice {
  const { firstChild, childCount } = slice.content;
  if (
    firstChild === null ||
    firstChild.isInline ||
    firstChild.type === nodes.table_row ||
    (firstChild.type === nodes.table && childCount === 1)
  )
    return slice;
  const blocks: Node[] = [];
  slice.content.descendants((node) => {
    if (node.isTextblock) blocks.push(node);
    return !node.isTextblock;
  });
  const full = blocks.filter((block) => !isEmptyBlock(block));
  // The words of a single entry are no list, and a single space is what was copied.
  const [words, more] = full.length === 0 ? blocks : full;
  const line =
    words !== undefined && more === undefined
      ? lineOf(words, schema)
      : inOneLine(slice.content, schema);
  return new Slice(line, 0, 0);
}

const pasteIntoCell = new Plugin({
  props: {
    transformPastedHTML: (html, view) => (isInTable(view.state) ? withMarks(html) : html),
    transformPasted: (slice, view) => (isInTable(view.state) ? pastedLine(slice) : slice),
  },
});

/** Not into a cell: it holds one line, in which the mark is the only sign of an entry. */
const pasteWordLists = new Plugin({
  props: {
    transformPastedHTML: (html, view) => (isInTable(view.state) ? html : wordLists(html)),
  },
});

// ----------------------------------------------------------------------------------------- keys

/**
 * Tab moves inside lists and tables. So that nobody is caught there, Escape lets the next Tab leave the text
 * (WCAG 2.1.2); the text's description says so.
 */
function tabKeys(): Plugin {
  let leaves = false;
  const inside = chainCommands(nextOrNewRow, sinkListItem(nodes.list_item));
  const back = chainCommands(goToNextCell(-1), liftListItem(nodes.list_item));
  return new Plugin({
    props: {
      handleKeyDown(view, event) {
        if (event.key === "Escape") leaves = true;
        else if (event.key !== "Tab" && event.key !== "Shift") leaves = false;
        if (event.key !== "Tab" || leaves || event.ctrlKey || event.altKey || event.metaKey)
          return false;
        return (event.shiftKey ? back : inside)(view.state, view.dispatch, view);
      },
      handleDOMEvents: {
        blur: () => {
          leaves = false;
          return false;
        },
      },
    },
  });
}

/** What Word does while somebody types: a dash or a number starts a list. */
const typed = inputRules({
  rules: [
    wrappingInputRule(/^\s*[-*•]\s$/, nodes.bullet_list),
    wrappingInputRule(
      /^(\d{1,3})[.)]\s$/,
      nodes.ordered_list,
      (match) => ({ start: Number(match[1]) }),
      (match, node) => node.childCount + node.attrs.start === Number(match[1]),
    ),
    new InputRule(/^\[[ x]?\]\s$/, (state, _match, start, end) => {
      const tr = state.tr.delete(start, end);
      let done = false;
      toggleList("task")(state.apply(tr), (list) => {
        for (const step of list.steps) tr.step(step);
        done = true;
      });
      return done ? tr : null;
    }),
  ],
});

export function editorPlugins(): Plugin[] {
  return [
    typed,
    tabKeys(),
    keymap({
      Enter: chainCommands(rowDown, splitItem),
      "Shift-Enter": chainCommands(rowDown, exitCode, breakLine),
      "Mod-b": toggleStrong,
      "Mod-i": toggleEmphasis,
      "Mod-z": undo,
      "Mod-y": redo,
      "Shift-Mod-z": redo,
      "Mod-Alt-0": setLine(0),
      "Mod-Alt-1": setLine(1),
      "Mod-Alt-2": setLine(2),
      "Mod-Alt-3": setLine(3),
      "Shift-Mod-7": toggleList("ordered"),
      "Shift-Mod-8": toggleList("bullet"),
      "Shift-Mod-9": toggleList("task"),
    }),
    keymap(baseKeymap),
    tableEditing(),
    headRow,
    pasteIntoCell,
    pasteWordLists,
    history(),
  ];
}

/** Whether the text is still empty: one line with nothing in it. */
export function isBlank(doc: Node): boolean {
  return (
    doc.childCount === 1 &&
    doc.firstChild?.type === nodes.paragraph &&
    doc.firstChild.content.size === 0
  );
}
