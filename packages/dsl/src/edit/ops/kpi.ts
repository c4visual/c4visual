// What the KPI and report planners share (spec §12, spec 1.1, ADR-0040): the measure or report a
// key names in its department's folder (ADR-0040: never the catalog), the order the example writes
// their statements in, and the values a declaration holds now, which the add planners compare
// to stay idempotent.

import {
  type EditFailure,
  type ElementKey,
  MEASURE_DIRECTIONS,
  type MeasureKey,
  type ReportKey,
} from "@c4visual/model";
import { type AstNode, AstUtils } from "langium";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { referenceKey } from "../../names.js";
import { childrenOf, type DeclarationMatch, statementsOf } from "../declarations.js";
import { editFailure } from "../failure.js";
import type { InsertAnchor } from "../primitives.js";
import { isDepartmentFile } from "./department.js";
import { declarationToEdit } from "./target.js";

type Workspace = Pick<LinkedWorkspace, "files">;

/** A guard of one statement type. */
export type Guard = (node: unknown) => boolean;

/**
 * The order the example writes a measure's statements in (spec §12): where a new statement goes,
 * after the last child of an earlier rank.
 */
export const MEASURE_ORDER: readonly Guard[] = [
  ast.isDescriptionStatement,
  ast.isAliasesStatement,
  ast.isUnitStatement,
  ast.isDirectionStatement,
  ast.isTargetStatement,
  ast.isCaveatStatement,
  ast.isQuestionStatement,
  // The data links (spec 1.1), after the business statements as in the example.
  ast.isFromStatement,
  ast.isAggregationStatement,
  ast.isTimeStatement,
  ast.isOverTimeStatement,
  ast.isByStatement,
  ast.isWhereStatement,
  ast.isFormulaStatement,
  ast.isTagsStatement,
  ast.isUrlStatement,
  ast.isPropertiesStatement,
];

/** The order the example writes a report's statements in (spec §12). */
export const REPORT_ORDER: readonly Guard[] = [
  ast.isDescriptionStatement,
  ast.isAliasesStatement,
  ast.isSystemStatement,
  ast.isMeasuresStatement,
  ast.isRecipientsStatement,
  ast.isTriggerStatement,
  ast.isTagsStatement,
  ast.isUrlStatement,
  ast.isPropertiesStatement,
];

/**
 * Where a new statement of `guard` goes in `node`: after the last child of an earlier rank in
 * `order`, else as the block's first child (a brace-less declaration is expanded).
 */
export function anchorIn(node: AstNode, order: readonly Guard[], guard: Guard): InsertAnchor {
  const rank = order.indexOf(guard);
  const earlier = childrenOf(node).filter((child) => {
    const index = order.findIndex((candidate) => candidate(child));
    return index >= 0 && index < rank;
  });
  const last = earlier.at(-1);
  return last === undefined ? "start" : { after: last };
}

/**
 * The declaration of a measure or report key (the first, the one the merge keeps), if it sits in
 * its department's block in that department's folder. `not_found` for an undeclared key or one
 * of another kind, `not_department_owned` for a department block outside its folder (a catalog
 * file, another department's folder: C4V-FILE-001, -002). Planners never write the catalog.
 */
export function departmentDeclaration<T extends ast.Measure | ast.Report>(
  linked: Workspace,
  key: MeasureKey | ReportKey,
  guard: (node: unknown) => node is T,
): DeclarationMatch<T> | EditFailure {
  const match = declarationToEdit(linked, key);
  if (match === undefined || !guard(match.node)) return editFailure("not_found", { element: key });
  const department = match.node.$container;
  if (!ast.isDepartment(department) || !isDepartmentFile(match.file, department.name)) {
    return editFailure("not_department_owned", { element: key });
  }
  return { file: match.file, node: match.node };
}

/** The declarations whose ids are global (spec §4): measures, reports and processes. */
export type GlobalIdKind = "measure" | "report" | "process";

const globalIdIndexes = new WeakMap<AstNode, Readonly<Record<GlobalIdKind, readonly string[]>>>();

/**
 * The ids of every measure, report or process in the workspace (their ids are global). Each
 * syntax tree is read once and cached (a linked tree never changes), so a batch of operations
 * reads each file once per version, as `takenTopLevelIds` does.
 */
export function takenIds(linked: Workspace, kind: GlobalIdKind): Set<string> {
  const taken = new Set<string>();
  for (const { ast: root } of linked.files) {
    for (const id of globalIdsOf(root)[kind]) taken.add(id);
  }
  return taken;
}

/** The measure, report and process ids of one syntax tree, in tree order. */
function globalIdsOf(root: AstNode): Readonly<Record<GlobalIdKind, readonly string[]>> {
  const cached = globalIdIndexes.get(root);
  if (cached !== undefined) return cached;
  const ids: Record<GlobalIdKind, string[]> = { measure: [], report: [], process: [] };
  for (const node of AstUtils.streamAst(root)) {
    if (ast.isMeasure(node)) ids.measure.push(node.name);
    else if (ast.isReport(node)) ids.report.push(node.name);
    else if (ast.isProcess(node)) ids.process.push(node.name);
  }
  globalIdIndexes.set(root, ids);
  return ids;
}

/** `true` for a `direction` value of the closed set (spec §12). */
export function isMeasureDirection(value: string): boolean {
  return (MEASURE_DIRECTIONS as readonly string[]).includes(value);
}

/** The first value of the statements of `guard`, the one the builder reads. */
export function firstValue(node: AstNode, guard: Guard): string | undefined {
  const [first] = childrenOf(node).filter(guard) as { readonly value?: unknown }[];
  return typeof first?.value === "string" ? first.value : undefined;
}

/** The strings of every `aliases` statement, in source order. */
export function aliasesOf(node: AstNode): string[] {
  return statementsOf(node, ast.isAliasesStatement).flatMap((statement) => statement.values);
}

/** The value of each statement of `guard` (`caveat`, `question`), in source order. */
export function repeatedValues(
  node: AstNode,
  guard: (node: unknown) => node is ast.CaveatStatement | ast.QuestionStatement,
): string[] {
  return statementsOf(node, guard).map((statement) => statement.value);
}

/** The target keys of every statement of `guard` (`measures`, `recipients`), in source order. */
export function targetKeys(
  node: AstNode,
  guard: (node: unknown) => node is ast.MeasuresStatement | ast.RecipientsStatement,
): (ElementKey | undefined)[] {
  return statementsOf(node, guard).flatMap((statement) => statement.targets.map(referenceKey));
}

/** `true` if two lists hold the same items in the same order. */
export function sameList<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}
