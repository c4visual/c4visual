// The tree of a text: what a page may show of it (ADR-0049 §5), a closed subset of Markdown. No parser here, so a page
// that only draws a tree does not load one. `title` and `info` are never shown: they are here so that the editor writes
// them back (`write-markdown.ts` in apps/web).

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

/** Whether something of a line is to be seen: a link without it shows its address. */
export function hasContent(nodes: readonly Inline[]): boolean {
  return nodes.some((node) =>
    "children" in node
      ? hasContent(node.children)
      : node.kind === "picture" || ("text" in node && node.text.trim() !== ""),
  );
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
