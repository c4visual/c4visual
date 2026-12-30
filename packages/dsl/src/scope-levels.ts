// The scope levels of spec §4: the one implementation of where a reference looks names up. The
// linker's scope provider (`C4visualScopeProvider`, over Langium's index) and the edit API's
// `resolveReferenceText` (over the linked syntax trees, so `planOperation` stays synchronous,
// ADR-0022) both take their levels, system parts, department-relative names, namespaces and
// declaration order from here; each only supplies the declarations of a level from its own source.

import type { AstNode } from "langium";
import * as ast from "./generated/ast.js";
import { reflection } from "./generated/ast.js";
import {
  compareStrings,
  enclosingDepartment,
  enclosingSystem,
  isIdentifier,
  keywordOfType,
  namespaceOfType,
} from "./names.js";

/**
 * One level of a reference's scope (spec §4), innermost first:
 *
 * 0. `record`: inside a field (spec 1.1), the fields of the field's object by their id
 *    (`recordFields`: `waehrung` for `unit waehrung`), whichever group holds them, then the
 *    fields of its `partOf` header.
 * 1. `system`: inside a system block (catalog or `local`), the system's parts by their path
 *    relative to it (`systemParts`: `app`, `db`, `app.api`, `pps`). `schema`: inside a schema
 *    block (spec 1.2, ADR-0042), its tables and columns by their path relative to it
 *    (`schemaParts`: `rechnungskopf`, `rechnungskopf.nummer`).
 * 2. `department`: inside a department block, the department-scoped declarations of that
 *    department (roles, `local` declarations and their parts, from every file of the workspace) by
 *    their path relative to it (`departmentRelativeName`: `innendienst`, `lieferantenbewertung`).
 *    `processes`: in a document of a department (spec 1.6, ADR-0049) the only level of its
 *    `describes`: the processes of that department by their id. A process of another department is
 *    out of reach (C4V-REF-001). `everyProcess`: the first level when such a line is looked up in
 *    every namespace: a process of another department is what it names, also when the department
 *    has a document, a role or a `local` element of the same id.
 * 3. `global`: every declaration by its full path (`erp.pps`, `logistik.versand`,
 *    `einkauf.lieferantenbewertung`, `werk_a`).
 * 4. `header`: after the global level, at the start of a field path (spec 1.1, ADR-0040 §4), a
 *    line's `partOf` header by `<line>.<header id>` (`rechnungsposition.rechnung`): the `<line>`
 *    resolves as data at the department and global levels, and the line has no field of that id
 *    (`lineHeader`). It names the line's `partOf` statement, so the segments before name the line.
 *
 * A `->` hop of a field path has one level of its own, `path`: the fields of the object that the
 * segment before references (`hopObject`, `recordFields`), by their id (`auftraggeber ->
 * kundengruppe`); a hop after a segment that references nothing has no level at all.
 *
 * Every level holds only the declarations of the reference type's namespaces (`inNamespaces`), in
 * resolution order (`compareSourceOrder`); a reference text resolves level by level, to the first
 * declaration of that name, or, where the level has that name in several namespaces, to the one
 * of a kind the position accepts (`preferredDeclaration`).
 */
export type ScopeLevel =
  | { readonly kind: "record"; readonly record: RecordObject }
  | { readonly kind: "path"; readonly object: RecordObject }
  | { readonly kind: "system"; readonly system: ast.System }
  | { readonly kind: "schema"; readonly schema: ast.Schema }
  | { readonly kind: "department"; readonly department: string }
  | { readonly kind: "processes"; readonly department: string }
  | { readonly kind: "everyProcess" }
  | { readonly kind: "global" }
  | { readonly kind: "header" };

/**
 * A level inside the global one: the record's fields, a hop's fields, the system's parts, the
 * schema's tables and columns or the department-scoped declarations.
 */
export type InnerScopeLevel = Exclude<
  ScopeLevel,
  { readonly kind: "global" | "header" | "processes" | "everyProcess" }
>;

const GLOBAL: ScopeLevel = { kind: "global" };

/**
 * The levels of a reference written inside `node`, innermost first; the last is `global`, or
 * `header` at the start of a field path. A department block whose id did not parse as an
 * identifier has no department level. A field reference (`referenceType` `DataField`) inside a
 * field (its `unit`) has the record level alone: there a field is named by its id within its
 * record. Outside a field (the start of a measure's field path, `time`, `by`, `where`, `unit`,
 * spec 1.1) a field is named by its object's path (`rechnung.datum`), at the department and global
 * levels as every other declaration, and a line's header after them (`header`). A `->` hop
 * (`node` a `PathHop`) has the `path` level alone, or none.
 */
