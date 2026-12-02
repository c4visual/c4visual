import type { Provenance, SourceRange } from "@c4visual/model";

/** 1-based line of a range start (the model's positions are zero-based, LSP style). */
export function lineOf(range: SourceRange): number {
  return range.start.line + 1;
}

/** Where an element is declared, compactly. */
export interface SourceOutput {
  readonly file: string;
  /** 1-based line of the declaration. */
  readonly line: number;
  /** The department whose folder holds the file; absent for the catalog. */
  readonly department?: string;
  /** Declared `local` (shadow IT awaiting review). */
  readonly local?: true;
}

export function sourceOutput(provenance: Provenance): SourceOutput {
  return {
    file: provenance.file,
    line: lineOf(provenance.range),
    ...(provenance.department === undefined ? {} : { department: provenance.department }),
    ...(provenance.local ? { local: true } : {}),
  };
}
