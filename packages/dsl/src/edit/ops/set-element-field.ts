// `setElementField` and `setProperty` (ADR-0022, ADR-0032): a re-import (and later forms)
// updates one field or one `properties` entry of an existing catalog element instead of
// declaring it again. Each replaces the one statement the builder reads, or inserts one, or
// (`null`, an empty list) removes the field's statements; the id is never touched
// (invariant 3).

import {
  type EditFailure,
  ELEMENT_FIELD_NAMES,
  ELEMENT_FIELDS,
  type ElementField,
  type ElementFieldKind,
  type ElementKey,
  elementFieldKind,
  type FieldKey,
  isSettableProperty,
  type ProcessKey,
  type PropertyTargetKind,
  propertyTargetKind,
  type SetElementField,
  type SetProperty,
  type Trigger,
} from "@c4visual/model";
import type { AstNode } from "langium";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { isIdentifier, referenceKey } from "../../names.js";
import { childrenOf, type DeclarationMatch, statementsOf } from "../declarations.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { stringLiteral, textLiteral } from "../literals.js";
import {
  bracesOf,
  type InsertAnchor,
  insertStatement,
  removeNodes,
  removeValue,
  replaceListItems,
  replaceValue,
  statementAnchor,
} from "../primitives.js";
import { reservedWords } from "../rename.js";
import { blockSnippet, prefixed } from "../snippet.js";
import { sourceTextOf } from "../source-text.js";
import { createWorkspaceEdit, type TextEdit } from "../text-edit.js";
import { catalogReference, catalogReferences } from "./add-catalog.js";
import { triggerLine, valueText } from "./add-local.js";
import {
  FIELD_ORDER,
  isFieldType,
  recordReference,
  uniqueValues,
  unitFieldText,
  valueListEdits,
} from "./field.js";
import { aliasesEdits, listEdits, processTarget, repeatedEdits, scalar } from "./metadata.js";
import { descriptionEdits } from "./set-description.js";
import { declarationToEdit } from "./target.js";

type Workspace = Pick<LinkedWorkspace, "files">;

/** The declaration of each kind (`elementFieldKind`). */
type FieldTarget =
  | ast.System
  | ast.Interface
  | ast.MasterData
  | ast.AttributeGroup
  | ast.TransactionData
  | ast.Capability
  | ast.DataField;

const IS_KIND: { readonly [K in ElementFieldKind]: (node: AstNode) => node is FieldTarget } = {
  system: ast.isSystem,
  interface: ast.isInterface,
  masterData: ast.isMasterData,
  attributeGroup: ast.isAttributeGroup,
  capability: ast.isCapability,
  field: ast.isDataField,
};

type Guard = (node: unknown) => boolean;

/**
 * The order the example writes a kind's statements in (spec §7-§9, the add planners' order),
 * where a new statement goes: after the last child of an earlier rank. A master-data object's
 * groups come before its object-level `consumers` and `attributes`, as in the example.
 */
const ORDER: { readonly [K in ElementFieldKind]: readonly Guard[] } = {
  system: [
    ast.isDescriptionStatement,
    ast.isExternalStatement,
    ast.isCategoryStatement,
    ast.isVendorStatement,
    ast.isOwnerStatement,
    ast.isLevelStatement,
    ast.isSitesStatement,
    ast.isSupportsStatement,
    ast.isTagsStatement,
    ast.isUrlStatement,
    ast.isPropertiesStatement,
  ],
  interface: [
    ast.isDescriptionStatement,
    ast.isMiddlewareStatement,
    ast.isProtocolStatement,
    ast.isFormatStatement,
    ast.isTriggerStatement,
    ast.isCarriesStatement,
    ast.isOwnerStatement,
    ast.isTagsStatement,
    ast.isUrlStatement,
    ast.isPropertiesStatement,
  ],
  masterData: [
    ast.isDescriptionStatement,
    ast.isKeyStatement,
    ast.isOwnerStatement,
    ast.isLeadingStatement,
    ast.isMaintainedByStatement,
    ast.isAttributeGroup,
    ast.isConsumersStatement,
    ast.isAttributesStatement,
    ast.isTagsStatement,
    ast.isUrlStatement,
    ast.isPropertiesStatement,
  ],
  attributeGroup: [
    ast.isDescriptionStatement,
    ast.isLeadingStatement,
    ast.isMaintainedByStatement,
    ast.isConsumersStatement,
    ast.isAttributesStatement,
    ast.isTagsStatement,
    ast.isUrlStatement,
    ast.isPropertiesStatement,
  ],
  // A capability takes `name` only, which inserts no statement.
  capability: [],
  // A field's statements: `key`, `type`, `unit`, `references`, `value`, `description`, …
  field: FIELD_ORDER,
};

