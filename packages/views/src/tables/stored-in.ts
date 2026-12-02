import {
  type CompanyModel,
  type DataKey,
  type ElementKey,
  type FieldKey,
  type LandscapeKey,
  type SemanticModel,
  type StoredColumn,
  semanticModel,
} from "@c4visual/model";
import { elementRefs } from "../nodes";
import type { ViewElementRefs } from "../types";
import { columnText, nameOf } from "./labels";

/**
 * „Gespeichert in“ of the field tables of Stammdaten and Bewegungsdaten (docs/product/views.md,
 * „Datenquellen und DWH“): per field of one object, the columns that
 * store it, one line per system, the leading (or origin) system first. The storage is the physical model's
 * (`SemanticModel.physical.storage.fields`): a `references` column is never storage, so it
 * is not listed. This table derives nothing of its own.
 */
export interface StoredIn {
  readonly object: DataKey;
  /** Only the stored fields of the object, by key (a field without a line stays empty). */
  readonly fields: readonly StoredInField[];
  /** The systems, tables and columns the lines name. */
  readonly refs: ViewElementRefs;
}

export interface StoredInField {
  readonly field: FieldKey;
  /** One line per system, in the order of the physical model's storage: leading first, then by column key. */
  readonly systems: readonly StoredInSystem[];
}

/** The columns of one system that store a field. */
export interface StoredInSystem {
  /** The system (at system level); absent for tables whose schema names no system that resolves. */
  readonly system?: LandscapeKey;
  /** The system leads the field's group or creates its records (`leading`). */
  readonly leading: boolean;
  /** The stored columns of the system, in the physical model's order. */
  readonly columns: readonly StoredColumn[];
}

/**
 * „Gespeichert in“ for the fields of `object` (master data or transaction data) from `semantic`
 * (default: `semanticModel(model)`; a caller that has it passes it); `undefined` for any other
 * key.
 */
export function deriveStoredIn(
  model: CompanyModel,
  object: DataKey,
  semantic: SemanticModel = semanticModel(model),
): StoredIn | undefined {
  const element = model.elements[object];
  if (element?.kind !== "masterData" && element?.kind !== "transactionData") return undefined;
  const fields = semantic.physical.storage.fields
    .filter((entry) => {
      const field = model.elements[entry.field];
      return field?.kind === "field" && field.parent === object && entry.columns.length > 0;
    })
    .map((entry): StoredInField => {
      const lines = new Map<LandscapeKey | undefined, StoredColumn[]>();
      for (const column of entry.columns) {
        const line = lines.get(column.system);
        if (line === undefined) lines.set(column.system, [column]);
        else line.push(column);
      }
      return {
        field: entry.field,
        systems: [...lines].map(([system, columns]) => ({
          ...(system === undefined ? {} : { system }),
          leading: columns.some((column) => column.leading),
          columns,
        })),
      };
    });
  const referenced: ElementKey[] = fields.flatMap((field) =>
    field.systems.flatMap((line) => [
      ...(line.system === undefined ? [] : [line.system]),
      ...line.columns.flatMap((column) => [column.column, column.table]),
    ]),
  );
  return { object, fields, refs: elementRefs(model, referenced) };
}

/**
 * The lines of a field's „Gespeichert in“ cell: „ERP · RECHNUNGSKOPF.RECHNUNG_NR“, a system's
 * columns joined with ", " („ERP · RECHNUNGSKOPF.RECHNUNG_NR, RECHNUNGSPOS.RECHNUNG_NR“); none
 * for a field nothing stores.
 */
export function storedInLines(storedIn: StoredIn, field: FieldKey): string[] {
  const entry = storedIn.fields.find((candidate) => candidate.field === field);
  if (entry === undefined) return [];
  const { refs } = storedIn;
  return entry.systems.map((line) => {
    const columns = line.columns.map((column) => columnText(refs, column.column)).join(", ");
    return line.system === undefined ? columns : `${nameOf(refs, line.system)} · ${columns}`;
  });
}
