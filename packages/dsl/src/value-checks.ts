// C4V-VAL-001 (spec §2, §15): the closed value sets are identifiers checked by the validator. The
// model builder drops a value outside its set (and applies a default where one exists), so this
// check makes the drop visible: a typo in `kind` or `level` would otherwise move an element to
// another ISA-95 level and silently change the OT analysis (C4V-OT-001). Completion offers the
// same sets at their value positions (`closedValueSet`), and the known values of the open sets as
// suggestions (`openValueSet`).
//
// C4V-VAL-002 (spec §2, §7, §15): system `category` is an open set, but its known values drive the
// icon and the default level, so a value close to a known one (`category scda`) is likely a typo
// that moves the system into the ERP band. That gets an info with the known value as suggestion;
// a value with no close known value is a company's own category and stays silent. So does a value
// shorter than four characters: one letter from a three-letter known value (`cam` → `cad`, `pdm`
// → `plm`, `mrp` → `erp`) is more often a real category of the domain than a typo.

import {
  ASSET_KINDS,
  documentKindsIn,
  FIELD_TYPES,
  HISTORY_ROLES,
  ISA_LEVELS,
  KNOWN_DATA_FORMATS,
  KNOWN_INTERFACE_PROTOCOLS,
  KNOWN_SYSTEM_CATEGORIES,
  MEASURE_AGGREGATIONS,
  MEASURE_DIRECTIONS,
  OVER_TIME_AGGREGATIONS,
  PROCESS_CATEGORIES,
  SNAPSHOT_KINDS,
  SQL_DIALECTS,
  TABLE_KINDS,
  TRIGGER_KINDS,
} from "@c4visual/model";
import { type AstNode, type CstNode, GrammarUtils } from "langium";
import type { Diagnostic, SourceRange } from "./diagnostic.js";
import * as ast from "./generated/ast.js";
import { enclosingDepartment } from "./names.js";
import { boundedEditDistance, closestCandidate } from "./suggestions.js";

const UNKNOWN_VALUE = "C4V-VAL-001";
const UNKNOWN_SYSTEM_CATEGORY = "C4V-VAL-002";

/** The shortest system `category` C4V-VAL-002 hints at: shorter ones are own categories (`cam`). */
const MIN_HINTED_CATEGORY_LENGTH = 4;

/** The ISA-95 levels a `level` statement accepts (spec §7, §11), as written. */
const LEVELS: readonly string[] = ISA_LEVELS.map(String);

/** A C4V-VAL-001 or C4V-VAL-002 finding without its source file and target, and the value's range. */
export interface ValueFinding {
  readonly diagnostic: Omit<Diagnostic, "source" | "target">;
  readonly range: SourceRange;
}

/**
 * The C4V-VAL-001 finding of `node`, if it is a statement of a closed value set whose value is
 * outside the set: asset and document `kind`, process `category`, interface and report `trigger` (`schedule "<text>"` is
 * valid), measure `direction`, `aggregation` and `overTime`, field `type`, transaction data `snapshot` (spec 1.1), schema `dialect`, table `kind` and column `history` (spec 1.2) and `level`
 * (0–4) on a system, zone or asset. Params: `value`
 * (the source text),
 * `keyword` (the statement), `expected` (the allowed values) and `suggestion`, the closest allowed
 * value if one is close (`schedule "…"` for `schedule`, the form a trigger is written in). A
 * system `category` (an open set) is C4V-VAL-002 instead (`systemCategoryFinding`); `protocol`
 * and `format` are not checked. A value missing after a syntax error is C4V-SYN-001's.
 */
export function valueFinding(node: AstNode): ValueFinding | undefined {
  if (ast.isCategoryStatement(node) && ast.isSystem(node.$container)) {
    return systemCategoryFinding(node);
  }
  const checked = checkedValue(node);
  if (checked === undefined || checked.valid) return undefined;
  const cst = GrammarUtils.findNodeForProperty(node.$cstNode, "value");
  if (cst === undefined || cst.text === "") return undefined;
  const value = cst.text;
  const closest = closestAllowedValue(value, checked.values);
  // `schedule` alone is no trigger: it is written with its text (spec §9).
  const suggestion =
    checked.keyword === "trigger" && closest === "schedule" ? 'schedule "…"' : closest;
  const params = { value, keyword: checked.keyword, expected: checked.values };
  return {
    diagnostic: {
      code: UNKNOWN_VALUE,
      severity: "error",
      params: suggestion === undefined ? params : { ...params, suggestion },
    },
    range: cst.range,
  };
}