export function scopeLevelsAt(node: AstNode, referenceType?: string): readonly ScopeLevel[] {
  if (ast.isPathHop(node)) {
    const object = hopObject(node);
    return object === undefined ? [] : [{ kind: "path", object }];
  }
  if (referenceType === DESCRIBED) {
    const department = enclosingDepartment(node)?.name;
    if (department === undefined) return [GLOBAL];
    return isIdentifier(department) ? [{ kind: "processes", department }] : [];
  }
  const levels: ScopeLevel[] = [];
  if (
    referenceType === undefined &&
    ast.isDescribesStatement(node) &&
    enclosingDepartment(node) !== undefined
  ) {
    levels.push({ kind: "everyProcess" });
  }
  const record = enclosingRecord(node);
  // Only a field reference or the type-less C4V-REF-002 lookup can match a record field; any other
  // reference (`references`) would build the record's descriptions for nothing.
  if (record !== undefined && (referenceType === FIELD_REFERENCE || referenceType === undefined)) {
    levels.push({ kind: "record", record });
  }
  if (referenceType === FIELD_REFERENCE && record !== undefined) return levels;
  const system = enclosingSystem(node);
  if (system !== undefined) levels.push({ kind: "system", system });
  const schema = enclosingSchema(node);
  if (schema !== undefined) levels.push({ kind: "schema", schema });
  const department = enclosingDepartment(node);
  if (department !== undefined && isIdentifier(department.name)) {
    levels.push({ kind: "department", department: department.name });
  }
  levels.push(GLOBAL);
  if (ast.isFieldPath(node)) levels.push(HEADER);
  return levels;
}

const HEADER: ScopeLevel = { kind: "header" };

/** The reference type of a document's `describes` (spec 1.6). */
const DESCRIBED = "DescribedElement";

/**
 * The reference type a name written inside `node` is looked up with. Only `describes` depends on its
 * place (spec 1.6, §16): in a department it names a process, in the catalog a system or a module, so
 * neither sees a namesake of the other's namespace. Every other type is its own.
 */
export function placeReferenceType<T extends string>(
  node: AstNode,
  referenceType: T,
): T | "Process" | "ArchitectureElement" {
  if (referenceType !== DESCRIBED) return referenceType;
  return enclosingDepartment(node) === undefined ? "ArchitectureElement" : "Process";
}

/** The reference type of a field reference: inside a field it resolves in the record level only. */
const FIELD_REFERENCE = "DataField";

/** An object whose record has fields (spec §8, spec 1.1). */
export type RecordObject = ast.MasterData | ast.TransactionData;

/**
 * The object of the field that contains `node` (or of `node` itself, a field): the record a
 * field's `unit` names a field of. `undefined` outside fields.
 */
function enclosingRecord(node: AstNode): RecordObject | undefined {
  let current: AstNode | undefined = node;
  while (current !== undefined && !ast.isDataField(current)) current = current.$container;
  const owner = current?.$container;
  if (ast.isAttributeGroup(owner)) return owner.$container;
  return ast.isMasterData(owner) || ast.isTransactionData(owner) ? owner : undefined;
}

/**
 * The fields of an object's record, in resolution order: its own fields in source order (its
 * object-level fields and the fields of every group), then those of its header (`partOf`, spec
 * 1.1) and of the header's header, each in source order, so a line's `unit` reaches a field
 * of its header and its own field of the same id wins. A header never reaches its lines' fields.
 * Each field is named by its id; fields without an identifier (after a syntax error) are left
 * out. A `partOf` cycle (C4V-MD-007) or a header that does not resolve to transaction data
 * (C4V-REF-001/002) ends the chain: the walk is a loop over the chain, never a recursion.
 */
export function recordFields(record: RecordObject): ast.DataField[] {
  const fields: ast.DataField[] = [];
  const seen = new Set<RecordObject>();
  for (
    let current: RecordObject | undefined = record;
    current !== undefined && !seen.has(current);
    current = ast.isTransactionData(current) ? headerOf(current) : undefined
  ) {
    seen.add(current);
    fields.push(...ownFields(current));
  }
  return fields;
}

/** The fields an object declares itself, in source order. */
function ownFields(record: RecordObject): ast.DataField[] {
  const fields = [
    ...record.fields,
    ...(ast.isMasterData(record) ? record.groups.flatMap((group) => group.fields) : []),
  ];
  return fields
    .filter((field) => isIdentifier(field.name))
    .sort((a, b) => (a.$cstNode?.offset ?? 0) - (b.$cstNode?.offset ?? 0));
}

