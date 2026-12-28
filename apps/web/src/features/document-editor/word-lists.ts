/**
 * Lists that are copied from Word (#655). Word puts no `<ul>` and no `<ol>` on the clipboard: an entry is a paragraph
 * with `mso-list:l0 level1 lfo1` in its style, and its mark is text in a span with `mso-list:Ignore`. Here they become
 * the lists of HTML, before the rules of the schema decide what may stay. What belongs to an entry is decided as in the
 * reader of Word files (`endOfItem` in `packages/import/src/word/markdown.ts`), so both ways lead to the same text.
 */

/** Lists in lists that are still made; deeper ones go on at this depth. */
const MAX_DEPTH = 12;

interface Item {
  /** The list it is part of: what counts on together. */
  readonly list: string;
  readonly level: number;
  /** `undefined` for a bullet. */
  readonly number: number | undefined;
}

const ENTRY = /mso-list:\s*(l\d+)\s+level([1-9])\s+(lfo\d+)/i;
const MARK = /mso-list:\s*ignore/i;
/** How a level of a list counts, from the styles that come along; one that says nothing counts 1, 2, 3. */
const LEVEL = /@list\s+(l\d+):level([1-9])\s*\{([^{}]*)\}/gi;

/** The HTML of a clipboard with its lists; any that has none of Word's is handed on as it is. */
export function wordLists(html: string): string {
  if (!ENTRY.test(html)) return html;
  const page = new DOMParser().parseFromString(html, "text/html");
  const formats = new Map<string, string>();
  for (const [, list, level, rules = ""] of html.matchAll(LEVEL))
    formats.set(
      `${list} ${level}`,
      /mso-level-number-format:\s*([\w-]+)/i.exec(rules)?.[1]?.toLowerCase() ?? "decimal",
    );
  const parents = new Set<Element>();
  // The cell of a table holds a line of text and no list; a frame around a text is no table.
  for (const paragraph of page.querySelectorAll("p[style]"))
    if (paragraph.parentElement !== null && !isInCell(paragraph))
      if (ENTRY.test(paragraph.getAttribute("style") ?? "")) parents.add(paragraph.parentElement);
  for (const parent of parents) {
    const blocks = [...parent.childNodes].filter(
      (node) =>
        node instanceof Element ||
        (node.nodeType === 3 && /[^ \t\r\n\f]/.test(node.textContent ?? "")),
    );
    const lists = new Lists(page, blocks, formats).range(0, blocks.length, 0);
    parent.replaceChildren();
    for (const block of lists) parent.append(block);
  }
  return page.head.innerHTML + page.body.innerHTML;
}

/** Whether it stands in a table: one with a single cell is a frame (`isFrame` in `cell-line.ts`). */
function isInCell(part: Element): boolean {
  const table = part.closest("table");
  if (table === null) return false;
  const cells = [...table.querySelectorAll("td, th")].filter(
    (cell) => cell.closest("table") === table,
  );
  return cells.length > 1 || (table.parentElement !== null && isInCell(table.parentElement));
}

class Lists {
  private readonly page: Document;
  private readonly blocks: readonly ChildNode[];
  private readonly items: readonly (Item | undefined)[];
  /** For each entry the next one of its list on the same level, before any on a higher one. */
  private readonly nextItem: (number | undefined)[] = [];
  /** For each place the next heading, and the next block that is in no list. */
  private readonly nextHeading: number[] = [];
  private readonly nextOther: number[] = [];

  constructor(page: Document, blocks: readonly ChildNode[], formats: ReadonlyMap<string, string>) {
    this.page = page;
    this.blocks = blocks;
    const counted = new Map<string, (number | undefined)[]>();
    this.items = blocks.map((block) => itemOf(block, formats, counted));
    const latest = new Map<string, number[]>();
    let heading = blocks.length;
    let other = blocks.length;
    for (let at = blocks.length - 1; at >= 0; at--) {
      const item = this.items[at];
      if (hasHeading(blocks[at] as ChildNode)) heading = at;
      if (item === undefined) other = at;
      this.nextHeading[at] = heading;
      this.nextOther[at] = other;
      if (item === undefined) continue;
      const levels = latest.get(item.list) ?? [];
      this.nextItem[at] = levels[item.level];
      levels[item.level] = at;
      levels.length = item.level + 1;
      latest.set(item.list, levels);
    }
  }

