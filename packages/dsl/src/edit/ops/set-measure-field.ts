// `setMeasureField` and `setReportField` (ADR-0022 update 2026-11-28, spec §12): one field of a
// department's existing KPI or report, from a closed list (`MEASURE_FIELDS`, `REPORT_FIELDS`).
// Each replaces the one statement the builder reads, or inserts one in the example's order, or
// (`null`, an empty list) removes the field's statements; the id is never touched (invariant 3).

import {
  type DataPath,
  type EditFailure,
  type ElementKey,
  formulaOperands,
  formulaText,
  isMeasureFormula,
  MEASURE_AGGREGATIONS,
  MEASURE_DATA_LINK_FIELDS,
  MEASURE_FIELDS,
  type MeasureField,
  type MeasureFilter,
  type MeasureFormula,
  type MeasureKey,
  OVER_TIME_AGGREGATIONS,
  REPORT_FIELDS,
  type ReportField,
  type SetMeasureField,
  type SetReportField,
} from "@c4visual/model";
import type { AstNode } from "langium";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { formulaOf } from "../../model-builder.js";
import { referenceKey } from "../../names.js";
import { REPORT_SYSTEM, statementPosition } from "../../reference-positions.js";
import { childrenOf, statementsOf } from "../declarations.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { stringLiteral } from "../literals.js";
import { type InsertAnchor, insertStatement, removeNodes, replaceNodes } from "../primitives.js";
import type { ReferenceType } from "../reference-text.js";
import { createWorkspaceEdit, type TextEdit } from "../text-edit.js";
import { pathReferenceText, samePath, writtenPath } from "./field-path.js";
import {
  anchorIn,
  departmentDeclaration,
  type Guard,
  isMeasureDirection,
  MEASURE_ORDER,
  REPORT_ORDER,
} from "./kpi.js";
import { aliasesEdits, listEdits, repeatedEdits, scalar } from "./metadata.js";
import { checkedReference } from "./reference.js";
import { descriptionEdits } from "./set-description.js";
import { triggerEdits } from "./set-element-field.js";

type Workspace = Pick<LinkedWorkspace, "files">;

/**
 * Sets the one field of `operation` on the measure `measure` (`MEASURE_FIELDS`):
 *
 * - **Replace or insert:** `description`, `unit`, `direction` and `target` replace the value of
 *   the field's first statement (the one the builder reads; a repeated one is C4V-SYN-002 and
 *   stays), or a new statement goes after the last statement of an earlier rank in the example's
 *   order (`description`, `aliases`, `unit`, `direction`, `target`, `caveat`, `question`), else
 *   first in the block (a brace-less measure is expanded). No edit for the same value.
 *   `description` is `setDescription`'s edit (a text block for line breaks).
 * - **Lists:** `aliases` replaces the strings of every `aliases` statement in the first one;
 *   `caveats` and `questions` are one `caveat` or `question` statement per item: the existing
 *   statements get the new values in order, the surplus ones go, new ones follow the last one.
 * - **Clear:** `null` on a scalar field and the empty list on a list field remove every
 *   statement of the field.
 * - **Data links**, after `question` in the example's order (`from`,
 *   `aggregation`, `time`, `overTime`, `by`, `where`, `formula`): `from` a field or a
 *   transactionData or masterData (`checkedReference`, spec §16), `aggregation` and `overTime` a
 *   value of their closed set, `time` a field path (`pathReferenceText`: the start with
 *   `referenceText`, each hop by the field's id, resolved as the linker does), `formula` written
 *   operand by operand with `referenceText` (`formulaText`). The same keys, however they are
 *   written now (a line's header form `rechnungsposition.rechnung -> datum` included), are no
 *   edit. `by` and `where` are one line per item: a line whose path (and operator and values)
 *   the list holds stays as written, the others are removed, and the new ones follow the last
 *   kept line, else go to the field's place in the order. A formula on a measure with `from` is
 *   C4V-KPI-014, which the server's "no new errors" gate refuses (ADR-0021).
 *
 * Refusals: `not_found` (`{ element }`) for an undeclared measure, `not_department_owned`
 * (`{ element }`) for one outside its department's folder (a planner never writes the catalog),
 * `wrong_kind` (`{ element, fields }`) for none or several fields and for a malformed formula
 * (`isMeasureFormula`), and (`{ direction }`, `{ aggregation }`, `{ overTime }`) for a value
 * outside its set; a data link's references refuse as `checkedReference` and `pathReferenceText` do
 * (`not_found`, `wrong_kind`, `shadowed_reference`; `{ element }`). Idempotent.
 */
