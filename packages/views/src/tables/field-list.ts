import {
  type AttributeGroup,
  type CompanyModel,
  compareElementKeys,
  type DataField,
  type DataKey,
  type ElementKey,
  elementsOfKind,
  type FieldKey,
  type FieldType,
  type FieldValue,
  type SourceLocation,
} from "@c4visual/model";
import { compareStrings } from "../compare";
import { compact } from "../graph-builder";
import { elementRefs } from "../nodes";
import type { ViewElementRefs } from "../types";

/**
 * The fields of one master-data object or one record (transaction data), per group
 * (docs/product/views.md, „Kennzahlen und Daten“): Feld · Typ · Schlüssel · Verweis
 * auf · Werte · Bedeutung. Read from the fields as declared (spec 1.1); a table, not a graph
 * (ADR-0015). Code lists are the declared ones, never records.
 */
export interface FieldList {
  readonly object: DataKey;
  readonly kind: "masterData" | "transactionData";
  /** A record's header (`partOf`), whose own fields its page lists. */
  readonly header?: DataKey;
  /**
   * Master data: every explicit group by name, then key, or the one implicit group of an object
   * without groups; then the fields declared beside explicit groups (C4V-MD-006), if any.
   * Transaction data: one entry without group.
   */
  readonly groups: readonly FieldListGroup[];
  /** Every key the list references that resolves: the object, its groups, fields, references. */
  readonly refs: ViewElementRefs;
}

export interface FieldListGroup {
  /**
   * The attribute group: an explicit group, or the object itself for its implicit group. Absent
   * for transaction data and for fields beside explicit groups (C4V-MD-006).
   */
  readonly group?: DataKey;
  /** In source order (file, position), then by key; may be empty for an explicit group. */
  readonly fields: readonly FieldListRow[];
}

export interface FieldListRow {
  readonly field: FieldKey;
  readonly name: string;
  /** Other names the business uses, in source order. */
  readonly aliases: readonly string[];
  /** `type`; absent when not written. */
  readonly type?: FieldType;
  /** A key field (`key`): the Schlüssel column. */
  readonly key: boolean;
  /** What it `references` (Verweis auf): master data or other transaction data. */
  readonly references?: DataKey;
  /** The declared code list (Werte), in source order. */
  readonly values: readonly FieldValue[];
  /** `unit` as written. */
  readonly unit?: string;
  /** The field holding the unit (`unit waehrung`). */
  readonly unitField?: FieldKey;
  /** `description`: the Bedeutung column. */
  readonly description?: string;
  /** Pitfalls of reading the field (`caveat`), in source order. */
  readonly caveats: readonly string[];
  /** The declaration block, for the Expert source link. */
  readonly declaredAt: SourceLocation;
}

/**
 * The field list of `object` (a master-data or transaction-data key); `undefined` for any other
 * key. Groups are sorted by name with `compareNames` (default: code units; a page passes its
 * locale's collator), then by key.
 */
export function deriveFieldList(
  model: CompanyModel,
  object: DataKey,
  compareNames: (a: string, b: string) => number = compareStrings,
): FieldList | undefined {
  const element = model.elements[object];
  if (element?.kind !== "masterData" && element?.kind !== "transactionData") return undefined;
  const fields = elementsOfKind(model, "field")
    .filter((field) => field.parent === object)
    .sort(sourceOrder);
  let groups: FieldListGroup[];
  if (element.kind === "transactionData") {
    groups = [{ fields: fields.map(fieldRow) }];
  } else {
    const explicit = elementsOfKind(model, "attributeGroup")
      .filter((group) => group.parent === object)
      .sort(
        (a: AttributeGroup, b: AttributeGroup) =>
          compareNames(a.name, b.name) || compareElementKeys(a.key, b.key),
      );
    if (explicit.length === 0) {
      groups = [{ group: object, fields: fields.map(fieldRow) }];
    } else {
      const known = new Set(explicit.map((group) => group.key));
      const beside = fields.filter((field) => field.group === undefined || !known.has(field.group));
      groups = [
        ...explicit.map((group) => ({
          group: group.key,
          fields: fields.filter((field) => field.group === group.key).map(fieldRow),
        })),
        ...(beside.length === 0 ? [] : [{ fields: beside.map(fieldRow) }]),
      ];
    }
  }
  const header =
    element.kind === "transactionData" &&
    element.partOf !== undefined &&
    model.elements[element.partOf]?.kind === "transactionData"
      ? element.partOf
      : undefined;
  const referenced: ElementKey[] = [
    object,
    ...(header === undefined ? [] : [header]),
    ...groups.flatMap((group) => [
      ...(group.group === undefined ? [] : [group.group]),
      ...group.fields.flatMap((row) => [
        row.field,
        ...(row.references === undefined ? [] : [row.references]),
        ...(row.unitField === undefined ? [] : [row.unitField]),
      ]),
    ]),
  ];
  return compact({
    object,
    kind: element.kind,
    header,
    groups,
    refs: elementRefs(model, referenced),
  });
}

/** By file, then position in it, then key: the order the author wrote the fields in. */
function sourceOrder(a: DataField, b: DataField): number {
  const at = a.provenance.range.start;
  const bt = b.provenance.range.start;
  return (
    compareStrings(a.provenance.file, b.provenance.file) ||
    at.line - bt.line ||
    at.character - bt.character ||
    compareElementKeys(a.key, b.key)
  );
}

function fieldRow(field: DataField): FieldListRow {
  return compact({
    field: field.key,
    name: field.name,
    aliases: field.aliases,
    type: field.type,
    key: field.keyField,
    references: field.references,
    values: field.values,
    unit: field.unit,
    unitField: field.unitField,
    description: field.description,
    caveats: field.caveats,
    declaredAt: { file: field.provenance.file, range: field.provenance.range },
  });
}
