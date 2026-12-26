// The accepted kinds per reference position (spec §16). Scoping resolves a reference within the
// namespace(s) of its position; this table narrows the kinds, and C4V-REF-002 reports the rest.

import type { AstNode } from "langium";
import * as ast from "./generated/ast.js";
import {
  declarationKeyword,
  enclosingDepartment,
  isIdentifier,
  isLocalDeclaration,
} from "./names.js";

export interface ReferencePosition {
  /**
   * The position's DSL keyword, the `keyword` param of C4V-REF-002: the statement keyword
   * (`leading`, `uses`, …), `interface` for interface endpoints and `->` for relationships.
   */
  readonly keyword: string;
  /** Accepted declaration keywords (`system`, `module`, `group`, …), in the order of spec §16. */
  readonly accepts: readonly string[];
  /** The position does not accept a `local` element of an accepted kind (spec 1.6). */
  readonly catalogOnly?: true;
  /** The department whose processes alone are in reach (a document's `describes`, spec 1.6). */
  readonly department?: `org:${string}`;
}

const DEPARTMENT = ["department"] as const;
const SITE = ["site"] as const;
const CAPABILITY = ["capability"] as const;
const SYSTEM_OR_MODULE = ["system", "module"] as const;
const USED = ["system", "module", "container", "asset"] as const;
const ENDPOINT = ["system", "module", "container", "component", "asset", "actor"] as const;
const DATA = ["masterData", "group", "transactionData"] as const;
/** What a field `references` (spec 1.1): a dimension or code table, or a related fact. */
const REFERENCED = ["masterData", "transactionData"] as const;
const PART = ["module", "container", "component"] as const;
/**
 * What a measure is computed `from` (spec 1.1): a field, or an object to count (a transactionData
 * or a masterData); never a group.
 */
const SOURCE = ["field", "masterData", "transactionData"] as const;

/** AST types that hold references, i.e. the reference positions of the grammar. */
type ReferenceContainer =
  | ast.ActorStatement
  | ast.AvoidsStatement
  | ast.CallsStatement
  | ast.CapabilitiesStatement
  | ast.CarriesStatement
  | ast.ColumnReferencesStatement
  | ast.ConsumersStatement
  | ast.DepartmentStatement
  | ast.DescribesInterfaceStatement
  | ast.DescribesStatement
  | ast.ExpectsStatement
  | ast.FieldUnitStatement
  | ast.FormulaOperand
  | ast.FromStatement
  | ast.HeaderStatement
  | ast.HoldsStatement
  | ast.Interface
  | ast.LeadingStatement
  | ast.LegalEntityStatement
  | ast.LoadsFromStatement
  | ast.MaintainedByStatement
  | ast.MeasuresStatement
  | ast.MiddlewareStatement
  | ast.NotTriggersStatement
  | ast.OriginStatement
  | ast.OwnerStatement
  | ast.PartOfStatement
  | ast.ReadsStatement
  | ast.RecipientsStatement
  | ast.ReferencesStatement
  | ast.Relationship
  | ast.RoleStatement
  | ast.SiteStatement
  | ast.SitesStatement
  | ast.StageStatement
  | ast.SupportsStatement
  | ast.SystemStatement
  | ast.TriggersStatement
  | ast.UsesStatement
  | ast.ViaStatement
  | ast.WritesStatement
  | ast.ZoneStatement;

const POSITIONS: Readonly<
  Record<
    Exclude<
      ReferenceContainer["$type"],
      "RoleStatement" | "DescribesStatement" | "DescribesInterfaceStatement"
    >,
    ReferencePosition
  >