export function planSetMeasureField(linked: Workspace, operation: SetMeasureField): PlanResult {
  const present = MEASURE_FIELDS.filter((field) => operation[field] !== undefined);
  const match = departmentDeclaration(linked, operation.measure, ast.isMeasure);
  if (isEditFailure(match)) return match;
  const [field] = present;
  if (field === undefined || present.length > 1) {
    return editFailure("wrong_kind", { element: operation.measure, fields: present });
  }
  const edits = isDataLink(field)
    ? dataLinkEdits(linked, match.node, operation, field)
    : measureEdits(match.node, operation, field);
  if (isEditFailure(edits)) return edits;
  return createWorkspaceEdit({ files: [{ file: match.file, edits }] });
}

/**
 * Sets the one field of `operation` on the report `report` (`REPORT_FIELDS`), with
 * `setMeasureField`'s rules in the example's order (`description`, `aliases`, `system`,
 * `measures`, `recipients`, `trigger`). `system` is a system (also a `local` one of the
 * department, C4V-KPI-010), `measures` measures, `recipients` departments, roles and actors,
 * written from the report with `referenceText`; a list replaces the list in its first statement,
 * keeping the spellings and comments of kept items (as `setDepartmentSites`). `schedule` writes
 * `trigger schedule "…"` into the first `trigger` (an `ondemand`, `event` or `manual` one
 * included); `null` removes every `trigger`. Refusals as `setMeasureField`, and the references'
 * (`not_found`, `wrong_kind` by spec §16, `shadowed_reference`; `{ element }`). Idempotent.
 */
export function planSetReportField(linked: Workspace, operation: SetReportField): PlanResult {
  const present = REPORT_FIELDS.filter((field) => operation[field] !== undefined);
  const match = departmentDeclaration(linked, operation.report, ast.isReport);
  if (isEditFailure(match)) return match;
  const [field] = present;
  if (field === undefined || present.length > 1) {
    return editFailure("wrong_kind", { element: operation.report, fields: present });
  }
  const edits = reportEdits(linked, match.node, operation, field);
  if (isEditFailure(edits)) return edits;
  return createWorkspaceEdit({ files: [{ file: match.file, edits }] });
}

/** The data links of a measure among `MEASURE_FIELDS`. */
type DataLinkField = (typeof MEASURE_DATA_LINK_FIELDS)[number];

function isDataLink(field: MeasureField): field is DataLinkField {
  return (MEASURE_DATA_LINK_FIELDS as readonly string[]).includes(field);
}