/**
 * Sets the one field of `operation` on the catalog system, interface, Stammdaten object,
 * attribute group or (`name` only) capability `element` (`elementFieldKind`,
 * `ELEMENT_FIELDS`):
 *
 * - **Replace or insert:** the field's first statement (the one the builder reads; repeated ones
 *   stay) gets the new value, or a new statement goes after the last statement of an earlier rank
 *   in the example's order (`ORDER`), else first in the block (a brace-less interface or group is
 *   expanded). No edit if the value is the same, however it is written.
 * - **Lists** (`sites`, `tags`, `carries`, `consumers`, `attributes`): the list replaces the old
 *   one; its statements become the first one (spellings and comments of kept items stay), as
 *   `setDepartmentSites` does. On a Stammdaten object, `consumers` and `attributes` are
 *   the object-level statements: the implicit group's, or with groups "uses at least one group"
 *   and the object's own informal list (spec §8).
 * - `name` replaces the display name, never the id (invariant 3); it is the one field a
 *   `data:<id>` of catalog transaction data takes (its `origin` is `setOrigin`'s, ADR-0032 update
 *   2026-11-14). `external: true` writes the
 *   flag, `false` removes every `external`. `description` is `setDescription`'s edit.
 * - **Clear**: `null` on a scalar field and the empty list on a list field remove every
 *   statement of the field (a repeated one would otherwise become the one the builder reads),
 *   keeping the rest of the block as written. No edit when there is none.
 *
 * Refusals: `not_found` (`{ element }`) for an undeclared key, `wrong_kind` (`{ element }`) for a
 * declaration of another kind (an actor, transaction data but for `name`, a local object), `wrong_kind`
 * (`{ element, field }`) for a field outside the kind's list and (`{ element, fields }`) for
 * none or several fields. Values as for the add planners: `category`, `protocol`, `format` a
 * grammar value (`wrong_kind` `{ <field> }`), `owner` a department, `sites` sites, `middleware`
 * a system or module, `carries` data, `consumers` systems, modules, containers or assets
 * (`not_found`, `wrong_kind` `{ element }`); a `middleware`, carried data or consumer that is
 * department-scoped is `depends_on_local` (`{ element, local }`).
 *
 * **A field** (`field:<object>.<field>`, also a department's `local` object's field): its
 * statements in the example's order (`FIELD_ORDER`; a new `description` follows `key`, `type`,
 * `unit`, `references` and the code list, unlike a declaration's). `type` a value of
 * `FIELD_TYPES` (`wrong_kind` `{ type }`); `keyField: true` writes the `key` flag, `false` removes
 * every one; `unit` writes `unit "<unit>"` and `unitField` `unit <field>` (a field of the record or
 * its `partOf` header by its id, `unitFieldText`) into the first `unit`, whichever form it has,
 * and `null` on either removes every `unit`; `values` (the code list) gives the existing `value`
 * statements the new codes and labels in order, drops the surplus and adds the missing ones;
 * `references` a master-data object or transaction data; `aliases` one statement, `caveats` one
 * statement each (as `setMeasureField`). In the catalog, a `references` target that is
 * department-scoped is `depends_on_local`. Idempotent.
 */
export function planSetElementField(linked: Workspace, operation: SetElementField): PlanResult {
  const present = ELEMENT_FIELD_NAMES.filter((field) => operation[field] !== undefined);
  const [field] = present;
  const transactionData =
    field === "name" && present.length === 1 ? renameTarget(linked, operation.element) : undefined;
  if (transactionData !== undefined) {
    const edits = fieldEdits(linked, transactionData.node, "masterData", operation, "name");
    if (isEditFailure(edits)) return edits;
    return createWorkspaceEdit({ files: [{ file: transactionData.file, edits }] });
  }
  const target = fieldTarget(linked, operation.element);
  if (isEditFailure(target)) return target;
  const { kind, match } = target;
  if (field === undefined || present.length > 1) {
    return editFailure("wrong_kind", { element: operation.element, fields: present });
  }
  if (!(ELEMENT_FIELDS[kind] as readonly ElementField[]).includes(field)) {
    return editFailure("wrong_kind", { element: operation.element, field });
  }
  const edits = fieldEdits(linked, match.node, kind, operation, field);
  if (isEditFailure(edits)) return edits;
  return createWorkspaceEdit({ files: [{ file: match.file, edits }] });
}

