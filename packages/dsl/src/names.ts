// Names, paths, namespaces and keys of declarations (spec §4). Scoping, the linking checks and
// the AST → model builder all derive identity from here, so a reference resolves to exactly the
// element whose key the builder produces.

import type { ElementKey, Namespace } from "@c4visual/model";
import type { AstNode, Reference } from "langium";
import * as ast from "./generated/ast.js";

/** Every declaration that has a key, i.e. that can be the target of a reference or a key. */
export type KeyedDeclaration =
  | ast.OrgElement
  | ast.ArchitectureElement
  | ast.DataElement
  | ast.Interface
  | ast.Capability
  | ast.Process
  | ast.Role
  | ast.Measure
  | ast.Report
  | ast.DataField
  | ast.PhysicalElement
  | ast.ValueStream
  | ast.Stage
  | ast.Document;

/** The namespace of each declaration type (spec §4), by AST `$type`. */
const NAMESPACE_OF_TYPE: Readonly<Record<KeyedDeclaration["$type"], Namespace>> = {
  Company: "org",
  LegalEntity: "org",
  Site: "org",
  Department: "org",
  System: "element",
  Module: "element",
  Container: "element",
  Component: "element",
  Actor: "element",
  Zone: "element",
  Asset: "element",
  MasterData: "data",
  AttributeGroup: "data",
  TransactionData: "data",
  Interface: "interface",
  Capability: "capability",
  Process: "process",
  Role: "role",
  Measure: "measure",
  Report: "report",
  DataField: "field",
  Schema: "schema",
  Table: "schema",
  Column: "schema",
  ValueStream: "valueStream",
  Stage: "stage",
  Document: "document",
};

/**
 * The DSL keyword of each declaration type: the element kind in diagnostics (C4V-REF-002 `kind`,
 * C4V-FILE-002 `kind`) and in `enums:elementKind`. An attribute group is a `group`.
 */
const KEYWORD_OF_TYPE: Readonly<Record<KeyedDeclaration["$type"], string>> = {
  Company: "company",
  LegalEntity: "legalEntity",
  Site: "site",
  Department: "department",
  System: "system",
  Module: "module",
  Container: "container",
  Component: "component",
  Actor: "actor",
  Zone: "zone",
  Asset: "asset",
  MasterData: "masterData",
  AttributeGroup: "group",
  TransactionData: "transactionData",
  Interface: "interface",
  Capability: "capability",
  Process: "process",
  Role: "role",
  Measure: "measure",
  Report: "report",
  DataField: "field",
  Schema: "schema",
  Table: "table",
  Column: "column",
  ValueStream: "valueStream",
  Stage: "stage",
  Document: "document",
};

export function isKeyedDeclaration(node: unknown): node is KeyedDeclaration {
  return (
    typeof node === "object" &&
    node !== null &&
    "$type" in node &&
    typeof node.$type === "string" &&
    Object.hasOwn(NAMESPACE_OF_TYPE, node.$type)
  );
}

/** The namespace of a declaration, e.g. `element` for a module; `undefined` for other nodes. */
export function namespaceOf(node: AstNode): Namespace | undefined {
  return isKeyedDeclaration(node) ? NAMESPACE_OF_TYPE[node.$type] : undefined;
}

/** The namespace of an AST `$type` (`AttributeGroup` → `data`); `undefined` for other types. */
export function namespaceOfType(type: string): Namespace | undefined {
  return Object.hasOwn(NAMESPACE_OF_TYPE, type)
    ? NAMESPACE_OF_TYPE[type as KeyedDeclaration["$type"]]
    : undefined;
}

/** The declaration keyword (`system`, `group`, `masterData`, …); `undefined` for other nodes. */
export function declarationKeyword(node: AstNode): string | undefined {
  return keywordOfType(node.$type);
}

/** The declaration keyword of an AST `$type` (`AttributeGroup` → `group`). */
export function keywordOfType(type: string): string | undefined {
  return Object.hasOwn(KEYWORD_OF_TYPE, type)
    ? KEYWORD_OF_TYPE[type as KeyedDeclaration["$type"]]
    : undefined;
}

/**
 * The department block that scopes a declaration: for roles, a department's documents (spec 1.6) and
 * `local` declarations (and the parts of local systems and local master data) the enclosing
 * department; `undefined` for everything else, including the catalog's documents, departments themselves, processes, measures and reports (whose
 * ids are global).
 */
export function scopingDepartment(node: AstNode): ast.Department | undefined {
  if (
    !isKeyedDeclaration(node) ||
    ast.isProcess(node) ||
    ast.isMeasure(node) ||
    ast.isReport(node)
  ) {
    return undefined;
  }
  let owner: KeyedDeclaration = node;
  for (let parent = partOwner(owner); parent !== undefined; parent = partOwner(parent)) {
    owner = parent;
  }
  // Roles, documents and `local` declarations (`Department.locals`): no other keyed declaration but processes,
  // measures and reports sits directly in a department.
  const container = owner.$container;
  return ast.isDepartment(container) ? container : undefined;
}

/**
 * The dot path of a declaration (spec §4), without namespace: `erp`, `erp.pps`, `erp.app.api`,
 * `material.dispo`, `vertrieb.innendienst` (role), `einkauf.lieferantenbewertung` (local system),
 * `werk_a` (site), `beschaffung` (capability, also when nested), `kunde.nummer` (a field, by its
 * object whatever group holds it, spec 1.1), `erp_dbo.rechnungskopf.nummer` (a column, by its
 * schema and table, spec 1.2), `o2c.auftrag` (a stage, by its value stream, spec 1.3). `undefined`
 * for nodes without a key
 * (steps, lanes, statements) and for declarations whose identifier is missing after a syntax error.
 */
