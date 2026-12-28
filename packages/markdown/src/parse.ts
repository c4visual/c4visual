import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTaskListItemFromMarkdown } from "mdast-util-gfm-task-list-item";
import { gfmTable } from "micromark-extension-gfm-table";
import { gfmTaskListItem } from "micromark-extension-gfm-task-list-item";
import { cleanForeignText } from "./clean";
import { type Block, hasContent, type Inline, safeHref } from "./tree";

// A text as a tree of the closed subset (`tree.ts`), read by the same parser the Word reader's output is tested with.
// Whatever is not in the subset stays the text it is written as.

/** The parser's own tree, for the writer in apps/web. */
export type MarkdownRoot = ReturnType<typeof fromMarkdown>;
type RootContent = MarkdownRoot["children"][number];
type PhrasingContent = Extract<RootContent, { type: "paragraph" }>["children"][number];

/** How deep lists, quotes and marks may nest: what lies deeper is shown as it is written. */
const MAX_DEPTH = 20;

/**
 * The parts a page can draw at once: a long instruction has some thousand, and a small text can ask for millions
 * (a wide table). A text with more is shown as it is written.
 */
export const MAX_PARTS = 50_000;

const PICTURE = /^picture:([0-9a-f]{64})$/i;

/**
 * What of a text is not in the subset: an address that may not be opened (`link`), a picture that is none of the store
 * (`picture`), nesting deeper than a page shows (`depth`), a character no reader sees, also one written as `&#8203;`
 * (`unseen`), more parts than allowed (`parts`), anything else (`other`).
 */
export type SubsetProblem = "link" | "picture" | "depth" | "unseen" | "parts" | "other";

/**
 * A problem and the line it first stands in, counted from 1; that of a link or picture, also for what stands in its title or
 * description, is where it starts. Without one when it is about the whole text.
 */
export interface SubsetFinding {
  readonly code: SubsetProblem;
  readonly line?: number;
}

/**
 * The tree of a text from outside, and what of it is not in the subset, each problem once: nothing for a text that may
 * be stored. HTML and definitions of link targets are no problem, because they are text here. Give it a cleaned text
 * (`cleanForeignText`). No limit on time: some short texts keep every parser busy for minutes, so call it where
 * it can be ended.
 */
export function checkMarkdown(
  text: string,
  { maxParts, ...options }: ReadOptions & { readonly maxParts: number },
): { readonly tree: Block[] | null; readonly problems: readonly SubsetFinding[] } {
  const found = new Map<SubsetProblem, SubsetFinding>();
  const add = (code: SubsetProblem, line?: number) => {
    if (!found.has(code)) found.set(code, line === undefined ? { code } : { code, line });
  };
  const answer = (tree: Block[] | null) => ({ tree, problems: [...found.values()] });
  const unseen = lineOfUnseen(text);
  if (unseen !== undefined) add("unseen", unseen);
  let tree: Block[];
  try {
    tree = read(text, options, { found: add, lineOfUnseen });
  } catch (error) {
    // The parser puts the description of a picture together by recursion.
    if (!(error instanceof RangeError)) throw error;
    add("depth");
    return answer(null);
  }
  if (countParts(tree, maxParts) <= maxParts) return answer(tree);
  add("parts");
  return answer(null);
}

/** The line of the first character that the cleaning would change. */
function lineOfUnseen(text: string): number | undefined {
  const clean = cleanForeignText(text);
  if (clean === text) return undefined;
  let at = 0;
  while (text[at] === clean[at]) at++;
  return text.slice(0, at).split(/\r\n?|\n/).length;
}

/** What a caller may allow beyond the subset of documents. */
export interface ReadOptions {
  /**
   * Links to other pages of the same source, `page:<key>` with 32 hexadecimal digits (#660). Never for a document: there it stays
   * the text it is written as.
   */
  readonly pageLinks?: boolean;
}

const PAGE_LINK = /^page:[0-9a-f]{32}$/;

/** The tree of a text, or `null` when it has more than {@link MAX_PARTS} parts. */
export function readMarkdown(text: string, options: ReadOptions = {}): Block[] | null {
  const tree = parseMarkdown(text, options);
  return countParts(tree, MAX_PARTS) > MAX_PARTS ? null : tree;
}

/** The parts of a tree; stops counting at more than `most`. */
function countParts(tree: readonly Block[], most: number): number {
  let parts = 0;
  const open: (Block | Inline)[] = [...tree];
  const add = (nodes: readonly (Block | Inline)[]) => {
    for (const node of nodes) open.push(node);
  };
  for (let node = open.pop(); node !== undefined && parts <= most; node = open.pop()) {
    parts++;
    if (node.kind === "list") for (const item of node.items) add(item.blocks);
    else if (node.kind === "quote") add(node.blocks);
    else if (node.kind === "table") {
      for (const row of [node.head, ...node.rows]) {
        parts += row.length;
        row.forEach(add);
      }
    } else if ("children" in node) add(node.children);
  }
  return parts;
}

