// The language server's workspace documents as the edit API reads them: rename and the code
// actions plan on the linked trees of the shared services' documents (`c4visual:/<path>`).

import { DocumentState } from "langium";
import type { LinkedWorkspace } from "../link.js";
import { compareStrings } from "../names.js";
import type { ParsedFile } from "../parse.js";
import { syntaxDiagnostics } from "../syntax-errors.js";
import { workspaceFilePath } from "../workspace-session.js";
import type { C4visualLspServices } from "./lsp-module.js";

/**
 * Every linked workspace document (`c4visual:/<path>`, at least `Linked`) as a `ParsedFile`, its
 * syntax errors (`isSyntaxError`) from `syntaxDiagnostics`, sorted by path: what
 * `renameDeclaration` and `planOperation` read. Other documents are left out.
 */
export function linkedDocuments(services: C4visualLspServices): Pick<LinkedWorkspace, "files"> {
  const files: ParsedFile[] = [];
  for (const document of services.shared.workspace.LangiumDocuments.all) {
    const file = workspaceFilePath(document.uri);
    if (file === undefined || document.state < DocumentState.Linked) continue;
    const { parseResult } = document;
    const text = document.textDocument.getText();
    const diagnostics = syntaxDiagnostics(services.parser, parseResult, file, text);
    files.push({ file, ast: parseResult.value as ParsedFile["ast"], diagnostics });
  }
  return { files: files.sort((a, b) => compareStrings(a.file, b.file)) };
}