  range(start: number, end: number, depth: number): ChildNode[] {
    const found: ChildNode[] = [];
    let list: HTMLElement | undefined;
    let before: number | undefined;
    for (let at = start; at < end; ) {
      const block = this.blocks[at] as ChildNode;
      const item = this.items[at];
      if (item === undefined) {
        // An empty line between two steps is no part of a step.
        if (depth === 0 || !isBlank(block)) found.push(block);
        list = undefined;
        at++;
        continue;
      }
      const { number } = item;
      const goesOn = number === undefined ? before === undefined : before === number - 1;
      if (list === undefined || !goesOn) {
        list = this.page.createElement(number === undefined ? "ul" : "ol");
        if (number !== undefined) list.setAttribute("start", String(number));
        found.push(list);
      }
      before = number;
      const last = depth < MAX_DEPTH ? Math.min(this.endOfItem(at, item), end) : at + 1;
      const entry = this.page.createElement("li");
      entry.append(block);
      for (const inside of this.range(at + 1, last, depth + 1)) entry.append(inside);
      list.append(entry);
      at = last;
    }
    return found;
  }

  /** Where the entry at `at` ends: after what belongs to it. */
  private endOfItem(at: number, { list, level, number }: Item): number {
    const next = this.nextItem[at];
    if (next !== undefined) {
      // Bullets of one list may stand pages apart: only other lists in between belong to the entry.
      if (number === undefined) {
        if ((this.nextOther[at] as number) > next) return next;
      } else if (this.items[next]?.number === number + 1 && (this.nextHeading[at] as number) > next)
        return next;
    }
    let end = at + 1;
    for (; end < this.blocks.length; end++) {
      const item = this.items[end];
      if (item === undefined || item.list !== list || item.level <= level) break;
    }
    return end;
  }
}

/** Also in the box that Word draws around paragraphs with a border. */
function hasHeading(node: ChildNode): boolean {
  return (
    node instanceof Element &&
    (/^H[1-6]$/.test(node.tagName) || node.querySelector("h1, h2, h3, h4, h5, h6") !== null)
  );
}

function isBlank(node: ChildNode): boolean {
  return (
    node.nodeName === "P" &&
    node.textContent?.trim() === "" &&
    (node as Element).querySelector("img") === null
  );
}

/** What an entry is, and its mark taken out of the text. */
function itemOf(
  block: ChildNode,
  formats: ReadonlyMap<string, string>,
  /** The last number of each list on each level; a deeper level begins anew under the next entry. */
  counted: Map<string, (number | undefined)[]>,
): Item | undefined {
  if (!(block instanceof HTMLElement) || block.tagName !== "P") return undefined;
  const [, id, digit, use] = ENTRY.exec(block.getAttribute("style") ?? "") ?? [];
  if (id === undefined) return undefined;
  const marks = [...block.querySelectorAll<HTMLElement>("span[style]")].filter((span) =>
    MARK.test(span.getAttribute("style") ?? ""),
  );
  const mark = marks
    .map((span) => span.textContent ?? "")
    .join("")
    .trim();
  const format = formats.get(`${id} ${digit}`);
  // A level without a number is no list to a reader; words in the place of the number stay.
  const none = format === "none";
  if (!none || mark === "") for (const span of marks) span.remove();
  if (none) return undefined;
  const list = `${id} ${use}`;
  const level = Number(digit);
  const levels = counted.get(list) ?? [];
  const number = numberOf(mark, format, levels[level]);
  levels[level] = number;
  levels.length = level + 1;
  counted.set(list, levels);
  return { list, level, number };
}

/** The number that a mark such as "4.", "1.2" or "c)" says; `undefined` for a bullet. */
function numberOf(mark: string, format: string | undefined, before = 0): number | undefined {
  // Without a word or a sign it is a picture.
  if (format === "bullet" || mark === "") return undefined;
  if (format?.startsWith("roman") || format?.startsWith("alpha")) {
    // In "1.a" the number of the level above stands in front.
    const letters = /([a-z]+)[^a-z]*$/i.exec(mark)?.[1]?.toLowerCase() ?? "";
    return (format.startsWith("roman") ? roman(letters) : alphabetic(letters)) ?? before + 1;
  }
  const digits = /\d+(?:[.-]\d+)*/.exec(mark)?.[0].split(/[.-]/).at(-1);
  if (digits !== undefined) return Number(digits);
  // Without the styles only the mark says what it is: Word's bullets are a sign, or a letter such as "o" alone.
  if (format === undefined && !/^\(?[a-z]+[.)]$/i.test(mark)) return undefined;
  return before + 1;
}

/** Word counts … y, z, aa, bb. */
function alphabetic(letters: string): number | undefined {
  return /^([a-z])\1*$/.test(letters)
    ? (letters.length - 1) * 26 + letters.charCodeAt(0) - 96
    : undefined;
}

const ROMAN: Readonly<Record<string, number>> = {
  i: 1,
  v: 5,
  x: 10,
  l: 50,
  c: 100,
  d: 500,
  m: 1000,
};

function roman(letters: string): number | undefined {
  const values = [...letters].map((letter) => ROMAN[letter] ?? Number.NaN);
  const sum = values.reduce(
    (total, value, at) => (value < (values[at + 1] ?? 0) ? total - value : total + value),
    0,
  );
  return sum > 0 ? sum : undefined;
}
