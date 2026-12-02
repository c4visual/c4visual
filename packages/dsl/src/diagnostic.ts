import type {
  Diagnostic as ModelDiagnostic,
  Severity,
  SourceLocation,
  SourcePosition,
  SourceRange,
} from "@c4visual/model";

export type { SourcePosition, SourceRange };

/** Diagnostic code for syntax errors (parser, and unclosed strings and comments), spec §15. */
export const SYNTAX_ERROR = "C4V-SYN-001";

/** Diagnostic code for characters no token of the language starts with (`ü`, `§`, `;`), spec §15. */
export const UNKNOWN_CHARACTER = "C4V-SYN-003";

/**
 * Diagnostic code for a keyword of the language written where an ID is expected
 * (`masterData vendor "…"`), spec §15: the parser error C4V-SYN-001 would report there, with a
 * text of its own.
 */
export const RESERVED_WORD_AS_ID = "C4V-SYN-004";

/**
 * Diagnostic code for a block nested deeper than `MAX_BLOCK_DEPTH` (`lexer.ts`), spec §15: the
 * file is read up to that block.
 */
export const NESTED_TOO_DEEP = "C4V-SYN-005";

/**
 * Diagnostic code for a file the parser cannot read in this runtime (a string literal of several
 * million characters), spec §15: the file counts as empty.
 */
export const UNREADABLE_FILE = "C4V-SYN-006";

/**
 * Diagnostic code for a `formula` parenthesis nested deeper than `MAX_PARENTHESIS_DEPTH`
 * (`lexer.ts`), spec §15: the file is read up to that parenthesis.
 */
export const PARENTHESES_TOO_DEEP = "C4V-SYN-007";

/**
 * True for the codes that make a file's syntax tree partial: C4V-SYN-001, C4V-SYN-003,
 * C4V-SYN-004, C4V-SYN-005, C4V-SYN-006 and C4V-SYN-007. Planners and the rename never edit such a file
 * (`file_has_errors`).
 */
export function isSyntaxError(code: string): boolean {
  return (
    code === SYNTAX_ERROR ||
    code === UNKNOWN_CHARACTER ||
    code === RESERVED_WORD_AS_ID ||
    code === NESTED_TOO_DEEP ||
    code === UNREADABLE_FILE ||
    code === PARENTHESES_TOO_DEEP
  );
}

export type DiagnosticSeverity = Severity;

/**
 * A diagnostic of this package: the `Diagnostic` of `@c4visual/model` (code, severity, params,
 * optional `target` key), always with a `source` in a `.c4v` file. Positions are zero-based, as
 * in the Language Server Protocol. The message text comes from `packages/i18n`.
 */
export interface Diagnostic extends ModelDiagnostic {
  readonly source: SourceLocation;
}
