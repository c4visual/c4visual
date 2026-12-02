// `addField` and `attributesToFields` (ADR-0022 update 2026-11-28, ADR-0040, spec §8): the
// fields of a record, written without DSL: a field in an attribute group, a master-data object's
// implicit group or transaction data, in the catalog's Stammdaten file or a department's `local`
// data, and „Attribute in Felder umwandeln“, which turns an informal `attributes` list into
// fields. Shared with `setElementField` on a field: the record a key names, the order the example
// writes a field's statements in, and the reference texts of `references` and `unit`.

import {
  type AddField,
  type AttributesToFields,
  type DataKey,
  type EditFailure,
  type ElementKey,
  FIELD_TYPES,
  type FieldKey,
  type FieldValue,
  normalizeName,
} from "@c4visual/model";
import type { AstNode } from "langium";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { elementKeyOf, isIdentifier, referenceKey, scopingDepartment } from "../../names.js";
import { statementPosition } from "../../reference-positions.js";
import { type RecordObject, recordFields } from "../../scope-levels.js";
import { childrenOf, findDeclaration, findDeclarations, statementsOf } from "../declarations.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { stringLiteral, textLiteral } from "../literals.js";
import {
  type InsertAnchor,
  insertAfterValue,
  insertStatement,
  openOneLineBlock,
  removeNodes,
  removeValue,
  replaceNode,
  replaceValue,
} from "../primitives.js";
import { reservedWords } from "../rename.js";
import {
  blockSnippet,
  isMultiline,
  prefixed,
  type Snippet,
  type SnippetLine,
  snippetLines,
} from "../snippet.js";
import { suggestId } from "../suggest-id.js";
import { createWorkspaceEdit, type TextEdit } from "../text-edit.js";
import { aliasesOf, type Guard, repeatedValues, sameList } from "./kpi.js";
import { checkedReference } from "./reference.js";
import { declarationToEdit } from "./target.js";

type Workspace = Pick<LinkedWorkspace, "files">;

/** The declaration that holds fields: an attribute group, a master-data object, transaction data. */
export type FieldHolder = ast.AttributeGroup | ast.MasterData | ast.TransactionData;

/** A holder a `data:` key names, with its file and its object (the record the fields belong to). */
export interface HolderMatch {
  readonly file: string;
  readonly holder: FieldHolder;
  readonly object: RecordObject;
}

/**
 * The order the example writes a field's statements in (spec §8, spec 1.1): where a new
 * statement goes, after the last child of the same or an earlier rank.
 */
export const FIELD_ORDER: readonly Guard[] = [
  ast.isFieldKeyStatement,
  ast.isTypeStatement,
  ast.isFieldUnitStatement,
  ast.isReferencesStatement,
  ast.isValueStatement,
  ast.isDescriptionStatement,
  ast.isAliasesStatement,
  ast.isCaveatStatement,
  ast.isTagsStatement,
  ast.isUrlStatement,
  ast.isPropertiesStatement,
];

/** The order of an attribute group's children (spec §8): its fields after its statements. */
const GROUP_ORDER: readonly Guard[] = [
  ast.isDescriptionStatement,
  ast.isLeadingStatement,
  ast.isMaintainedByStatement,
  ast.isConsumersStatement,
  ast.isAttributesStatement,
  ast.isDataField,
  ast.isTagsStatement,
  ast.isUrlStatement,
  ast.isPropertiesStatement,
];

/** The order of a master-data object without groups: its implicit group's fields come last. */
const IMPLICIT_GROUP_ORDER: readonly Guard[] = [
  ast.isDescriptionStatement,
  ast.isKeyStatement,
  ast.isOwnerStatement,
  ast.isAliasesStatement,
  ast.isCaveatStatement,
  ast.isLeadingStatement,
  ast.isMaintainedByStatement,
  ast.isConsumersStatement,
  ast.isAttributesStatement,
  ast.isDataField,
  ast.isTagsStatement,
  ast.isUrlStatement,
  ast.isPropertiesStatement,
];

/**
 * The order of transaction data (spec §8, the example's `rechnung`, `rechnungsposition` and
 * `lagerbestand`): `origin`, `partOf`, `snapshot`, `aliases`, `caveat`, `grain`, then the fields.
 */
export const TRANSACTION_ORDER: readonly Guard[] = [
  ast.isDescriptionStatement,
  ast.isOriginStatement,
  ast.isHeaderStatement,
  ast.isSnapshotStatement,
  ast.isAliasesStatement,
  ast.isCaveatStatement,
  ast.isGrainStatement,
  ast.isDataField,
  ast.isTagsStatement,
  ast.isUrlStatement,
  ast.isPropertiesStatement,
];

