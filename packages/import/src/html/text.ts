import { KNOWLEDGE_BATCH_LIMITS } from "@c4visual/api-contract";
import { cleanForeignText } from "@c4visual/markdown";
import { MAX_PARTS } from "@c4visual/markdown/parse";
import { absolute, isEmpty } from "./addresses";
import {
  attribute,
  type Element,
  elementsBelow,
  hasTextBelow,
  isElement,
  isText,
  type Node,
  type Parent,
} from "./dom";
import { formulaOf } from "./formulas";
import { HtmlRefused } from "./refused";
import {
  BLOCKS,
  BOLD,
  CODE,
  EMBEDDED,
  type HtmlLostCode,
  ITALIC,
  isDropped,
  isFormula,
  isFrame,
  isIcon,
  isMarkedText,
  isPixel,
  LISTS,
  PREFORMATTED,
  STRUCK,
} from "./rules";
import { below, type Inherited, isGone, SEEN, showsText, styleOf } from "./style";
import type { Block, Cell, Inline } from "./tree";

// Reads the part of a page that is its text into blocks (`tree.ts`), and counts what it leaves out.

const MAX_ALT = 300;

/** How a text looks where the reader stands, and in what. */
interface Look extends Inherited {
  readonly bold: boolean;
  readonly italic: boolean;
  readonly isStruck: boolean;
  readonly link?: string;
  /** Around text nobody sees: whether that has been counted. */
  readonly unseen?: { isCounted: boolean };
  /** In a text of the page, where a head or foot belongs to that text. */
  readonly isInText: boolean;
  /** In a sentence or heading, where the name of a button is a word of it. */
  readonly isInWords: boolean;
  readonly isInHeading: boolean;
  /** In an entry of a list or a cell, where a box to tick says something. */
  readonly isInItem: boolean;
}

const START: Look = {
  ...SEEN,
  ...{ bold: false, italic: false, isStruck: false },
  ...{ isInText: false, isInWords: false, isInHeading: false, isInItem: false },
};

/** Collects the blocks of one place: the page, an entry of a list, a cell. */
class Blocks {
  readonly blocks: Block[] = [];
  private inlines: Inline[] = [];

  add(inline: Inline, between = ""): void {
    const last = this.inlines.at(-1);
    // Two codes side by side would be read as one with the marks between them in it.
    if (inline.kind === "code" && last?.kind === "code")
      this.inlines[this.inlines.length - 1] = {
        kind: "code",
        text: last.text + between + inline.text,
      };
    else this.inlines.push(inline);
  }

  /** Ends the line under way. */
  end(): void {
    const { inlines } = this;
    this.inlines = [];
    if (!isEmpty(inlines)) this.blocks.push({ kind: "paragraph", inlines });
  }

  push(block: Block): void {
    this.end();
    this.blocks.push(block);
  }
}

/** A row of a table as the page has it, with its part of the table: a cell reaches down to the end of that at most. */
interface Row {
  readonly cells: readonly SpanningCell[];
  readonly group: Parent;
}

interface SpanningCell {
  readonly cell: Cell;
  readonly across: number;
  readonly down: number;
  readonly isHead: boolean;
}

export class TextReader {
  readonly lost = new Map<HtmlLostCode, number>();
  private readonly base: string;
  private size = 0;
  private cells = 0;

  constructor(base: string) {
    this.base = base;
  }

  /** @throws HtmlRefused */
  read(root: Parent): Block[] {
    const into = new Blocks();
    this.children(root, into, lookAt(root));
    into.end();
    return into.blocks;
  }

  private count(code: HtmlLostCode): void {
    this.lost.set(code, (this.lost.get(code) ?? 0) + 1);
  }

  /** Text as it goes into the tree. A page with more than may be stored is given up here, not when all of it stands in memory several times. */
  private taken(text: string): string {
    this.size += text.length;
    if (this.size > KNOWLEDGE_BATCH_LIMITS.text) throw new HtmlRefused("size");
    return cleanForeignText(text);
  }

