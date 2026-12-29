import type { PictureInline, Inline as WordInline } from "../word/blocks";

// What a page's text is made of, between reading its HTML (`read.ts`) and writing Markdown (`write.ts`). Closed: whatever else a page has, it has no name here.

export type Inline =
  | Exclude<WordInline, PictureInline>
  /** `link`: where a click on it leads, when that is somewhere else than the picture itself. */
  | (PictureInline & { readonly link?: string })
  | { readonly kind: "code"; readonly text: string };

export type Block =
  | { readonly kind: "paragraph"; readonly inlines: readonly Inline[] }
  | { readonly kind: "heading"; readonly level: number; readonly inlines: readonly Inline[] }
  | {
      readonly kind: "list";
      /** Of a numbered list its first number. */
      readonly start?: number;
      readonly items: readonly (readonly Block[])[];
    }
  | { readonly kind: "quote"; readonly blocks: readonly Block[] }
  | { readonly kind: "table"; readonly rows: readonly (readonly Cell[])[] }
  | { readonly kind: "code"; readonly text: string }
  | { readonly kind: "rule" };

/** A cell that spans several stands in each of them, as the same object. */
export type Cell = readonly Block[];
