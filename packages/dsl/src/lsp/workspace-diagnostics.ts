import { compareDiagnostics, type Diagnostic, type Severity } from "@c4visual/model";
import type { LangiumSharedServices } from "langium/lsp";
import { compareStrings } from "../names.js";
import { workspaceDocumentUri } from "../workspace-session.js";

/** The language server connection of the shared services. */
type Connection = NonNullable<LangiumSharedServices["lsp"]["Connection"]>;

/** A `Diagnostic` of the language server protocol. */
export type LspDiagnostic = Parameters<Connection["sendDiagnostics"]>[0]["diagnostics"][number];

/** Renders the message of a finding, e.g. with `packages/i18n` in the viewer's language. */
export type DiagnosticMessage = (diagnostic: Diagnostic) => string;

/** Findings per workspace-relative file path, e.g. from `diagnosticsByFile(result.diagnostics)`. */
export type DiagnosticsByFile = Iterable<
  readonly [file: string, diagnostics: readonly Diagnostic[]]
>;

/** `DiagnosticSeverity` of the language server protocol (stable protocol constants). */
const LSP_SEVERITY: Readonly<Record<Severity, LspDiagnostic["severity"]>> = {
  error: 1,
  warning: 2,
  info: 3,
};

/** The `source` of every published finding. */
export const DIAGNOSTIC_SOURCE = "c4visual";

/**
 * Groups findings by their source file, sorted by path, each file's findings sorted with
 * `compareDiagnostics`. Findings without a source (workspace-level, e.g. C4V-ORG-002 without a
 * company) have no place in a file and are left out.
 */
export function diagnosticsByFile(
  diagnostics: Iterable<Diagnostic>,
): ReadonlyMap<string, readonly Diagnostic[]> {
  const byFile = new Map<string, Diagnostic[]>();
  for (const diagnostic of diagnostics) {
    const file = diagnostic.source?.file;
    if (file === undefined) continue;
    const list = byFile.get(file);
    if (list === undefined) byFile.set(file, [diagnostic]);
    else list.push(diagnostic);
  }
  return new Map(
    [...byFile.keys()]
      .sort(compareStrings)
      .map((file) => [file, (byFile.get(file) ?? []).sort(compareDiagnostics)] as const),
  );
}

/**
 * A finding as an LSP diagnostic: the source range (zero-based, as the model's), severity, the
 * `C4V-…` code, `source` `c4visual`, the rendered message and `data` `{ params, target? }`, so a
 * client can render or filter it itself. A finding without a source gets the file's first
 * position.
 */
export function toLspDiagnostic(diagnostic: Diagnostic, message: DiagnosticMessage): LspDiagnostic {
  const start = { line: 0, character: 0 };
  return {
    range: diagnostic.source?.range ?? { start, end: start },
    severity: LSP_SEVERITY[diagnostic.severity],
    code: diagnostic.code,
    source: DIAGNOSTIC_SOURCE,
    message: message(diagnostic),
    data:
      diagnostic.target === undefined
        ? { params: diagnostic.params }
        : { params: diagnostic.params, target: diagnostic.target },
  };
}

/** A host's error about a whole file, at its first position (`createDiagnosticsPublisher`). */
function hostErrorDiagnostic(message: string): LspDiagnostic {
  const start = { line: 0, character: 0 };
  return {
    range: { start, end: start },
    severity: LSP_SEVERITY.error,
    source: DIAGNOSTIC_SOURCE,
    message,
  };
}

/** What `createDiagnosticsPublisher` returns: every finding of the workspace, sent per file. */
export type PublishWorkspaceDiagnostics = (
  byFile: DiagnosticsByFile,
  hostErrors?: ReadonlyMap<string, string>,
) => void;

/**
 * Publishes the engine's findings over `connection` (`textDocument/publishDiagnostics`) to the
 * workspace URIs `c4visual:/<path>`: one notification per file whose findings differ from the last
 * ones sent, in path order. `byFile` holds every finding of the workspace; a file published before
 * and missing now gets an empty list, so fixed and deleted files lose their markers. `hostErrors`
 * are the host's own errors about a file, not findings of the engine and so without a `C4V-…` code
 * (the VS Code extension: a file that is not UTF-8): file → message in the viewer's language, shown
 * at the file's first position before its findings.
 */
export function createDiagnosticsPublisher(
  connection: () => Connection | undefined,
  message: DiagnosticMessage,
): PublishWorkspaceDiagnostics {
  /** The diagnostics last sent per file, serialized; files without findings are not kept. */
  let sent = new Map<string, string>();
  return (byFile, hostErrors = new Map()) => {
    const target = connection();
    if (target === undefined) throw new Error("the language services have no connection");
    const current = new Map<string, Diagnostic[]>();
    for (const [file, diagnostics] of byFile) {
      current.set(file, [...(current.get(file) ?? []), ...diagnostics]);
    }
    const next = new Map<string, string>();
    const files = new Set([...sent.keys(), ...current.keys(), ...hostErrors.keys()]);
    for (const file of [...files].sort(compareStrings)) {
      const hostError = hostErrors.get(file);
      const diagnostics = [
        ...(hostError === undefined ? [] : [hostErrorDiagnostic(hostError)]),
        ...(current.get(file) ?? [])
          .sort(compareDiagnostics)
          .map((diagnostic) => toLspDiagnostic(diagnostic, message)),
      ];
      const serialized = JSON.stringify(diagnostics);
      if (diagnostics.length > 0) next.set(file, serialized);
      if ((sent.get(file) ?? "[]") === serialized) continue;
      void target.sendDiagnostics({ uri: workspaceDocumentUri(file).toString(), diagnostics });
    }
    sent = next;
  };
}
