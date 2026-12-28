/** Under one line of text it makes a heading of it. */
const UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/;
/** One blank and then everything: with `[ \t]+` a line of nothing but tabs takes the square of its length. */
const HEADING = /^ {0,3}#{1,6}[ \t](.*)$/s;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * The headings of a text as the search numbers them (`passagesOf` of the server, #665), in their order: line by line, not in code. It is a little coarser than the
 * drawn text, where a heading may stand in a list, so whoever looks for the heading of a number compares its words and does not count.
 */
export function numberedHeadings(text: string): string[] {
  const headings: string[] = [];
  let block: string[] = [];
  let fence: string | undefined;
  for (const line of text.split("\n")) {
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
    if (marked !== null) {
      headings.push((marked[1] ?? "").trim());
      block = [];
    } else if (block.length === 1 && UNDERLINE.test(line)) {
      headings.push(block.pop() ?? "");
    } else if (line.trim() === "") block = [];
    else block.push(line);
  }
  return headings;
}