/** The children order of a holder. */
export function holderOrder(holder: FieldHolder): readonly Guard[] {
  if (ast.isAttributeGroup(holder)) return GROUP_ORDER;
  return ast.isMasterData(holder) ? IMPLICIT_GROUP_ORDER : TRANSACTION_ORDER;
}

/**
 * Where a new child of `guard` goes in `node`: after its last child of the same or an earlier
 * rank in `order` (so after the statements of its own kind), else as the block's first child (a
 * brace-less declaration is expanded).
 */
export function anchorUpTo(node: AstNode, order: readonly Guard[], guard: Guard): InsertAnchor {
  const rank = order.indexOf(guard);
  const earlier = childrenOf(node).filter((child) => {
    const index = order.findIndex((candidate) => candidate(child));
    return index >= 0 && index <= rank;
  });
  const last = earlier.at(-1);
  return last === undefined ? "start" : { after: last };
}

/**
 * The holder of fields `data` names: an attribute group, a master-data object without groups (its
 * implicit group) or transaction data, in the catalog or a department's `local` data. `not_found`
 * (`{ element }`) for an undeclared key; `wrong_kind` (`{ element, groups: "named" }`) for a
 * master-data object with groups (an object-level field beside them is C4V-MD-006: a field goes
 * into one of its groups), `wrong_kind` (`{ element }`) for another declaration.
 */
export function fieldHolder(linked: Workspace, data: DataKey): HolderMatch | EditFailure {
  const match = declarationToEdit(linked, data);
  if (match === undefined) return editFailure("not_found", { element: data });
  const { file, node } = match;
  if (ast.isAttributeGroup(node)) return { file, holder: node, object: node.$container };
  if (ast.isMasterData(node)) {
    if (node.groups.length > 0)
      return editFailure("wrong_kind", { element: data, groups: "named" });
    return { file, holder: node, object: node };
  }
  if (ast.isTransactionData(node)) return { file, holder: node, object: node };
  return editFailure("wrong_kind", { element: data });
}

/** The fields an object declares itself (its object-level ones and every group's), in order. */
export function ownFields(object: RecordObject): ast.DataField[] {
  return [
    ...object.fields,
    ...(ast.isMasterData(object) ? object.groups.flatMap((group) => group.fields) : []),
  ]
    .filter((field) => isIdentifier(field.name))
    .sort((a, b) => (a.$cstNode?.offset ?? 0) - (b.$cstNode?.offset ?? 0));
}

/** The key prefix of the object's fields: `field:kunde` for `data:kunde` (ADR-0040). */
export function fieldKeyPrefix(object: RecordObject): string | undefined {
  const key = elementKeyOf(object);
  return key === undefined ? undefined : `field:${key.slice("data:".length)}`;
}

/**
 * Declares `field <id> "<name>"` in the holder `operation.data` (`fieldHolder`): after the
 * holder's last field, else after its statements in the example's order (`holderOrder`).
 * Brace-less without statements, one single-line statement on the field's line (`{ key }`, as the
 * example writes it), more in a block, in the order of `FIELD_ORDER` (`key`, `type`, `unit`,
 * `references`, the `value` lines, `description`, `aliases`, one `caveat` per item; a list item
 * once, an empty list writes nothing, `keyField: false` nothing).
 *
 * The id is `operation.id`, else `suggestId(name, taken, "field")`; taken are the ids of every
 * field of the object, whichever group holds it (fields are keyed per object, ADR-0040). Its key
 * is `field:<object>.<id>`. **Idempotent:** when the id (without `id`: one of the suggestions up
 * to the first free one) names a field of this holder with this display name that already holds
 * every given attribute, the plan is empty. Otherwise a taken `id` fails with `id_taken` (`{ id,
 * element, suggestion }`), a reserved or malformed one with `invalid_id` (`{ id, suggestion }`).
 *
 * References are written from the holder: `references` a master-data object or transaction data
 * (`checkedReference`: `not_found`, `wrong_kind`, `shadowed_reference` `{ element }`), `unitField`
 * a field of the object's record or its `partOf` header, by its id (`unitFieldText`). In the
 * catalog, a referenced department-scoped object is `depends_on_local` (`{ element, local }`).
 * `wrong_kind` (`{ type }`) for a type outside `FIELD_TYPES`, (`{ element: unitField }`) for both
 * a `unit` and a `unitField`.
 */