/** The edits that set the business statement `field` on the measure `node`. */
function measureEdits(
  node: ast.Measure,
  operation: SetMeasureField,
  field: Exclude<MeasureField, DataLinkField>,
): TextEdit[] | ReturnType<typeof editFailure> {
  const anchor = (guard: Guard) => anchorIn(node, MEASURE_ORDER, guard);
  switch (field) {
    case "description":
      return descriptionEdits(
        node,
        statementsOf(node, ast.isDescriptionStatement),
        operation.description ?? null,
      );
    case "unit":
    case "target": {
      const guard: GuardOf<ast.UnitStatement | ast.TargetStatement> =
        field === "unit" ? ast.isUnitStatement : ast.isTargetStatement;
      const value = operation[field] ?? null;
      const statements = statementsOf(node, guard);
      // A `unit` written as a field path (spec 1.1) gets the literal in the path's place.
      const [written] = statements;
      const property =
        written !== undefined && "path" in written && written.path ? "path" : "value";
      return scalar(
        node,
        statements,
        property,
        value === null ? null : stringLiteral(value),
        field,
        statements[0]?.value === value,
        anchor(guard),
      );
    }
    case "direction": {
      const value = operation.direction ?? null;
      if (value !== null && !isMeasureDirection(value)) {
        return editFailure("wrong_kind", { direction: value });
      }
      const statements = statementsOf(node, ast.isDirectionStatement);
      return scalar(
        node,
        statements,
        "value",
        value,
        "direction",
        statements[0]?.value === value,
        anchor(ast.isDirectionStatement),
      );
    }
    case "aliases":
      return aliasesEdits(node, unique(operation.aliases), anchor(ast.isAliasesStatement));
    case "caveats":
      return repeatedEdits(
        node,
        statementsOf(node, ast.isCaveatStatement),
        "caveat",
        unique(operation.caveats),
        anchor(ast.isCaveatStatement),
      );
    case "questions":
      return repeatedEdits(
        node,
        statementsOf(node, ast.isQuestionStatement),
        "question",
        unique(operation.questions),
        anchor(ast.isQuestionStatement),
      );
  }
}

/** The edits that set the data link `field` on the measure `node`. */
function dataLinkEdits(
  linked: Workspace,
  node: ast.Measure,
  operation: SetMeasureField,
  field: DataLinkField,
): TextEdit[] | EditFailure {
  const anchor = (guard: Guard) => anchorIn(node, MEASURE_ORDER, guard);
  switch (field) {
    case "from": {
      const statements = statementsOf(node, ast.isFromStatement);
      const key = operation.from ?? null;
      if (key === null) return removeNodes(statements);
      const text = checkedReference(
        linked,
        { node, type: "MeasureSource" },
        key,
        statementPosition("FromStatement"),
      );
      if (isEditFailure(text)) return text;
      const current = statements[0]?.target;
      return scalar(
        node,
        statements,
        "target",
        text,
        "from",
        current !== undefined && referenceKey(current) === key,
        anchor(ast.isFromStatement),
      );
    }
    case "aggregation":
    case "overTime": {
      const value = operation[field] ?? null;
      const allowed: readonly string[] =
        field === "aggregation" ? MEASURE_AGGREGATIONS : OVER_TIME_AGGREGATIONS;
      if (value !== null && !allowed.includes(value)) {
        return editFailure("wrong_kind", { [field]: value });
      }
      const guard: GuardOf<ast.AggregationStatement | ast.OverTimeStatement> =
        field === "aggregation" ? ast.isAggregationStatement : ast.isOverTimeStatement;
      const statements = statementsOf(node, guard);
      return scalar(
        node,
        statements,
        "value",
        value,
        field,
        statements[0]?.value === value,
        anchor(guard),
      );
    }
    case "time": {
      const statements = statementsOf(node, ast.isTimeStatement);
      const path = operation.time ?? null;
      if (path === null) return removeNodes(statements);
      const text = pathReferenceText(linked, node, path);
      if (isEditFailure(text)) return text;
      return scalar(
        node,
        statements,
        "path",
        text,
        "time",
        samePath(writtenPath(statements[0]?.path), path),
        anchor(ast.isTimeStatement),
      );
    }
    case "by":
      return lineEdits(
        node,
        statementsOf(node, ast.isByStatement),
        uniqueBy(operation.by, pathIdentity),
        (statement) => {
          const path = writtenPath(statement.path);
          return path === undefined ? undefined : pathIdentity(path);
        },
        pathIdentity,
        (path) => {
          const text = pathReferenceText(linked, node, path);
          return isEditFailure(text) ? text : `by ${text}`;
        },
        anchor(ast.isByStatement),
      );
    case "where":
      return lineEdits(
        node,
        statementsOf(node, ast.isWhereStatement),
        uniqueBy(operation.where, filterIdentity),
        (statement) => {
          const path = writtenPath(statement.path);
          if (path === undefined) return undefined;
          const operator = statement.negated ? "notIn" : "in";
          return filterIdentity({ path, operator, values: statement.values });
        },
        filterIdentity,
        (filter) => {
          const text = pathReferenceText(linked, node, filter.path);
          if (isEditFailure(text)) return text;
          const operator = filter.operator === "notIn" ? "not in" : "in";
          return `where ${text} ${operator} ${filter.values.map(stringLiteral).join(", ")}`;
        },
        anchor(ast.isWhereStatement),
      );
    case "formula": {
      const statements = statementsOf(node, ast.isFormulaStatement);
      const formula = operation.formula ?? null;
      if (formula === null) return removeNodes(statements);
      if (!isMeasureFormula(formula, Number.POSITIVE_INFINITY)) {
        return editFailure("wrong_kind", { element: operation.measure, fields: ["formula"] });
      }
      // Operand by operand, as `referenceText` writes each measure there (ADR-0022).
      const texts = new Map<MeasureKey, string>();
      for (const key of formulaOperands(formula)) {
        const text = checkedReference(
          linked,
          { node, type: "Measure" },
          key,
          statementPosition("FormulaOperand"),
        );
        if (isEditFailure(text)) return text;
        texts.set(key, text);
      }
      const current = formulaOf(statements[0]?.expression);
      return scalar(
        node,
        statements,
        "expression",
        formulaText(formula, (key) => texts.get(key) ?? key),
        "formula",
        current !== undefined && sameFormula(current, formula),
        anchor(ast.isFormulaStatement),
      );
    }
  }
}

