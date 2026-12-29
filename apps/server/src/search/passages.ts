// Cuts a text into the passages that are searched (#665). Pure, line by line and in one pass, so a hostile text costs no more
// than its length.

/** A passage is about so long at most, in characters; measured in #658, as is the rule for headings. */
const LONGEST = 1400;
/** From here on a page is cut by length alone: a text of nothing but headings makes no index of its own. */
const SECTIONS_MAX = 1000;

/** Every passage carries the headings above it, so what one of them may be long is multiplied. */
const HEADING_MAX = 200;
/** The head of a table is repeated only while it is short, for the same reason. */
const HEAD_MAX = 300;

export interface Passage {
  /** The title of the page and the headings above the passage, each cut at some length. */
  readonly path: readonly string[];
  /** The number of the heading it stands below, counted in the text from 1; 0 before the first. */
  readonly heading: number;
  /** Markdown. A long table repeats its head. */
  readonly text: string;
}

/** One blank and then everything: with `[ \t]+` a line of nothing but tabs takes the square of its length. */
const HEADING = /^ {0,3}(#{1,6})[ \t](.*)$/s;
/** Under one line of text it makes a heading of it. */
const UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * A new passage at every heading, short sections too: joined ones are found worse. A longer section is cut between paragraphs,
 * and where one is too long, between its lines and sentences. A heading with nothing below it is a passage without a text, and so is a page without one.
 */
export function passagesOf(name: string, markdown: string): Passage[] {
  const title = shortened(name);
  const passages: Passage[] = [];
  /** The headings above, each deeper than the one before. */
  let above: { readonly level: number; readonly text: string }[] = [];
  let held: string[] = [];
  let size = 0;
  let block: string[] = [];
  let fence: string | undefined;
  let number = 0;
  /** Whether nothing stands below the last heading yet. */
  let isBare = false;

  const add = (text: string) => {
    passages.push({ path: [title, ...above.map((one) => one.text)], heading: number, text });
    isBare = false;
  };
  const endPassage = () => {
    const text = held.join("\n\n").trim();
    if (text !== "") add(text);
    held = [];
    size = 0;
  };
  const endBlock = () => {
    const text = block.join("\n");
    block = [];
    if (text.trim() === "") return;
    const isLong = text.length > LONGEST;
    const isTable = isLong && text.trimStart().startsWith("|");
    const pieces = isLong ? pieceOf(text) : [text];
    const first = pieces[0] ?? "";
    const head = isTable && first.length <= HEAD_MAX ? first : "";
    for (const piece of pieces) {
      if (size > 0 && size + piece.length > LONGEST) {
        endPassage();
        if (head !== "") held.push(head);
      }
      held.push(piece);
      // With the empty line between two of them.
      size += piece.length + 2;
    }
  };

  for (const line of markdown.split("\n")) {
    const mark = FENCE.exec(line)?.[1];
    if (fence !== undefined) {
      if (mark?.startsWith(fence)) fence = undefined;
      block.push(line);
      continue;
    }
    if (mark !== undefined) {
      fence = mark;
      block.push(line);
      continue;
    }
    const marked = HEADING.exec(line);
    const isUnderlined = marked === null && block.length === 1 && UNDERLINE.test(line);
    if (marked !== null || isUnderlined) {
      const level = marked?.[1]?.length ?? (line.trimStart().startsWith("=") ? 1 : 2);
      const whole = (marked?.[2] ?? block.pop() ?? "").replace(/[`*]/g, "").trim();
      const text = shortened(whole);
      if (passages.length < SECTIONS_MAX) {
        endBlock();
        endPassage();
        if (isBare && level <= (above.at(-1)?.level ?? 0)) add("");
        above = above.filter((one) => one.level < level);
        // The title of the page often stands as its first heading once more.
        isBare = text !== "" && !(level === 1 && text === title);
        if (isBare) above.push({ level, text });
        // What was cut off is still found, once.
        if (whole.length > HEADING_MAX) block.push(whole);
      } else block.push(whole);
      number += 1;
      continue;
    }
    if (line.trim() === "") endBlock();
    else block.push(line);
  }
  endBlock();
  endPassage();
  if (isBare) add("");
  return passages.length > 0 ? passages : [{ path: [title], heading: 0, text: "" }];
}

const shortened = (text: string) =>
  text.length > HEADING_MAX ? `${text.slice(0, HEADING_MAX).trimEnd()} …` : text;

/** The lines and sentences of a long block, none of them longer than a passage. */
function pieceOf(text: string): string[] {
  return text.split(/\n|(?<=[.!?]) (?=\p{Lu})/u).flatMap((piece) => {
    const parts: string[] = [];
    let rest = piece;
    while (rest.length > LONGEST) {
      const space = rest.lastIndexOf(" ", LONGEST);
      const at = space > LONGEST / 2 ? space : LONGEST;
      parts.push(rest.slice(0, at));
      rest = rest.slice(at);
    }
    return [...parts, rest];
  });
}