/**
 * The C4V-VAL-002 finding (info) of a system `category` statement whose value is no known
 * category (`KNOWN_SYSTEM_CATEGORIES`) but close to one (`closestAllowedValue`), at the value.
 * Params: `value` (the source text) and `suggestion` (the known value). A value that differs from
 * a known one only in case (`SCADA`), is close to none (`hausintern`) or is shorter than four
 * characters (`cam`, `pdm`: the domain's own categories, one letter from `cad` and `plm`) gets
 * nothing: the set is open, the builder keeps the value as written.
 */
function systemCategoryFinding(node: ast.CategoryStatement): ValueFinding | undefined {
  const value = node.value;
  if (typeof value !== "string" || value === "") return undefined;
  return categoryHint(value, GrammarUtils.findNodeForProperty(node.$cstNode, "value"));
}

/**
 * The C4V-VAL-002 findings of a value stream's or a stage's `expects category` and `avoids
 * category` (spec 1.4): each category checked as a system's `category` is (`systemCategoryFinding`),
 * one finding per value close to a known category; none for other statements.
 */
export function targetCategoryFindings(node: AstNode): readonly ValueFinding[] {
  if (!ast.isExpectsStatement(node) && !ast.isAvoidsStatement(node)) return [];
  return GrammarUtils.findNodesForProperty(node.$cstNode, "values").flatMap(
    (cst) => categoryHint(cst.text, cst) ?? [],
  );
}

/** The C4V-VAL-002 finding of one written system category, at `cst`. */
function categoryHint(value: string, cst: CstNode | undefined): ValueFinding | undefined {
  if (value === "") return undefined;
  const known: readonly string[] = KNOWN_SYSTEM_CATEGORIES;
  if (known.includes(value) || value.length < MIN_HINTED_CATEGORY_LENGTH) return undefined;
  const suggestion = closestAllowedValue(value, known);
  if (suggestion === undefined || suggestion.toLowerCase() === value.toLowerCase()) {
    return undefined;
  }
  if (cst === undefined || cst.text === "") return undefined;
  return {
    diagnostic: {
      code: UNKNOWN_SYSTEM_CATEGORY,
      severity: "info",
      params: { value: cst.text, suggestion },
    },
    range: cst.range,
  };
}

/** A closed value set of a statement: its keyword and the allowed values, as written. */
export interface ClosedValueSet {
  readonly keyword:
    | "kind"
    | "category"
    | "trigger"
    | "direction"
    | "aggregation"
    | "overTime"
    | "type"
    | "snapshot"
    | "dialect"
    | "history"
    | "level";
  readonly values: readonly string[];
}

/**
 * The closed value set of `node`'s value, if `node` is a statement of one: asset `kind`, document
 * `kind` (spec 1.6: another set in a department than in the catalog), process
 * `category`, interface `trigger` (with `schedule`, written `schedule "<text>"`), measure
 * `direction`, `aggregation` and `overTime`, field `type`, transaction data `snapshot`, schema
 * `dialect`, table `kind` and column `history` (spec 1.2) and `level` (0–4) on a system, zone or
 * asset. The lists are the model's (`ASSET_KINDS`, `PROCESS_CATEGORIES`, `TRIGGER_KINDS`,
 * `MEASURE_DIRECTIONS`, `MEASURE_AGGREGATIONS`, `OVER_TIME_AGGREGATIONS`, `FIELD_TYPES`,
 * `SNAPSHOT_KINDS`, `SQL_DIALECTS`, `TABLE_KINDS`, `HISTORY_ROLES`, `ISA_LEVELS`).
 * Open sets (system `category`, `protocol`, `format`) have none.
 */