  // ------------------------------------------------------------------------------------------------- elements

  private children(parent: Parent, into: Blocks, look: Look): void {
    for (const node of parent.childNodes) this.node(node, into, look);
  }

  private node(node: Node, into: Blocks, look: Look): void {
    if (isText(node)) {
      if (this.isSeen(node.value, look)) this.say(this.taken(node.value), into, look);
      return;
    }
    if (!isElement(node) || this.isLeftOut(node, look)) return;
    const inner = this.enter(node, look);
    if (inner !== undefined) this.element(node, into, inner);
  }

  /** Whether somebody sees this text. If not, it is counted, once for each place that hides some. */
  private isSeen(text: string, { unseen, ...look }: Look): boolean {
    if (showsText(look)) return true;
    if (unseen !== undefined && !unseen.isCounted && /\S/.test(text)) {
      unseen.isCounted = true;
      this.count("unseen-text");
    }
    return false;
  }

  private say(text: string, into: Blocks, { bold, italic, link }: Look): void {
    into.add({ kind: "text", text, bold, italic, ...(link === undefined ? {} : { link }) });
  }

  private isLeftOut(element: Element, look: Look): boolean {
    const { tagName } = element;
    const lost = EMBEDDED.get(tagName);
    if (lost !== undefined) {
      if (look.isVisible && !isGone(element) && !isIcon(element)) this.count(lost);
      return true;
    }
    if (tagName === "button" && !look.isInWords) return true;
    return isDropped(element) || (!look.isInText && isFrame(element));
  }

  /** How things look in `element`; `undefined` when nothing of it is seen. */
  private enter(element: Element, look: Look): Look | undefined {
    const { tagName } = element;
    const style = styleOf(element);
    const inner: Look = {
      ...below(look, element),
      ...{ bold: look.bold || BOLD.has(tagName), italic: look.italic || ITALIC.has(tagName) },
      isStruck: look.isStruck || style.isStruck || STRUCK.has(tagName),
      ...(look.link === undefined ? {} : { link: look.link }),
      isInText: look.isInText || isTextOfPage(element),
      isInWords: look.isInWords || tagName === "p" || /^h[1-6]$/.test(tagName),
      isInHeading: look.isInHeading || /^h[1-6]$/.test(tagName),
      isInItem: look.isInItem || tagName === "li" || tagName === "td",
    };
    if (style.isGone) {
      if (showsText(look) && hasTextBelow(element, isPageText)) this.count("unseen-text");
      return undefined;
    }
    // The subset has no line through a text: that is said beside the page.
    if (inner.isStruck && !look.isStruck && showsText(inner) && hasTextBelow(element, isPageText))
      this.count("strikethrough");
    if (showsText(inner)) return inner;
    return {
      ...inner,
      unseen: showsText(look) ? { isCounted: false } : (look.unseen ?? { isCounted: false }),
    };
  }

  private element(element: Element, into: Blocks, look: Look): void {
    const { tagName } = element;
    if (tagName === "br") into.add({ kind: "break" });
    else if (tagName === "img") this.picture(element, into, look);
    else if (tagName === "input") {
      if (
        look.isInItem &&
        look.isVisible &&
        attribute(element, "type")?.toLowerCase() === "checkbox"
      )
        this.say(attribute(element, "checked") === undefined ? "☐ " : "☑ ", into, look);
    } else if (isFormula(element)) {
      const text = look.isVisible ? formulaOf(element) : "";
      if (text === "") return;
      this.count("formula");
      into.add({ kind: "code", text: this.taken(text) });
    } else if (tagName === "sup" || tagName === "sub") this.shifted(element, into, look);
    else if (tagName === "a") this.link(element, into, look);
    else if (CODE.has(tagName) && look.link === undefined) {
      const text = this.written(element, look).replace(/\s+/g, " ").trim();
      // Two keys are two keys: `Strg` `C`.
      if (text !== "") into.add({ kind: "code", text }, tagName === "kbd" ? " " : "");
    } else if (tagName === "q") {
      if (showsText(look)) this.say("“", into, look);
      this.children(element, into, look);
      if (showsText(look)) this.say("”", into, look);
    } else if (BLOCKS.has(tagName)) {
      into.end();
      this.block(element, into, look);
      into.end();
    } else this.children(element, into, look);
  }

