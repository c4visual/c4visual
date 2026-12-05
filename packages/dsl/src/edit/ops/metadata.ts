// Existing department/process fields only (ADR-0022); no new grammar or ownership moves.
import {
  type EditFailure,
  type ElementKey,
  type OrgKey,
  PROCESS_CATEGORIES,
  type ProcessKey,
  type RenameProcess,
  type SetDepartmentPartOf,
  type SetDepartmentSites,
  type SetProcessCapabilities,
  type SetProcessCategory,
} from "@c4visual/model";
import type { AstNode, Reference } from "langium";
import { isSyntaxError } from "../../diagnostic.js";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { referenceKey } from "../../names.js";
import { statementPosition } from "../../reference-positions.js";
import { sourceFileArea } from "../../source-files.js";
import { type DeclarationMatch, findDeclaration, statementsOf } from "../declarations.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { stringLiteral } from "../literals.js";
import {
  type InsertAnchor,
  type InsertOptions,
  insertStatement,
  removeNodes,
  replaceListItems,
  replaceValue,
  valueTexts,
} from "../primitives.js";
import { createWorkspaceEdit, type TextEdit } from "../text-edit.js";
import { departmentBlocks, isDepartmentFile } from "./department.js";
import { processToEdit } from "./process.js";
import { checkedReference } from "./reference.js";

type Workspace = Pick<LinkedWorkspace, "files">;
function syntaxSafe<T extends AstNode>(
  linked: Workspace,
  match: DeclarationMatch<T>,
): DeclarationMatch<T> | EditFailure {
  return linked.files
    .find(({ file }) => file === match.file)
    ?.diagnostics.some(({ code }) => isSyntaxError(code))
    ? editFailure("file_has_errors", { file: match.file })
    : match;
}
function departmentTarget(
  linked: Workspace,
  key: OrgKey,
): DeclarationMatch<ast.Department> | EditFailure {
  const department = departmentBlocks(linked, key);
  if (isEditFailure(department)) return department;
  if (department.declaration === undefined) return editFailure("not_found", { element: key });
  return syntaxSafe(linked, department.declaration);
}
export function processTarget(
  linked: Workspace,
  key: ProcessKey,
): DeclarationMatch<ast.Process> | EditFailure {
  const match = processToEdit(linked, key);
  if (isEditFailure(match)) return match;
  const department = match.node.$container;
  if (!ast.isDepartment(department) || !isDepartmentFile(match.file, department.name))
    return editFailure("not_department_owned", { element: key });
  return syntaxSafe(linked, match);
}
function edited(match: DeclarationMatch, edits: TextEdit[]): PlanResult {
  return createWorkspaceEdit({ files: [{ file: match.file, edits }] });
}
/**
 * One value statement: removed (`text` null), replaced in the first statement unless `same`, or
 * inserted at `anchor` (default `statementAnchor`) with `options`. Shared with
 * `set-element-field.ts`.
 */
export function scalar(
  node: AstNode,
  statements: readonly AstNode[],
  property: string,
  text: string | null,
  keyword: string,
  same: boolean,
  anchor?: InsertAnchor,
  options?: InsertOptions,
): TextEdit[] {
  if (text === null) return removeNodes(statements);
  const [first] = statements;
  if (first === undefined) return insertStatement(node, `${keyword} ${text}`, anchor, options);
  return same ? [] : replaceValue(first, property, text);
}
/** A statement with a list of references (`sites`, `capabilities`, `carries`, `consumers`). */
type ListStatement = AstNode & { readonly targets: readonly Reference[] };
/**
 * Replace the ordered list in its first statement, keeping surviving spellings/comments; a new
 * statement goes to `anchor` (default `statementAnchor`). Shared with `set-element-field.ts`.
 */
export function listEdits(
  node: AstNode,
  statements: readonly ListStatement[],
  keys: readonly ElementKey[],
  texts: readonly string[],
  keyword: string,
  anchor?: InsertAnchor,
): TextEdit[] {
  if (keys.length === 0) return removeNodes(statements);
  const current = statements.flatMap((statement) => statement.targets.map(referenceKey));
  if (current.length === keys.length && current.every((key, index) => key === keys[index]))
    return [];
  const [first, ...rest] = statements;
  if (first === undefined) return insertStatement(node, `${keyword} ${texts.join(", ")}`, anchor);
  const written = new Map<ElementKey, string>();
  for (const statement of statements) {
    const values = valueTexts(statement, "targets");
    statement.targets.forEach((reference, index) => {
      const key = referenceKey(reference);
      const text = values[index];
      if (key !== undefined && text !== undefined && !written.has(key)) written.set(key, text);
    });
  }
  const values = keys.map((key, index) => written.get(key) ?? (texts[index] as string));
  return [...replaceListItems(first, "targets", values), ...removeNodes(rest)];
}
export function planSetDepartmentPartOf(
  linked: Workspace,
  operation: SetDepartmentPartOf,
): PlanResult {
  const match = departmentTarget(linked, operation.department);
  if (isEditFailure(match)) return match;
  const statements = match.node.statements.filter(ast.isPartOfStatement);
  const text =
    operation.partOf === null
      ? null
      : checkedReference(
          linked,
          { node: match.node, type: "OrgElement" },
          operation.partOf,
          statementPosition("PartOfStatement"),
        );
  if (isEditFailure(text)) return text;
  return edited(
    match,
    scalar(
      match.node,
      statements,
      "target",
      text,
      "partOf",
      operation.partOf !== null &&
        statements[0] !== undefined &&
        referenceKey(statements[0].target) === operation.partOf,
    ),
  );
}
export function planSetDepartmentSites(
  linked: Workspace,
  operation: SetDepartmentSites,
): PlanResult {
  const match = departmentTarget(linked, operation.department);
  if (isEditFailure(match)) return match;
  const keys = [...new Set(operation.sites)];
  const texts: string[] = [];
  for (const key of keys) {
    const text = checkedReference(
      linked,
      { node: match.node, type: "OrgElement" },
      key,
      statementPosition("SitesStatement"),
    );
    if (isEditFailure(text)) return text;
    texts.push(text);
  }
  return edited(
    match,
    listEdits(match.node, match.node.statements.filter(ast.isSitesStatement), keys, texts, "sites"),
  );
}
/**
 * The process's display name (2026-11-17). The key stays, so steps, lanes, links and its diagram
 * follow; no edit for the same name.
 */