/**
 * Sets the `properties` entry `key` of the declaration `element` (spec §5; `propertyTargetKind`:
 * the keys of `setElementField`, of any declaration they name but a local object, and a
 * capability, a module, the company, a legal entity, a site or a department, and a process with the keys of `PROCESS_PROPERTIES`): the
 * value of the first entry with the key (the one the builder reads) is replaced, else the entry
 * goes after the last entry of the first `properties` block, else a new `properties` block goes
 * after the element's last statement (one-line in a one-line block). A key that is an identifier
 * and no keyword is written bare, any other quoted. `value: null` removes every entry with the
 * key, and each `properties` block it leaves empty (no edit when there is none). A department's
 * entry is its declaration block's (`declarationToEdit`). `not_found` (`{ element }`),
 * `wrong_kind` (`{ element }`) for a key of another shape, a `data:<a>.<b>` that is no attribute
 * group or an `element:<a>.<b>` that is no module (a local system). Idempotent.
 */
export function planSetProperty(linked: Workspace, operation: SetProperty): PlanResult {
  const kind = propertyTargetKind(operation.element);
  if (kind === undefined || !isSettableProperty(kind, operation.key))
    return editFailure("wrong_kind", { element: operation.element });
  // A process is its department's: one that stands elsewhere is edited by nobody here, as with its status.
  if (kind === "process") {
    const process = processTarget(linked, operation.element as ProcessKey);
    if (isEditFailure(process)) return process;
    const edits = propertyEdits(process.node, operation.key, operation.value);
    return createWorkspaceEdit({ files: [{ file: process.file, edits }] });
  }
  const match = declarationToEdit(linked, operation.element);
  if (match === undefined) return editFailure("not_found", { element: operation.element });
  if (!isPropertyTarget(kind, match.node)) {
    return editFailure("wrong_kind", { element: operation.element });
  }
  const edits = propertyEdits(match.node, operation.key, operation.value);
  return createWorkspaceEdit({ files: [{ file: match.file, edits }] });
}

/**
 * The edits that set the `properties` entry `key` of the declaration `node` to `value` (`null`:
 * remove every entry with the key, and a block left empty), as `planSetProperty` describes. Shared
 * with `archiveProcess` and `restoreProcess` (`archive-process.ts`).
 */
export function propertyEdits(node: AstNode, key: string, value: string | null): TextEdit[] {
  const blocks = statementsOf(node, ast.isPropertiesStatement);
  if (value === null) return propertyRemoval(blocks, key);
  const literal = stringLiteral(value);
  const entry = blocks.flatMap((block) => block.entries).find((candidate) => candidate.key === key);
  if (entry !== undefined) {
    return entry.value === value ? [] : replaceValue(entry, "value", literal);
  }
  const line = `${propertyKey(key)} ${literal}`;
  const [first] = blocks;
  if (first !== undefined) return insertStatement(first, line, "end");
  const snippet = isOneLineBlock(node)
    ? `properties { ${line} }`
    : blockSnippet("properties {", [line]);
  return insertStatement(node, snippet, statementAnchor(node));
}

/** Whether the declaration found for a key of `kind` is one `setProperty` edits. */
function isPropertyTarget(kind: PropertyTargetKind, node: AstNode): boolean {
  switch (kind) {
    case "attributeGroup":
      return ast.isAttributeGroup(node);
    case "module":
      return ast.isModule(node);
    default:
      return true;
  }
}

/**
 * Removes every entry `key` of `blocks`; a block without other entries goes as a whole, unless it
 * holds a comment: then only the entries go and the block keeps the author's comment (#424).
 */
function propertyRemoval(blocks: readonly ast.PropertiesStatement[], key: string): TextEdit[] {
  const removed = blocks.flatMap((block): AstNode[] => {
    const entries = block.entries.filter((entry) => entry.key === key);
    if (entries.length === 0) return [];
    if (entries.length < block.entries.length) return entries;
    const braces = bracesOf(block);
    const commented =
      braces !== undefined &&
      sourceTextOf(block).commentsIn(braces.open.end, braces.close.offset).length > 0;
    return commented ? entries : [block];
  });
  return removeNodes(removed);
}

/** The declaration of `key` if it is catalog transaction data (`data:<id>`), which takes `name`. */
function renameTarget(
  linked: Workspace,
  key: ElementKey,
): DeclarationMatch<ast.TransactionData> | undefined {
  if (elementFieldKind(key) !== "masterData") return undefined;
  const match = declarationToEdit(linked, key);
  if (match === undefined || !ast.isTransactionData(match.node)) return undefined;
  return { file: match.file, node: match.node };
}