> = {
  ActorStatement: { keyword: "actor", accepts: ["actor"] },
  // The systems a value stream or a stage avoids (spec 1.4): whole systems.
  AvoidsStatement: { keyword: "avoids", accepts: ["system"] },
  // The process that describes a step in full (spec 1.5), of any department.
  CallsStatement: { keyword: "calls", accepts: ["process"] },
  CapabilitiesStatement: { keyword: "capabilities", accepts: CAPABILITY },
  CarriesStatement: { keyword: "carries", accepts: DATA },
  // A physical foreign key (spec 1.2): a column; whether it is a key column of an allowed table
  // is C4V-SRC-019.
  ColumnReferencesStatement: { keyword: "references", accepts: ["column"] },
  ConsumersStatement: { keyword: "consumers", accepts: USED },
  DepartmentStatement: { keyword: "department", accepts: DEPARTMENT },
  // The systems a value stream or a stage expects its steps to run in (spec 1.4): whole systems.
  ExpectsStatement: { keyword: "expects", accepts: ["system"] },
  FieldUnitStatement: { keyword: "unit", accepts: ["field"] },
  FormulaOperand: { keyword: "formula", accepts: ["measure"] },
  FromStatement: { keyword: "from", accepts: SOURCE },
  HeaderStatement: { keyword: "partOf", accepts: ["transactionData"] },
  // What a table stores (spec 1.2): data of every kind; `site` and `legalEntity` are keywords.
  HoldsStatement: { keyword: "holds", accepts: DATA },
  Interface: { keyword: "interface", accepts: ENDPOINT },
  LeadingStatement: { keyword: "leading", accepts: SYSTEM_OR_MODULE },
  LegalEntityStatement: { keyword: "legalEntity", accepts: ["legalEntity"] },
  // The tables a table loads from (spec 1.2): tables; a self-load is allowed, a cycle of two or
  // more tables is C4V-SRC-006.
  LoadsFromStatement: { keyword: "loadsFrom", accepts: ["table"] },
  MaintainedByStatement: { keyword: "maintainedBy", accepts: DEPARTMENT },
  MeasuresStatement: { keyword: "measures", accepts: ["measure"] },
  MiddlewareStatement: { keyword: "middleware", accepts: SYSTEM_OR_MODULE },
  // The hand-off hints a process declines (spec 1.3): processes.
  NotTriggersStatement: { keyword: "notTriggers", accepts: ["process"] },
  OriginStatement: { keyword: "origin", accepts: SYSTEM_OR_MODULE },
  OwnerStatement: { keyword: "owner", accepts: DEPARTMENT },
  PartOfStatement: { keyword: "partOf", accepts: DEPARTMENT },
  ReadsStatement: { keyword: "reads", accepts: DATA },
  RecipientsStatement: { keyword: "recipients", accepts: ["department", "role", "actor"] },
  ReferencesStatement: { keyword: "references", accepts: REFERENCED },
  Relationship: { keyword: "->", accepts: PART },
  SiteStatement: { keyword: "site", accepts: SITE },
  SitesStatement: { keyword: "sites", accepts: SITE },
  // A process's place on a value stream (spec 1.3): a stage, by `<stream>.<stage>`.
  StageStatement: { keyword: "stage", accepts: ["stage"] },
  SupportsStatement: { keyword: "supports", accepts: CAPABILITY },
  SystemStatement: { keyword: "system", accepts: SYSTEM_OR_MODULE },
  // A process's follow-up processes (spec 1.3): processes of any department.
  TriggersStatement: { keyword: "triggers", accepts: ["process"] },
  UsesStatement: { keyword: "uses", accepts: USED },
  ViaStatement: { keyword: "via", accepts: ["interface"] },
  WritesStatement: { keyword: "writes", accepts: DATA },
  ZoneStatement: { keyword: "zone", accepts: ["zone"] },
};

/** The endpoints of an interface header (`interface <id> <source> -> <target>`, spec §9). */
export const INTERFACE_ENDPOINTS: ReferencePosition = POSITIONS.Interface;

/** A lane's `role` accepts only roles; a step's `role` also actors and departments. */
const LANE_ROLE: ReferencePosition = { keyword: "role", accepts: ["role"] };
const STEP_ROLE: ReferencePosition = { keyword: "role", accepts: ["role", "actor", "department"] };

/** A report's `system` (spec 1.1) is the tool it runs on: only a system, never a module. */
export const REPORT_SYSTEM: ReferencePosition = { keyword: "system", accepts: ["system"] };

/**
 * A schema's `system` (spec 1.2, ADR-0042 §1): the system or the container the physical schema
 * belongs to; a container's `technology` gives the dialect.
 */
export const SCHEMA_SYSTEM: ReferencePosition = {
  keyword: "system",
  accepts: ["system", "container"],
};

/**
 * What a document `describes` (spec 1.6): in a department a process, in the catalog a system, a module
 * or, with the word `interface`, an interface, never a `local` one.
 */
