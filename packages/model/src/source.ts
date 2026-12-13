import { compareStrings, type OrgKey } from "./keys";

/** Zero-based line and UTF-16 character offset, as in LSP and Langium. */
export interface SourcePosition {
  readonly line: number;
  readonly character: number;
}

/** Range from `start` (inclusive) to `end` (exclusive), as in LSP. */
export interface SourceRange {
  readonly start: SourcePosition;
  readonly end: SourcePosition;
}

/** A place in the workspace. */
export interface SourceLocation {
  /** POSIX path relative to the workspace root, the same path as in the `FileSet`. */
  readonly file: string;
  readonly range: SourceRange;
}

/**
 * Where an element (or step, lane, relationship, department contribution) was declared
 * ([spec §14](../../../docs/reference/language-specification.md#14-merge-semantics), step 3).
 */
export interface Provenance extends SourceLocation {
  /**
   * Range of the declared identifier, inside `range` (the whole declaration). Diagnostics about
   * the element point here; go to definition selects it (LSP `selectionRange`). The web's source
   * links ("Im Editor öffnen") select `range` instead, the whole declaration block.
   */
  readonly selectionRange: SourceRange;
  /**
   * The department whose folder (`departments/<id>/`) holds the file. Absent for catalog files.
   * A department's own declaration carries its own key.
   */
  readonly department?: OrgKey;
  /** Declared with `local` in a department file: shadow IT awaiting review (C4V-LOC-001). */
  readonly local: boolean;
}

/** The identifier of a declaration, as a `Diagnostic` source for findings about the element. */
export function selectionOf(provenance: Provenance): SourceLocation {
  return { file: provenance.file, range: provenance.selectionRange };
}

export function comparePositions(a: SourcePosition, b: SourcePosition): number {
  return a.line - b.line || a.character - b.character;
}

export function compareRanges(a: SourceRange, b: SourceRange): number {
  return comparePositions(a.start, b.start) || comparePositions(a.end, b.end);
}

/** By file, then range. */
export function compareSourceLocations(a: SourceLocation, b: SourceLocation): number {
  return compareStrings(a.file, b.file) || compareRanges(a.range, b.range);
}

/**
 * Whether `value`, found under the field `key`, is a provenance (`{ file, range, … }`): source
 * metadata that says where a declaration stands, not a property or field a model happens to name
 * `provenance` (`properties { provenance "digital" }`, #441). Who leaves provenance out (the
 * semantic diff, a fingerprint, a compacted answer) asks this, never the name alone.
 */
export function isProvenance(key: string, value: unknown): boolean {
  return (
    key === "provenance" &&
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    "file" in value &&
    "range" in value
  );
}