export function planAddField(linked: Workspace, operation: AddField): PlanResult {
  const match = fieldHolder(linked, operation.data);
  if (isEditFailure(match)) return match;
  const { file, holder, object } = match;
  if (operation.type !== undefined && !isFieldType(operation.type)) {
    return editFailure("wrong_kind", { type: operation.type });
  }
  if (operation.unit !== undefined && operation.unitField !== undefined) {
    return editFailure("wrong_kind", { element: operation.unitField });
  }
  const prefix = fieldKeyPrefix(object);
  if (prefix === undefined) return editFailure("not_found", { element: operation.data });
  const id = newFieldId(linked, operation, holder, object, prefix);
  if (isEditFailure(id) || id === undefined) return id ?? createWorkspaceEdit();
  const key = `${prefix}.${id}` as FieldKey;

  const body: Snippet[] = [];
  if (operation.keyField === true) body.push("key");
  if (operation.type !== undefined) body.push(`type ${operation.type}`);
  if (operation.unit !== undefined) body.push(`unit ${stringLiteral(operation.unit)}`);
  if (operation.unitField !== undefined) {
    const text = unitFieldText(linked, object, operation.unitField);
    if (isEditFailure(text)) return text;
    body.push(`unit ${text}`);
  }
  if (operation.references !== undefined) {
    const text = recordReference(linked, holder, operation.references, key);
    if (isEditFailure(text)) return text;
    body.push(`references ${text}`);
  }
  body.push(...valueLines(uniqueValues(operation.values)));
  if (operation.description !== undefined) {
    body.push(prefixed("description ", textLiteral(operation.description)));
  }
  const aliases = unique(operation.aliases);
  if (aliases.length > 0) body.push(`aliases ${aliases.map(stringLiteral).join(", ")}`);
  for (const caveat of unique(operation.caveats)) body.push(`caveat ${stringLiteral(caveat)}`);

  const header = `field ${id} ${stringLiteral(operation.name)}`;
  const [only] = body;
  const snippet: Snippet =
    body.length === 0
      ? header
      : body.length === 1 && only !== undefined && !isMultiline(only)
        ? `${header} { ${snippetLines(only)[0]?.text ?? ""} }`
        : blockSnippet(`${header} {`, body);
  const edits = insertStatement(holder, snippet, fieldAnchor(holder), { multilineBlock: true });
  return createWorkspaceEdit({ files: [{ file, edits }] });
}

/**
 * Turns the `attributes` of the holder `operation.data` (an attribute group, or a master-data
 * object without groups) into fields: every entry that no field of the object names yet (names
 * compared as C4V-MD-010 compares them, `normalizeName`; a repeated entry once) becomes
 * `field <id> "<entry>"`, the id suggested from the entry and unique in the object, in list order.
 * The new fields take the place of the holder's first `attributes` statement (`replaceNode`), and
 * every other `attributes` statement goes; when every entry names a field already, the statements
 * just go. A holder without `attributes` is no edit (idempotent).
 *
 * Refusals: `fieldHolder`'s (`not_found`, `wrong_kind` `{ element, groups: "named" }` for an
 * object with groups, whose object-level `attributes` would become fields beside them,
 * C4V-MD-006), and `wrong_kind` (`{ element }`) for transaction data, which has no `attributes`.
 */
export function planAttributesToFields(
  linked: Workspace,
  operation: AttributesToFields,
): PlanResult {
  const match = fieldHolder(linked, operation.data);
  if (isEditFailure(match)) return match;
  const { file, holder, object } = match;
  if (ast.isTransactionData(holder)) return editFailure("wrong_kind", { element: operation.data });
  const statements = statementsOf(holder, ast.isAttributesStatement);
  const [first, ...rest] = statements;
  if (first === undefined) return createWorkspaceEdit();

  const fields = ownFields(object);
  const named = new Set(fields.map((field) => normalizeName(field.displayName)));
  const taken = new Set(fields.map((field) => field.name));
  const seen = new Set<string>();
  const lines: SnippetLine[] = [];
  for (const entry of statements.flatMap((statement) => statement.values)) {
    const name = normalizeName(entry);
    const identity = name === "" ? entry : name;
    if (named.has(name) && name !== "") continue;
    if (seen.has(identity)) continue;
    seen.add(identity);
    const id = suggestId(entry, taken, "field");
    taken.add(id);
    lines.push({ depth: 0, text: `field ${id} ${stringLiteral(entry)}` });
  }
  // Several new lines in a one-line block open it (as `addField` does), in one edit.
  const opened =
    lines.length > 1
      ? openOneLineBlock(
          holder,
          new Map<AstNode, readonly string[]>([
            [first, lines.map((line) => line.text)],
            ...rest.map((statement): [AstNode, readonly string[]] => [statement, []]),
          ]),
        )
      : undefined;
  const edits =
    opened !== undefined
      ? opened
      : lines.length === 0
        ? removeNodes(statements)
        : [
            ...replaceNode(first, lines.length === 1 ? (lines[0]?.text ?? "") : lines),
            ...removeNodes(rest),
          ];
  return createWorkspaceEdit({ files: [{ file, edits }] });
}

