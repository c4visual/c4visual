import type { Block, Inline, Paragraph, PictureInline, Table, TextInline } from "./blocks";

// Writes the blocks of a text as Markdown: CommonMark and the tables of GitHub, in the closed subset of
// ADR-0049 §5. What stands in the text comes out as text: every character that would mean something in
// Markdown is escaped, and only those.

/** Lists in lists that are still written as such; deeper ones go on at this depth. */
const MAX_DEPTH = 12;

const SPACE = /^\s$/u;
const WORD = /^[\p{L}\p{N}]$/u;
/** What CommonMark takes for punctuation; its parser looks at halves of a character, so an emoji is none. */
const PUNCTUATION = /^(?![\u{10000}-\u{10FFFF}])[\p{P}\p{S}]$/u;

export function writeMarkdown(blocks: readonly Block[]): string {
  const text = new Writer(blocks).range(0, blocks.length, 0);
  return text === "" ? "" : `${text}\n`;
}

// --------------------------------------------------------------------------------------- blocks

type ListParagraph = Paragraph & { readonly list: NonNullable<Paragraph["list"]> };

function isItem(block: Block | undefined): block is ListParagraph {
  return block?.kind === "paragraph" && block.list !== undefined && block.heading === 0;
}

/**
 * Writes a sequence of blocks. Word knows no list that holds something: a list is a row of numbered
 * paragraphs, and a screenshot between step 2 and step 3 is one more paragraph. Markdown keeps the steps
 * together when the screenshot is part of step 2, so that is how it is written.
 */
class Writer {
  private readonly blocks: readonly Block[];
  /** For each list paragraph the next one of its list on the same level, before any on a higher one. */
  private readonly nextItem: (number | undefined)[] = [];
  /** For each place the next heading, and the next block that is in no list. */
  private readonly nextHeading: number[] = [];
  private readonly nextOther: number[] = [];

  constructor(blocks: readonly Block[]) {
    this.blocks = blocks;
    const latest = new Map<string, number[]>();
    let heading = blocks.length;
    let other = blocks.length;
    for (let at = blocks.length - 1; at >= 0; at--) {
      const block = blocks[at] as Block;
      if (block.kind === "paragraph" && block.heading > 0) heading = at;
      if (!isItem(block)) other = at;
      this.nextHeading[at] = heading;
      this.nextOther[at] = other;
      if (!isItem(block)) continue;
      const { list, level } = block.list;
      const levels = latest.get(list) ?? [];
      this.nextItem[at] = levels[level];
      levels[level] = at;
      levels.length = level + 1;
      latest.set(list, levels);
    }
  }

  range(start: number, end: number, depth: number): string {
    let text = "";
    /** The numbered item just written, whose list the next one may continue. */
    let before: { readonly number: number; readonly mark: string } | undefined;
    let tight = false;
    for (let at = start; at < end; ) {
      const block = this.blocks[at] as Block;
      if (!isItem(block)) {
        const written = block.kind === "table" ? table(block) : paragraph(block);
        if (written !== "") text += (text === "" ? "" : "\n\n") + written;
        before = undefined;
        tight = false;
        at++;
        continue;
      }
      const last = depth < MAX_DEPTH ? Math.min(this.endOfItem(at), end) : at + 1;
      const { number } = block.list;
      let marker = "-";
      if (number === undefined) before = undefined;
      else {
        // Markdown counts a list on by itself. Another mark starts another list with its own number.
        const goesOn = before === undefined || number === before.number + 1;
        const mark = goesOn ? (before?.mark ?? ".") : before?.mark === "." ? ")" : ".";
        before = { number, mark };
        marker = `${number}${mark}`;
      }
      const content = atLineStart(inlines(block.inlines, "paragraph"));
      const children = this.range(at + 1, last, depth + 1);
      const first = this.blocks[at + 1];
      // A numbered list that does not start at 1 needs a blank line after a paragraph.
      const close =
        children === "" ||
        (isItem(first) && (first.list.number === undefined || first.list.number === 1));
      const indent = " ".repeat(marker.length + 1);
      const item = children === "" ? content : `${content}${close ? "\n" : "\n\n"}${children}`;
      if (text !== "") text += tight && close ? "\n" : "\n\n";
      text += `${marker} ${indented(item, indent)}`;
      tight = close;
      at = last;
    }
    return text;
  }

