// C4V-SYN-002 (spec §5, §15): the grammar keeps every written statement, and the model builder
// takes the first of a single-valued one (`owner`, `category`, a step's `system`, …). A repeated
// single-valued statement in the same block therefore has no effect; this check says so at each
// extra statement, so `owner it` followed by `owner produktion` does not silently keep `it`.
// Lists (`tags`, `uses`, `supports`, …) concatenate and are never reported. Every `leading` is
// kept: a second leading system is the model rule C4V-MD-002. `external` and `manual` mean the
// same when repeated, and a repeated `properties` key keeps its first value (spec §5).

import type { AstNode } from "langium";
import type { Diagnostic, SourceRange } from "./diagnostic.js";
import type { C4visualAstType } from "./generated/ast.js";

const REPEATED_STATEMENT = "C4V-SYN-002";

/**
 * The single-valued statements, by AST type, with their keyword: the builder reads the first of
 * each in a block (`packages/dsl/CLAUDE.md`, "Model builder").
 */
export const SINGLE_VALUED_STATEMENTS = {
  AggregationStatement: "aggregation",
  BpmnStatement: "bpmn",
  CallsStatement: "calls",
  CategoryStatement: "category",
  CityStatement: "city",
  ColumnReferencesStatement: "references",
  CountStatement: "count",
  DatabaseStatement: "database",
  DatatypeStatement: "datatype",
  DbtStatement: "dbt",
  DescriptionStatement: "description",
  DialectStatement: "dialect",
  DirectionStatement: "direction",
  FieldUnitStatement: "unit",
  FileStatement: "file",
  FormatStatement: "format",
  FormulaStatement: "formula",
  FromStatement: "from",
  GrainStatement: "grain",
  HeaderStatement: "partOf",
  HistoryStatement: "history",
  KeyStatement: "key",
  KindStatement: "kind",
  LandingStatement: "landing",
  LegalEntityStatement: "legalEntity",
  LevelStatement: "level",
  MapsStatement: "maps",
  MiddlewareStatement: "middleware",
  OriginStatement: "origin",
  OverTimeStatement: "overTime",
  OwnerStatement: "owner",
  PartOfStatement: "partOf",
  ProtocolStatement: "protocol",
  ReferencesStatement: "references",
  RoleStatement: "role",
  SiteStatement: "site",
  SnapshotStatement: "snapshot",
  SystemStatement: "system",
  TargetStatement: "target",
  TechnologyStatement: "technology",
  TimeStatement: "time",
  TriggerStatement: "trigger",
  TypeStatement: "type",
  UnitStatement: "unit",
  UrlStatement: "url",
  VendorStatement: "vendor",
  ZoneStatement: "zone",
} as const satisfies Partial<Record<keyof C4visualAstType, string>>;

/** A C4V-SYN-002 finding without its source file and target, and the extra statement's range. */
export interface RepeatedStatementFinding {
  readonly diagnostic: Omit<Diagnostic, "source" | "target">;
  readonly range: SourceRange;
}

/**
 * The C4V-SYN-002 findings of `node`'s own statements: one at every single-valued statement that
 * follows one of the same kind in the block, in source order. Params: `keyword`, the statement's
 * keyword. Nested blocks (a system's modules, a process's steps) are their own nodes.
 */
export function repeatedStatementFindings(node: AstNode): RepeatedStatementFinding[] {
  const statements = (node as { readonly statements?: unknown }).statements;
  if (!Array.isArray(statements)) return [];
  const seen = new Set<string>();
  const findings: RepeatedStatementFinding[] = [];
  for (const statement of statements as readonly AstNode[]) {
    const keyword = singleValuedKeyword(statement.$type);
    if (keyword === undefined) continue;
    if (!seen.has(statement.$type)) {
      seen.add(statement.$type);
      continue;
    }
    const range = statement.$cstNode?.range;
    if (range === undefined) continue;
    findings.push({
      diagnostic: { code: REPEATED_STATEMENT, severity: "warning", params: { keyword } },
      range,
    });
  }
  return findings;
}

function singleValuedKeyword(type: string): string | undefined {
  return Object.hasOwn(SINGLE_VALUED_STATEMENTS, type)
    ? SINGLE_VALUED_STATEMENTS[type as keyof typeof SINGLE_VALUED_STATEMENTS]
    : undefined;
}