/** Where a new field goes in its holder: after its last field, else after its statements. */
export function fieldAnchor(holder: FieldHolder): InsertAnchor {
  const last = holder.fields.at(-1);
  if (last !== undefined) return { after: last };
  return anchorUpTo(holder, holderOrder(holder), ast.isDataField);
}

/**
 * The id of the new field, `undefined` when the holder already declares it as the operation
 * describes (the plan is empty), or the refusal.
 */
function newFieldId(
  linked: Workspace,
  operation: AddField,
  holder: FieldHolder,
  object: RecordObject,
  prefix: string,
): string | EditFailure | undefined {
  const taken = new Set(ownFields(object).map((field) => field.name));
  const applied = (id: string) => {
    const existing = findDeclarations(linked, `${prefix}.${id}` as FieldKey)[0]?.node;
    return (
      existing !== undefined &&
      ast.isDataField(existing) &&
      existing.$container === holder &&
      existing.displayName === operation.name &&
      holdsField(existing, operation)
    );
  };
  const base = suggestId(operation.name, new Set(), "field");
  const candidates =
    operation.id === undefined ? [base, ...takenSuffixes(base, taken)] : [operation.id];
  if (candidates.some(applied)) return undefined;
  const id = operation.id ?? suggestId(operation.name, taken, "field");
  const invalid = !isIdentifier(id) || reservedWords().has(id);
  if (!invalid && !taken.has(id)) return id;
  return editFailure(invalid ? "invalid_id" : "id_taken", {
    id,
    ...(invalid ? {} : { element: `${prefix}.${id}` }),
    suggestion: suggestId(id, taken, "field"),
  });
}

/** `<base>_2`, `<base>_3`, … while taken, as `suggestId` counts. */
function takenSuffixes(base: string, taken: ReadonlySet<string>): string[] {
  const ids: string[] = [];
  for (let suffix = 2; taken.has(`${base}_${suffix}`); suffix++) ids.push(`${base}_${suffix}`);
  return ids;
}

/** `true` if the field already holds every attribute the operation gives. */
function holdsField(field: ast.DataField, operation: AddField): boolean {
  const first = <T extends AstNode>(guard: (node: unknown) => node is T) =>
    statementsOf(field, guard)[0];
  const unit = first(ast.isFieldUnitStatement);
  const references = first(ast.isReferencesStatement);
  const keyed = statementsOf(field, ast.isFieldKeyStatement).length > 0;
  return (
    (operation.description === undefined ||
      first(ast.isDescriptionStatement)?.value === operation.description.replace(/\r\n?/g, "\n")) &&
    (operation.type === undefined || first(ast.isTypeStatement)?.value === operation.type) &&
    (operation.keyField === undefined || keyed === operation.keyField) &&
    (operation.unit === undefined || unit?.value === operation.unit) &&
    (operation.unitField === undefined ||
      (unit?.target !== undefined && referenceKey(unit.target) === operation.unitField)) &&
    (operation.references === undefined ||
      (references !== undefined && referenceKey(references.target) === operation.references)) &&
    holdsList(
      fieldValues(field).map(valueIdentity),
      uniqueValues(operation.values).map(valueIdentity),
    ) &&
    holdsList(aliasesOf(field), unique(operation.aliases)) &&
    holdsList(repeatedValues(field, ast.isCaveatStatement), unique(operation.caveats))
  );
}

function holdsList(current: readonly string[], given: readonly string[]): boolean {
  return given.length === 0 || sameList(current, given);
}

/** `true` for a `type` of the closed set (spec §8, spec 1.1). */
export function isFieldType(value: string): boolean {
  return (FIELD_TYPES as readonly string[]).includes(value);
}

/** The code list a field declares (its `value` statements), in order. */
export function fieldValues(field: ast.DataField): FieldValue[] {
  return statementsOf(field, ast.isValueStatement).map((statement) =>
    statement.label === undefined
      ? { code: statement.code }
      : { code: statement.code, label: statement.label },
  );
}

function valueIdentity(value: FieldValue): string {
  return JSON.stringify([value.code, value.label ?? null]);
}

/** The values once per code (the first one), in order. */
export function uniqueValues(values: readonly FieldValue[] | undefined): FieldValue[] {
  const seen = new Set<string>();
  return (values ?? []).filter((value) => {
    if (seen.has(value.code)) return false;
    seen.add(value.code);
    return true;
  });
}

