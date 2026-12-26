import type { ListNumber } from "./numbering";

// What a Word file's text is made of, between reading the file (body.ts) and writing Markdown (markdown.ts).

export interface TextInline {
  readonly kind: "text";
  readonly text: string;
  readonly bold: boolean;
  readonly italic: boolean;
  /** The address it leads to. */
  readonly link?: string;
}

export interface PictureInline {
  readonly kind: "picture";
  /** What the Markdown names the picture by. */
  readonly address: string;
  readonly alt: string;
}

export type Inline = TextInline | PictureInline | { readonly kind: "break" };

export interface Paragraph {
  readonly kind: "paragraph";
  readonly inlines: readonly Inline[];
  /** 1 to 6, or 0 for a text that is no heading. */
  readonly heading: number;
  readonly quote: boolean;
  /** Of a heading only in a table, where it is written as a text. */
  readonly list?: ListNumber;
}

export interface Table {
  readonly kind: "table";
  /** Each cell's content; a cell that spans several is followed by empty ones. */
  readonly rows: readonly (readonly (readonly Block[])[])[];
}

export type Block = Paragraph | Table;
