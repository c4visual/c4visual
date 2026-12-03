// `mapLocal` (ADR-0022, spec §14 step 7): the review queue's "map to an existing element". Every
// reference to a department's local element is rewritten to the catalog element it duplicates,
// and the local declaration goes.

import type { EditFailure, ElementKey, FieldKey, MapLocal } from "@c4visual/model";
import { type AstNode, AstUtils, isReference } from "langium";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { elementKeyOf, type KeyedDeclaration, scopingDepartment } from "../../names.js";
import { hopObject, type RecordObject } from "../../scope-levels.js";
import { findDeclaration } from "../declarations.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { movedDeclaration } from "../move.js";
import { insertStatement, removeNode, replaceValue } from "../primitives.js";
import {
  namedDeclaration,
  namingReferenceText,
  type ReferenceSite,
  referenceText,
} from "../reference-text.js";
import type { SnippetLine } from "../snippet.js";
import { sourceTextOf } from "../source-text.js";
import { createWorkspaceEdit, type FileEdits, type TextEdit } from "../text-edit.js";
import { type FieldHolder, fieldAnchor, fieldKeyPrefix, ownFields } from "./field.js";
import { duplicateLocal, isCatalogDeclaration, isLocalDeclaration } from "./local-declarations.js";
import { rewriteReferences } from "./rewrite-references.js";

/**
 * Maps the local element `local` (a `local system`, `interface`, `masterData` or
 * `transactionData` of a department) onto the catalog element `target` of the same kind:
 *
 * - Every reference to the local, in every file, is rewritten to the target's reference text at
 *   its place (`referenceText`, resolved as if the local were gone, so a local `dms` that hides
 *   the catalog's `dms` becomes `dms`). A list that names the target already, or the local twice,
 *   keeps the target once (`uses erp.einkauf, dms, lieferantenbewertung` → `uses erp.einkauf,
 *   dms`).
 * - A reference of another namespace than its position accepts that names the local (C4V-REF-002,
 *   `uses liste` or another department's `uses einkauf.liste`, a local masterData) is
 *   rewritten too, to the text that names the target there in the same way
 *   (`namingReferenceText`): the linker leaves it unresolved, and kept as written it would name
 *   nothing once the local is gone (C4V-REF-001, a new error for the gate). It stays the
 *   C4V-REF-002 it was; `diagnosticsDelta` compares the finding by the key it names (`named`).
 * - The local declaration goes with its parts, its own-line comments above it, a trailing
 *   comment on its last line and one adjacent blank line, so no two blank lines stay in a row
 *   (`RemoveOptions.blankLines`).
 * - **Fields** (spec 1.1): the local object's fields go to the target's field of the same
 *   id; a field the target lacks moves into it (its text, comments and all, re-indented), into the
 *   target's group of the same id, else into a target without groups (its implicit group, or
 *   transaction data), after the holder's last field. A field without such a place (the target has
 *   groups, none of the field's group id) goes with the local, as its other parts do. A reference
 *   to a carried field keeps the field's id where a field is named within its record (a line's
 *   `unit waehrung`, a `->` hop: it reaches the target's field once the `partOf` names the
 *   target), and gets the target field's reference text where a field is written with its
 *   object's path (`from liste.lieferant` → `from bestellung.lieferant`, a path's start, a
 *   column's `maps`; `carriedFieldText`); a path's start in the header form whose line is the
 *   local gets the target as its line (`zeile.besuch` → `position.besuch`, `targetHeaderId`);
 *   inside a moved field, `references` to the local becomes
 *   the target, other references are written from the target, and one to another
 *   department-scoped element is `depends_on_local`.
 * - `renamedKeys` is `{ local → target }` and every carried field's key
 *   (`field:<department>.<local>.<id>` → `field:<target>.<id>`), so the gate compares findings
 *   across the map.
 *
 * Refusals: `not_found` (`element`: the local or the target is not declared),
 * `not_department_owned` (`element`: the local is no `local` declaration of a department),
 * `duplicate_declaration` (`element`, `file`: the local is declared more than once, C4V-ID-001;
 * `file` holds the second copy, which would take over the key), `wrong_kind` (`element`: the target is not a top-level catalog declaration of the local's kind),
 * `part_references` (`element`, `part`, `file`: a reference outside the local points to one of
 * its parts, which would be dropped, or names one in another namespace than its position
 * accepts, or names a field that only moves into the target by its object's path, which no text
 * can be checked for before the move), `shadowed_reference` (`element`: a hop or a `unit` would
 * name another field after the map, `switchedField`; or a target field has the id of the header
 * that a path's start names through the local as its line, `targetHeaderId`, whose target
 * without that header is `part_references`; or at some reference no text resolves to the target, as
 * a department-local id of the same path hides it; or no text names it where a wrong-kind
 * reference stands, as a declaration its position accepts has the target's path). What the rewrite
 * means for the model (C4V-REF-002 at a position that rejects the target, C4V-IF-003 for an
 * interface that now connects the target to itself) is left to the "no new errors" gate.
 */
