// The pictures a document's text names (spec §13, ADR-0049 §6):
// `![<alternative text>](picture:<64 hexadecimal digits>)`. Read as CommonMark and the tables of GitHub
// read a text, as far as it decides whether something is shown as a picture or stands in code.

const TITLE = String.raw`\s+(?:"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\((?:\\[\s\S]|[^()\\])*\))`;
/** What follows the alternative text's closing bracket. */
const TARGET = new RegExp(String.raw`\]\(\s*<?picture:([0-9a-f]{64})>?((?:${TITLE})?)\s*\)`, "iy");
const FENCE = /^(`{3,}|~{3,})/;
const LIST_MARKER = /^(?:[-+*]|\d{1,9}[.)])(?=[ \t]|$)/;
const HEADING = /^#{1,6}(?:[ \t]|$)/;

/** The underline of a heading, behind a line of a paragraph. */
const UNDERLINE = /^(?:=+|-+)[ \t]*$/;
/** A line across the page. */
const BREAK = /^(?:(?:\*[ \t]*){3,}|(?:_[ \t]*){3,}|(?:-[ \t]*){3,})$/;

/** One picture of a text. */
export interface PictureReference {
  /** The picture's address, in lower case. */
  readonly hash: string;
  /** The alternative text as it is written, with its escapes. */
  readonly alt: string;
  /** The title with its quotes and the space before it, or empty. */
  readonly title: string;
}

type Replace = (picture: PictureReference) => string;

/**
 * What a line's quote marks, list markers and indentation say, and where its text starts. Columns count from the
 * last quote mark; a tab reaches to the next column that is a multiple of four.
 */
interface Line {
  /** The columns of the `>` it starts with, each counted from the one before. */
  readonly marks: readonly number[];
  /** The column of the first character that is no space, after the quote marks. */
  readonly indent: number;
  /** The columns where the content of the list items starts that this line opens. */
  readonly items: readonly number[];
  /** Its text without all of that and without the line break, and the column it starts at. */
  readonly text: string;
  readonly column: number;
}

function readLine(line: string): Line {
  const content = line.replace(/\r?\n$/, "");
  const marks: number[] = [];
  const items: number[] = [];
  let at = 0;
  /** The column of `at` in the whole line, and of the start after the last quote mark. */
  let column = 0;
  let start = 0;
  let indent = -1;
  const skipSpace = () => {
    for (; content[at] === " " || content[at] === "\t"; at++)
      column = content[at] === "\t" ? column + 4 - (column % 4) : column + 1;
  };
  for (;;) {
    skipSpace();
    if (content[at] === ">") {
      marks.push(column - start);
      at++;
      column++;
      start = column;
      // One space behind the mark belongs to it.
      if (content[at] === " ") start++;
      items.length = 0;
      indent = -1;
      continue;
    }
    if (indent === -1) indent = column - start;
    const marker = LIST_MARKER.exec(content.slice(at, at + 11))?.[0];
    if (marker === undefined)
      return { marks, indent, items, text: content.slice(at), column: column - start };
    at += marker.length;
    column += marker.length;
    const end = column;
    skipSpace();
    // More than four spaces are one, and indented code behind it.
    const space = at === content.length || column - end > 4 ? 1 : column - end;
    items.push(end + space - start);
  }
}

/** An open fenced block: what closes it, and the list item and quote it stands in. */
interface Fence {
  readonly marker: string;
  readonly quotes: number;
  readonly item: number;
}

/**
 * `text` with each picture it shows replaced by what `replace` returns. One named inside a fenced
 * block or a code span is not shown, so it stays as written, and so does everything else, character
 * by character. Linear in the length of the text.
 */
export function replacePictures(text: string, replace: Replace): string {
  if (!/picture:/i.test(text)) return text;
  let result = "";
  /** The lines a code span or a picture may reach across. */
  let run = "";
  let fence: Fence | undefined;
  /** Where the content of the open list items starts, the outermost first: each further in than the one before. */
  let items: number[] = [];
  let quotes = 0;
  /** Whether an indented line goes on with the line before: with a paragraph, also one of a quote that ended, or maybe a table. */
  let goesOn = false;
  const endRun = () => {
    result += inRun(run, replace);
    run = "";
  };
  for (const raw of text.split(/(?<=\n)/)) {
    const line = readLine(raw);
    const blank = line.text === "" && line.items.length === 0;
    if (fence !== undefined) {
      // The end of its quote or list item ends a block too, without a closing line.
      const column = line.marks[fence.quotes] ?? line.indent;
      const left = line.marks.length < fence.quotes || (!blank && column < fence.item);
      if (!left) {
        result += raw;
        const own =
          line.items.length === 0 &&
          line.marks.length === fence.quotes &&
          line.column - fence.item < 4;
        const closing = own ? FENCE.exec(line.text)?.[1] : undefined;
        if (closing?.startsWith(fence.marker) && line.text.slice(closing.length).trim() === "")
          fence = undefined;
        continue;
      }
      fence = undefined;
    }
    if (line.marks.length !== quotes) {
      endRun();
      items = [];
      quotes = line.marks.length;
    }
    const behindText = goesOn;
    goesOn = false;
    if (blank) {
      run += raw;
      endRun();
      continue;
    }
    if (line.items.length > 0 || (run === "" && !behindText))
      items.length = countUpTo(items, line.indent);
    // One by one: a line may open more of them than a call takes arguments.
    for (const column of line.items) items.push(column);
    // The list item the line stands in; one further to the left than an item's content is outside it.
    const item = line.items.at(-1) ?? items[countUpTo(items, line.indent) - 1] ?? 0;
    const indented = line.column - item >= 4;
    // Behind a blank line or a heading that is code.
    if (indented && !behindText) {
      result += raw;
      continue;
    }
    const marker = !indented ? FENCE.exec(line.text)?.[1] : undefined;
    // "``` x ``` y": its first backticks open a span, since the line holds more of them.
    if (marker !== undefined && !(marker[0] === "`" && line.text.includes("`", marker.length))) {
      endRun();
      result += raw;
      fence = { marker, quotes, item };
      continue;
    }
    const rule = !indented && (BREAK.test(line.text) || (run !== "" && UNDERLINE.test(line.text)));
    const heading = HEADING.test(line.text) || rule;
    goesOn = !heading;
    if (line.text.startsWith("|")) {
      endRun();
      // A code span ends at its cell.
      for (const cell of raw.split(/(?<=(?<!\\)(?:\\\\)*\|)/)) result += inRun(cell, replace);
      continue;
    }
    const alone = heading || line.text.includes("|");
    if (alone || line.items.length > 0) endRun();
    run += raw;
    if (alone) endRun();
  }
  endRun();
  return result;
}

/** How many of the ascending `columns` are at most `column`. Every line asks, however many list items are open. */
function countUpTo(columns: readonly number[], column: number): number {
  let from = 0;
  let to = columns.length;
  while (from < to) {
    const middle = (from + to) >> 1;
    if ((columns[middle] as number) <= column) from = middle + 1;
    else to = middle;
  }
  return from;
}

/** {@link replacePictures} in lines without code blocks: skips code spans and escapes. */
function inRun(text: string, replace: Replace): string {
  if (!/picture:/i.test(text)) return text;
  // Where each run of backticks starts, by its length: a span closes at the next run as long.
  const runs = new Map<number, number[]>();
  for (const { 0: run, index } of text.matchAll(/`+/g)) {
    const starts = runs.get(run.length) ?? [];
    starts.push(index);
    runs.set(run.length, starts);
  }
  const next = new Map<number, number>();
  const closing = (length: number, after: number) => {
    const starts = runs.get(length) ?? [];
    let at = next.get(length) ?? 0;
    while (at < starts.length && (starts[at] as number) < after) at++;
    next.set(length, at);
    return starts[at];
  };
  // The closing bracket of each opening one, outside code and escapes.
  const brackets = new Map<number, number>();
  const open: number[] = [];
  const candidates: number[] = [];
  for (let at = 0; at < text.length; ) {
    const character = text[at];
    if (character === "\\") at += 2;
    else if (character === "`") {
      let end = at + 1;
      while (text[end] === "`") end++;
      const close = closing(end - at, end);
      at = close === undefined ? end : close + (end - at);
    } else {
      if (character === "!" && text[at + 1] === "[") candidates.push(at);
      if (character === "[") open.push(at);
      else if (character === "]") {
        const start = open.pop();
        if (start !== undefined) brackets.set(start, at);
      }
      at++;
    }
  }
  let result = "";
  let copied = 0;
  for (const at of candidates) {
    const close = brackets.get(at + 1);
    // Inside the alternative text of the picture before.
    if (at < copied || close === undefined) continue;
    TARGET.lastIndex = close;
    const [match, hash = "", title = ""] = TARGET.exec(text) ?? [];
    if (match === undefined) continue;
    const alt = text.slice(at + 2, close);
    result += text.slice(copied, at) + replace({ hash: hash.toLowerCase(), alt, title });
    copied = close + match.length;
  }
  return result + text.slice(copied);
}

/** The addresses of the pictures a text shows, each once, in the order of the text. */
export function picturesOf(text: string): string[] {
  const hashes = new Set<string>();
  replacePictures(text, ({ hash }) => {
    hashes.add(hash);
    return "";
  });
  return [...hashes];
}
