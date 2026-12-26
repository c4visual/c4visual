// The pictures a document's text names (spec §13, ADR-0049 §6):
// `![<alternative text>](picture:<64 hexadecimal digits>)`.

/** An alternative text: escaped characters and one level of brackets, as CommonMark reads them. */
const ALT = String.raw`(?:\\[\s\S]|\[(?:\\[\s\S]|[^\[\]\\])*\]|[^\[\]\\])*`;
const TITLE = String.raw`\s+(?:"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\((?:\\[\s\S]|[^()\\])*\))`;
const PICTURE = new RegExp(
  String.raw`!\[(${ALT})\]\(\s*<?picture:([0-9a-fA-F]{64})>?((?:${TITLE})?)\s*\)`,
  "y",
);
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const BLANK = /^[ \t]*$/;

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
 * `text` with each picture it shows replaced by what `replace` returns. One named inside a fenced
 * block or a code span is not shown, so it stays as written, and so does everything else, character
 * by character. Linear in the length of the text.
 */
export function replacePictures(text: string, replace: Replace): string {
  let result = "";
  let paragraph = "";
  let fence: string | undefined;
  const endParagraph = () => {
    result += inParagraph(paragraph, replace);
    paragraph = "";
  };
  for (const line of text.split(/(?<=\n)/)) {
    const marker = FENCE.exec(line)?.[1];
    if (fence !== undefined) {
      result += line;
      if (marker?.startsWith(fence) && BLANK.test(line.trim().slice(marker.length)))
        fence = undefined;
    } else if (marker !== undefined && !(marker[0] === "`" && isCodeSpan(line, marker))) {
      endParagraph();
      result += line;
      fence = marker;
    } else {
      paragraph += line;
      if (BLANK.test(line.trimEnd())) endParagraph();
    }
  }
  endParagraph();
  return result;
}

/** A line such as "``` x ``` y": its first backticks open a span, since the line holds more. */
function isCodeSpan(line: string, marker: string): boolean {
  return line.indexOf("`", line.indexOf(marker) + marker.length) !== -1;
}

/** {@link replacePictures} between two blank lines: a code span and a picture end there. */
function inParagraph(text: string, replace: Replace): string {
  if (!text.includes("picture:")) return text;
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
  let result = "";
  let copied = 0;
  let at = 0;
  while (at < text.length) {
    const character = text[at];
    if (character === "\\") {
      at += 2;
    } else if (character === "`") {
      let end = at + 1;
      while (text[end] === "`") end++;
      const close = closing(end - at, end);
      at = close === undefined ? end : close + (end - at);
    } else if (character === "!" && text[at + 1] === "[") {
      PICTURE.lastIndex = at;
      const [match, alt = "", hash = "", title = ""] = PICTURE.exec(text) ?? [];
      if (match === undefined) {
        at += 2;
        continue;
      }
      result += text.slice(copied, at) + replace({ hash: hash.toLowerCase(), alt, title });
      at += match.length;
      copied = at;
    } else at++;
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