export function planRenameProcess(linked: Workspace, operation: RenameProcess): PlanResult {
  const match = processTarget(linked, operation.process);
  if (isEditFailure(match)) return match;
  return edited(
    match,
    operation.name === match.node.displayName
      ? []
      : replaceValue(match.node, "displayName", stringLiteral(operation.name)),
  );
}
export function planSetProcessCategory(
  linked: Workspace,
  operation: SetProcessCategory,
): PlanResult {
  const match = processTarget(linked, operation.process);
  if (isEditFailure(match)) return match;
  if (operation.category !== null && !PROCESS_CATEGORIES.includes(operation.category))
    return editFailure("wrong_kind", { category: operation.category });
  const statements = match.node.statements.filter(ast.isCategoryStatement);
  return edited(
    match,
    scalar(
      match.node,
      statements,
      "value",
      operation.category,
      "category",
      statements[0]?.value === operation.category,
    ),
  );
}
export function planSetProcessCapabilities(
  linked: Workspace,
  operation: SetProcessCapabilities,
): PlanResult {
  const match = processTarget(linked, operation.process);
  if (isEditFailure(match)) return match;
  const keys = [...new Set(operation.capabilities)];
  const texts: string[] = [];
  for (const key of keys) {
    const capability = findDeclaration(linked, key);
    if (capability === undefined || sourceFileArea(capability.file).area !== "catalog")
      return editFailure("not_found", { element: key });
    const text = checkedReference(
      linked,
      { node: match.node, type: "Capability" },
      key,
      statementPosition("CapabilitiesStatement"),
    );
    if (isEditFailure(text)) return text;
    texts.push(text);
  }
  return edited(
    match,
    listEdits(
      match.node,
      match.node.statements.filter(ast.isCapabilitiesStatement),
      keys,
      texts,
      "capabilities",
    ),
  );
}

/**
 * `aliases "…", …` (a measure, a report, a field): the list replaces the strings of every `aliases` statement, in its first one;
 * the empty list removes them.
 */
export function aliasesEdits(
  node: AstNode,
  values: readonly string[],
  anchor: InsertAnchor,
): TextEdit[] {
  const statements = statementsOf(node, ast.isAliasesStatement);
  if (values.length === 0) return removeNodes(statements);
  const current = statements.flatMap((statement) => statement.values);
  if (current.length === values.length && current.every((value, at) => value === values[at])) {
    return [];
  }
  const texts = values.map(stringLiteral);
  const [first, ...rest] = statements;
  if (first === undefined) return insertStatement(node, `aliases ${texts.join(", ")}`, anchor);
  return [...replaceListItems(first, "values", texts), ...removeNodes(rest)];
}

/**
 * One statement per value (`caveat "…"`, `question "…"`; shared with `setElementField` on a field): the existing statements take the new
 * values in order (an unchanged one keeps its text), the surplus ones go, and the missing ones
 * follow the last one (else go to `anchor`). `multilineBlock` (a field's caveats) opens a
 * one-line block for several new statements.
 */
export function repeatedEdits(
  node: AstNode,
  statements: readonly (ast.CaveatStatement | ast.QuestionStatement)[],
  keyword: "caveat" | "question",
  values: readonly string[],
  anchor: InsertAnchor,
  options: InsertOptions = {},
): TextEdit[] {
  const edits: TextEdit[] = [];
  statements.forEach((statement, index) => {
    const value = values[index];
    if (value !== undefined && statement.value !== value) {
      edits.push(...replaceValue(statement, "value", stringLiteral(value)));
    }
  });
  edits.push(...removeNodes(statements.slice(values.length)));
  const added = values.slice(statements.length);
  if (added.length > 0) {
    const last = statements.at(-1);
    const lines = added.map((value) => ({ depth: 0, text: `${keyword} ${stringLiteral(value)}` }));
    edits.push(
      ...insertStatement(
        node,
        lines.length === 1 ? (lines[0]?.text ?? "") : lines,
        last === undefined ? anchor : { after: last },
        { ...options, multilineBlock: options.multilineBlock === true && lines.length > 1 },
      ),
    );
  }
  return edits;
}