/**
 * The header of transaction data: the transaction data its first `partOf` names (the builder's
 * scalar, C4V-SYN-002 at a second one), or `undefined`.
 */
function headerOf(record: ast.TransactionData): ast.TransactionData | undefined {
  const header = record.statements.find(ast.isHeaderStatement)?.target?.ref;
  return ast.isTransactionData(header) ? header : undefined;
}

/**
 * The object a field path's hop names a field of: the object the segment before it references,
 * the start's field (or header) for the first hop, the previous hop's field for the others. A
 * field references its `references` target (masterData or transactionData), a header (`partOf`
 * statement) the header. `undefined` when that segment does not resolve or references nothing (a
 * field without `references`): the hop then resolves nothing. Only the segment before is read; the
 * linker links a path's segments in source order, so it is resolved already (no recursion over
 * the hops). In a file left unlinked (`updateUnlinked`) that holds for whoever reads the hops in their
 * order; reading the last one first resolves the others on the way, one call deeper each.
 */
export function hopObject(hop: ast.PathHop): RecordObject | undefined {
  return referencedObject(segmentBefore(hop));
}

/**
 * The target of the segment before a hop: the path's start for the first hop, else the previous
 * hop's field. By the hop's `$containerIndex`, never a search of the hops.
 */
export function segmentBefore(hop: ast.PathHop): AstNode | undefined {
  const path = hop.$container;
  const index = hop.$containerIndex ?? path.hops.indexOf(hop);
  return index <= 0 ? path.start?.ref : path.hops[index - 1]?.target?.ref;
}

/**
 * The object a path segment references: a field's `references` target, a header statement's
 * header; `undefined` for anything else.
 */
export function referencedObject(segment: AstNode | undefined): RecordObject | undefined {
  const target = ast.isHeaderStatement(segment)
    ? segment.target?.ref
    : ast.isDataField(segment)
      ? segment.statements.find(ast.isReferencesStatement)?.target?.ref
      : undefined;
  return ast.isMasterData(target) || ast.isTransactionData(target) ? target : undefined;
}

/**
 * The `<line>.<header id>` form of a field path's start (the `header` level): the text split at
 * its last dot into the line's path and the header's id, or `undefined` for a bare id.
 */
export function headerText(
  text: string,
): { readonly line: string; readonly header: string } | undefined {
  const dot = text.lastIndexOf(".");
  return dot <= 0 ? undefined : { line: text.slice(0, dot), header: text.slice(dot + 1) };
}

/**
 * The `partOf` statement of `line` if it names a header with the id `header` and the line has no
 * field of that id (a field of the line comes first, ADR-0040 §4); `undefined` otherwise (also
 * when `line` is no transaction data).
 */
export function lineHeader(
  line: AstNode | undefined,
  header: string,
): ast.HeaderStatement | undefined {
  if (!ast.isTransactionData(line)) return undefined;
  if (ownFields(line).some((field) => field.name === header)) return undefined;
  const statement = line.statements.find(ast.isHeaderStatement);
  const target = statement?.target?.ref;
  return ast.isTransactionData(target) && target.name === header ? statement : undefined;
}

/** A part of a system under its path relative to the system. */
export interface SystemPart {
  readonly node: ast.Module | ast.Container | ast.Component;
  readonly name: string;
}

/**
 * The parts of a system by their path relative to it, in resolution order: its modules, then each
 * container followed by its components (`pps`, `app`, `app.api`, `db`). Parts without an
 * identifier (after a syntax error) are left out.
 */
export function systemParts(system: ast.System): SystemPart[] {
  const parts: SystemPart[] = [];
  for (const module of system.modules) {
    if (isIdentifier(module.name)) parts.push({ node: module, name: module.name });
  }
  for (const container of system.containers) {
    if (!isIdentifier(container.name)) continue;
    parts.push({ node: container, name: container.name });
    for (const component of container.components) {
      if (isIdentifier(component.name)) {
        parts.push({ node: component, name: `${container.name}.${component.name}` });
      }
    }
  }
  return parts;
}

/** A table or column of a schema under its path relative to the schema. */
export interface SchemaPart {
  readonly node: ast.Table | ast.Column;
  readonly name: string;
}

/**
 * The tables and columns of a schema by their path relative to it, in resolution order: each
 * table followed by its columns (`rechnungskopf`, `rechnungskopf.nummer`). Parts without an
 * identifier (after a syntax error) are left out.
 */
