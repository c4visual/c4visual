// Cuts a text into the passages that are searched (#665). Pure, line by line and in one pass, so a hostile text costs no more
// than its length.

/** A passage is about so long at most, in characters; measured in #658, as is the rule for headings. */
const LONGEST = 1400;
/** From here on a page is cut by length alone: a text of nothing but headings makes no index of its own. */
const SECTIONS_MAX = 1000;

export interface Passage {
  /** The title of the page and the headings above the passage. */
  readonly path: readonly string[];
  /** Markdown. A long table repeats its head. */
  readonly text: string;
}

const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*)$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * A new passage at every heading, short sections too: joined ones are found worse. A longer section is cut between paragraphs,
 * and where one is too long, between its lines and sentences. A page without a text is one passage, its title.
 */
export function passagesOf(title: string, markdown: string): Passage[] {
  const passages: Passage[] = [];
  /** The headings above, each deeper than the one before. */
  let above: { readonly level: number; readonly text: string }[] = [];
  let held: string[] = [];
  let size = 0;
  let block: string[] = [];
  let fence: string | undefined;

  const endPassage = () => {
    const text = held.join("\n\n").trim();
    if (text !== "") passages.push({ path: [title, ...above.map((one) => one.text)], text });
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
    const head = isTable ? (pieces[0] ?? "") : "";
    for (const piece of pieces) {
      if (size > 0 && size + piece.length > LONGEST) {
        endPassage();
        if (head !== "") held.push(head);
      }
      held.push(piece);
      size += piece.length;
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
    const heading = passages.length < SECTIONS_MAX ? HEADING.exec(line) : null;
    if (heading !== null) {
      endBlock();
      endPassage();
      const level = heading[1]?.length ?? 1;
      const text = (heading[2] ?? "").replace(/[`*]/g, "").trim();
      above = above.filter((one) => one.level < level);
      // The title of the page often stands as its first heading once more.
      if (text !== "" && !(level === 1 && text === title)) above.push({ level, text });
      continue;
    }
    if (line.trim() === "") endBlock();
    else block.push(line);
  }
  endBlock();
  endPassage();
  return passages.length > 0 ? passages : [{ path: [title], text: "" }];
}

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