/**
 * One line per item (`by`, `where`): a line whose identity the items hold stays as written (the
 * first one per identity), every other line goes, and each missing item becomes a new line after
 * the last kept one, else at `anchor`, in the items' order. A line that does not resolve has no
 * identity (`undefined`) and is never kept. Where a line goes right after the last kept one, or
 * no line is kept, the new lines take the place of the first line that goes (`replaceNodes`), so
 * an insertion never lands inside a removal (a one-line block `{ by a  by b }`).
 */
export function lineEdits<S extends AstNode, T>(
  node: AstNode,
  statements: readonly S[],
  items: readonly T[],
  statementIdentity: (statement: S) => string | undefined,
  itemIdentity: (item: T) => string,
  lineOf: (item: T) => string | EditFailure,
  anchor: InsertAnchor,
): TextEdit[] | EditFailure {
  const wanted = new Set(items.map(itemIdentity));
  const kept = new Set<string>();
  const removed: S[] = [];
  let last: S | undefined;
  for (const statement of statements) {
    const identity = statementIdentity(statement);
    if (identity !== undefined && wanted.has(identity) && !kept.has(identity)) {
      kept.add(identity);
      last = statement;
    } else {
      removed.push(statement);
    }
  }
  const lines: string[] = [];
  for (const item of items) {
    if (kept.has(itemIdentity(item))) continue;
    const line = lineOf(item);
    if (isEditFailure(line)) return line;
    lines.push(line);
  }
  if (lines.length === 0) return removeNodes(removed);
  // The line that goes where the new lines belong: the first one, or the one after the last kept.
  const children = childrenOf(node);
  const next = last === undefined ? removed[0] : children[children.indexOf(last) + 1];
  if (next !== undefined && removed.includes(next as S)) return replaceNodes(removed, lines, next);
  const snippet = lines.length === 1 ? (lines[0] ?? "") : lines.map((text) => ({ depth: 0, text }));
  return [
    ...removeNodes(removed),
    ...insertStatement(node, snippet, last === undefined ? anchor : { after: last }),
  ];
}