export function closedValueSet(node: AstNode): ClosedValueSet | undefined {
  if (ast.isKindStatement(node) && ast.isAsset(node.$container)) {
    return { keyword: "kind", values: ASSET_KINDS };
  }
  if (ast.isKindStatement(node) && ast.isTable(node.$container)) {
    return { keyword: "kind", values: TABLE_KINDS };
  }
  if (ast.isKindStatement(node) && ast.isDocument(node.$container)) {
    // By the block, not by its id: one without a valid id is a department all the same.
    const place = enclosingDepartment(node) === undefined ? "catalog" : "department";
    return { keyword: "kind", values: documentKindsIn(place) };
  }
  if (ast.isCategoryStatement(node) && ast.isProcess(node.$container)) {
    return { keyword: "category", values: PROCESS_CATEGORIES };
  }
  if (ast.isTriggerStatement(node)) return { keyword: "trigger", values: TRIGGER_KINDS };
  if (ast.isDirectionStatement(node)) return { keyword: "direction", values: MEASURE_DIRECTIONS };
  if (ast.isAggregationStatement(node)) {
    return { keyword: "aggregation", values: MEASURE_AGGREGATIONS };
  }
  if (ast.isOverTimeStatement(node)) return { keyword: "overTime", values: OVER_TIME_AGGREGATIONS };
  if (ast.isTypeStatement(node)) return { keyword: "type", values: FIELD_TYPES };
  if (ast.isSnapshotStatement(node)) return { keyword: "snapshot", values: SNAPSHOT_KINDS };
  if (ast.isDialectStatement(node)) return { keyword: "dialect", values: SQL_DIALECTS };
  if (ast.isHistoryStatement(node)) return { keyword: "history", values: HISTORY_ROLES };
  if (ast.isLevelStatement(node)) return { keyword: "level", values: LEVELS };
  return undefined;
}

/** An open value set of a statement: its keyword and its known values, as written. */
export interface OpenValueSet {
  readonly keyword: "category" | "protocol" | "format";
  readonly known: readonly string[];
}

/**
 * The open value set of `node`'s value, if `node` is a statement of one: system `category` (also
 * as a value stream's or a stage's `expects category` and `avoids category`, spec 1.4),
 * interface `protocol` and `format`. The lists are the model's known values
 * (`KNOWN_SYSTEM_CATEGORIES`, `KNOWN_INTERFACE_PROTOCOLS`, `KNOWN_DATA_FORMATS`); any other value
 * is valid too. Completion offers them as suggestions.
 */
export function openValueSet(node: AstNode): OpenValueSet | undefined {
  if (
    (ast.isCategoryStatement(node) && ast.isSystem(node.$container)) ||
    ast.isExpectsStatement(node) ||
    ast.isAvoidsStatement(node)
  ) {
    return { keyword: "category", known: KNOWN_SYSTEM_CATEGORIES };
  }
  if (ast.isProtocolStatement(node)) {
    return { keyword: "protocol", known: KNOWN_INTERFACE_PROTOCOLS };
  }
  if (ast.isFormatStatement(node)) return { keyword: "format", known: KNOWN_DATA_FORMATS };
  return undefined;
}

interface CheckedValue extends ClosedValueSet {
  readonly valid: boolean;
}

/** The value set `node` is checked against and whether its value belongs to it. */
function checkedValue(node: AstNode): CheckedValue | undefined {
  const set = closedValueSet(node);
  if (set === undefined) return undefined;
  if (ast.isLevelStatement(node)) {
    const level = node.value;
    if (typeof level !== "number") return undefined;
    return { ...set, valid: set.values.includes(String(level)) };
  }
  // `schedule` is a keyword: it is only ever the `schedule "<text>"` form.
  if (ast.isTriggerStatement(node) && node.value === "schedule") return undefined;
  const value = (
    node as
      | ast.KindStatement
      | ast.CategoryStatement
      | ast.TriggerStatement
      | ast.DirectionStatement
      | ast.AggregationStatement
      | ast.OverTimeStatement
      | ast.TypeStatement
      | ast.SnapshotStatement
      | ast.DialectStatement
      | ast.HistoryStatement
  ).value;
  if (typeof value !== "string" || value === "") return undefined;
  return { ...set, valid: set.values.includes(value) };
}

/**
 * The closest allowed value (`closestCandidate`), unless it would replace every character of what
 * was written, ignoring case (`closestCandidate` matches case-insensitively): `kind PLC` suggests
 * `plc`, `level 11` suggests `1`, `level 7` suggests nothing. Also the suggestion of C4V-VAL-003.
 */
export function closestAllowedValue(
  written: string,
  values: readonly string[],
): string | undefined {
  const suggestion = closestCandidate(written, values);
  return suggestion !== undefined &&
    // Bounded: only whether it stays below the written length matters.
    boundedEditDistance(written.toLowerCase(), suggestion.toLowerCase(), written.length - 1) <
      written.length
    ? suggestion
    : undefined;
}