export function planMapLocal(
  linked: Pick<LinkedWorkspace, "files">,
  operation: MapLocal,
): PlanResult {
  const match = findDeclaration(linked, operation.local);
  if (match === undefined) return editFailure("not_found", { element: operation.local });
  const { file, node: local } = match;
  if (!isLocalDeclaration(local)) {
    return editFailure("not_department_owned", { element: operation.local });
  }
  const duplicate = duplicateLocal(linked, operation.local);
  if (duplicate !== undefined) return duplicate;
  const target = findDeclaration(linked, operation.target)?.node;
  if (target === undefined) return editFailure("not_found", { element: operation.target });
  if (target.$type !== local.$type || !isCatalogDeclaration(target)) {
    return editFailure("wrong_kind", { element: operation.target });
  }

  const deleted = new Set<AstNode>(AstUtils.streamAst(local));
  const fields = carriedFields(local, target);
  const part = referencedPart(linked, local, deleted, fields.keys);
  if (part !== undefined) {
    return editFailure("part_references", { element: operation.local, ...part });
  }
  const switched = switchedField(linked, local, target, deleted, fields);
  if (switched !== undefined) return editFailure("shadowed_reference", { element: switched });
  const moved = movedFields(linked, operation, local, fields);
  if (isEditFailure(moved)) return moved;
  const rewritten = rewriteReferences(linked, {
    targets: new Map<AstNode, ElementKey>([[local, operation.target], ...fields.keys]),
    skip: local,
    onceInLists: true,
    textAt: (site, key) =>
      key.startsWith("field:")
        ? carriedFieldText(linked, operation, site, key as FieldKey, fields, deleted)
        : namingReferenceText(linked, site, key, { without: deleted }),
    lineHeaderAt: (site, statement) => targetHeaderId(linked, operation, site, statement, target),
  });
  if (isEditFailure(rewritten)) return rewritten;
  const renamedKeys: Record<ElementKey, ElementKey> = { [operation.local]: operation.target };
  for (const [field, key] of fields.keys) {
    const old = elementKeyOf(field);
    if (old !== undefined) renamedKeys[old] = key;
  }
  return createWorkspaceEdit({
    files: mergedFiles([
      ...rewritten,
      ...moved,
      { file, edits: removeNode(local, { leadingComments: true, blankLines: "collapse" }) },
    ]),
    renamedKeys,
  });
}

/**
 * The text of a reference to a carried field at `site`, which names the target's field `key`: its
 * id where a field is named within its record (`unit <field>`, a `->` hop: `DataField`), else the
 * reference text of the target's field there (a measure's `from`, a path's start, a column's
 * `maps`: `<object>.<field>`, the object's path changes). A field that moves into the target is
 * not declared there yet, so no text for it can be checked: `part_references` (`element`, `part`
 * = its key now, `file` of the reference).
 */
