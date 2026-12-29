import type { TextInline } from "../word/blocks";
import { atLineStart, indented, picture as pictureAlone, words } from "../word/markdown";
import type { Block, Cell, Inline } from "./tree";

// Writes a page's blocks as Markdown of the closed subset (ADR-0049 §5). What stands in the text comes out as text, as from a Word file.

/** Lists and quotes in each other that are still written as such; deeper ones go on at this depth. */
const MAX_DEPTH = 10;

export function writeBlocks(blocks: readonly Block[]): string {
  const text = sequence(blocks, 0);
  return text === "" ? "" : `${text}\n`;
}

function sequence(blocks: readonly Block[], depth: number): string {
  const parts: string[] = [];
  /** The list right before, which the next one must not go on with. */
  let before: { readonly numbered: boolean; readonly mark: string } | undefined;
  for (const block of blocks) {
    let mark = "";
    if (block.kind === "list") {
      const numbered = block.start !== undefined;
      const [usual, other] = numbered ? [".", ")"] : ["-", "+"];
      mark = before?.numbered === numbered && before.mark === usual ? other : usual;
    }
    const text = write(block, depth, mark);
    if (text === "") continue;
    parts.push(text);
    before = mark === "" ? undefined : { numbered: mark === "." || mark === ")", mark };
  }
  return parts.join("\n\n");
}

function write(block: Block, depth: number, mark: string): string {
  switch (block.kind) {
    case "paragraph":
      return lines(block.inlines);
    case "heading":
      return heading(block.level, block.inlines);
    case "list":
      return depth >= MAX_DEPTH
        ? sequence(block.items.flat(), depth)
        : list(block.items, block.start, mark, depth);
    case "quote":
      return depth >= MAX_DEPTH
        ? sequence(block.blocks, depth)
        : sequence(block.blocks, depth + 1)
            .replace(/^(?=.)/gm, "> ")
            .replace(/^$/gm, ">")
            .replace(/^>$/, "");
    case "code":
      return code(block.text);
    case "table":
      return table(block.rows);
    case "rule":
      // Dashes behind the dash of a list would be one line across together.
      return "___";
  }
}

function list(
  items: readonly (readonly Block[])[],
  start: number | undefined,
  mark: string,
  depth: number,
): string {
  // Close together when no entry has more than a line and a list below it.
  const isTight = items.every(
    ([first, second, ...more]) =>
      more.length === 0 &&
      (first === undefined || first.kind === "paragraph") &&
      (second === undefined || (second.kind === "list" && (second.start ?? 1) === 1)),
  );
  let number = start ?? 0;
  const entries: string[] = [];
  for (const blocks of items) {
    const marker = start === undefined ? mark : `${number++}${mark}`;
    let text = sequence(blocks, depth + 1);
    if (isTight) text = text.replace("\n\n", "\n");
    // An empty entry is nothing to be seen, but the numbers behind it stay right.
    if (text === "" && start === undefined) continue;
    entries.push(
      `${marker} ${indented(text === "" ? "\u00A0" : text, " ".repeat(marker.length + 1))}`,
    );
  }
  return entries.join(isTight ? "\n" : "\n\n");
}

function heading(level: number, inlines: readonly Inline[]): string {
  // A heading is one line of text; a picture in it follows it.
  const pictures = inlines.filter((inline) => inline.kind === "picture");
  const text = line(
    inlines.filter((inline) => inline.kind !== "picture"),
    "heading",
  );
  return [
    ...(text === "" ? [] : [`${"#".repeat(level)} ${text.replace(/#$/, "\\#")}`]),
    ...pictures.map(picture),
  ].join("\n\n");
}

