/**
 * What the visual editor can hold (#568): exactly the closed subset of ADR-0049 §5, as a schema of ProseMirror, so what
 * is pasted loses whatever is not in it. `docOf` and `treeOf` lead from the tree the page draws
 * (`documents/markdown-tree.ts`) to the editor's document and back; no other reader or writer of Markdown exists.
 */
import { PictureHash } from "@c4visual/api-contract";
import {
  type DOMOutputSpec,
  Fragment,
  type Mark,
  type Node,
  type NodeSpec,
  Schema,
  type TagParseRule,
} from "prosemirror-model";
import { TableMap, tableNodes } from "prosemirror-tables";
import { cn } from "../../lib/utils";
import {
  alignLook,
  BULLET_LOOK,
  CELL_LOOK,
  CODE_BLOCK_LOOK,
  CODE_LOOK,
  HEAD_CELL_LOOK,
  HEADING_LOOK,
  HEADING_SIZE,
  LINK_LOOK,
  listSpace,
  ORDERED_LOOK,
  QUOTE_LOOK,
  TABLE_FRAME_LOOK,
  TABLE_LOOK,
} from "../documents/document-look";
import { type Align, type Block, type Inline, safeHref } from "../documents/markdown-tree";
import { nested, type Run, runsOf } from "../documents/write-markdown";
import { isFrame, lineOfCell } from "./cell-line";

const tables = tableNodes({
  tableGroup: "block",
  cellContent: "paragraph",
  cellAttributes: {
    align: {
      default: null,
      getFromDOM: (cell) => {
        const align = cell.dataset.align ?? cell.style.textAlign;
        return align === "left" || align === "center" || align === "right" ? align : null;
      },
    },
  },
});

/** The parts of a table that is only a frame are passed over; what stands in it is read as if they were not there. */
const frameRule = (tag: string): TagParseRule => ({
  tag,
  skip: true,
  getAttrs: (part) => (isFrame(part, schema) ? null : false),
});

/** A cell that is pasted with more than a paragraph in it is one line, or its second paragraph would open another cell. */
const cellRules = ({ parseDOM = [] }: NodeSpec): TagParseRule[] =>
  (parseDOM as readonly TagParseRule[]).flatMap((rule) => [
    frameRule(rule.tag),
    {
      ...rule,
      getAttrs: (cell) =>
        lineOfCell(cell, schema) === null ? false : (rule.getAttrs?.(cell) ?? null),
      getContent: (cell) => lineOfCell(cell as HTMLElement, schema) ?? Fragment.empty,
    },
    rule,
  ]);

const cellDom =
  (tag: "td" | "th", look: string) =>
  ({ attrs }: Node): DOMOutputSpec => [
    tag,
    {
      class: cn(look, tag === "th" && "bg-surface-subtle", alignLook(attrs.align)),
      ...(attrs.align === null ? {} : { "data-align": attrs.align }),
      ...(attrs.colspan === 1 ? {} : { colspan: attrs.colspan }),
      ...(attrs.rowspan === 1 ? {} : { rowspan: attrs.rowspan }),
    },
    0,
  ];

/** A heading's level: the editor's own say it, since a page's first level is an `h2`. */
const headingLevel = (element: HTMLElement) => ({
  level: Number(element.dataset.level ?? element.tagName.slice(1)),
});

const isNormalWeight = (element: HTMLElement) =>
  /^(?:normal|[1-5]00)$/.test(element.style.fontWeight);

