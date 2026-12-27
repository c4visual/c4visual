// Shared pieces of the process planners (spec §13): the process a key names, BPMN ids as text.

import type { EditFailure, ProcessKey } from "@c4visual/model";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { isIdentifier } from "../../names.js";
import type { DeclarationMatch } from "../declarations.js";
import { editFailure } from "../failure.js";
import { stringLiteral } from "../literals.js";
import { reservedWords } from "../rename.js";
import type { PlanHints } from "./index.js";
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
 * Whether the process has the step (ADR-0049 §2): a `step` declares it, or the drawing holds it as a task
 * (`hints.drawnTasks`). `undefined` when nobody knows, since the drawing it names is missing or cannot be read.
 */
export function hasStep(process: ast.Process, step: string, hints: PlanHints): boolean | undefined {
  return process.steps.some(({ name }) => name === step) || isDrawn(process, step, hints);
}

/** Whether the drawing holds the task; `false` without a drawing, `undefined` when it cannot be read. */
export function isDrawn(process: ast.Process, step: string, hints: PlanHints): boolean | undefined {
  if (!hasBpmn(process)) return false;
  return hints.drawnTasks?.[`process:${process.name}`]?.includes(step);
}

/**
 * A step or lane id as written after `step`/`lane` (spec §13): the id itself if it is a DSL
 * identifier and no keyword, else a string (`"sid-4F2A-91C3"`, `"manual"`).
 */
export function bpmnIdText(id: string): string {
  return isIdentifier(id) && !reservedWords().has(id) ? id : stringLiteral(id);
}