/** The declaration of `key` if it is of the kind its shape names. */
function fieldTarget(
  linked: Workspace,
  key: ElementKey,
):
  | { readonly kind: ElementFieldKind; readonly match: DeclarationMatch<FieldTarget> }
  | EditFailure {
  const kind = elementFieldKind(key);
  if (kind === undefined) return editFailure("wrong_kind", { element: key });
  const match = declarationToEdit(linked, key);
  if (match === undefined) return editFailure("not_found", { element: key });
  const { file, node } = match;
  if (!IS_KIND[kind](node)) return editFailure("wrong_kind", { element: key });
  return { kind, match: { file, node } };
}

/** The edits that set `field` on `node`. */
function fieldEdits(
  linked: Workspace,
  node: FieldTarget,
  kind: ElementFieldKind,
  operation: SetElementField,
  field: ElementField,
): TextEdit[] | EditFailure {
  const element = operation.element;
  const anchor = (guard: Guard) => anchorFor(node, kind, guard);
  switch (field) {
    case "name": {
      const name = operation.name ?? "";
      return node.displayName === name
        ? []
        : replaceValue(node, "displayName", stringLiteral(name));
    }
    case "description":
      if (ast.isDataField(node)) {
        return fieldDescriptionEdits(node, operation.description ?? null, anchor);
      }
      return descriptionEdits(
        node,
        statementsOf(node, ast.isDescriptionStatement),
        operation.description ?? null,
      );
    case "vendor":
    case "url":
    case "key":
      return stringField(node, field, operation[field] ?? null, anchor);
    case "category":
    case "protocol":
    case "format": {
      const guard = VALUE_GUARDS[field];
      const statements = statementsOf(node, guard);
      const value = operation[field] ?? null;
      if (value === null) return removeNodes(statements);
      const text = valueText(field, value);
      if (isEditFailure(text)) return text;
      return scalar(
        node,
        statements,
        "value",
        text,
        field,
        statements[0]?.value === value,
        anchor(guard),
      );
    }
    case "level": {
      const statements = statementsOf(node, ast.isLevelStatement);
      const level = operation.level ?? null;
      if (level === null) return removeNodes(statements);
      return scalar(
        node,
        statements,
        "value",
        String(level),
        "level",
        statements[0]?.value === level,
        anchor(ast.isLevelStatement),
      );
    }
    case "owner":
    case "middleware": {
      const key = operation[field];
      if (key === undefined) return [];
      const guard: GuardOf<ast.OwnerStatement | ast.MiddlewareStatement> =
        field === "owner" ? ast.isOwnerStatement : ast.isMiddlewareStatement;
      if (key === null) return removeNodes(statementsOf(node, guard));
      const position = field === "owner" ? "OwnerStatement" : "MiddlewareStatement";
      const text = catalogReference(
        linked,
        node,
        key,
        position,
        field === "middleware" ? element : undefined,
      );
      if (isEditFailure(text)) return text;
      const statements = statementsOf(node, guard);
      const current = statements[0]?.target;
      return scalar(
        node,
        statements,
        "target",
        text,
        field,
        current !== undefined && referenceKey(current) === key,
        anchor(guard),
      );
    }
    case "sites":
    case "carries":
    case "consumers": {
      const keys: readonly ElementKey[] = [...new Set<ElementKey>(operation[field] ?? [])];
      const { guard, position } = LIST_FIELDS[field];
      const texts = catalogReferences(
        linked,
        node,
        keys,
        position,
        field === "sites" ? undefined : element,
      );
      if (isEditFailure(texts)) return texts;
      const statements = statementsOf(node, guard);
      return listEdits(node, statements, keys, texts, field, anchor(guard));
    }
    case "tags":
    case "attributes": {
      const guard = field === "tags" ? ast.isTagsStatement : ast.isAttributesStatement;
      const values = [...new Set(operation[field] ?? [])];
      return stringListEdits(node, guard, field, values, anchor(guard));
    }
    case "external": {
      const statements = statementsOf(node, ast.isExternalStatement);
      if (operation.external !== true) return removeNodes(statements);
      return statements.length > 0
        ? []
        : insertStatement(node, "external", anchor(ast.isExternalStatement));
    }
    case "trigger":
      if (operation.trigger === null)
        return removeNodes(statementsOf(node, ast.isTriggerStatement));
      return triggerEdits(node, operation.trigger, anchor(ast.isTriggerStatement));
    case "type":
    case "keyField":
    case "unit":
    case "unitField":
    case "values":
    case "references":
    case "aliases":
    case "caveats":
      if (!ast.isDataField(node)) return editFailure("wrong_kind", { element, field });
      return dataFieldEdits(linked, node, operation, field, anchor);
  }
}