/** One `value "<code>" "<label>"` line per value. */
function valueLines(values: readonly FieldValue[]): string[] {
  return values.map((value) => valueLine(value));
}

function valueLine(value: FieldValue): string {
  const label = value.label === undefined ? "" : ` ${stringLiteral(value.label)}`;
  return `value ${stringLiteral(value.code)}${label}`;
}

/**
 * The code list `values` on the field (`setElementField`): the existing `value` statements take
 * the new codes and labels in order (an unchanged one keeps its text), the surplus ones go, the
 * missing ones follow the last one (else go to `anchor`); the empty list removes them.
 */
export function valueListEdits(
  field: ast.DataField,
  values: readonly FieldValue[],
  anchor: InsertAnchor,
): TextEdit[] {
  const statements = statementsOf(field, ast.isValueStatement);
  if (values.length === 0) return removeNodes(statements);
  const edits: TextEdit[] = [];
  statements.forEach((statement, index) => {
    const value = values[index];
    if (value === undefined) return;
    if (statement.code !== value.code) {
      edits.push(...replaceValue(statement, "code", stringLiteral(value.code)));
    }
    if (statement.label === value.label) return;
    if (value.label === undefined) edits.push(...removeValue(statement, "label"));
    else if (statement.label === undefined) {
      edits.push(...insertAfterValue(statement, "code", stringLiteral(value.label)));
    } else edits.push(...replaceValue(statement, "label", stringLiteral(value.label)));
  });
  edits.push(...removeNodes(statements.slice(values.length)));
  const added = values.slice(statements.length).map(valueLine);
  if (added.length > 0) {
    const last = statements.at(-1);
    const snippet: Snippet =
      added.length === 1 ? (added[0] ?? "") : added.map((text) => ({ depth: 0, text }));
    edits.push(
      ...insertStatement(field, snippet, last === undefined ? anchor : { after: last }, {
        multilineBlock: added.length > 1,
      }),
    );
  }
  return edits;
}

/**
 * The reference text of `key` (a master-data object or transaction data: `references`; a header:
 * `partOf`) written in `site`, a holder or a field (`checkedReference`). In the catalog a
 * department-scoped target (a `local` object) is `depends_on_local` (`{ element: declaring,
 * local }`): the catalog must not depend on a department's elements.
 */
export function recordReference(
  linked: Workspace,
  site: AstNode,
  key: DataKey,
  declaring: ElementKey,
  position: "ReferencesStatement" | "HeaderStatement" = "ReferencesStatement",
): string | EditFailure {
  const text = checkedReference(linked, { node: site }, key, statementPosition(position));
  if (isEditFailure(text)) return text;
  if (scopingDepartment(owningDeclaration(site)) !== undefined) return text;
  const target = findDeclaration(linked, key);
  if (target !== undefined && scopingDepartment(target.node) !== undefined) {
    return editFailure("depends_on_local", { element: declaring, local: key });
  }
  return text;
}

/** The innermost keyed declaration at or around `node` (for a group or field: itself). */
function owningDeclaration(node: AstNode): AstNode {
  for (
    let current: AstNode | undefined = node;
    current !== undefined;
    current = current.$container
  ) {
    if (elementKeyOf(current) !== undefined) return current;
  }
  return node;
}

/**
 * The text of a field's `unit <field>`: the id of `key`, a field of `record` or of its `partOf`
 * header, if that id resolves to it there (`recordFields`, innermost first: a field of the record
 * hides a header's of the same id). `not_found` (`{ element }`) for an undeclared key, `wrong_kind`
 * (`{ element }`) for a declaration that is no field or a field outside the record and its
 * headers, `shadowed_reference` (`{ element }`) for a header's field that a field of the record
 * hides.
 */
export function unitFieldText(
  linked: Workspace,
  record: RecordObject,
  key: FieldKey,
): string | EditFailure {
  const declared = findDeclaration(linked, key)?.node;
  if (declared === undefined) return editFailure("not_found", { element: key });
  if (!ast.isDataField(declared)) return editFailure("wrong_kind", { element: key });
  const fields = recordFields(record);
  if (!fields.includes(declared)) return editFailure("wrong_kind", { element: key });
  const resolved = fields.find((field) => field.name === declared.name);
  if (resolved !== declared) return editFailure("shadowed_reference", { element: key });
  return declared.name;
}

/** The items once each, in their first order. */
function unique<T>(items: readonly T[] | undefined): T[] {
  return [...new Set(items ?? [])];
}
