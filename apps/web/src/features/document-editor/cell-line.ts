/**
 * What stands in the cell of a table is one line (#680): a cell of a Markdown table has no second one. Several paragraphs,
 * a list or a table in a cell are written as the reader of Word files writes them (`cell` in
 * `packages/import/src/word/markdown.ts`).
 */
import { DOMParser, Fragment, type Node, type Schema } from "prosemirror-model";

/** The blocks of a cell in one line; an empty one for nothing but blanks. */
export function inOneLine(blocks: Fragment, schema: Schema): Fragment {
  return joined(linesOf(blocks, schema), " ", schema);
}

/** One line per paragraph, heading, entry and table; none for an empty one. */
function linesOf(blocks: Fragment, schema: Schema): Fragment[] {
  const lines = blocks.content.flatMap((block): Fragment[] => {
    if (block.isTextblock) return isBlank(block) ? [] : [lineOf(block, schema)];
    switch (block.type.name) {
      case "bullet_list":
      case "ordered_list":
        return block.children.flatMap((entry, at) => {
          const [first, ...rest] = linesOf(entry.content, schema);
          if (first === undefined) return [];
          return [
            Fragment.from(schema.text(`${markOf(block, entry, at)} `)).append(first),
            ...rest,
          ];
        });
      case "table":
        return [
          joined(
            block.children.map((row) =>
              joined(
                row.children.map((cell) => inOneLine(cell.content, schema)),
                " – ",
                schema,
              ),
            ),
            "; ",
            schema,
          ),
        ];
      default:
        return linesOf(block.content, schema);
    }
  });
  return lines.filter(({ size }) => size > 0);
}

function markOf(list: Node, entry: Node, at: number): string {
  if (entry.attrs.checked !== null) return entry.attrs.checked ? "☑" : "☐";
  return list.type.name === "ordered_list" ? `${list.attrs.start + at}.` : "•";
}

/** The words of a paragraph, whose line breaks are spaces. */
export function lineOf(block: Node, schema: Schema): Fragment {
  return Fragment.from(
    block.children.map((part) =>
      part.type.name === "line_break"
        ? schema.text(" ")
        : part.isText && block.type.spec.code
          ? schema.text((part.text ?? "").replace(/\s+/g, " "))
          : part,
    ),
  );
}

export const isBlank = (block: Node): boolean =>
  block.textContent.trim() === "" && !block.children.some(({ type }) => type.name === "picture");

function joined(lines: readonly Fragment[], between: string, schema: Schema): Fragment {
  return lines
    .filter(({ size }) => size > 0)
    .reduce(
      (line, next, at) =>
        (at === 0 ? line : line.append(Fragment.from(schema.text(between)))).append(next),
      Fragment.empty,
    );
}

// ----------------------------------------------------------------------------------- pasted cells

/** What was read already, since a table in a cell of a table would be read again on every level. */
const lines = new WeakMap<HTMLElement, Fragment | null>();

/** The line of a pasted cell that holds more than a paragraph; `null` for any other, which is read as it stands. */
export function lineOfCell(cell: HTMLElement, schema: Schema): Fragment | null {
  // The page's own text changes under the same elements; a pasted one stands in a document without a window.
  const pasted = cell.ownerDocument.defaultView === null;
  let line = pasted ? lines.get(cell) : undefined;
  if (line === undefined) {
    settleMarks(cell);
    const { content } = DOMParser.fromSchema(schema).parse(cell);
    const plain = content.childCount === 1 && content.firstChild?.type.name === "paragraph";
    line = plain ? null : inOneLine(content, schema);
    lines.set(cell, line);
  }
  return line;
}

/** The cell of a table that has a single one. It looks no further than the second: it is asked for each cell of a table. */
export function onlyCell(table: HTMLTableElement): HTMLTableCellElement | undefined {
  let only: HTMLTableCellElement | undefined;
  for (const row of table.rows)
    for (const cell of row.cells) {
      if (only !== undefined) return undefined;
      only = cell;
    }
  return only;
}

/**
 * A frame around a text, or the table that lays out a mail: one cell with more than a paragraph in it. As in the reader of
 * Word files it is no table, and what stands in it stays as it is.
 */
export function isFrame(part: HTMLElement, schema: Schema): boolean {
  const table = part.closest("table");
  const only = table === null ? undefined : onlyCell(table);
  return only !== undefined && lineOfCell(only, schema) !== null;
}

/** The HTML of a clipboard that goes into a cell, with the marks of Word's lists as they are written there. */
export function withMarks(html: string): string {
  if (!MARK.test(html)) return html;
  const page = new globalThis.DOMParser().parseFromString(html, "text/html");
  settleMarks(page.body);
  return page.head.innerHTML + page.body.innerHTML;
}

const MARK = /mso-list:\s*ignore/i;
/** In these fonts a letter is a sign: Word's own bullets are "·", "o" and "§", others "ü" or "Ø". */
const SIGNS = /font-family:\s*["']?(?:symbol|wingdings|webdings|courier new)/i;

/**
 * Word writes the mark of an entry as text, in a span with `mso-list:Ignore` and with blanks up to where the words
 * begin. A bullet becomes "•", any other mark stays as Word shows it ("1.1", "a.)"), where the import counts anew.
 */
function settleMarks(part: HTMLElement): void {
  for (const span of part.querySelectorAll<HTMLElement>("span[style]")) {
    if (!MARK.test(span.getAttribute("style") ?? "")) continue;
    const mark = span.textContent?.trim() ?? "";
    const fonts = `${span.parentElement?.getAttribute("style")} ${span.getAttribute("style")}`;
    const sign = !/[\p{L}\p{N}]/u.test(mark) || (/^\p{L}$/u.test(mark) && SIGNS.test(fonts));
    span.textContent = `${sign ? "•" : mark} `;
  }
}