function carriedFieldText(
  linked: Pick<LinkedWorkspace, "files">,
  operation: MapLocal,
  site: Required<ReferenceSite>,
  key: FieldKey,
  fields: CarriedFields,
  deleted: ReadonlySet<AstNode>,
): string | EditFailure {
  if (site.type === "DataField") return key.slice(key.lastIndexOf(".") + 1);
  for (const moved of fields.moves.values()) {
    const field = moved.find((candidate) => fields.keys.get(candidate) === key);
    const part = field === undefined ? undefined : elementKeyOf(field);
    if (part === undefined) continue;
    const file = linked.files.find((candidate) => candidate.ast === rootOf(site.node))?.file;
    return editFailure("part_references", { element: operation.local, part, file: file ?? "" });
  }
  return namingReferenceText(linked, site, key, { without: deleted });
}

/**
 * The header id after the target in a field path's start whose line is the local (`zeile.besuch
 * -> datum` → `position.besuch`): the target's `partOf` must name the header the local's
 * `statement` names, else the start would lose it with the local (`part_references`: `element`,
 * `part` = the header's key, `file` of the reference); a field of the target with the header's
 * id would hide the header (`shadowed_reference`: `element` = the header's key).
 */
function targetHeaderId(
  linked: Pick<LinkedWorkspace, "files">,
  operation: MapLocal,
  site: Required<ReferenceSite>,
  statement: ast.HeaderStatement,
  target: KeyedDeclaration,
): string | EditFailure {
  const header = statement.target?.ref;
  const key = header === undefined ? undefined : elementKeyOf(header);
  if (
    header === undefined ||
    key === undefined ||
    !ast.isTransactionData(target) ||
    target.statements.find(ast.isHeaderStatement)?.target?.ref !== header
  ) {
    const file = linked.files.find((candidate) => candidate.ast === rootOf(site.node))?.file;
    return editFailure("part_references", {
      element: operation.local,
      part: key ?? operation.local,
      file: file ?? "",
    });
  }
  if (ownFields(target).some((field) => field.name === header.name)) {
    return editFailure("shadowed_reference", { element: key });
  }
  return header.name;
}

/**
 * The key of the first field (file, then source order) that a reference by a field's id (a
 * `unit <field>`, a `->` hop) would no longer name after the map, or `undefined`. Such an id is
 * looked up in a record's chain of headers (`recordFields`): the map puts the target in the
 * local's place in every chain (a line's `partOf`, a hop after a segment that references the
 * local) with the target's own headers behind it, and gives the target the fields that move into
 * it. An id that then reaches another field (a namesake in the target's header: an order date
 * turning into the archive date, without any finding) refuses the map; the key is the field the
 * reference should keep naming. References inside the local count only in the fields that move.
 */
function switchedField(
  linked: Pick<LinkedWorkspace, "files">,
  local: KeyedDeclaration,
  target: KeyedDeclaration,
  deleted: ReadonlySet<AstNode>,
  fields: CarriedFields,
): ElementKey | undefined {
  if (!isRecord(local) || !isRecord(target)) return undefined;
  const moving = [...fields.moves.values()].flat();
  const keyAfter = (field: ast.DataField) => fields.keys.get(field) ?? elementKeyOf(field);
  for (const { ast: root } of linked.files) {
    for (const node of AstUtils.streamAst(root)) {
      if (deleted.has(node) && !moving.some((field) => isInside(node, field))) continue;
      const site = ast.isPathHop(node) || ast.isFieldUnitStatement(node) ? node : undefined;
      if (site === undefined) continue;
      const lookup = ast.isPathHop(site) ? hopObject(site) : enclosingRecord(site);
      const field = site.target?.ref;
      if (lookup === undefined || !ast.isDataField(field)) continue;
      const before = headerChain(lookup, undefined, undefined);
      if (!before.includes(local) && !before.includes(target)) continue;
      const expected = keyAfter(field);
      const after = headerChain(lookup === local ? target : lookup, local, target)
        .flatMap((record) =>
          record === target ? [...ownFields(target), ...moving] : ownFields(record),
        )
        .find((candidate) => candidate.name === field.name);
      if (expected !== undefined && (after === undefined || keyAfter(after) !== expected)) {
        return expected;
      }
    }
  }
  return undefined;
}

/** `true` for master data and transaction data: the records whose fields a map carries. */
function isRecord(node: AstNode): node is RecordObject {
  return ast.isMasterData(node) || ast.isTransactionData(node);
}