function code(text: string): string {
  let longest = 2;
  for (const [run] of text.matchAll(/`+/g)) longest = Math.max(longest, run.length);
  const fence = "`".repeat(longest + 1);
  return `${fence}\n${text}\n${fence}`;
}

/** The first row is the head, and each cell is one line. */
function table(rows: readonly (readonly Cell[])[]): string {
  const columns = rows.reduce((most, row) => Math.max(most, row.length), 0);
  const all = rows.map((row, at) => {
    const cells = row.map((one) => cell(one, at === 0 ? "head" : "cell"));
    while (cells.length < columns) cells.push("");
    return `| ${cells.join(" | ")} |`;
  });
  all.splice(1, 0, `|${" --- |".repeat(columns)}`);
  return all.join("\n");
}

function picture(inline: Extract<Inline, { kind: "picture" }>): string {
  const text = pictureAlone(inline);
  return inline.link === undefined ? text : `[${text}](${inline.link})`;
}

type CellMode = "head" | "cell";

const joined = (parts: readonly string[], by: string) =>
  parts.filter((text) => text !== "").join(by);

/** Cells that are written already, each with its text. */
const written: Readonly<Record<CellMode, WeakMap<Cell, string>>> = {
  head: new WeakMap(),
  cell: new WeakMap(),
};
/** A cell that spans several is written once, and repeated only while it is this short: a label is, a page is not. */
const REPEATED = 200;

function cell(blocks: Cell, mode: CellMode): string {
  const known = written[mode].get(blocks);
  if (known !== undefined) return known.length > REPEATED ? "" : known;
  const write = (as: CellMode) =>
    joined(
      blocks.map((block) => inCell(block, as)),
      " ",
    );
  let text = write(mode);
  if (mode === "cell" && hasTooManyMarks(text)) text = write("head");
  written[mode].set(blocks, text);
  return text;
}

function inCell(block: Block, mode: CellMode): string {
  switch (block.kind) {
    case "paragraph":
    case "heading":
      return line(block.inlines, mode);
    case "code":
      return codeInCell(block.text.replace(/\s+/g, " ").trim());
    case "quote":
      return cell(block.blocks, mode);
    case "list":
      return joined(
        block.items.map((item, at) => {
          const text = cell(item, mode);
          if (text === "") return "";
          return `${block.start === undefined ? "•" : `${block.start + at}.`} ${text}`;
        }),
        " ",
      );
    case "table":
      return joined(
        block.rows.map((row) =>
          joined(
            [...new Set(row)].map((one) => cell(one, mode)),
            " – ",
          ),
        ),
        "; ",
      );
    case "rule":
      return "";
  }
}

/**
 * Marks of bold and italic in one paragraph or cell. With many of them that touch letters on both sides every parser of Markdown takes four times as long for twice
 * the text, minutes in the end; no text for people has a thousand such places. Above that the letters stay as they are, neither bold nor italic.
 */
const MARKS_MAX = 2000;
const hasTooManyMarks = (text: string) => (text.match(/\*+/g)?.length ?? 0) > MARKS_MAX;

/** A paragraph: its line breaks stay. */
function lines(inlines: readonly Inline[]): string {
  const all: Inline[][] = [[]];
  for (const inline of inlines) {
    if (inline.kind === "break") all.push([]);
    else all.at(-1)?.push(inline);
  }
  const write = (mode: "paragraph" | "heading") =>
    all
      .map((one) => atLineStart(line(one, mode)))
      .filter((text) => text !== "")
      .join("\\\n");
  const text = write("paragraph");
  return hasTooManyMarks(text) ? write("heading") : text;
}

/** A heading and the head of a table are neither bold nor italic. */
function line(inlines: readonly Inline[], mode: "paragraph" | "heading" | CellMode): string {
  const isPlain = mode === "heading" || mode === "head";
  // In parts: to look at the end of a long text again and again takes its time.
  const parts: string[] = [];
  let pending: TextInline[] = [];
  const add = (next: string) => {
    if (next === "") return;
    const last = parts.at(-1);
    // "!" before a link would make a picture of it.
    if (next.startsWith("[") && last?.endsWith("!"))
      parts[parts.length - 1] = `${last.slice(0, -1)}\\!`;
    parts.push(next);
  };
  const flush = () => {
    if (pending.length > 0) add(words(pending, isPlain));
    pending = [];
  };
  for (const inline of inlines) {
    if (inline.kind === "text" || inline.kind === "break") {
      const next: TextInline =
        inline.kind === "text" ? inline : { kind: "text", text: " ", bold: false, italic: false };
      if (pending[0] !== undefined && pending[0].link !== next.link) flush();
      pending.push(next);
      continue;
    }
    flush();
    if (inline.kind === "picture") add(picture(inline));
    else add(mode === "head" || mode === "cell" ? codeInCell(inline.text) : codeSpan(inline.text));
  }
  flush();
  return parts
    .join("")
    .replace(/[ \t\r\n]+/g, " ")
    .trim();
}

function codeSpan(text: string): string {
  if (text === "") return "";
  const runs = new Set([...text.matchAll(/`+/g)].map(([run]) => run.length));
  let length = 1;
  while (runs.has(length)) length++;
  const fence = "`".repeat(length);
  const space = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${space}${text}${space}${fence}`;
}

/** A line in it would part the cells, so it is escaped; behind a backslash that cannot be done in code, and it becomes a text. */
function codeInCell(text: string): string {
  return /\\(?:\||$)/.test(text)
    ? words([{ kind: "text", text, bold: false, italic: false }], true)
    : codeSpan(text).replaceAll("|", "\\|");
}