  private block(element: Element, into: Blocks, look: Look): void {
    const { tagName } = element;
    const level = /^h([1-6])$/.exec(tagName)?.[1];
    if (level !== undefined) this.heading(element, Number(level), into, look);
    else if (tagName === "hr") {
      if (look.isVisible) into.push({ kind: "rule" });
    } else if (PREFORMATTED.has(tagName)) {
      const text = this.written(element, look)
        .replace(/\r\n?/g, "\n")
        .replace(/^\n+/, "")
        .trimEnd();
      if (text !== "") into.push({ kind: "code", text });
    } else if (tagName === "blockquote") {
      const blocks = this.inside(element, look);
      if (blocks.length > 0) into.push({ kind: "quote", blocks });
    } else if (LISTS.has(tagName)) this.list(element, into, look);
    else if (tagName === "table") this.table(element, into, look);
    else this.children(element, into, look);
  }

  private inside(element: Parent, look: Look): Block[] {
    const into = new Blocks();
    this.children(element, into, look);
    into.end();
    return into.blocks;
  }

  /** One line, whatever elements it is made of; a list or a table in it follows. */
  private heading(element: Element, level: number, into: Blocks, look: Look): void {
    const blocks = this.inside(element, look);
    const lines = blocks.flatMap((block) => ("inlines" in block ? [block.inlines] : []));
    const inlines = lines.flatMap((line, at): Inline[] =>
      at === 0 ? [...line] : [{ kind: "break" }, ...line],
    );
    if (inlines.length > 0) into.push({ kind: "heading", level, inlines });
    for (const block of blocks) if (!("inlines" in block)) into.push(block);
  }

  // ---------------------------------------------------------------------------------------- parts of a line