/**
 * A record and its headers (`partOf`), in `recordFields`' order; with `local` and `target`, as
 * after the map: a header that is the local is the target, whose own headers follow.
 */
function headerChain(
  record: RecordObject,
  local: AstNode | undefined,
  target: RecordObject | undefined,
): RecordObject[] {
  const chain: RecordObject[] = [];
  for (
    let current: RecordObject | undefined = record;
    current !== undefined && !chain.includes(current);
    current = ast.isTransactionData(current) ? headerAfter(current, local, target) : undefined
  ) {
    chain.push(current);
  }
  return chain;
}

function headerAfter(
  record: ast.TransactionData,
  local: AstNode | undefined,
  target: RecordObject | undefined,
): RecordObject | undefined {
  const header = record.statements.find(ast.isHeaderStatement)?.target?.ref;
  if (header !== undefined && header === local) return target;
  return ast.isTransactionData(header) ? header : undefined;
}

/** The record whose fields a `unit <field>` statement names one of: its field's object. */
function enclosingRecord(node: AstNode): RecordObject | undefined {
  let current: AstNode | undefined = node;
  while (current !== undefined && !ast.isDataField(current)) current = current.$container;
  const owner = current?.$container;
  if (ast.isAttributeGroup(owner)) return owner.$container;
  return owner !== undefined && isRecord(owner) ? owner : undefined;
}

/** The local's fields the map carries, by their new keys, and the ones that move into the target. */
interface CarriedFields {
  readonly keys: ReadonlyMap<ast.DataField, FieldKey>;
  readonly moves: ReadonlyMap<FieldHolder, readonly ast.DataField[]>;
}

/**
 * The fields of a local master-data object or transaction data that the target takes: the ones
 * of an id the target's record has (no move), and the ones that have a place in it (`moves`): the
 * target's group of the field's group id, else a target without groups.
 */
function carriedFields(local: KeyedDeclaration, target: KeyedDeclaration): CarriedFields {
  const keys = new Map<ast.DataField, FieldKey>();
  const moves = new Map<FieldHolder, ast.DataField[]>();
  const records =
    (ast.isMasterData(local) && ast.isMasterData(target)) ||
    (ast.isTransactionData(local) && ast.isTransactionData(target));
  if (!records) return { keys, moves };
  const prefix = fieldKeyPrefix(target);
  if (prefix === undefined) return { keys, moves };
  const ids = new Set(ownFields(target).map((field) => field.name));
  for (const field of ownFields(local)) {
    const key = `${prefix}.${field.name}` as FieldKey;
    if (ids.has(field.name)) {
      keys.set(field, key);
      continue;
    }
    const place = fieldPlace(field, target);
    if (place === undefined) continue;
    keys.set(field, key);
    const list = moves.get(place);
    if (list === undefined) moves.set(place, [field]);
    else list.push(field);
  }
  return { keys, moves };
}

/** Where a local field goes in the target: its group's namesake, else a target without groups. */
function fieldPlace(
  field: ast.DataField,
  target: ast.MasterData | ast.TransactionData,
): FieldHolder | undefined {
  if (ast.isTransactionData(target)) return target;
  const container = field.$container;
  if (ast.isAttributeGroup(container)) {
    const group = target.groups.find((candidate) => candidate.name === container.name);
    if (group !== undefined) return group;
  }
  return target.groups.length === 0 ? target : undefined;
}

/**
 * The insertions of the fields that move into the target, one per holder: each field's text as it
 * reads at its new place (`movedDeclaration`), its references rewritten from there.
 */
function movedFields(
  linked: Pick<LinkedWorkspace, "files">,
  operation: MapLocal,
  local: KeyedDeclaration,
  fields: CarriedFields,
): FileEdits[] | EditFailure {
  const files: FileEdits[] = [];
  for (const [place, moved] of fields.moves) {
    const root = rootOf(place);
    const target = linked.files.find((candidate) => candidate.ast === root);
    if (target === undefined) return editFailure("not_found", { element: operation.target });
    const lines: SnippetLine[] = [];
    for (const field of moved) {
      const edits = movedFieldEdits(linked, operation, local, field, place, fields.keys);
      if (isEditFailure(edits)) return edits;
      lines.push(...movedDeclaration(field, edits, { unit: sourceTextOf(place).unit }));
    }
    files.push({
      file: target.file,
      edits: insertStatement(place, lines, fieldAnchor(place), { multilineBlock: true }),
    });
  }
  return files;
}