/** A path's identity in a list (each path once). */
function pathIdentity(path: DataPath): string {
  return path.join(" -> ");
}

/** A filter's identity in a list: its path, operator and values in order. */
function filterIdentity(filter: MeasureFilter): string {
  return JSON.stringify([filter.path, filter.operator, filter.values]);
}

/** `true` if two formulas are the same data: the same text when written with their keys. */
function sameFormula(a: MeasureFormula, b: MeasureFormula): boolean {
  const keyText = (key: MeasureKey) => key;
  return formulaText(a, keyText) === formulaText(b, keyText);
}

/** The items once each by `identity`, in their first order. */
function uniqueBy<T>(items: readonly T[] | undefined, identity: (item: T) => string): T[] {
  const seen = new Set<string>();
  return (items ?? []).filter((item) => {
    const key = identity(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The list fields of a report: their statement, keyword, reference type and position. */
const REPORT_LISTS = {
  measures: {
    guard: ast.isMeasuresStatement,
    type: "Measure",
    position: statementPosition("MeasuresStatement"),
  },
  recipients: {
    guard: ast.isRecipientsStatement,
    type: "Performer",
    position: statementPosition("RecipientsStatement"),
  },
} as const satisfies Readonly<
  Record<
    "measures" | "recipients",
    {
      readonly guard: GuardOf<ast.MeasuresStatement | ast.RecipientsStatement>;
      readonly type: ReferenceType;
      readonly position: ReturnType<typeof statementPosition>;
    }
  >
>;

/** The edits that set `field` on the report `node`. */
function reportEdits(
  linked: Workspace,
  node: ast.Report,
  operation: SetReportField,
  field: ReportField,
): TextEdit[] | ReturnType<typeof editFailure> {
  const anchor = (guard: Guard) => anchorIn(node, REPORT_ORDER, guard);
  switch (field) {
    case "description":
      return descriptionEdits(
        node,
        statementsOf(node, ast.isDescriptionStatement),
        operation.description ?? null,
      );
    case "aliases":
      return aliasesEdits(node, unique(operation.aliases), anchor(ast.isAliasesStatement));
    case "system": {
      const statements = statementsOf(node, ast.isSystemStatement);
      const key = operation.system ?? null;
      if (key === null) return removeNodes(statements);
      const text = checkedReference(
        linked,
        { node, type: "ArchitectureElement" },
        key,
        REPORT_SYSTEM,
      );
      if (isEditFailure(text)) return text;
      const current = statements[0]?.target;
      return scalar(
        node,
        statements,
        "target",
        text,
        "system",
        current !== undefined && referenceKey(current) === key,
        anchor(ast.isSystemStatement),
      );
    }
    case "measures":
    case "recipients": {
      const { type, position } = REPORT_LISTS[field];
      const guard: GuardOf<ast.MeasuresStatement | ast.RecipientsStatement> =
        REPORT_LISTS[field].guard;
      const keys: readonly ElementKey[] = unique<ElementKey>(operation[field]);
      const texts: string[] = [];
      for (const key of keys) {
        const text = checkedReference(linked, { node, type }, key, position);
        if (isEditFailure(text)) return text;
        texts.push(text);
      }
      return listEdits(node, statementsOf(node, guard), keys, texts, field, anchor(guard));
    }
    case "schedule": {
      if (operation.schedule === null) {
        return removeNodes(statementsOf(node, ast.isTriggerStatement));
      }
      return triggerEdits(
        node,
        operation.schedule === undefined
          ? undefined
          : { kind: "schedule", schedule: operation.schedule },
        anchor(ast.isTriggerStatement),
      );
    }
  }
}

/** A guard of one statement type, typed as the union it is chosen from. */
type GuardOf<T> = (node: unknown) => node is T;

/** The items once each, in their first order. */
function unique<T>(items: readonly T[] | undefined): T[] {
  return [...new Set(items ?? [])];
}
