import { compareDiagnostics } from "@c4visual/model";
import { URI } from "langium";
import { createC4visualServices } from "./c4visual-module.js";
import type { Diagnostic } from "./diagnostic.js";
import type { SourceFile } from "./generated/ast.js";
import { linkingDiagnostics } from "./linking-checks.js";
import { compareStrings } from "./names.js";
import type { ParsedFile } from "./parse.js";
import { syntaxDiagnostics } from "./syntax-errors.js";

/** The `.c4v` files of a workspace after parsing and linking them in one shared index. */
export interface LinkedWorkspace {
  /**
   * One entry per `.c4v` file, sorted by path. The ASTs are linked: `reference.ref` is the target
   * declaration (in any file) or `undefined` if the reference does not resolve; `referenceKey`
   * gives the target's element key. Each file's `diagnostics` hold its SYN, REF, ID, FILE and
   * VAL findings, sorted.
   */
  readonly files: readonly ParsedFile[];
  /** The diagnostics of all files, sorted with `compareDiagnostics` of `@c4visual/model`. */
  readonly diagnostics: readonly Diagnostic[];
}

/** `.c4v` files: the only ones this package reads (spec §3). */
const SOURCE_EXTENSION = ".c4v";

/**
 * Parses and links the `.c4v` files of a workspace (spec §14 step 2), so references resolve across
 * files, and runs the linking checks: C4V-SYN-001/002/003/004, C4V-REF-001/002/003, C4V-ID-002/003,
 * C4V-FILE-001/002 and C4V-VAL-001. `files` maps workspace-relative POSIX paths to their content
 * (a `FileSet`); other files (`.bpmn`, `c4visual.json`) are skipped.
 *
 * Every call links in a fresh, private set of language services, so calls are independent and may
 * run concurrently; only the grammar parser and lexer are shared (`shared-parser.ts`). The
 * result depends only on the content of `files`, not on their order.
 */
export async function linkWorkspace(
  files: Iterable<readonly [file: string, text: string]>,
): Promise<LinkedWorkspace> {
  const { shared, C4visual } = createC4visualServices();
  const sources = [...new Map(files)]
    .filter(([file]) => file.endsWith(SOURCE_EXTENSION))
    .sort(([a], [b]) => compareStrings(a, b));

  const documents = sources.map(([file, text]) => {
    const uri = URI.from({ scheme: "c4visual", path: `/${file}` });
    const document = shared.workspace.LangiumDocumentFactory.fromString<SourceFile>(text, uri);
    shared.workspace.LangiumDocuments.addDocument(document);
    return { file, text, document };
  });
  await shared.workspace.DocumentBuilder.build(
    documents.map(({ document }) => document),
    { validation: false },
  );

  const scopes = C4visual.references.ScopeProvider;
  const linked: ParsedFile[] = documents.map(({ file, text, document }) => ({
    file,
    ast: document.parseResult.value,
    diagnostics: [
      ...syntaxDiagnostics(C4visual.parser, document.parseResult, file, text),
      ...linkingDiagnostics(document, file, scopes),
    ].sort(compareDiagnostics),
  }));
  return {
    files: linked,
    diagnostics: linked.flatMap((file) => file.diagnostics).sort(compareDiagnostics),
  };
}
