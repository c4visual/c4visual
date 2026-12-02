// `addProcess` (ADR-0022, spec §13): a new process in a department, without writing DSL (KeyUser
// forms, the interview's "set process steps" draft tool).

import {
  type AddProcess,
  type EditFailure,
  type ElementKey,
  isSafeWorkspacePath,
  type NewProcessStep,
} from "@c4visual/model";
import { AstUtils } from "langium";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { isIdentifier } from "../../names.js";
import { statementPosition } from "../../reference-positions.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { stringLiteral } from "../literals.js";
import { insertStatement } from "../primitives.js";
import type { ReferenceType } from "../reference-text.js";
import { reservedWords } from "../rename.js";
import { blockSnippet, type Snippet, type SnippetLine, snippetLines } from "../snippet.js";
import { suggestId } from "../suggest-id.js";
import { createWorkspaceEdit } from "../text-edit.js";
import { separatedDeclarationPlace } from "./declaration-place.js";
import { departmentBlocks } from "./department.js";
import { bpmnIdText } from "./process.js";
import { checkedReference } from "./reference.js";
import { relativePath } from "./set-process-bpmn.js";

/**
 * Declares `process <id> "<name>" { … }` at its same-kind ID neighbour or named-declaration
 * kind fallback; blank lines separate it from neighbours on their own lines. The body is in the
 * order the example writes it:
 * - `bpmn "…"` for `operation.bpmn` (a workspace path, written relative to the `.c4v` file as
 *   `setProcessBpmn` does), then a blank line before the steps;
 * - one `step <id> "<name>"` per `operation.steps` entry in written order (the execution order
 *   without BPMN), brace-less without fields, else with `system`, `reads`, `writes` in that
 *   order (a key once per list, an empty list writes nothing). Explicit step ids are preserved;
 *   omitted ids are suggested avoiding all explicit ids and earlier suggestions. A BPMN file
 *   must use the same final ids, or C4V-PR-002 reports the steps.
 * Without a body: `process <id> "<name>" {}`.
 *
 * The id is `operation.id`, else `suggestId(name, taken, "process")`; taken are the ids of every
 * process in the workspace (process ids are global, spec §4). A taken `id` fails with `id_taken`;
 * a reserved or non-identifier one with `invalid_id` (`{ id, suggestion }`).
 *
 * Failures: the department's (`departmentBlocks`; `not_found` without a declaration block),
 * `not_found` (`{ file }`) for a `bpmn` that is no safe workspace path, `name_required`
 * (`{ process, step }` with the step's index) for a step with a blank name (C4V-PR-006),
 * `invalid_id`/`id_taken` (`{ process, step, id, suggestion }`) for invalid/duplicate explicit
 * step ids, and the references' (`not_found`, `wrong_kind` by spec §16, `shadowed_reference`;
 * `{ element }`).
 * Not idempotent: a second run adds a second process.
 */
export function planAddProcess(
  linked: Pick<LinkedWorkspace, "files">,
  operation: AddProcess,
): PlanResult {
  const department = departmentBlocks(linked, operation.department);
  if (isEditFailure(department)) return department;
  const { declaration } = department;
  if (declaration === undefined) {
    return editFailure("not_found", { element: operation.department });
  }
  const taken = takenProcessIds(linked);
  const id = operation.id ?? suggestId(operation.name, taken, "process");
  if (taken.has(id) || reservedWords().has(id) || !isIdentifier(id)) {
    return editFailure(!isIdentifier(id) || reservedWords().has(id) ? "invalid_id" : "id_taken", {
      id,
      suggestion: suggestId(id, taken, "process"),
    });
  }
  if (operation.bpmn !== undefined && !isSafeWorkspacePath(operation.bpmn)) {
    return editFailure("not_found", { file: operation.bpmn });
  }

  const { block, anchor, blankLineBefore, blankLineAfter } = separatedDeclarationPlace(
    department,
    declaration,
    "process",
    id,
  );
  const steps = stepSnippets(linked, block.node, `process:${id}`, operation.steps ?? []);
  if (isEditFailure(steps)) return steps;
  const body: Snippet[] = [];
  if (operation.bpmn !== undefined) {
    body.push(`bpmn ${stringLiteral(relativePath(block.file, operation.bpmn))}`);
    if (steps.length > 0) body.push("");
  }
  body.push(...steps);

  const header = `process ${id} ${stringLiteral(operation.name)}`;
  const snippet: Snippet = body.length === 0 ? `${header} {}` : blockSnippet(`${header} {`, body);
  const lines: readonly SnippetLine[] = [
    ...(blankLineBefore ? [{ depth: 0, text: "" }] : []),
    ...snippetLines(snippet),
    ...(blankLineAfter ? [{ depth: 0, text: "" }] : []),
  ];
  return createWorkspaceEdit({
    files: [{ file: block.file, edits: insertStatement(block.node, lines, anchor) }],
  });
}