  private link(element: Element, into: Blocks, look: Look): void {
    const href = attribute(element, "href")?.trim();
    const { link: _, ...plain } = look;
    // The sign beside a heading that leads to itself.
    if (
      look.isInHeading &&
      href?.includes("#") &&
      /^\s*[¶#§🔗]\s*$/u.test(this.seenText(element, look))
    )
      return;
    // A name on the page, or a place on this page: the text says it all.
    if (!href || href.startsWith("#")) {
      this.children(element, into, plain);
      return;
    }
    const address = absolute(href, this.base);
    if (address === undefined && hasTextBelow(element, isPageText) && showsText(look))
      this.count("link");
    this.children(element, into, address === undefined ? plain : { ...plain, link: address });
  }

  private picture(element: Element, into: Blocks, look: Look): void {
    if (!look.isVisible || isPixel(element)) return;
    const listed = attribute(element, "srcset") ?? attribute(element, "data-srcset");
    const address = ["src", "data-src", "data-original", "data-lazy-src"]
      .map((name) => attribute(element, name))
      .concat(listed?.trim().split(/[\s,]/, 1)[0])
      .map((href) => absolute(href, this.base))
      .find((found) => found?.startsWith("http"));
    if (address === undefined) {
      this.count("picture-missing");
      return;
    }
    const alt = oneLine(attribute(element, "alt") ?? "", MAX_ALT);
    into.add({
      kind: "picture",
      address: address.split("#", 1)[0] as string,
      alt: this.taken(alt),
    });
  }

  /** Signs above and below the line. "10³" written as "103" would be another number. */
  private shifted(element: Element, into: Blocks, look: Look): void {
    const text = this.seenText(element, look).replace(/\s+/g, " ").trim();
    const signs = element.tagName === "sup" ? RAISED : LOWERED;
    const isNote =
      /^\[?\d{1,4}\]?$/.test(text) &&
      [...elementsBelow(element)].some(({ tagName }) => tagName === "a");
    const own = [...text].map((sign) => (Object.hasOwn(signs, sign) ? signs[sign] : undefined));
    if (text === "" || ORDINAL.test(text) || /^\[.*\]$/.test(text))
      this.children(element, into, look);
    else if (isNote) this.say(this.taken(`[${text}]`), into, look);
    else if (!own.includes(undefined)) this.say(own.join(""), into, look);
    else this.say(this.taken(`${element.tagName === "sup" ? "^" : "_"}(${text})`), into, look);
  }

  /** What is seen of the text below `parent`, on one line. */
  private seenText(parent: Parent, look: Look): string {
    let text = "";
    for (const [node, inner] of textsIn(parent, look))
      if (node !== null && isText(node) && showsText(inner)) text += node.value;
    return text;
  }

  /** The lines of a code; what is not seen or embedded in it is counted, as elsewhere. */
  private written(element: Element, look: Look): string {
    const parts: string[] = [];
    let isAtStart = true;
    const endLine = () => {
      if (!isAtStart) parts.push("\n");
      isAtStart = true;
    };
    const open: ([Node, Look] | null)[] = element.childNodes
      .map((node): [Node, Look] => [node, look])
      .reverse();
    for (let next = open.pop(); next !== undefined; next = open.pop()) {
      if (next === null) {
        endLine();
        continue;
      }
      const [node, around] = next;
      if (isText(node)) {
        if (!this.isSeen(node.value, around) || node.value === "") continue;
        parts.push(this.taken(node.value));
        isAtStart = node.value.endsWith("\n");
        continue;
      }
      if (!isElement(node) || this.isLeftOut(node, around)) continue;
      const inner = this.enter(node, around);
      if (inner === undefined) continue;
      if (node.tagName === "br") {
        parts.push("\n");
        isAtStart = true;
      }
      // Each line may be an element of its own.
      const isLine = BLOCKS.has(node.tagName) && node.tagName !== "td" && node.tagName !== "th";
      if (isLine) {
        endLine();
        open.push(null);
      }
      for (let at = node.childNodes.length - 1; at >= 0; at--)
        open.push([node.childNodes[at] as Node, inner]);
    }
    return parts.join("");
  }

  // -------------------------------------------------------------------------------------------------- lists

  private list(element: Element, into: Blocks, look: Look): void {
    const isNumbered = element.tagName === "ol";
    const isReversed = attribute(element, "reversed") !== undefined;
    const entries = element.childNodes.filter(
      (node) => isElement(node) && node.tagName === "li" && !isGone(node),
    ).length;
    let number = numberOf(attribute(element, "start")) ?? (isReversed ? entries : 1);
    /** The number the entry after the last one gets in Markdown, which counts up by itself. */
    let expected: number | undefined;
    let items: Block[][] = [];
    let start = number;
    const end = () => {
      if (items.some((item) => item.length > 0))
        into.push(isNumbered ? { kind: "list", start, items } : { kind: "list", items });
      items = [];
    };
    for (const node of element.childNodes) {
      if (isText(node) && node.value.trim() === "") continue;
      const holder = new Blocks();
      this.node(node, holder, look);
      holder.end();
      if (isElement(node) && node.tagName === "li") {
        if (isGone(node)) continue;
        number = numberOf(attribute(node, "value")) ?? number;
        if (isNumbered && number !== expected) {
          end();
          start = number;
        }
        items.push(holder.blocks);
        expected = number + 1;
        number = Math.max(0, number + (isReversed ? -1 : 1));
        continue;
      }
      // What stands between two entries belongs to the one before, as browsers show it.
      if (holder.blocks.length === 0) continue;
      const last = items.at(-1);
      if (last === undefined) items.push(holder.blocks);
      else for (const block of holder.blocks) last.push(block);
    }
    end();
  }

  // ------------------------------------------------------------------------------------------------- tables

  private table(element: Element, into: Blocks, look: Look): void {
    const [heads, rows, feet]: [Row[], Row[], Row[]] = [[], [], []];
    const visit = (parent: Parent, to: Row[], around: Look) => {
      for (const node of parent.childNodes) {
        if (!isElement(node)) continue;
        const { tagName } = node;
        if (tagName === "caption") {
          into.end();
          this.node(node, into, around);
          into.end();
        }
        if (!["thead", "tbody", "tfoot", "tr"].includes(tagName)) continue;
        const inner = this.enter(node, around);
        if (inner === undefined) continue;
        if (tagName !== "tr")
          visit(node, tagName === "thead" ? heads : tagName === "tfoot" ? feet : to, inner);
        else {
          const cells = node.childNodes.flatMap((one) =>
            isElement(one) ? this.cell(one, inner) : [],
          );
          if (cells.length > 0) to.push({ cells, group: parent });
        }
      }
    };
    visit(element, rows, look);
    const all = [...heads, ...rows, ...feet];
    const cells = all.flatMap((row) => row.cells);
    if (cells.every(({ cell }) => cell.length === 0)) return;
    const role = attribute(element, "role");
    const isPlain = all.every(
      (row) => row.cells.length === 1 && row.cells[0]?.across === 1 && row.cells[0].down === 1,
    );
    // A table that only arranges the page is none to a reader.
    const isLayout =
      role === "presentation" ||
      role === "none" ||
      isPlain ||
      (!cells.some(({ isHead }) => isHead) &&
        cells.some(({ cell }) =>
          cell.some((block) => block.kind === "heading" && block.level <= 3),
        ));
    if (isLayout) {
      for (const { cell } of withoutNumbers(cells)) for (const block of cell) into.push(block);
      return;
    }
    const code = withoutNumbers(cells);
    if (code.length < cells.length) {
      for (const { cell } of code) for (const block of cell) into.push(block);
      return;
    }
    if (
      cells.some(
        ({ across, down, cell }) =>
          across > 1 || down !== 1 || cell.some(({ kind }) => kind !== "paragraph"),
      )
    )
      this.count("table-simplified");
    into.push({ kind: "table", rows: this.grid(all) });
  }

  private cell(element: Element, look: Look): SpanningCell[] {
    if (element.tagName !== "td" && element.tagName !== "th") return [];
    const inner = this.enter(element, look);
    if (inner === undefined) return [];
    const span = (name: string, most: number) => {
      const said = Number.parseInt(attribute(element, name) ?? "1", 10);
      return Number.isNaN(said) || said < 0 ? 1 : Math.min(said, most);
    };
    return [
      {
        cell: this.inside(element, { ...inner, bold: false, italic: false }),
        across: Math.max(1, span("colspan", 1000)),
        down: span("rowspan", 65_534),
        isHead: element.tagName === "th",
      },
    ];
  }

  /** The cells in their columns; one that spans several stands in each. */
  private grid(rows: readonly Row[]): Cell[][] {
    const grid: Cell[][] = [];
    /** Cells from rows above, by column, and how many rows they still take. */
    let above = new Map<number, { readonly cell: Cell; readonly left: number }>();
    let columns = 0;
    let group: Parent | undefined;
    for (const row of rows) {
      if (row.group !== group) above = new Map();
      group = row.group;
      const line: Cell[] = [];
      const next: typeof above = new Map();
      const fill = () => {
        for (let over = above.get(line.length); over !== undefined; over = above.get(line.length)) {
          if (over.left > 1) next.set(line.length, { cell: over.cell, left: over.left - 1 });
          line.push(over.cell);
        }
      };
      for (const { cell, across, down } of row.cells) {
        fill();
        for (let at = 0; at < across; at++) {
          // `0` says to the end of the group.
          if (down !== 1)
            next.set(line.length, { cell, left: down === 0 ? rows.length : down - 1 });
          line.push(cell);
        }
      }
      fill();
      grid.push(line);
      above = next;
      columns = Math.max(columns, line.length);
      if (this.cells + columns * grid.length > MAX_PARTS) throw new HtmlRefused("parts");
    }
    this.cells += columns * grid.length;
    return grid;
  }
}

/** The cells of a table that is a code with the numbers of its lines beside it: only the code. */
function withoutNumbers(cells: readonly SpanningCell[]): readonly SpanningCell[] {
  const [numbers, code, ...more] = cells;
  if (numbers === undefined || code === undefined || more.length > 0) return cells;
  const isNumbers = numbers.cell.every((block) => {
    const text =
      block.kind === "code"
        ? block.text
        : "inlines" in block
          ? block.inlines.map((one) => ("text" in one ? one.text : " ")).join("")
          : "x";
    return /^[\d\s]*$/.test(text);
  });
  return isNumbers && code.cell.some(({ kind }) => kind === "code") ? [code] : cells;
}

/** Content of the page, whether somebody sees it or not: no program, style or menu. */
export const isPageText = (element: Element) =>
  !isDropped(element) && !EMBEDDED.has(element.tagName);

const isTextOfPage = (element: Element) =>
  ["article", "main", "section"].includes(element.tagName) ||
  attribute(element, "role") === "main" ||
  isMarkedText(element);

/** How things look in `root`: what stands around it has a say. */
export function lookAt(root: Parent): Look {
  const around: Element[] = [];
  for (let at: Parent | null = root; at !== null && "tagName" in at; at = at.parentNode)
    around.push(at);
  let look = START;
  for (const element of around.reverse())
    look = {
      ...look,
      ...below(look, element),
      isInText: look.isInText || isTextOfPage(element),
    };
  return look;
}

/** Every text below `parent` that belongs to the page, and how it looks there. */
function* textsIn<L extends Inherited>(parent: Parent, look: L): Generator<[Node, L]> {
  const open: [Node, L][] = parent.childNodes.map((node): [Node, L] => [node, look]).reverse();
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    const [node, around] = next;
    yield next;
    if (!isElement(node) || !isPageText(node) || isGone(node)) continue;
    const inner = { ...around, ...below(around, node) };
    for (let at = node.childNodes.length - 1; at >= 0; at--)
      open.push([node.childNodes[at] as Node, inner]);
  }
}

