// A field path a planner writes (spec 1.1, ADR-0040 §4): `time`, `by` and `where` of a
// measure. The start is written with `referenceText`, each `->` hop by the field's id, resolved
// as the linker resolves a hop (`scope-levels.ts`: among the fields of the object the segment
// before references), so the written path links to exactly the keys it was given.

import type { DataPath, EditFailure, FieldKey } from "@c4visual/model";
import type { AstNode } from "langium";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { referenceKey } from "../../names.js";
import { recordFields, referencedObject } from "../../scope-levels.js";
import { findDeclaration } from "../declarations.js";
import { editFailure, isEditFailure } from "../failure.js";
import { referenceText } from "../reference-text.js";

type Workspace = Pick<LinkedWorkspace, "files">;

/**
 * The text of the field path `path` written in `node` (a measure): the start field by the
 * shortest dot path that resolves to it there (`rechnung.datum`), then ` -> ` and each further
 * field's id (`rechnung.kunde -> branche`). A line's header form (`rechnungsposition.rechnung ->
 * datum`) is never written: `rechnung.datum` is the same path (ADR-0040 §4).
 *
 * Fails with `not_found` (`{ element }`) for a segment no declaration has, `wrong_kind` for a
 * segment that is no field or a hop that is no field of the object the field before references
 * (also when that field references nothing), and `shadowed_reference` when the start's text or a
 * hop's id resolves to another field there (a line's own field of the header field's id).
 */
export function pathReferenceText(
  linked: Workspace,
  node: AstNode,
  path: DataPath,
): string | EditFailure {
  const [start, ...hops] = path;
  if (start === undefined) return editFailure("wrong_kind", { path: [] });
  const startText = referenceText(linked, { node, type: "PathStartTarget" }, start);
  if (isEditFailure(startText)) return startText;
  const texts = [startText];
  let previous = findDeclaration(linked, start)?.node;
  for (const key of hops) {
    const hop = hopField(linked, previous, key);
    if (isEditFailure(hop)) return hop;
    texts.push(hop.name);
    previous = hop;
  }
  return texts.join(" -> ");
}

/** The field `key` as a hop after `previous`, the field it must be reachable from. */
function hopField(
  linked: Workspace,
  previous: AstNode | undefined,
  key: FieldKey,
): ast.DataField | EditFailure {
  const declaration = findDeclaration(linked, key)?.node;
  if (declaration === undefined) return editFailure("not_found", { element: key });
  if (!ast.isDataField(declaration)) return editFailure("wrong_kind", { element: key });
  const object = referencedObject(previous);
  if (object === undefined) return editFailure("wrong_kind", { element: key });
  const fields = recordFields(object);
  if (!fields.includes(declaration)) return editFailure("wrong_kind", { element: key });
  const resolved = fields.find((field) => field.name === declaration.name);
  return resolved === declaration
    ? declaration
    : editFailure("shadowed_reference", { element: key });
}

/**
 * The keys of a written field path, as the builder reads them (`Measure.time`): the start field
 * (a line's header start names no field and is left out), then each hop's field. `undefined` when
 * a segment does not resolve to a field: such a path never equals a given one.
 */
export function writtenPath(path: ast.FieldPath | undefined): FieldKey[] | undefined {
  if (path === undefined) return undefined;
  const keys: FieldKey[] = [];
  const start = path.start?.ref;
  if (!ast.isHeaderStatement(start)) {
    if (!ast.isDataField(start) || path.start === undefined) return undefined;
    const key = referenceKey(path.start);
    if (key === undefined) return undefined;
    keys.push(key as FieldKey);
  }
  for (const hop of path.hops) {
    if (!ast.isDataField(hop.target?.ref)) return undefined;
    const key = referenceKey(hop.target);
    if (key === undefined) return undefined;
    keys.push(key as FieldKey);
  }
  return keys.length === 0 ? undefined : keys;
}

/** `true` if two paths hold the same keys in the same order. */
export function samePath(a: readonly FieldKey[] | undefined, b: DataPath): boolean {
  return a !== undefined && a.length === b.length && a.every((key, index) => key === b[index]);
}
