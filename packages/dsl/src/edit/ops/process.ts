// Shared pieces of the process planners (spec §13): the process a key names, BPMN ids as text.

import type { EditFailure, ProcessKey } from "@c4visual/model";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { isIdentifier } from "../../names.js";
import type { DeclarationMatch } from "../declarations.js";
import { editFailure } from "../failure.js";
import { stringLiteral } from "../literals.js";
import { reservedWords } from "../rename.js";
import { declarationToEdit } from "./target.js";

/** The process declaration of `key` (the first, the one the merge keeps), or `not_found`. */
export function processToEdit(
  linked: Pick<LinkedWorkspace, "files">,
  key: ProcessKey,
): DeclarationMatch<ast.Process> | EditFailure {
  const match = declarationToEdit(linked, key);
  if (match === undefined || !ast.isProcess(match.node)) {
    return editFailure("not_found", { element: key });
  }
  return { file: match.file, node: match.node };
}

/** `true` if the process names a BPMN file (`bpmn "…"`), so its steps and lanes are BPMN ids. */
export function hasBpmn(process: ast.Process): boolean {
  return process.statements.some(ast.isBpmnStatement);
}

/**
 * A step or lane id as written after `step`/`lane` (spec §13): the id itself if it is a DSL
 * identifier and no keyword, else a string (`"sid-4F2A-91C3"`, `"manual"`).
 */
export function bpmnIdText(id: string): string {
  return isIdentifier(id) && !reservedWords().has(id) ? id : stringLiteral(id);
}