/** The edits that set one of a field's own statements (`ELEMENT_FIELDS.field`). */
function dataFieldEdits(
  linked: Workspace,
  node: ast.DataField,
  operation: SetElementField,
  field:
    | "type"
    | "keyField"
    | "unit"
    | "unitField"
    | "values"
    | "references"
    | "aliases"
    | "caveats",
  anchor: (guard: Guard) => InsertAnchor,
): TextEdit[] | EditFailure {
  switch (field) {
    case "type": {
      const statements = statementsOf(node, ast.isTypeStatement);
      const type = operation.type ?? null;
      if (type !== null && !isFieldType(type)) return editFailure("wrong_kind", { type });
      return scalar(
        node,
        statements,
        "value",
        type,
        "type",
        statements[0]?.value === type,
        anchor(ast.isTypeStatement),
      );
    }
    case "keyField": {
      const statements = statementsOf(node, ast.isFieldKeyStatement);
      if (operation.keyField !== true) return removeNodes(statements);
      return statements.length > 0
        ? []
        : insertStatement(node, "key", anchor(ast.isFieldKeyStatement));
    }
    case "unit":
    case "unitField": {
      const statements = statementsOf(node, ast.isFieldUnitStatement);
      const value = operation[field] ?? null;
      if (value === null) return removeNodes(statements);
      const [first] = statements;
      const record = ast.isAttributeGroup(node.$container)
        ? node.$container.$container
        : node.$container;
      const text =
        field === "unit" ? stringLiteral(value) : unitFieldText(linked, record, value as FieldKey);
      if (isEditFailure(text)) return text;
      const same =
        field === "unit"
          ? first?.value === value
          : first?.target !== undefined && referenceKey(first.target) === value;
      if (first === undefined) {
        return insertStatement(node, `unit ${text}`, anchor(ast.isFieldUnitStatement));
      }
      if (same) return [];
      return replaceValue(first, first.target !== undefined ? "target" : "value", text);
    }
    case "values":
      return valueListEdits(node, uniqueValues(operation.values), anchor(ast.isValueStatement));
    case "references": {
      const statements = statementsOf(node, ast.isReferencesStatement);
      const key = operation.references ?? null;
      if (key === null) return removeNodes(statements);
      const text = recordReference(linked, node, key, operation.element);
      if (isEditFailure(text)) return text;
      const current = statements[0]?.target;
      return scalar(
        node,
        statements,
        "target",
        text,
        "references",
        current !== undefined && referenceKey(current) === key,
        anchor(ast.isReferencesStatement),
      );
    }
    case "aliases":
      return aliasesEdits(
        node,
        [...new Set(operation.aliases ?? [])],
        anchor(ast.isAliasesStatement),
      );
    case "caveats":
      return repeatedEdits(
        node,
        statementsOf(node, ast.isCaveatStatement),
        "caveat",
        [...new Set(operation.caveats ?? [])],
        anchor(ast.isCaveatStatement),
        { multilineBlock: true },
      );
  }
}

/**
 * A field's `description` (its meaning): the first one gets the value, else a new one goes at its
 * place in `FIELD_ORDER` (after the code list), `null` removes every one; as `descriptionEdits`.
 */
function fieldDescriptionEdits(
  node: ast.DataField,
  description: string | null,
  anchor: (guard: Guard) => InsertAnchor,
): TextEdit[] {
  const statements = statementsOf(node, ast.isDescriptionStatement);
  if (description === null) return removeNodes(statements);
  const value = description.replace(/\r\n?/g, "\n");
  const [first] = statements;
  if (first !== undefined) {
    return first.value === value ? [] : replaceValue(first, "value", textLiteral(value));
  }
  return insertStatement(
    node,
    prefixed("description ", textLiteral(value)),
    anchor(ast.isDescriptionStatement),
  );
}

/** A guard of one statement type, typed as the union it is chosen from. */
type GuardOf<T> = (node: unknown) => node is T;

const VALUE_GUARDS: Readonly<
  Record<
    "category" | "protocol" | "format",
    GuardOf<ast.CategoryStatement | ast.ProtocolStatement | ast.FormatStatement>
  >