/** The ids of every process in the workspace (process ids are global, spec §4). */
function takenProcessIds(linked: Pick<LinkedWorkspace, "files">): Set<string> {
  const taken = new Set<string>();
  for (const { ast: root } of linked.files) {
    for (const node of AstUtils.streamAst(root)) {
      if (ast.isProcess(node)) taken.add(node.name);
    }
  }
  return taken;
}

/** The step statements a new step may have, in written order, with their reference types. */
const STEP_FIELDS = [
  { field: "system", keyword: "system", statement: "SystemStatement", type: "ArchitectureElement" },
  { field: "reads", keyword: "reads", statement: "ReadsStatement", type: "DataElement" },
  { field: "writes", keyword: "writes", statement: "WritesStatement", type: "DataElement" },
] as const satisfies readonly {
  field: keyof NewProcessStep;
  keyword: string;
  statement: string;
  type: ReferenceType;
}[];

/** The new steps: supplied ids or collision-free suggestions, references written from `site`. */
function stepSnippets(
  linked: Pick<LinkedWorkspace, "files">,
  site: ast.Department,
  process: string,
  steps: readonly NewProcessStep[],
): Snippet[] | EditFailure {
  // Reserve later explicit ids too: an earlier suggestion must never steal a supplied BPMN id.
  const explicitIds = new Set(steps.flatMap((step) => (step.id === undefined ? [] : [step.id])));
  const ids = new Set<string>();
  const unavailable = (id: string) => explicitIds.has(id) || ids.has(id);
  const snippets: Snippet[] = [];
  for (const [index, step] of steps.entries()) {
    if (step.name.trim() === "") {
      return editFailure("name_required", { process, step: index });
    }
    const id = step.id ?? suggestId(step.name, unavailable, "step");
    if (!isIdentifier(id) || reservedWords().has(id) || ids.has(id)) {
      return editFailure(!isIdentifier(id) || reservedWords().has(id) ? "invalid_id" : "id_taken", {
        process,
        step: index,
        id,
        suggestion: suggestId(id, unavailable, "step"),
      });
    }
    ids.add(id);
    const body: string[] = [];
    for (const { field, keyword, statement, type } of STEP_FIELDS) {
      const value = step[field];
      const keys: readonly ElementKey[] =
        value === undefined ? [] : typeof value === "string" ? [value] : [...new Set(value)];
      if (keys.length === 0) continue;
      const position = statementPosition(statement, "step");
      const texts: string[] = [];
      for (const key of keys) {
        const text = checkedReference(linked, { node: site, type }, key, position);
        if (isEditFailure(text)) return text;
        texts.push(text);
      }
      body.push(`${keyword} ${texts.join(", ")}`);
    }
    const header = `step ${bpmnIdText(id)} ${stringLiteral(step.name)}`;
    snippets.push(body.length === 0 ? header : blockSnippet(`${header} {`, body));
  }
  return snippets;
}