export function declarationPath(node: AstNode): string | undefined {
  if (!isKeyedDeclaration(node) || !isIdentifier(node.name)) return undefined;
  const owner = partOwner(node);
  if (owner !== undefined) {
    const ownerPath = declarationPath(owner);
    return ownerPath === undefined ? undefined : `${ownerPath}.${node.name}`;
  }
  const department = scopingDepartment(node);
  if (department !== undefined) {
    return isIdentifier(department.name) ? `${department.name}.${node.name}` : undefined;
  }
  return node.name;
}

/**
 * The element key of a declaration as `@c4visual/model` uses it: `<namespace>:<path>`, e.g.
 * `element:erp.pps`, `data:material.dispo`, `role:vertrieb.innendienst`,
 * `element:einkauf.lieferantenbewertung`, `org:werk_a`, `process:o2c`, `measure:liefertreue`,
 * `report:monatsbericht`, `field:kunde.nummer`, `schema:erp_dbo.rechnungskopf`,
 * `document:einkauf.bestellung_anlegen` (a department's), `document:erp_fehler` (the catalog's).
 * `undefined` for nodes
 * without a key.
 */
export function elementKeyOf(node: AstNode): ElementKey | undefined {
  const namespace = namespaceOf(node);
  const path = declarationPath(node);
  return namespace === undefined || path === undefined ? undefined : `${namespace}:${path}`;
}

/**
 * The key of a reference's target after linking, or `undefined` if the reference does not
 * resolve (then C4V-REF-001 or C4V-REF-002 reports it). A resolved reference of the wrong kind
 * (C4V-REF-002) still yields its target's key.
 */
export function referenceKey(reference: Reference): ElementKey | undefined {
  const ref = reference.ref;
  // A field path's `<line>.<header>` start (spec 1.1) resolves to the line's `partOf` statement
  // and names the header.
  const target = ast.isHeaderStatement(ref) ? ref.target?.ref : ref;
  return target === undefined ? undefined : elementKeyOf(target);
}

/** The nearest keyed declaration that contains `node` (or `node` itself). */
export function enclosingDeclaration(node: AstNode): KeyedDeclaration | undefined {
  let current: AstNode | undefined = node;
  while (current !== undefined && elementKeyOf(current) === undefined) current = current.$container;
  return current as KeyedDeclaration | undefined;
}

/** The nearest system block that contains `node` (or `node` itself). */
export function enclosingSystem(node: AstNode): ast.System | undefined {
  let current: AstNode | undefined = node;
  while (current !== undefined && !ast.isSystem(current)) current = current.$container;
  return current;
}

/**
 * `true` for a `local` declaration of a department or a part of one: department-scoped, and neither a
 * role nor a document.
 */
export function isLocalDeclaration(node: AstNode): boolean {
  return !ast.isRole(node) && !ast.isDocument(node) && scopingDepartment(node) !== undefined;
}

/** The department block that contains `node` (or `node` itself). */
export function enclosingDepartment(node: AstNode): ast.Department | undefined {
  let current: AstNode | undefined = node;
  while (current !== undefined && !ast.isDepartment(current)) current = current.$container;
  return current;
}

/**
 * The declaration whose dot path is the prefix of `node`'s path: the owner of a part (`erp` for
 * `erp.app`, `erp.app` for `erp.app.api`, `material` for `material.dispo`, the object for a field,
 * also one in a group: `kunde` for `kunde.nummer`; the schema of a table, the table of a column)
 * or the department of a
 * role, a document or a `local` declaration (`vertrieb` for `vertrieb.innendienst`); `undefined` for top-level
 * declarations, processes, measures, reports and capabilities (their paths are bare ids).
 */
export function pathOwner(node: AstNode): KeyedDeclaration | undefined {
  const owner = partOwner(node);
  if (owner !== undefined) return owner;
  const department = scopingDepartment(node);
  return department !== undefined && node.$container === department ? department : undefined;
}

/**
 * The parent of a part (`module`, `container`, `component`, attribute `group`, `field`, `table`,
 * `column`, `stage`). A field's is its object, also for a field in a group: fields are keyed per
 * object (ADR-0040). A table's is its schema, a column's its table (spec 1.2), a stage's its value
 * stream (spec 1.3).
 */
function partOwner(node: AstNode): KeyedDeclaration | undefined {
  if (ast.isModule(node) || ast.isContainer(node)) return node.$container;
  if (ast.isTable(node) || ast.isColumn(node)) return node.$container;
  if (ast.isStage(node)) return node.$container;
  if (ast.isComponent(node) || ast.isAttributeGroup(node)) return node.$container;
  if (ast.isDataField(node)) {
    const container = node.$container;
    return ast.isAttributeGroup(container) ? container.$container : container;
  }
  return undefined;
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A DSL identifier (spec §2); `false` for ids missing after a syntax error and BPMN strings. */
export function isIdentifier(name: unknown): name is string {
  return typeof name === "string" && IDENTIFIER.test(name);
}

/** Code-unit string order, independent of the locale. */
export { compareStrings } from "@c4visual/model";
