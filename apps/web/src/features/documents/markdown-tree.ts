import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTaskListItemFromMarkdown } from "mdast-util-gfm-task-list-item";
import { gfmTable } from "micromark-extension-gfm-table";
import { gfmTaskListItem } from "micromark-extension-gfm-task-list-item";
import { hasContent } from "./same-text";

// A document's text as a tree of what a page may show (ADR-0049 §5): a closed subset of Markdown, read by the
// same parser the Word reader's output is tested with. Whatever is not in the subset stays the text it is
// written as. No DOM, so it runs in the worker. `title` and `info` are never shown: they are here so that the editor
// writes them back (`write-markdown.ts`).

export type Inline =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "strong" | "emphasis"; readonly children: readonly Inline[] }
  | { readonly kind: "code"; readonly text: string }
  | { readonly kind: "break" }
  | {
      readonly kind: "link";
      readonly href: string;
      readonly title?: string;
      readonly children: readonly Inline[];
    }
  | {
      readonly kind: "picture";
      readonly hash: string;
      readonly alt: string;
      readonly title?: string;
    };

export interface ListItem {
  /** For an entry of a task list: whether it is ticked. */
  readonly checked?: boolean;
  readonly blocks: readonly Block[];
}

export type Align = "left" | "center" | "right" | null;

export type Block =
  | { readonly kind: "heading"; readonly level: number; readonly children: readonly Inline[] }
  | { readonly kind: "paragraph"; readonly children: readonly Inline[] }
  | {
      readonly kind: "list";
      readonly ordered: boolean;
      readonly start: number;
      /** Its entries stand close together, without space between their paragraphs. */
      readonly tight: boolean;
      readonly items: readonly ListItem[];
    }
  | {
      readonly kind: "table";
      readonly align: readonly Align[];
      readonly head: readonly (readonly Inline[])[];
      readonly rows: readonly (readonly (readonly Inline[])[])[];
    }
  | { readonly kind: "quote"; readonly blocks: readonly Block[] }
  | { readonly kind: "code"; readonly text: string; readonly info?: CodeInfo }
  | { readonly kind: "rule" };

/** What stands behind the first fence of a code block. */
export interface CodeInfo {
  readonly lang: string;
  readonly meta?: string;
}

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

/** The address of a link that may be opened, else `undefined`: `http`, `https` and `mailto` only. */
export function safeHref(address: string): string | undefined {
  let url: URL;
  try {
    // An address without a protocol is none here: a text does not know where it is shown.
    url = new URL(address);
  } catch {
    return undefined;
  }
  return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : undefined;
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
  const plain = (node: RootContent): Inline => ({ kind: "text", text: written(node) });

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
            ? plain(node)
            : { kind: node.type, children: inlines(node.children, depth + 1, inLink) };
        case "link": {
          const href = safeHref(node.url);
          // An address in a link's label: one text cannot lead to two places.
          if (href === undefined || inLink || depth >= MAX_DEPTH) return plain(node);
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
            ? plain(node)
            : {
                kind: "picture",
                hash: hash.toLowerCase(),
                alt: node.alt ?? "",
                ...(node.title ? { title: node.title } : {}),
              };
        }
        default:
          return plain(node);
      }
    });

  const blocks = (nodes: readonly RootContent[], depth: number): Block[] =>
    nodes.map((node): Block => {
      const asWritten = (): Block => ({ kind: "paragraph", children: [plain(node)] });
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
            ? asWritten()
            : { kind: "quote", blocks: blocks(node.children, depth + 1) };
        case "list":
          return depth >= MAX_DEPTH
            ? asWritten()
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
          return asWritten();
      }
    });

  return blocks(root.children, 0);
}

/** The addresses of the pictures a tree shows, each once. */
export function picturesIn(tree: readonly Block[]): string[] {
  const hashes = new Set<string>();
  const inline = (nodes: readonly Inline[]) => {
    for (const node of nodes) {
      if (node.kind === "picture") hashes.add(node.hash);
      else if ("children" in node) inline(node.children);
    }
  };
  const visit = (nodes: readonly Block[]) => {
    for (const node of nodes) {
      if (node.kind === "quote") visit(node.blocks);
      else if (node.kind === "list") for (const item of node.items) visit(item.blocks);
      else if (node.kind === "table")
        for (const row of [node.head, ...node.rows]) row.forEach(inline);
      else if ("children" in node) inline(node.children);
    }
  };
  visit(tree);
  return [...hashes];
}