export const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: {
      group: "block",
      content: "inline*",
      parseDOM: [{ tag: "p" }],
      toDOM: () => ["p", 0],
    },
    heading: {
      group: "block",
      content: "inline*",
      attrs: { level: { default: 2 } },
      defining: true,
      parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({ tag: `h${level}`, getAttrs: headingLevel })),
      toDOM: ({ attrs }) => [
        `h${Math.min(6, attrs.level + 1)}`,
        { "data-level": attrs.level, class: cn(HEADING_LOOK, HEADING_SIZE[attrs.level - 1]) },
        0,
      ],
    },
    bullet_list: {
      group: "block",
      content: "list_item+",
      attrs: { tight: { default: true } },
      parseDOM: [{ tag: "ul" }],
      toDOM: ({ attrs }) => ["ul", { class: cn(BULLET_LOOK, listSpace(attrs.tight)) }, 0],
    },
    ordered_list: {
      group: "block",
      content: "list_item+",
      attrs: { start: { default: 1 }, tight: { default: true } },
      parseDOM: [
        {
          tag: "ol",
          getAttrs: (element) => {
            const start = Number(element.getAttribute("start") ?? 1);
            return { start: Number.isInteger(start) && start >= 0 && start < 1e9 ? start : 1 };
          },
        },
      ],
      toDOM: ({ attrs }) => [
        "ol",
        { start: attrs.start, class: cn(ORDERED_LOOK, listSpace(attrs.tight)) },
        0,
      ],
    },
    list_item: {
      content: "block+",
      defining: true,
      /** `null` for an entry without a box. */
      attrs: { checked: { default: null } },
      parseDOM: [
        {
          tag: "li",
          getAttrs: (element) => {
            const box = element.querySelector<HTMLInputElement>(
              ":scope > input[type=checkbox], :scope > :first-child > input[type=checkbox]",
            );
            if (element.dataset.checked !== undefined)
              return { checked: element.dataset.checked === "true" };
            return { checked: box === null ? null : box.checked };
          },
        },
      ],
      toDOM: ({ attrs }) => [
        "li",
        attrs.checked === null ? {} : { "data-checked": String(attrs.checked) },
        0,
      ],
    },
    quote: {
      group: "block",
      content: "block+",
      defining: true,
      parseDOM: [{ tag: "blockquote" }],
      toDOM: () => ["blockquote", { class: QUOTE_LOOK }, 0],
    },
    code_block: {
      group: "block",
      content: "text*",
      marks: "",
      code: true,
      defining: true,
      /** `CodeInfo`, never shown. */
      attrs: { info: { default: null } },
      parseDOM: [{ tag: "pre", preserveWhitespace: "full" }],
      toDOM: () => ["pre", { class: CODE_BLOCK_LOOK }, ["code", 0]],
    },
    rule: {
      group: "block",
      parseDOM: [{ tag: "hr" }],
      toDOM: () => ["hr", { class: "border-border" }],
    },
    table: {
      ...tables.table,
      parseDOM: [frameRule("table"), { tag: "table" }],
      toDOM: () => [
        "div",
        { class: TABLE_FRAME_LOOK },
        ["table", { class: TABLE_LOOK }, ["tbody", 0]],
      ],
    },
    table_row: { ...tables.table_row, parseDOM: [frameRule("tr"), { tag: "tr" }] },
    table_cell: {
      ...tables.table_cell,
      parseDOM: cellRules(tables.table_cell),
      toDOM: cellDom("td", CELL_LOOK),
    },
    table_header: {
      ...tables.table_header,
      parseDOM: cellRules(tables.table_header),
      toDOM: cellDom("th", HEAD_CELL_LOOK),
    },
    text: { group: "inline" },
    picture: {
      group: "inline",
      inline: true,
      draggable: true,
      attrs: { hash: {}, alt: { default: "" }, title: { default: null } },
      // Only a picture of the store: one from elsewhere has no address here.
      parseDOM: [
        {
          tag: "img[data-picture]",
          getAttrs: (element) => {
            const hash = PictureHash.safeParse(element.dataset.picture?.toLowerCase());
            return hash.success
              ? { hash: hash.data, alt: element.getAttribute("alt") ?? "" }
              : false;
          },
        },
      ],
      toDOM: ({ attrs }) => ["img", { "data-picture": attrs.hash, alt: attrs.alt }],
    },
    line_break: {
      group: "inline",
      inline: true,
      selectable: false,
      parseDOM: [{ tag: "br" }],
      toDOM: () => ["br"],
    },
  },
  marks: {
    link: {
      attrs: { href: {}, title: { default: null } },
      inclusive: false,
      parseDOM: [
        {
          tag: "a[href]",
          getAttrs: (element) => {
            const href = safeHref(element.getAttribute("href") ?? "");
            return href === undefined ? false : { href };
          },
        },
      ],
      toDOM: ({ attrs }) => ["a", { href: attrs.href, title: attrs.href, class: LINK_LOOK }, 0],
    },
    strong: {
      parseDOM: [
        { tag: "strong", getAttrs: (element) => (isNormalWeight(element) ? false : null) },
        { tag: "b", getAttrs: (element) => (isNormalWeight(element) ? false : null) },
        {
          style: "font-weight",
          getAttrs: (value) => (/^(?:bold(?:er)?|[6-9]00)$/.test(value) ? null : false),
        },
      ],
      toDOM: () => ["strong", { class: "font-semibold" }, 0],
    },
    emphasis: {
      parseDOM: [{ tag: "em" }, { tag: "i" }, { style: "font-style=italic" }],
      toDOM: () => ["em", 0],
    },
    code: {
      code: true,
      parseDOM: [{ tag: "code" }],
      toDOM: () => ["code", { class: CODE_LOOK }, 0],
    },
  },
});

const { nodes, marks } = schema;

// ------------------------------------------------------------------------------ tree → document

function marksOf(run: Run): Mark[] {
  return [
    ...(run.link === undefined
      ? []
      : [marks.link.create({ href: run.link.href, title: run.link.title ?? null })]),
    ...(run.strong ? [marks.strong.create()] : []),
    ...(run.emphasis ? [marks.emphasis.create()] : []),
    ...(run.piece.kind === "code" ? [marks.code.create()] : []),
  ];
}