export function parseMarkdown(text: string, options: ReadOptions = {}): Block[] {
  return read(text, options);
}

/** Asked about a foreign text only. Handed in, so that the cleaning stays out of a bundle that only reads. */
interface ForeignText {
  found(problem: SubsetProblem, line?: number): void;
  lineOfUnseen(text: string): number | undefined;
}

/** Tells `foreign` what it leaves as it is written, and what the parser made of a reference that no reader sees. */
function read(text: string, { pageLinks }: ReadOptions, foreign?: ForeignText): Block[] {
  const source = text.replace(/^\uFEFF+/, "");
  const root = fromMarkdown(source, {
    // Without these constructs HTML and definitions of link targets are the characters they are written with.
    extensions: [
      { disable: { null: ["htmlFlow", "htmlText", "definition"] } },
      gfmTable(),
      gfmTaskListItem(),
    ],
    mdastExtensions: [gfmTableFromMarkdown(), gfmTaskListItemFromMarkdown()],
  });

  const written = ({ position }: RootContent) =>
    source.slice(position?.start.offset ?? 0, position?.end.offset ?? 0);
  const plain = (node: RootContent, problem: SubsetProblem): Inline => {
    foreign?.found(problem, node.position?.start.line);
    return { kind: "text", text: written(node) };
  };
  const look = (node: RootContent, ...texts: readonly (string | null | undefined)[]) => {
    for (const part of texts) {
      const line = part ? foreign?.lineOfUnseen(part) : undefined;
      if (line === undefined) continue;
      // The text of a paragraph goes over several lines of the file, everything else has the line it starts in.
      const start = node.position?.start.line ?? 1;
      foreign?.found("unseen", node.type === "text" ? start + line - 1 : start);
    }
  };

  const inlines = (nodes: readonly PhrasingContent[], depth: number, inLink = false): Inline[] =>
    nodes.map((node): Inline => {
      switch (node.type) {
        case "text":
          look(node, node.value);
          return { kind: "text", text: node.value };
        case "inlineCode":
          return { kind: "code", text: node.value };
        case "break":
          return { kind: "break" };
        case "strong":
        case "emphasis":
          return depth >= MAX_DEPTH
            ? plain(node, "depth")
            : { kind: node.type, children: inlines(node.children, depth + 1, inLink) };
        case "link": {
          const href = pageLinks && PAGE_LINK.test(node.url) ? node.url : safeHref(node.url);
          // An address in a link's label: one text cannot lead to two places.
          if (href === undefined || inLink) return plain(node, "link");
          if (depth >= MAX_DEPTH) return plain(node, "depth");
          look(node, node.title);
          const label = inlines(node.children, depth + 1, true);
          return {
            kind: "link",
            href,
            ...(node.title ? { title: node.title } : {}),
            // A label of nothing but spaces is none: the page shows the address, and the editor must not lose it.
            children: hasContent(label) ? label : [],
          };
        }
        case "image": {
          const hash = PICTURE.exec(node.url)?.[1];
          look(node, node.alt, node.title);
          return hash === undefined
            ? plain(node, "picture")
            : {
                kind: "picture",
                hash: hash.toLowerCase(),
                alt: node.alt ?? "",
                ...(node.title ? { title: node.title } : {}),
              };
        }
        default:
          return plain(node, "other");
      }
    });

  const blocks = (nodes: readonly RootContent[], depth: number): Block[] =>
    nodes.map((node): Block => {
      const asWritten = (problem: SubsetProblem): Block => ({
        kind: "paragraph",
        children: [plain(node, problem)],
      });
      switch (node.type) {
        case "heading":
          return { kind: "heading", level: node.depth, children: inlines(node.children, depth) };
        case "paragraph":
          return { kind: "paragraph", children: inlines(node.children, depth) };
        case "code":
          look(node, node.lang, node.meta);
          return {
            kind: "code",
            text: node.value,
            ...(node.lang
              ? { info: { lang: node.lang, ...(node.meta ? { meta: node.meta } : {}) } }
              : {}),
          };
        case "thematicBreak":
          return { kind: "rule" };
        case "blockquote":
          return depth >= MAX_DEPTH
            ? asWritten("depth")
            : { kind: "quote", blocks: blocks(node.children, depth + 1) };
        case "list":
          return depth >= MAX_DEPTH
            ? asWritten("depth")
            : {
                kind: "list",
                ordered: node.ordered === true,
                start: node.start ?? 1,
                tight: !node.spread && node.children.every((item) => !item.spread),
                items: node.children.map((item) => ({
                  ...(typeof item.checked === "boolean" ? { checked: item.checked } : {}),
                  blocks: blocks(item.children, depth + 1),
                })),
              };
        case "table": {
          const [head, ...rows] = node.children.map((row) =>
            row.children.map((cell) => inlines(cell.children, depth)),
          );
          return { kind: "table", align: node.align ?? [], head: head ?? [], rows };
        }
        default:
          return asWritten("other");
      }
    });

  return blocks(root.children, 0);
}
