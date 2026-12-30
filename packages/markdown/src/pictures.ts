/** A picture as the readers write it. Its text ends at any bracket without an escape, so that no text makes the search slow. */
const PICTURE = /!\[((?:\\.|[^[\]\\])*)\]\(picture:([\w-]{1,100})\)/g;

/** The names of the pictures in a text, each once, in its order. */
export const picturesOf = (text: string): string[] => [
  ...new Set([...text.matchAll(PICTURE)].map((match) => match[2] as string)),
];

/** Gives each picture the name `named` has for it. One it has none for leaves the text that stood for it. */
export const renamePictures = (text: string, named: (name: string) => string | undefined): string =>
  text.replace(PICTURE, (_, alt: string, name: string) => {
    const other = named(name);
    return other === undefined ? alt : `![${alt}](picture:${other})`;
  });

/** The text without its pictures. */
export const withoutPictures = (text: string): string => text.replace(PICTURE, "");

/** Under which rights a picture stands, as the reader of a wiki writes it right behind the picture: a link to the page that says so. */
export interface PictureCredit {
  readonly text: string;
  readonly address: string;
}

/** Behind a picture: the end of a link around it, a new line with the marks of a quote or a list, and the credit. */
const CREDIT =
  /(?:\]\([^()\s]{0,4000}\))?[\\\s>]{0,200}\[((?:\\.|[^[\]\\]){1,1000})\]\(([^()\s]{1,4000})\)/y;

/** The credits of all pictures in a text, each once; `undefined` when a picture has none, so that nobody takes them for all. */
export function creditsOf(text: string): PictureCredit[] | undefined {
  const credits = new Map<string, PictureCredit>();
  for (const picture of text.matchAll(PICTURE)) {
    CREDIT.lastIndex = picture.index + picture[0].length;
    const [, words = "", written = ""] = CREDIT.exec(text) ?? [];
    if (!/^https?:/.test(written)) return undefined;
    const credit = { text: unescaped(words), address: written.replaceAll("&amp;", "&") };
    credits.set(`${credit.address} ${credit.text}`, credit);
  }
  return [...credits.values()];
}

/** The marks at the begin of a line, before its own text: of quotes and entries of lists, and what is indented below them. */
const ONLY_MARKS = /^(?:[ >]|[-+*] |\d{1,9}[.)] )*$/;
const MARKS = /^(?:[ >]|[-+*] |\d{1,9}[.)] )*/;
const BREAK = /\\\n[ >]*/y;
const BREAK_BEFORE = /\\\n[ >]*$/;
const NEXT_BLOCK = /\n\n( *)([-+*] |\d{1,9}[.)] )?/y;
/** A text that is read as the begin of a heading or an entry, or as a line across, once nothing stands behind it. */
const WOULD_BE_MARK = /^(?:#{1,6}|[-+]|=+|-[-\s]*|:?-+:?|\d{1,9}[.)])\s*$/;
/** So much of what was written is looked at again. Marks at the begin of a line are far shorter. */
const TAIL = 400;
/** Nothing to be seen, but a line: what the readers write for an empty entry of a list, too. */
const NOTHING = "\u00A0";

const matchAt = (pattern: RegExp, text: string, at: number) => {
  pattern.lastIndex = at;
  return pattern.exec(text);
};

/**
 * The text without the pictures whose credit names one of `addresses`, as {@link creditsOf} tells them, and without that credit: as a reader writes a page when these pictures did not come.
 * What stands around them stays what it is: no list runs into the next one, and no text becomes the mark of an entry or a heading.
 */
export function withoutPicturesOf(text: string, addresses: ReadonlySet<string>): string {
  const done: string[] = [];
  /** The end of what was written, which may still lose a break or a space, and never more than {@link TAIL}: a line can be a megabyte long. */
  let before = "";
  let from = 0;
  const cut = () => {
    if (before.length <= TAIL) return;
    done.push(before.slice(0, -TAIL));
    before = before.slice(-TAIL);
  };
  for (const picture of text.matchAll(PICTURE)) {
    const end = picture.index + picture[0].length;
    const [credit = "", , written = ""] = matchAt(CREDIT, text, end) ?? [];
    if (!addresses.has(written.replaceAll("&amp;", "&"))) continue;
    // Around the picture there may be a link of its own.
    const isInLink = credit.startsWith("](") && text[picture.index - 1] === "[";
    before += text.slice(from, isInLink ? picture.index - 1 : picture.index);
    cut();
    [before, from] = takenOut(before, text, end + credit.length);
    cut();
  }
  const left = done.join("") + before + text.slice(from);
  return left.trim() === "" ? "" : left;
}

/** What is written `before` a place in `text` where something was taken out, its last {@link TAIL} signs, and where the text goes on. */
function takenOut(before: string, text: string, at: number): [string, number] {
  const line = before.slice(before.lastIndexOf("\n") + 1);
  const isEnd = at >= text.length || text[at] === "\n";
  const after = matchAt(BREAK, text, at);
  // Without its begin the line is longer than any marks.
  if (line.length === TAIL || !ONLY_MARKS.test(line)) {
    const own = line.replace(MARKS, "");
    // The picture kept it from being a mark, so nobody has escaped it.
    const left =
      line.length < TAIL && WOULD_BE_MARK.test(own)
        ? before.slice(0, before.length - own.length) + own.replace(/(?=[^\d])/, "\\")
        : before;
    const isSpace = /\s$/.test(left);
    // A cell of a table keeps the space behind its line.
    if (isEnd || after !== null) return [line.endsWith("| ") ? left : left.trimEnd(), at];
    if (text[at] === " ") return [left, isSpace ? at + 1 : at];
    return [isSpace ? left : `${left} `, at];
  }
  if (after !== null) return [before, at + after[0].length];
  if (!isEnd) {
    let next = at;
    while (text[next] === " ") next++;
    // Nothing was escaped there, since it did not begin a line.
    return [/[-+*#>=~`|_\d]/.test(text[next] ?? "") ? before + NOTHING : before, next];
  }
  const isBreak = BREAK_BEFORE.exec(before.slice(-200));
  if (isBreak !== null) return [before.slice(0, -isBreak[0].length), at];
  const above = before.slice(0, before.length - line.length);
  if (line.trim() !== "" || !(above === "" || above.endsWith("\n\n")))
    return [before + NOTHING, at];
  const next = matchAt(NEXT_BLOCK, text, at);
  if (next === null)
    return text.slice(at, at + 2).trim() === "" ? [above.trimEnd(), at] : [before + NOTHING, at];
  // Two lists with nothing between them would be one, and go on counting.
  const isList = next[2] !== undefined && (next[1]?.length ?? 0) >= line.length;
  return isList && above !== "" ? [before + NOTHING, at] : [above, at + 2];
}

/** Words as they were before a reader wrote them as Markdown. */
const unescaped = (words: string) => words.replace(/\\([!-/:-@[-`{-~])/g, "$1");