/**
 * The edits of a moving field's references: `references` to the local names the target, another
 * reference is written from the target holder; a `unit` names a field of the local that the map
 * does not carry is `part_references`, a reference to another department-scoped element
 * `depends_on_local` (the target is in the catalog).
 */
function movedFieldEdits(
  linked: Pick<LinkedWorkspace, "files">,
  operation: MapLocal,
  local: KeyedDeclaration,
  field: ast.DataField,
  place: FieldHolder,
  carried: ReadonlyMap<ast.DataField, FieldKey>,
): TextEdit[] | EditFailure {
  const edits: TextEdit[] = [];
  for (const node of AstUtils.streamAst(field)) {
    for (const { reference, container, property, index } of AstUtils.streamReferences(node)) {
      if (!isReference(reference)) continue;
      const named = namedDeclaration(linked, reference, container);
      if (named === undefined) continue;
      if (ast.isDataField(named)) {
        const part = elementKeyOf(named);
        if (!carried.has(named) && isInside(named, local) && part !== undefined) {
          return editFailure("part_references", {
            element: operation.local,
            part,
            file: linked.files.find((candidate) => candidate.ast === rootOf(field))?.file ?? "",
          });
        }
        continue;
      }
      const key = named === local ? operation.target : elementKeyOf(named);
      if (key === undefined) continue;
      if (named !== local && scopingDepartment(named) !== undefined) {
        return editFailure("depends_on_local", { element: carried.get(field) ?? key, local: key });
      }
      const text = referenceText(linked, { node: place }, key);
      if (isEditFailure(text)) return text;
      edits.push(...replaceValue(container, property, text, index));
    }
  }
  return edits;
}

/** The edits per file, one entry per path (the target file may hold rewrites and moved fields). */
function mergedFiles(files: readonly FileEdits[]): FileEdits[] {
  const byFile = new Map<string, TextEdit[]>();
  for (const { file, edits } of files) {
    const list = byFile.get(file);
    if (list === undefined) byFile.set(file, [...edits]);
    else list.push(...edits);
  }
  return [...byFile].map(([file, edits]) => ({ file, edits }));
}

/** The root of the syntax tree that holds `node`. */
function rootOf(node: AstNode): AstNode {
  let current = node;
  while (current.$container !== undefined) current = current.$container;
  return current;
}

/** `true` if `node` is `ancestor` or inside it. */
function isInside(node: AstNode, ancestor: AstNode): boolean {
  for (
    let current: AstNode | undefined = node;
    current !== undefined;
    current = current.$container
  ) {
    if (current === ancestor) return true;
  }
  return false;
}

/**
 * The first reference outside the local (file, then source order) that names one of its parts
 * (`lieferantenbewertung.blatt`, a group of a local masterData; a field the map does not carry), or
 * `undefined`: one that
 * resolves to the part, or one of another namespace than its position accepts whose text names it
 * (`namedDeclaration`).
 */
function referencedPart(
  linked: Pick<LinkedWorkspace, "files">,
  local: KeyedDeclaration,
  deleted: ReadonlySet<AstNode>,
  carried: ReadonlyMap<AstNode, FieldKey>,
): { part: ElementKey; file: string } | undefined {
  for (const { file, ast: root } of linked.files) {
    for (const node of AstUtils.streamAst(root)) {
      if (deleted.has(node)) continue;
      for (const { reference, container } of AstUtils.streamReferences(node)) {
        if (!isReference(reference)) continue;
        const named = namedDeclaration(linked, reference, container);
        if (named === undefined || named === local || !deleted.has(named)) continue;
        if (carried.has(named)) continue;
        const part = elementKeyOf(named);
        if (part !== undefined) return { part, file };
      }
    }
  }
  return undefined;
}
