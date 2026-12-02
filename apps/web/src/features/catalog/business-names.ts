/**
 * Tables and columns in business words for Management mode (the
 * the design): a table by what it holds „· <System>“ or „· DWH“
 * (`tableBusinessLabel`, the lineage diagram's card titles), a column by the field it maps
 * (`columnBusinessName`); a table or column that maps nothing keeps its physical name. Expert and
 * Key-User modes keep the physical names. The Datenquellen list and the table page read their
 * names here; „Was hängt an diesem System?“ and the lineage diagram use the same helper of
 * `@c4visual/views`, so the names match.
 */
import type { CompanyModel, SchemaKey } from "@c4visual/model";
import { columnBusinessName, tableBusinessLabel } from "@c4visual/views";
import { nameOf, type Translate } from "../views/text";

/** A table's business name in `t`'s language; `undefined` when it maps nothing. */
export function tableBusinessName(
  t: Translate,
  model: CompanyModel,
  table: SchemaKey,
): string | undefined {
  const label = tableBusinessLabel(model, table);
  if (label === undefined) return undefined;
  return "text" in label ? label.text : t(label.key, label.params);
}

/** A table's name as the mode reads it: `business` (Management) its business name, else physical. */
export function tableName(
  t: Translate,
  model: CompanyModel,
  table: SchemaKey,
  business: boolean,
): string {
  return (business ? tableBusinessName(t, model, table) : undefined) ?? nameOf(model, table);
}

/** A column's name as the mode reads it: `business` (Management) the field it maps, else physical. */
export function columnName(model: CompanyModel, column: SchemaKey, business: boolean): string {
  return (business ? columnBusinessName(model, column) : undefined) ?? nameOf(model, column);
}

/**
 * A column outside its own table in Management mode: „Rechnungsnummer · Ausgangsrechnung im
 * ERP“, the field and the table in business words as „Bildet ab“ joins a field and its data
 * (each falls back to its physical name).
 */
export function businessColumnText(t: Translate, model: CompanyModel, column: SchemaKey): string {
  const table = column.slice(0, column.lastIndexOf(".")) as SchemaKey;
  return `${columnName(model, column, true)} · ${tableName(t, model, table, true)}`;
}