  /** Where the item at `at` ends: after what belongs to it. */
  private endOfItem(at: number): number {
    const { list } = this.blocks[at] as ListParagraph;
    const next = this.nextItem[at];
    if (next !== undefined) {
      const following = (this.blocks[next] as ListParagraph).list;
      if (list.number === undefined) {
        // Bullets of one list may stand pages apart: only other lists in between belong to the item.
        if ((this.nextOther[at] as number) > next) return next;
      } else if (following.number === list.number + 1 && (this.nextHeading[at] as number) > next)
        return next;
    }
    let end = at + 1;
    for (; end < this.blocks.length; end++) {
      const block = this.blocks[end];
      if (!isItem(block) || block.list.list !== list.list || block.list.level <= list.level) break;
    }
    return end;
  }
}

export function indented(text: string, indent: string): string {
  return text.replace(/\n(?=[^\n])/g, `\n${indent}`);
}

function paragraph(block: Paragraph): string {
  if (block.heading === 0) {
    const text = atLineStart(inlines(block.inlines, "paragraph"));
    return block.quote ? text.replace(/^/gm, "> ") : text;
  }
  // A heading is one line of text; a picture in it follows it.
  const pictures = block.inlines.filter((inline) => inline.kind === "picture");
  const words = block.inlines.filter((inline) => inline.kind !== "picture");
  const text = inlines(words, "heading");
  return [
    // Markdown would take a "#" at the end for a part of the heading's own mark.
    ...(text === ""
      ? []
      : [`${"#".repeat(block.heading)} ${text.endsWith("#") ? `${text.slice(0, -1)}\\#` : text}`]),
    ...pictures.map(picture),
  ].join("\n\n");
}

/** A Markdown table: the first row is its head, and each cell is one line. */
function table({ rows }: Table): string {
  const columns = rows.reduce((most, row) => Math.max(most, row.length), 0);
  const lines = rows.map((row, at) => {
    const cells = row.map((blocks) => cell(blocks, at === 0 ? "head" : "cell"));
    while (cells.length < columns) cells.push("");
    return `| ${cells.join(" | ")} |`;
  });
  lines.splice(1, 0, `|${" --- |".repeat(columns)}`);
  return lines.join("\n");
}

function cell(blocks: readonly Block[], mode: "head" | "cell"): string {
  return blocks
    .map((block) => {
      if (block.kind === "table")
        return block.rows
          .map((row) =>
            row
              .map((inner) => cell(inner, mode))
              .filter((text) => text !== "")
              .join(" – "),
          )
          .join("; ");
      const text = inlines(block.inlines, mode);
      if (block.list === undefined || text === "") return text;
      return `${block.list.number === undefined ? "•" : `${block.list.number}.`} ${text}`;
    })
    .filter((text) => text !== "")
    .join(" ");
}

// -------------------------------------------------------------------------------------- inlines

type Mode = "paragraph" | "heading" | "head" | "cell";

/** One character with how it looks. */
interface Character {
  readonly text: string;
  readonly bold: boolean;
  readonly italic: boolean;
}

export function picture({ address, alt }: PictureInline): string {
  return `![${escaped([...alt])}](${address})`;
}

/** Text, pictures and line breaks. In a paragraph a break stays one, elsewhere it is a space. */
function inlines(all: readonly Inline[], mode: Mode): string {
  const lines: Inline[][] = [[]];
  for (const inline of all) {
    if (inline.kind !== "break") lines.at(-1)?.push(inline);
    else if (mode === "paragraph") lines.push([]);
    else lines.at(-1)?.push({ kind: "text", text: " ", bold: false, italic: false });
  }
  const plain = mode === "heading" || mode === "head";
  return lines
    .map((parts) => line(parts, plain))
    .filter((text) => text !== "")
    .map((text, at) => (at === 0 ? text : atLineStart(text)))
    .join("\\\n")
    .replace(BARE_ADDRESS, (scheme, https?: string, www?: string, at = 0, text = "") => {
      const rest = https ?? www ?? "";
      // The text of a link that starts with an address ends where the link's own address begins.
      const label = /(?:^|[^\\])\[$/.test(text.slice(Math.max(0, at - 2), at));
      const address = label ? rest.split("](", 1)[0] : rest;
      return PLAIN_ADDRESS.test(address ?? "") ? scheme : `${scheme}\\`;
    });
}

/**
 * An address in the text that is no link. GitHub makes one of it up to the next space, with every mark and
 * backslash on the way; a backslash behind `https` or `www` keeps it a text. Not the links' own addresses.
 */
const BARE_ADDRESS = /(?<!(?<!\\)\]\()(?:https?(?=:\/\/(\S{0,2000}))|www(?=\.(\S{0,2000})))/gi;
const PLAIN_ADDRESS = /^[\w./?=&%#:+,;@!$'-]*$/;

function line(parts: readonly Inline[], plain: boolean): string {
  let text = "";
  let pending: TextInline[] = [];
  const add = (next: string) => {
    // "!" before a link would make a picture of it.
    if (next.startsWith("[") && text.endsWith("!")) text = `${text.slice(0, -1)}\\!`;
    text += next;
  };
  const flush = () => {
    if (pending.length > 0) add(words(pending, plain));
    pending = [];
  };
  for (const part of parts) {
    if (part.kind === "text") {
      const [first] = pending;
      if (first !== undefined && first.link !== part.link) flush();
      pending.push(part);
    } else if (part.kind === "picture") {
      flush();
      add(picture(part));
    }
  }
  flush();
  return text.trim().replace(/[ \t\r\n]+/g, " ");
}

/** Neighbouring texts that lead to the same address, or to none. */
export function words(texts: readonly TextInline[], plain: boolean): string {
  const characters: Character[] = texts.flatMap(({ text, bold, italic }) =>
    [...text].map((character) => ({
      text: character,
      bold: bold && !plain,
      italic: italic && !plain,
    })),
  );
  const link = texts[0]?.link;
  if (link === undefined) return emphasized(characters);
  let start = 0;
  let end = characters.length;
  while (start < end && SPACE.test(characters[start]?.text ?? "")) start++;
  while (end > start && SPACE.test(characters[end - 1]?.text ?? "")) end--;
  if (start === end) return " ";
  const inside = emphasized(characters.slice(start, end));
  return `${start > 0 ? " " : ""}[${inside}](${link})${end < characters.length ? " " : ""}`;
}

/** A stretch of characters, `[start, end)`. */
type Stretch = readonly [start: number, end: number];

/**
 * Bold and italic. Markdown sees them only where the marks stand at the edge of a word, so spaces, and
 * punctuation that touches a letter outside, move out of them: "**Note:**this" becomes "**Note**:this".
 * Where a bold and an italic stretch overlap, only the longer part of the italic one stays: four and more
 * marks in a row have no clear meaning.
 */
function emphasized(characters: readonly Character[]): string {
  const bold = stretches(characters, "bold");
  /** The bold stretch each character stands in. */
  const boldAt = new Map<number, Stretch>();
  for (const stretch of bold)
    for (let at = stretch[0]; at < stretch[1]; at++) boldAt.set(at, stretch);
  const uncrossed = (stretch: Stretch) =>
    [boldAt.get(stretch[0]), boldAt.get(stretch[1] - 1)]
      .filter((other) => other !== undefined)
      .reduce(withoutOverlap, stretch);
  const italic = stretches(characters, "italic").flatMap((stretch) =>
    tidy(characters, uncrossed(stretch)).map(uncrossed),
  );
  const starts = new Map<number, { mark: string; end: number }[]>();
  for (const [mark, all] of [
    ["**", bold],
    ["*", italic],
  ] as const)
    for (const [start, end] of all) {
      const here = starts.get(start) ?? [];
      here.push({ mark, end });
      // The longer one is around the shorter one.
      starts.set(
        start,
        here.sort((a, b) => b.end - a.end),
      );
    }
  let text = "";
  const open: { mark: string; end: number }[] = [];
  for (let at = 0; at <= characters.length; at++) {
    while (open.at(-1)?.end === at) text += open.pop()?.mark;
    for (const stretch of starts.get(at) ?? []) {
      text += stretch.mark;
      open.push(stretch);
    }
    text += escapedAt(characters, at);
  }
  return text;
}

function stretches(characters: readonly Character[], key: "bold" | "italic"): Stretch[] {
  const found: Stretch[] = [];
  for (let at = 0; at < characters.length; at++) {
    if (characters[at]?.[key] !== true) continue;
    const start = at;
    while (characters[at]?.[key] === true) at++;
    found.push(...tidy(characters, [start, at]));
  }
  return found;
}

/** The longer part of `stretch` when `other` covers one of its ends only. */
function withoutOverlap(stretch: Stretch, other: Stretch): Stretch {
  const [start, end] = stretch;
  const [from, to] = other;
  const across =
    (from < start && start < to && to < end) || (start < from && from < end && end < to);
  if (!across) return stretch;
  const cut = from < start ? to : from;
  return cut - start >= end - cut ? [start, cut] : [cut, end];
}

/** The stretch without what cannot stand at its edges; nothing when nothing is left. */
function tidy(characters: readonly Character[], [start, end]: Stretch): Stretch[] {
  const moves = (inside: string, outside: string) =>
    SPACE.test(inside) ||
    (PUNCTUATION.test(inside) &&
      outside !== "" &&
      !SPACE.test(outside) &&
      !PUNCTUATION.test(outside));
  let first = start;
  let last = end;
  while (first < last && moves(textAt(characters, first), textAt(characters, first - 1))) first++;
  while (last > first && moves(textAt(characters, last - 1), textAt(characters, last))) last--;
  return first < last ? [[first, last]] : [];
}

function textAt(characters: readonly Character[], at: number): string {
  return characters[at]?.text ?? "";
}

function escaped(text: readonly string[]): string {
  const characters = text.map((character) => ({ text: character, bold: false, italic: false }));
  return characters.map((_, at) => escapedAt(characters, at)).join("");
}

/** The character at `at`, escaped where Markdown would read it as a mark. */
function escapedAt(characters: readonly Character[], at: number): string {
  const text = textAt(characters, at);
  const next = textAt(characters, at + 1);
  switch (text) {
    case "\\":
    case "`":
    case "*":
    case "[":
    case "]":
    case "|":
    case "~":
      return `\\${text}`;
    case "_":
      return WORD.test(textAt(characters, at - 1)) && WORD.test(next) ? text : "\\_";
    case "<":
      return next === "" || SPACE.test(next) ? text : "\\<";
    case "&": {
      const rest = characters.slice(at, at + 40).map((character) => character.text);
      return /^&(?:#x?[0-9a-f]+|[a-z][a-z0-9]*);/i.test(rest.join("")) ? "\\&" : text;
    }
    default:
      return text;
  }
}

/** Escapes what would start a heading, a list, a quote or a line across at the start of a line. */
export function atLineStart(text: string): string {
  return text
    .replace(/^(#{1,6})(?=\s|$)/, "\\$1")
    .replace(/^(\d{1,9})([.)])(?=\s|$)/, "$1\\$2")
    .replace(/^([-+])(?=\s|$)/, "\\$1")
    .replace(/^(>|=+\s*$|-[-\s]*$|:?-+:?\s*$)/, "\\$1");
}