function inlineNodes(line: readonly Inline[]): Node[] {
  const nodesOf = (run: Run): Node[] => {
    const { piece } = run;
    switch (piece.kind) {
      case "text":
      case "code":
        return piece.text === "" ? [] : [schema.text(piece.text, marksOf(run))];
      case "break":
        return [nodes.line_break.create(null, null, marksOf(run))];
      case "picture": {
        const { hash, alt, title = null } = piece;
        return [nodes.picture.create({ hash, alt, title }, null, marksOf(run))];
      }
    }
  };
  return runsOf(line).flatMap(nodesOf);
}

function blockNodes(blocks: readonly Block[]): Node[] {
  const nodeOf = (block: Block): Node => {
    switch (block.kind) {
      case "paragraph":
        return nodes.paragraph.create(null, inlineNodes(block.children));
      case "heading":
        return nodes.heading.create({ level: block.level }, inlineNodes(block.children));
      case "quote":
        return nodes.quote.create(null, blockNodes(block.blocks));
      case "code":
        return nodes.code_block.create(
          { info: block.info ?? null },
          block.text === "" ? [] : schema.text(block.text),
        );
      case "rule":
        return nodes.rule.create();
      case "list": {
        const { tight, start } = block;
        const items = block.items.map(({ checked = null, blocks: content }) =>
          nodes.list_item.create({ checked }, blockNodes(content)),
        );
        return block.ordered
          ? nodes.ordered_list.create({ start, tight }, items)
          : nodes.bullet_list.create({ tight }, items);
      }
      case "table": {
        const rows = [block.head, ...block.rows];
        const columns = Math.max(1, ...rows.map((row) => row.length));
        return nodes.table.create(
          null,
          rows.map((row, at) =>
            nodes.table_row.create(
              null,
              Array.from({ length: columns }, (_, column) =>
                (at === 0 ? nodes.table_header : nodes.table_cell).create(
                  { align: block.align[column] ?? null },
                  nodes.paragraph.create(null, inlineNodes(row[column] ?? [])),
                ),
              ),
            ),
          ),
        );
      }
    }
  };
  const found = blocks.map(nodeOf);
  return found.length === 0 ? [nodes.paragraph.create()] : found;
}

export function docOf(tree: readonly Block[]): Node {
  return nodes.doc.create(null, blockNodes(tree));
}

// ------------------------------------------------------------------------------ document → tree

function lineOf(parent: Node): Inline[] {
  const runs: Run[] = parent.children.map((node) => {
    const link = marks.link.isInSet(node.marks)?.attrs;
    const piece: Run["piece"] = node.isText
      ? { kind: marks.code.isInSet(node.marks) ? "code" : "text", text: node.text ?? "" }
      : node.type === nodes.picture
        ? {
            kind: "picture",
            hash: node.attrs.hash,
            alt: node.attrs.alt,
            ...(node.attrs.title === null ? {} : { title: node.attrs.title }),
          }
        : { kind: "break" };
    return {
      piece,
      strong: marks.strong.isInSet(node.marks) !== undefined,
      emphasis: marks.emphasis.isInSet(node.marks) !== undefined,
      ...(link === undefined
        ? {}
        : { link: { href: link.href, ...(link.title === null ? {} : { title: link.title }) } }),
    };
  });
  return nested(runs);
}

/** The cells of a table by row and column; a cell that covers several stands in the first of them. */
function tableOf(table: Node): Block {
  const map = TableMap.get(table);
  const align: Align[] = [];
  const seen = new Set<number>();
  const rows = Array.from({ length: map.height }, (_, row) =>
    Array.from({ length: map.width }, (__, column): Inline[] => {
      const at = map.map[row * map.width + column] as number;
      const cell = table.nodeAt(at);
      if (row === 0) align[column] = cell?.attrs.align ?? null;
      if (cell === null || seen.has(at)) return [];
      seen.add(at);
      return cell.firstChild === null ? [] : lineOf(cell.firstChild);
    }),
  );
  const [head = [], ...rest] = rows;
  return { kind: "table", align, head, rows: rest };
}

export function treeOf(parent: Node): Block[] {
  return parent.children.map((node): Block => {
    switch (node.type) {
      case nodes.heading:
        return { kind: "heading", level: node.attrs.level, children: lineOf(node) };
      case nodes.bullet_list:
      case nodes.ordered_list:
        return {
          kind: "list",
          ordered: node.type === nodes.ordered_list,
          start: node.attrs.start ?? 1,
          tight: node.attrs.tight,
          items: node.children.map((item) => ({
            ...(item.attrs.checked === null ? {} : { checked: item.attrs.checked }),
            blocks: treeOf(item),
          })),
        };
      case nodes.quote:
        return { kind: "quote", blocks: treeOf(node) };
      case nodes.code_block:
        return {
          kind: "code",
          text: node.textContent,
          ...(node.attrs.info === null ? {} : { info: node.attrs.info }),
        };
      case nodes.rule:
        return { kind: "rule" };
      case nodes.table:
        return tableOf(node);
      default:
        return { kind: "paragraph", children: lineOf(node) };
    }
  });
}