const DESCRIBES_IN_DEPARTMENT: ReferencePosition = { keyword: "describes", accepts: ["process"] };
const DESCRIBES_IN_CATALOG: ReferencePosition = {
  keyword: "describes",
  accepts: SYSTEM_OR_MODULE,
  catalogOnly: true,
};
/** `describes interface <interface>`, the catalog's form. */
export const DESCRIBES_INTERFACE: ReferencePosition = {
  keyword: "describes interface",
  accepts: ["interface"],
  catalogOnly: true,
};
/** `describes <process> step "<id>"`, the department's form. */
export const DESCRIBES_STEP: ReferencePosition = {
  keyword: "describes … step",
  accepts: ["process"],
};

/**
 * The position of a document's `describes` line at `node` (the line, the document or a node inside
 * it). A department accepts no interface, so `describes interface` accepts there what `describes`
 * does: every interface it names is of the wrong kind.
 */
export function describesPosition(node: AstNode, form: "element" | "interface"): ReferencePosition {
  const department = enclosingDepartment(node);
  if (department !== undefined) {
    return isIdentifier(department.name)
      ? { ...DESCRIBES_IN_DEPARTMENT, department: `org:${department.name}` }
      : DESCRIBES_IN_DEPARTMENT;
  }
  return form === "interface" ? DESCRIBES_INTERFACE : DESCRIBES_IN_CATALOG;
}

/**
 * The kind of `target` as C4V-REF-002 names it when `position` does not accept the declaration:
 * its keyword, for a `local` element at a position of the catalog's only `local <keyword>`.
 * `undefined` for an accepted one, and for a node without a kind.
 */
export function refusedKind(position: ReferencePosition, target: AstNode): string | undefined {
  const kind = declarationKeyword(target);
  if (kind === undefined) return undefined;
  if (!position.accepts.includes(kind)) return kind;
  return position.catalogOnly && isLocalDeclaration(target) ? `local ${kind}` : undefined;
}

/**
 * The statements that hold a field path (spec 1.1; a column's `maps`, spec 1.2) and their keywords, the `keyword` param of a
 * C4V-REF-002 at the path.
 */
const PATH_KEYWORDS: Readonly<Record<string, string>> = {
  ByStatement: "by",
  MapsStatement: "maps",
  TimeStatement: "time",
  UnitStatement: "unit",
  WhereStatement: "where",
};

/**
 * The position of a field path's start or of one of its `->` hops (spec 1.1): both accept fields
 * only. A start that names a line's header (`rechnungsposition.rechnung`) is no field of the
 * kinds; the linking checks accept it before a hop (C4V-REF-002 without one).
 */
function pathPosition(path: ast.FieldPath | undefined): ReferencePosition {
  const statement = path?.$container?.$type ?? "";
  return { keyword: PATH_KEYWORDS[statement] ?? "time", accepts: ["field"] };
}

/**
 * The reference position of a node holding references (a statement, an interface header, a
 * relationship, a field path or a hop of one), or `undefined` for nodes without references.
 */
export function referencePosition(container: AstNode): ReferencePosition | undefined {
  if (ast.isFieldPath(container)) return pathPosition(container);
  if (ast.isPathHop(container)) return pathPosition(container.$container);
  if (ast.isRoleStatement(container)) {
    return ast.isLane(container.$container) ? LANE_ROLE : STEP_ROLE;
  }
  if (ast.isDescribesStatement(container)) return describesPosition(container, "element");
  if (ast.isDescribesInterfaceStatement(container)) {
    return describesPosition(container, "interface");
  }
  if (ast.isSystemStatement(container) && ast.isReport(container.$container)) return REPORT_SYSTEM;
  if (ast.isSystemStatement(container) && ast.isSchema(container.$container)) return SCHEMA_SYSTEM;
  return Object.hasOwn(POSITIONS, container.$type)
    ? POSITIONS[container.$type as keyof typeof POSITIONS]
    : undefined;
}

/**
 * The reference position of a statement a planner writes (spec §16): `SystemStatement`,
 * `ReadsStatement`, …; a `role` in a lane accepts only roles, in a step also actors and
 * departments.
 */
export function statementPosition(
  type: Exclude<
    ReferenceContainer["$type"],
    "Interface" | "Relationship" | "DescribesStatement" | "DescribesInterfaceStatement"
  >,
  container: "lane" | "step" = "step",
): ReferencePosition {
  if (type === "RoleStatement") return container === "lane" ? LANE_ROLE : STEP_ROLE;
  return POSITIONS[type];
}
