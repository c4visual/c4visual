import { KNOWLEDGE_BATCH_LIMITS } from "@c4visual/api-contract";
import { cleanForeignText } from "@c4visual/markdown";
import { MAX_PARTS } from "@c4visual/markdown/parse";
import { withoutSignIn } from "../link-target";
import { absolute, isEmpty, signInOf } from "./addresses";
import {
  attribute,
  type Element,
  elementsBelow,
  hasTextBelow,
  isElement,
  isText,
  type Node,
  type Parent,
  textBelow,
  textNodesBelow,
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
  isTab,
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
  private readonly edges = new Edges();

  /** A box in the line begins or ends here. */
  edge(at: "start" | "end"): void {
    this.edges.pass(at);
  }

  add(inline: Inline, isKey = false): void {
    if ("text" in inline && inline.text !== "") {
      const before = this.inlines.at(-1);
      if (this.edges.part(before !== undefined && "text" in before ? before.text : "", inline.text))
        this.inlines.push(SPACE);
    }
    const last = this.inlines.at(-1);
    // Two codes side by side would be read as one with the marks between them in it. Two keys are two keys, `Strg` `C`, and two numbers two numbers.
    if (inline.kind === "code" && last?.kind === "code") {
      const isApart =
        isKey || (/[\p{L}\p{N}]$/u.test(last.text) && /^[\p{L}\p{N}]/u.test(inline.text));
      this.inlines[this.inlines.length - 1] = {
        kind: "code",
        text: `${last.text}${isApart ? " " : ""}${inline.text}`,
      };
    } else this.inlines.push(inline);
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

/**
 * Boxes that stand in one line, one right after the other: a browser shows two, so they are parted here, and two numbers in any case. Letters beside one box are
 * mostly one word with it.
 */
class Edges {
  private passed: "none" | "one" | "two" = "none";
  private isAfterEnd = false;

  pass(at: "start" | "end"): void {
    if (at === "start" && this.isAfterEnd) this.passed = "two";
    else if (this.passed === "none") this.passed = "one";
    this.isAfterEnd = at === "end";
  }

  /** Whether a space belongs between what was said last and what comes now. */
  part(before: string, next: string): boolean {
    const { passed } = this;
    this.passed = "none";
    this.isAfterEnd = false;
    if (
      passed === "none" ||
      before === "" ||
      /[\s(„“"]$/.test(before) ||
      /^[\s.,;:!?)“”"]/.test(next)
    )
      return false;
    return passed === "two" || (/\p{N}$/u.test(before) && /^\p{N}/u.test(next));
  }
}

/** A row of a table as the page has it, with its part of the table: a cell reaches down to the end of that at most. */
interface Row {
  readonly cells: readonly SpanningCell[];
  readonly group: Parent;
  /** Nobody sees the row, but it has its place, and its cells may reach down from it. */
  readonly isUnseen?: true;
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
  private readonly withWords = new WeakMap<Parent, boolean>();
  /** Signs above the line may stand in each other hundreds deep, and each level asks for all below it. */
  private readonly seen: SeenTexts = new WeakMap();

  private seenText(element: Element, look: Look): string {
    return seenText(element, look, this.seen);
  }
  private size = 0;
  private cells = 0;

  constructor(base: string) {
    this.base = base;
  }

  /** @throws HtmlRefused */
  read(root: Parent): Block[] {
    const into = new Blocks();
    // Also what is chosen because there is nothing else, the whole body.
    if (isInGone(root)) {
      if (hasTextBelow(root, isPageText)) this.count("unseen-text");
      return [];
    }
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
    const isRow = isRowOfBoxes(parent);
    for (const node of parent.childNodes) {
      this.node(node, into, look);
      if (isRow) into.add(SPACE);
    }
  }

  private node(node: Node, into: Blocks, look: Look): void {
    if (isText(node)) {
      if (this.isSeen(node.value, look)) this.say(this.taken(node.value), into, look);
      return;
    }
    if (!isElement(node) || this.isLeftOut(node, look)) return;
    const isButton = node.tagName === "button" || isTab(node);
    if (isButton && !isTab(node) && !look.isInText && !look.isInWords && !this.isWord(node)) {
      if (showsText(below(look, node)) && !isGone(node) && hasTextBelow(node)) this.count("button");
      return;
    }
    const inner = this.enter(node, look);
    if (inner === undefined) return;
    const isLine = styleOf(node).isLine && !BLOCKS.has(node.tagName);
    const { isBox } = styleOf(node);
    if (isLine) into.end();
    // A button or tab has space around it, whatever stands there.
    if (isButton) into.edge("end");
    if (isBox || isButton) into.edge("start");
    this.element(node, into, inner);
    if (isBox || isButton) into.edge("end");
    if (isButton) into.edge("start");
    if (isLine) into.end();
  }

  /** Outside of what is the text of the page: whether something else stands in a line with this button. Else it is one of a bar. */
  private isWord({ parentNode }: Element): boolean {
    if (parentNode === null) return false;
    const known = this.withWords.get(parentNode);
    if (known !== undefined) return known;
    const isIt =
      ("tagName" in parentNode && /^t[dh]$/.test(parentNode.tagName)) ||
      parentNode.childNodes.some((node) =>
        isText(node)
          ? node.value.trim() !== ""
          : isElement(node) &&
            node.tagName !== "button" &&
            !BLOCKS.has(node.tagName) &&
            !isGone(node) &&
            hasTextBelow(node, (one) => isPageText(one) && one.tagName !== "button"),
      );
    this.withWords.set(parentNode, isIt);
    return isIt;
  }

  /** Counts what a style of its own hides in a place that is seen; what stands in a hidden one is counted there. */
  private unseenIn(look: Look): void {
    this.isSeen("x", { ...look, isTiny: true, unseen: look.unseen ?? { isCounted: false } });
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
      const { text, isPicture, isUnseen } = formulaOf(element);
      if (isUnseen) this.unseenIn(look);
      if (text === "" || !(isPicture ? look.isVisible : this.isSeen(text, look))) return;
      this.count("formula");
      into.add({ kind: "code", text: this.taken(text) });
    } else if (tagName === "sup" || tagName === "sub") this.shifted(element, into, look);
    else if (tagName === "a") this.link(element, into, look);
    else if (CODE.has(tagName) && look.link === undefined) {
      const text = this.written(element, look).replace(/\s+/g, " ").trim();
      if (text !== "") into.add({ kind: "code", text }, tagName === "kbd");
      this.picturesIn(element, into, look);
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
      this.picturesIn(element, into, look);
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
    if (href?.includes("@")) this.hideSignIn(element, href);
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

  /** A link that shows its own address shows the password in it, too. It is taken out before anything is read, wherever in the link it stands. */
  private hideSignIn(element: Element, href: string): void {
    const target = signInOf(href, this.base);
    if (target === undefined) return;
    const parts = textNodesBelow(element, (one) => isPageText(one) && !isGone(one)).map((node) => ({
      node,
      text: cleanForeignText(node.value),
    }));
    const left = new Map(withoutSignIn(parts, target).map(({ node, text }) => [node, text]));
    for (const { node } of parts) node.value = left.get(node) ?? "";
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
      ...(look.link === undefined || leadsToPicture(look.link) ? {} : { link: look.link }),
    });
  }

  /** Signs above and below the line. "10³" written as "103" would be another number. */
  private shifted(element: Element, into: Blocks, look: Look): void {
    const text = oneSpace(this.seenText(element, look));
    const isNote =
      /^\[?\d{1,4}\]?$/.test(text) &&
      [...elementsBelow(element)].some(({ tagName }) => tagName === "a");
    const moved = shiftedText(text, element.tagName);
    if (moved === text) this.children(element, into, look);
    else {
      this.say(this.taken(isNote ? `[${text}]` : moved), into, look);
      this.picturesIn(element, into, look);
    }
  }

  /** The pictures of a code or of signs above the line, which can hold none: they follow it. */
  private picturesIn(element: Element, into: Blocks, look: Look): void {
    const open: [Element, Look][] = [[element, look]];
    for (let next = open.pop(); next !== undefined; next = open.pop()) {
      const [parent, around] = next;
      if (parent.tagName === "img") this.picture(parent, into, around);
      for (let at = parent.childNodes.length - 1; at >= 0; at--) {
        const node = parent.childNodes[at] as Node;
        if (!isElement(node) || !isPageText(node) || isGone(node) || node.tagName === "button")
          continue;
        const href = node.tagName === "a" ? attribute(node, "href") : undefined;
        const link = href === undefined ? around.link : absolute(href, this.base);
        const { link: _, ...plain } = { ...around, ...below(around, node) };
        open.push([node, link === undefined ? plain : { ...plain, link }]);
      }
    }
  }

  /** The lines of a code; what is not seen or embedded in it is counted, as elsewhere. */
  private written(element: Element, look: Look): string {
    const parts: string[] = [];
    let isAtStart = true;
    const endLine = () => {
      if (!isAtStart) parts.push("\n");
      isAtStart = true;
    };
    const edges = new Edges();
    /** What is still to be read; `null` ends a line, a space parts two boxes, `end` is where one ends. */
    const open: ([Node, Look] | " " | "end" | null)[] = element.childNodes
      .map((node): [Node, Look] => [node, look])
      .reverse();
    for (let next = open.pop(); next !== undefined; next = open.pop()) {
      if (next === null) {
        endLine();
        continue;
      }
      if (next === " ") {
        parts.push(next);
        continue;
      }
      if (next === "end") {
        edges.pass("end");
        continue;
      }
      const [node, around] = next;
      if (isText(node)) {
        if (!this.isSeen(node.value, around) || node.value === "") continue;
        if (edges.part(isAtStart ? "" : (parts.at(-1) ?? ""), node.value)) parts.push(" ");
        parts.push(this.taken(node.value));
        isAtStart = node.value.endsWith("\n");
        continue;
      }
      if (!isElement(node) || this.isLeftOut(node, around)) continue;
      // A code is there to be copied as it is: the name of a button is no part of it.
      if (node.tagName === "button" && !around.isInWords) {
        if (showsText(below(around, node)) && !isGone(node) && hasTextBelow(node))
          this.count("button");
        continue;
      }
      const inner = this.enter(node, around);
      if (inner === undefined) continue;
      if (node.tagName === "sup" || node.tagName === "sub") {
        const text = oneSpace(this.seenText(node, inner));
        const moved = shiftedText(text, node.tagName);
        if (moved !== text) {
          parts.push(this.taken(moved));
          isAtStart = false;
          continue;
        }
      }
      if (node.tagName === "br") {
        parts.push("\n");
        isAtStart = true;
      }
      // Each line may be an element of its own.
      const isLine =
        (BLOCKS.has(node.tagName) && node.tagName !== "td" && node.tagName !== "th") ||
        styleOf(node).isLine;
      if (isLine) {
        endLine();
        open.push(null);
      } else if (styleOf(node).isBox || node.tagName === "td" || node.tagName === "th") {
        edges.pass("start");
        open.push("end");
      }
      const isRow = isRowOfBoxes(node);
      for (let at = node.childNodes.length - 1; at >= 0; at--) {
        if (isRow) open.push(" ");
        open.push([node.childNodes[at] as Node, inner]);
      }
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
    /** Only the first head stands on top and the first foot at the end; others stay in their place. */
    const [head, foot] = ["thead", "tfoot"].map((name) =>
      element.childNodes.find(
        (node) => isElement(node) && node.tagName === name && !styleOf(node).isRemoved,
      ),
    );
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
        // A row without a cell to be seen still counts for those that reach down over it.
        if (inner === undefined) {
          if (tagName === "tr" && !styleOf(node).isRemoved) {
            const cells = node.childNodes.flatMap((one) =>
              isElement(one) && !styleOf(one).isRemoved ? cellOf(one, []) : [],
            );
            to.push({ cells, group: parent, isUnseen: true });
          }
        } else if (tagName !== "tr")
          visit(node, node === head ? heads : node === foot ? feet : to, inner);
        else {
          const cells = node.childNodes.flatMap((one) =>
            isElement(one) ? this.cell(one, inner) : [],
          );
          to.push({ cells, group: parent });
        }
      }
    };
    visit(element, rows, look);
    const all = [...heads, ...rows, ...feet];
    const shown = all.filter(({ isUnseen }) => isUnseen !== true);
    const cells = shown.flatMap((row) => row.cells);
    if (cells.every(({ cell }) => cell.length === 0)) return;
    const role = attribute(element, "role");
    const isPlain = shown.every(
      ({ cells: [cell, ...more] }) =>
        more.length === 0 && (cell === undefined || (cell.across === 1 && cell.down === 1)),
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
    // One that nobody sees keeps its place, or the ones behind it would stand under another head.
    if (inner === undefined && styleOf(element).isRemoved) return [];
    return cellOf(
      element,
      inner === undefined ? [] : this.inside(element, { ...inner, bold: false, italic: false }),
    );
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
      let column = 0;
      for (const { cell, across, down } of row.cells) {
        while (above.has(column)) column++;
        for (let at = 0; at < across; at++, column++) {
          // `0` says to the end of the group.
          if (down !== 1) next.set(column, { cell, left: down === 0 ? rows.length : down - 1 });
          line[column] = cell;
        }
      }
      for (const [at, { cell, left }] of above) {
        // Where a cell of this row reaches into one from above, this row's is taken.
        if (line[at] !== undefined) continue;
        if (left > 1) next.set(at, { cell, left: left - 1 });
        line[at] = cell;
      }
      above = next;
      if (row.cells.length === 0 || row.isUnseen) continue;
      for (let at = 0; at < line.length; at++) line[at] ??= EMPTY;
      grid.push(line);
      columns = Math.max(columns, line.length);
      if (this.cells + columns * grid.length > MAX_PARTS) throw new HtmlRefused("parts");
    }
    this.cells += columns * grid.length;
    return grid;
  }
}

/** The same picture larger, or the page about it as a wiki has one, `Datei:Maske.png`: no other place, and here a picture can be enlarged by itself. */
const leadsToPicture = (address: string) =>
  /\.(?:png|jpe?g|gif|svg|webp|avif|bmp|tiff?)$/i.test(address.split(/[?#]/, 1)[0] as string);

const SPACE: Inline = { kind: "text", text: " ", bold: false, italic: false };
const EMPTY: Cell = [];

const oneSpace = (text: string) => text.replace(/\s+/g, " ").trim();

const isRowOfBoxes = (parent: Parent) => "tagName" in parent && styleOf(parent).isRow;

/** Whether `root` or something around it is not there at all for somebody who looks at the page. */
function isInGone(root: Parent): boolean {
  for (let at: Parent | null = root; at !== null && "tagName" in at; at = at.parentNode)
    if (isGone(at)) return true;
  return false;
}

type SeenTexts = WeakMap<Parent, string>;

/** What is seen of the text below `parent`, with signs above and below the line in it. `known`: what has been asked before; how an element looks is always the same. */
export function seenText(
  parent: Parent,
  look: Inherited,
  known: SeenTexts = new WeakMap(),
): string {
  const before = known.get(parent);
  if (before !== undefined) return before;
  let text = "";
  const isRow = isRowOfBoxes(parent);
  for (const node of parent.childNodes) {
    if (isText(node)) {
      if (showsText(look)) text += node.value;
    } else if (isElement(node) && isPageText(node) && !isGone(node)) {
      const inner = seenText(node, below(look, node), known);
      const { tagName } = node;
      const { isLine, isBox } = styleOf(node);
      // Where a browser begins another line or box, two numbers are two.
      if (tagName === "br" || isLine || isBox || BLOCKS.has(tagName)) text += ` ${inner} `;
      else
        text +=
          tagName === "sup" || tagName === "sub" ? shiftedText(oneSpace(inner), tagName) : inner;
    }
    if (isRow) text += " ";
  }
  known.set(parent, text);
  return text;
}

/** A cell with what it says about its size. */
function cellOf(element: Element, cell: Cell): SpanningCell[] {
  if (element.tagName !== "td" && element.tagName !== "th") return [];
  const span = (name: string, most: number) => {
    const said = Number.parseInt(attribute(element, name) ?? "1", 10);
    return Number.isNaN(said) || said < 0 ? 1 : Math.min(said, most);
  };
  return [
    {
      cell,
      across: Math.max(1, span("colspan", 1000)),
      down: span("rowspan", 65_534),
      isHead: element.tagName === "th",
    },
  ];
}

/** `text` above or below the line, in letters of its own or as `^(…)`; what is no power or index stays as it is. */
function shiftedText(text: string, tagName: string): string {
  if (text === "" || ORDINAL.test(text) || /^\[.*\]$/.test(text)) return text;
  const signs = tagName === "sup" ? RAISED : LOWERED;
  const own = [...text].map((sign) => (Object.hasOwn(signs, sign) ? signs[sign] : undefined));
  return own.includes(undefined) ? `${tagName === "sup" ? "^" : "_"}(${text})` : own.join("");
}

/** The cells of a table that is a code with the numbers of its lines beside it: only the code. */
function withoutNumbers(cells: readonly SpanningCell[]): readonly SpanningCell[] {
  const [numbers, code, ...more] = cells;
  if (numbers === undefined || code === undefined || more.length > 0) return cells;
  const text = (cell: Cell) =>
    cell
      .map((block) =>
        block.kind === "code"
          ? block.text
          : "inlines" in block
            ? block.inlines.map((one) => ("text" in one ? one.text : " ")).join("")
            : "x",
      )
      .join("\n");
  const said = text(numbers.cell).trim();
  const counted = said === "" ? [] : said.split(/\s+/).map(Number);
  const lines = text(code.cell).split("\n").length;
  // They count its lines: one alone is a number of the text, 404 for example, unless it is the first.
  const isNumbers =
    counted.every(
      (number, at) => Number.isInteger(number) && number === (counted[0] as number) + at,
    ) &&
    (counted.length === 0 || (counted.length === 1 ? counted[0] === 1 : counted.length >= lines));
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