export function schemaParts(schema: ast.Schema): SchemaPart[] {
  const parts: SchemaPart[] = [];
  for (const table of schema.tables) {
    if (!isIdentifier(table.name)) continue;
    parts.push({ node: table, name: table.name });
    for (const column of table.columns) {
      if (isIdentifier(column.name)) {
        parts.push({ node: column, name: `${table.name}.${column.name}` });
      }
    }
  }
  return parts;
}

/** The schema block that contains `node` (or `node` itself). */
function enclosingSchema(node: AstNode): ast.Schema | undefined {
  let current: AstNode | undefined = node;
  while (current !== undefined && !ast.isSchema(current)) current = current.$container;
  return current;
}

/**
 * The name of a department-scoped declaration at the department level: its full path `path`
 * relative to `department` (`einkauf.lieferantenbewertung` → `lieferantenbewertung`), or
 * `undefined` if the path is not inside the department.
 */
export function departmentRelativeName(department: string, path: string): string | undefined {
  const prefix = `${department}.`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : undefined;
}

/**
 * `true` if a declaration of AST type `type` is in the levels of `referenceType` (a cross-reference
 * type such as `ArchitectureElement` or `Performer`); `undefined` accepts every namespace (used to
 * find references to the wrong namespace, C4V-REF-002).
 */
export function inNamespaces(type: string, referenceType: string | undefined): boolean {
  return referenceType === undefined || reflection.isSubtype(type, referenceType);
}

/**
 * The declaration a name resolves to among `candidates`, the declarations of that name at one
 * level in resolution order (`compareSourceOrder`). Each namespace has one declaration of the
 * name, its first (the one the merge keeps, C4V-ID-001 reports the others). A position whose
 * reference type spans several namespaces (`from`: `field` and `data`; `role` and `recipients`:
 * `role`, `element` and `org`) can find the name in more than one of them: a field and a group
 * of one object are both `<object>.<id>`, a role and a `local` declaration of one department both
 * `<department>.<id>` (spec §4). The name then resolves to the first of those declarations
 * whose kind the position accepts (`accepts`, `ReferencePosition.accepts`), so `from
 * material.dispo` names the field although its group comes first; if none is accepted, or
 * without `accepts`, to the first of all. `typeOf` gives a candidate's AST `$type`.
 */
export function preferredDeclaration<T>(
  candidates: readonly T[],
  typeOf: (candidate: T) => string,
  accepts: readonly string[] | undefined,
): T | undefined {
  if (accepts === undefined || candidates.length < 2) return candidates[0];
  const namespaces = new Set<string>();
  for (const candidate of candidates) {
    const type = typeOf(candidate);
    const namespace = namespaceOfType(type);
    if (namespace === undefined || namespaces.has(namespace)) continue;
    namespaces.add(namespace);
    const kind = keywordOfType(type);
    if (kind !== undefined && accepts.includes(kind)) return candidate;
  }
  return candidates[0];
}

/**
 * The reference type that the prefixes of an unresolved dot path are looked up with:
 * for the hint param `prefix` of its C4V-REF-001 and for the rename of that prefix
 * (`renameDeclaration`). A field path's start (`PathStartTarget`: a field or a line's header,
 * never an object) is looked up as `from`'s `MeasureSource`, so `rechnung` in `time
 * rechnung.fehlt` names the object as in `from rechnung.fehlt`; every other type is its own.
 */
export function prefixReferenceType<T extends string>(referenceType: T): T | "MeasureSource" {
  return referenceType === PATH_START ? "MeasureSource" : referenceType;
}

const PATH_START = "PathStartTarget";

/** Where a declaration is: its file's path and the offset of its identifier. */
export interface SourcePosition {
  readonly file: string;
  readonly offset: number;
}

/**
 * The order of declarations within a level: by file path (code units), then position. With
 * duplicate declarations a reference resolves to the first one, the one the merge keeps
 * (C4V-ID-001 reports the others).
 */
export function compareSourceOrder(a: SourcePosition, b: SourcePosition): number {
  return compareSourceFiles(a, b) || compareSourceOffsets(a, b);
}

/** The first key of `compareSourceOrder`: the file path, in code units. */
export function compareSourceFiles(
  a: Pick<SourcePosition, "file">,
  b: Pick<SourcePosition, "file">,
): number {
  return compareStrings(a.file, b.file);
}

/** The second key of `compareSourceOrder`: the position within one file. */
export function compareSourceOffsets(
  a: Pick<SourcePosition, "offset">,
  b: Pick<SourcePosition, "offset">,
): number {
  return a.offset - b.offset;
}
