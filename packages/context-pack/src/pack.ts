/**
 * The AI context pack (ADR-0013 update 2026-11-28): the company's business data model as
 * one deterministic text, a header chunk and one chunk per Stammdaten object, fact and KPI, in
 * Markdown and in JSON. The same model, commit and locale give the same bytes (invariant 2): no
 * clock, no ref name, no user, no install address, no records (ADR-0040 §9).
 */

import type { Locale } from "@c4visual/i18n";
import type { CompanyModel } from "@c4visual/model";
import { CONTEXT_PACK_FORMAT, type ContextPackData, chunkContents } from "./data";
import { chunkMarkdown, chunkTitle } from "./markdown";

/** What the pack is built for. */
export interface ContextPackOptions {
  /** The language of the labels and the Markdown; names and declared texts stay as written. */
  readonly locale: Locale;
  /**
   * The commit the model was compiled from, named in the header. Absent for a folder or a
   * working copy. Never a ref name: `main` and a snapshot on one commit give the same bytes.
   */
  readonly commit?: string;
}

/**
 * One chunk: its id (the element's key, `header` for the header), its kind, its title, its data
 * (locale-independent: keys, codes and the texts the files write) and its Markdown (the data with
 * the labels of the pack's locale).
 */
export type ContextPackChunk = ContextPackData & {
  readonly id: string;
  /** The display name; the header's is its localized heading. */
  readonly title: string;
  readonly markdown: string;
};

/** The whole pack. */
export interface ContextPack {
  readonly format: typeof CONTEXT_PACK_FORMAT;
  readonly locale: Locale;
  /** Header, Stammdaten objects, facts, KPIs; each kind by key. */
  readonly chunks: readonly ContextPackChunk[];
}

/** The context pack of `model`, a compiled model (`compile` of `@c4visual/engine`). */
export function contextPack(model: CompanyModel, options: ContextPackOptions): ContextPack {
  const chunks = chunkContents(model, options.locale, options.commit).map(
    (content) =>
      ({
        id: content.id,
        kind: content.kind,
        title: chunkTitle(content, options.locale),
        data: content.data,
        markdown: chunkMarkdown(content, options.locale),
      }) as ContextPackChunk,
  );
  return { format: CONTEXT_PACK_FORMAT, locale: options.locale, chunks };
}

/** The chunk with id `id`, if the pack has it. */
export function contextPackChunk(pack: ContextPack, id: string): ContextPackChunk | undefined {
  return pack.chunks.find((chunk) => chunk.id === id);
}

/** The pack as one Markdown text: the chunks' Markdown, a blank line between them. */
export function contextPackMarkdown(pack: ContextPack): string {
  return pack.chunks.map((chunk) => chunk.markdown).join("\n");
}

/** The pack as JSON text: `{ format, locale, chunks }`, two-space indented, a final newline. */
export function contextPackJson(pack: ContextPack): string {
  return `${JSON.stringify(
    { format: pack.format, locale: pack.locale, chunks: pack.chunks.map(chunkObject) },
    null,
    2,
  )}\n`;
}

/** One chunk as JSON text, as it stands in `contextPackJson`'s list. */
export function contextPackChunkJson(chunk: ContextPackChunk): string {
  return `${JSON.stringify(chunkObject(chunk), null, 2)}\n`;
}

/** A chunk's JSON object, its properties in a fixed order. */
function chunkObject(chunk: ContextPackChunk) {
  return {
    id: chunk.id,
    kind: chunk.kind,
    title: chunk.title,
    data: chunk.data,
    markdown: chunk.markdown,
  };
}
