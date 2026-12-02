import type { C4visualServices } from "./c4visual-module.js";
import type { Diagnostic } from "./diagnostic.js";
import type { SourceFile } from "./generated/ast.js";
import { syntaxDiagnostics } from "./syntax-errors.js";

export interface ParsedFile {
  /** Workspace-relative path, e.g. `catalog/systems.c4v`. */
  readonly file: string;
  /**
   * The syntax tree. With syntax errors it is partial (error recovery). From `parseSource`,
   * references are unlinked; from `linkWorkspace`, they are linked.
   */
  readonly ast: SourceFile;
  /**
   * From `parseSource`: the syntax errors (`isSyntaxError`), sorted by position.
   * From `linkWorkspace`: also the linking checks (REF, ID, FILE, VAL and
   * C4V-SYN-002), sorted with `compareDiagnostics`.
   */
  readonly diagnostics: readonly Diagnostic[];
}

/** Lexes and parses one `.c4v` file. No linking: references keep only their text. */
export function parseSource(services: C4visualServices, file: string, text: string): ParsedFile {
  const parseResult = services.parser.LangiumParser.parse<SourceFile>(text);
  return {
    file,
    ast: parseResult.value,
    diagnostics: syntaxDiagnostics(services.parser, parseResult, file, text),
  };
}