> = {
  category: ast.isCategoryStatement,
  protocol: ast.isProtocolStatement,
  format: ast.isFormatStatement,
};

const LIST_FIELDS: Readonly<
  Record<
    "sites" | "carries" | "consumers",
    {
      readonly guard: GuardOf<ast.SitesStatement | ast.CarriesStatement | ast.ConsumersStatement>;
      readonly position: "SitesStatement" | "CarriesStatement" | "ConsumersStatement";
    }
  >
> = {
  sites: { guard: ast.isSitesStatement, position: "SitesStatement" },
  carries: { guard: ast.isCarriesStatement, position: "CarriesStatement" },
  consumers: { guard: ast.isConsumersStatement, position: "ConsumersStatement" },
};

/** `vendor`, `url` or `key "…"`: the first statement's string, a new one or (`null`) none. */
function stringField(
  node: FieldTarget,
  field: "vendor" | "url" | "key",
  value: string | null,
  anchor: (guard: Guard) => InsertAnchor,
): TextEdit[] {
  const guard: GuardOf<ast.VendorStatement | ast.UrlStatement | ast.KeyStatement> =
    field === "vendor"
      ? ast.isVendorStatement
      : field === "url"
        ? ast.isUrlStatement
        : ast.isKeyStatement;
  const statements = statementsOf(node, guard);
  return scalar(
    node,
    statements,
    "value",
    value === null ? null : stringLiteral(value),
    field,
    statements[0]?.value === value,
    anchor(guard),
  );
}

/**
 * `tags "…", …` or `attributes "…", …`: the list replaces the strings of every such
 * statement, in its first one; the empty list removes them.
 */
function stringListEdits(
  node: FieldTarget,
  guard: GuardOf<ast.TagsStatement | ast.AttributesStatement>,
  keyword: "tags" | "attributes",
  values: readonly string[],
  anchor: InsertAnchor,
): TextEdit[] {
  const statements = statementsOf(node, guard);
  if (values.length === 0) return removeNodes(statements);
  const current = statements.flatMap((statement) => statement.values);
  if (current.length === values.length && current.every((value, at) => value === values[at])) {
    return [];
  }
  const texts = values.map(stringLiteral);
  const [first, ...rest] = statements;
  if (first === undefined) return insertStatement(node, `${keyword} ${texts.join(", ")}`, anchor);
  return [...replaceListItems(first, "values", texts), ...removeNodes(rest)];
}

/**
 * `trigger event` or `trigger schedule "…"` in the first `trigger` statement, or a new one; shared
 * with `setReportField`.
 */
export function triggerEdits(
  node: AstNode,
  trigger: Trigger | undefined,
  anchor: InsertAnchor,
): TextEdit[] {
  if (trigger === undefined) return [];
  const [first] = statementsOf(node, ast.isTriggerStatement);
  if (first === undefined) return insertStatement(node, triggerLine(trigger), anchor);
  if (trigger.kind !== "schedule") {
    if (first.value === trigger.kind) return [];
    return [...replaceValue(first, "value", trigger.kind), ...removeValue(first, "schedule")];
  }
  const schedule = stringLiteral(trigger.schedule);
  if (first.value !== "schedule") return replaceValue(first, "value", `schedule ${schedule}`);
  return first.schedule === trigger.schedule ? [] : replaceValue(first, "schedule", schedule);
}

/**
 * Where a new statement of `guard` goes in `node`: after the last child of an earlier rank in
 * `ORDER`, else as the block's first child.
 */
function anchorFor(node: AstNode, kind: ElementFieldKind, guard: Guard): InsertAnchor {
  const order = ORDER[kind];
  const rank = order.indexOf(guard);
  const earlier = childrenOf(node).filter((child) => {
    const index = order.findIndex((candidate) => candidate(child));
    return index >= 0 && index < rank;
  });
  const last = earlier.at(-1);
  return last === undefined ? "start" : { after: last };
}

/** A property key as written: bare when the grammar reads it as an `ID`, else quoted. */
function propertyKey(key: string): string {
  return isIdentifier(key) && !reservedWords().has(key) ? key : stringLiteral(key);
}

/** A block whose braces are on one line (`{ key "x" }`, `{}`). */
function isOneLineBlock(node: AstNode): boolean {
  const braces = bracesOf(node);
  if (braces === undefined) return false;
  const source = sourceTextOf(node);
  return source.lineAt(braces.open.offset) === source.lineAt(braces.close.offset);
}
