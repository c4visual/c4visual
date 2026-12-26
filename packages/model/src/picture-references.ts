// The pictures a document's text names (spec §13, ADR-0049 §6):
// `![<alternative text>](picture:<64 hexadecimal digits>)`. Read as CommonMark and the tables of GitHub
// read a text, as far as it decides whether something is shown as a picture or stands in code.

const TITLE = String.raw`\s+(?:"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\((?:\\[\s\S]|[^()\\])*\))`;
/** What follows the alternative text's closing bracket. */
const TARGET = new RegExp(
  String.raw`\]\(\s*<?picture:([0-9a-fA-F]{64})>?((?:${TITLE})?)\s*\)`,
  "y",
);
const FENCE = /^(`{3,}|~{3,})/;
const LIST_MARKER = /^(?:[-+*]|\d{1,9}[.)])(?=[ \t]|$)/;
const HEADING = /^#{1,6}(?:[ \t]|$)/;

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

/** What a line's quote marks, list markers and indentation say, and where its text starts. */
interface Line {
  /** The columns of the `>` it starts with, each counted from the one before. */
  readonly marks: readonly number[];
  /** The column of the first character that is no space, after the quote marks. */
  readonly indent: number;
  /** The columns where the content of the list items starts that this line opens. */
  readonly items: readonly number[];
  /** Its text without all of that and without the line break. */
  readonly text: string;
}

function readLine(line: string): Line {
  const content = line.replace(/\r?\n$/, "");
  let at = 0;
  const marks: number[] = [];
  let start = 0;
  let indent = -1;
  const items: number[] = [];
  for (;;) {
    while (content[at] === " " || content[at] === "\t") at++;
    if (content[at] === ">") {
      marks.push(at - start);
      at++;
      if (content[at] === " ") at++;
      start = at;
      items.length = 0;
      indent = -1;
      continue;
    }
    if (indent === -1) indent = at - start;
    const marker = LIST_MARKER.exec(content.slice(at, at + 11))?.[0];
    if (marker === undefined) return { marks, indent, items, text: content.slice(at) };
    at += marker.length;
    items.push(at + 1 - start);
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
  /** Where the content of the open list items starts, the outermost first. */
  let items: number[] = [];
  let quotes = 0;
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
        const own = line.items.length === 0 && line.marks.length === fence.quotes;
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
    if (blank) {
      run += raw;
      endRun();
      continue;
    }
    if (line.items.length > 0 || run === "")
      items = items.filter((column) => column <= line.indent);
    items.push(...line.items);
    const marker = FENCE.exec(line.text)?.[1];
    // "``` x ``` y": its first backticks open a span, since the line holds more of them.
    if (marker !== undefined && !(marker[0] === "`" && line.text.includes("`", marker.length))) {
      endRun();
      result += raw;
      // One further to the left than an item's content does not belong to that item.
      const item = items.findLast((column) => column <= line.indent || line.items.includes(column));
      fence = { marker, quotes, item: item ?? 0 };
      continue;
    }
    if (line.text.startsWith("|")) {
      endRun();
      // A code span ends at its cell.
      for (const cell of raw.split(/(?<=(?<!\\)(?:\\\\)*\|)/)) result += inRun(cell, replace);
      continue;
    }
    const alone = HEADING.test(line.text) || line.text.includes("|");
    if (alone || line.items.length > 0) endRun();
    run += raw;
    if (alone) endRun();
  }
  endRun();
  return result;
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
