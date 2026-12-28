import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTaskListItemFromMarkdown } from "mdast-util-gfm-task-list-item";
import { gfmTable } from "micromark-extension-gfm-table";
import { gfmTaskListItem } from "micromark-extension-gfm-task-list-item";
import { cleanForeignText } from "./clean";
import { type Block, hasContent, type Inline, safeHref } from "./tree";

// A text as a tree of the closed subset (`tree.ts`), read by the same parser the Word reader's output is tested with.
// Whatever is not in the subset stays the text it is written as.

type RootContent = ReturnType<typeof fromMarkdown>["children"][number];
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
 * (`unseen`), more than {@link MAX_PARTS} parts (`parts`), anything else (`other`).
 */
export type SubsetProblem = "link" | "picture" | "depth" | "unseen" | "parts" | "other";

/**
 * The tree of a text from outside, and what of it is not in the subset: nothing for one that may be stored. HTML and
 * definitions of link targets are no problem, because they are text here. Give it a cleaned text
 * (`cleanForeignText`). No limit on time: some short texts keep every parser busy for minutes, so call it where
 * it can be ended.
 */
export function checkMarkdown(text: string): {
  readonly tree: Block[] | null;
  readonly problems: ReadonlySet<SubsetProblem>;
} {
  const problems = new Set<SubsetProblem>();
  const tree = read(text, (problem) => problems.add(problem));
  if (countParts(tree) > MAX_PARTS) return { tree: null, problems: problems.add("parts") };
  if (isUnseen(text) || hasUnseen(tree)) problems.add("unseen");
  return { tree, problems };
}

const isUnseen = (text: string) => cleanForeignText(text) !== text;

/** Whether a text anywhere in a tree has a character that no reader sees: the parser turns `&#8203;` into one. */
function hasUnseen(part: unknown): boolean {
  if (typeof part === "string") return isUnseen(part);
  return typeof part === "object" && part !== null && Object.values(part).some(hasUnseen);
}

/** The tree of a text, or `null` when it has more than {@link MAX_PARTS} parts. */
export function readMarkdown(text: string): Block[] | null {
  const tree = parseMarkdown(text);
  return countParts(tree) > MAX_PARTS ? null : tree;
}

/** The parts of a tree; stops counting at more than {@link MAX_PARTS}. */
function countParts(tree: readonly Block[]): number {
  let parts = 0;
  const open: (Block | Inline)[] = [...tree];
  const add = (nodes: readonly (Block | Inline)[]) => {
    for (const node of nodes) open.push(node);
  };
  for (let node = open.pop(); node !== undefined && parts <= MAX_PARTS; node = open.pop()) {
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

export function parseMarkdown(text: string): Block[] {
  return read(text, () => {});
}

/** Tells `outside` what it leaves as it is written. */
function read(text: string, outside: (problem: SubsetProblem) => void): Block[] {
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
    outside(problem);
    return { kind: "text", text: written(node) };
  };

  const inlines = (nodes: readonly PhrasingContent[], depth: number, inLink = false): Inline[] =>
    nodes.map((node): Inline => {
      switch (node.type) {
        case "text":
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
          const href = safeHref(node.url);
          // An address in a link's label: one text cannot lead to two places.
          if (href === undefined || inLink) return plain(node, "link");
          if (depth >= MAX_DEPTH) return plain(node, "depth");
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