/** The elements somebody can see, menus too. */
export function* seenElements(parent: Parent): Generator<Element> {
  const open: [Node, Inherited][] = parent.childNodes
    .map((node): [Node, Inherited] => [node, SEEN])
    .reverse();
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    const [node, around] = next;
    if (!isElement(node) || isGone(node)) continue;
    const inner = below(around, node);
    if (inner.isVisible) yield node;
    for (let at = node.childNodes.length - 1; at >= 0; at--)
      open.push([node.childNodes[at] as Node, inner]);
  }
}

/** Letters above the line that are no power: 1st, 2ᵉ, a trademark. */
const ORDINAL = /^(?:st|nd|rd|th|er|re|e|ème|o|a|º|ª|tm|sm|™|®|©)$/i;

const signs = (from: string, to: string): Readonly<Record<string, string>> =>
  Object.fromEntries([...from].map((sign, at) => [sign, [...to][at] as string]));
const RAISED = signs("0123456789+-−=()n", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁻⁼⁽⁾ⁿ");
const LOWERED = signs("0123456789+-−=()", "₀₁₂₃₄₅₆₇₈₉₊₋₋₌₍₎");

const numberOf = (text: string | undefined) =>
  text !== undefined && /^\s*\d{1,8}\s*$/.test(text) ? Number(text) : undefined;

/** Clean also behind the cut: a sign may have joined two that are no longer there. */
export function oneLine(text: string, most: number): string {
  const clean = cleanForeignText(text).replace(/\s+/g, " ").trim();
  if (clean.length <= most) return clean;
  const cut = clean
    .slice(0, most - 1)
    .toWellFormed()
    .replace(/\uFFFD$/, "");
  return cleanForeignText(`${cleanForeignText(cut).trimEnd()}…`);
}
