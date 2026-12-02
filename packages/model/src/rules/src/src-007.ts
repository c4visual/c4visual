import { factChain } from "../../analysis/semantic-model";
import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import { fieldPathReach } from "../../field-paths";
import { compareElementKeys, type DataKey, type FieldKey } from "../../keys";
import { type CompanyModel, elementsOfKind } from "../../model";
import { canonicalMapping, tableColumns } from "../../schema-mappings";
import { tableRole } from "../../table-roles";
import { finding, type Rule } from "../rule";

/**
 * C4V-SRC-007 (info, spec §8, spec 1.2, ADR-0040 §4, ADR-0042 §2): a DWH fact table carries fewer
 * key fields than the transaction data it holds, so it is aggregated above the data's grain: a row
 * stands for several records, and a measure over it cannot be broken down below what it keeps. The
 * grain is the key fields of the data and of its `partOf` headers (a line's grain is its key fields
 * plus its header's, spec 1.1). A fact table (`tableRole` `fact`) needs, for each transaction data
 * it `holds` directly, a column per key field whose `maps` is that field in canonical form
 * (`canonicalMapping`: `rechnung.nummer` for the header's number; a key field that references
 * master data also as `lagerbestand.material -> nummer`); a `references` column counts (a
 * `STICHTAG_KEY` keeps the Stichtag's grain). Transaction data without key fields is not checked
 * (C4V-MD-008 reports a fact without a key of its own). The grain is read along the chain the
 * derived model reads (`factChain`: the whole chain, cut only at a hostile depth, where the fact
 * says `headersTruncated`), so the rule and `get_fact` name the same grain.
 *
 * Params: `table`, `data` (the transaction data) and `fields` (the key fields without a column, by
 * key). One finding per table and data, at the table.
 */
export const src007: Rule = {
  code: "C4V-SRC-007",
  severity: "info",
  check(model) {
    const keyFields = keyFieldsByObject(model);
    const found: Diagnostic[] = [];
    for (const table of elementsOfKind(model, "table")) {
      if (tableRole(model, table) !== "fact") continue;
      const kept = new Set<FieldKey>();
      for (const column of tableColumns(model, table)) {
        if (column.maps === undefined || fieldPathReach(model, column.maps) === undefined) continue;
        const canonical = canonicalMapping(model, column.maps);
        if (canonical.length === 1) kept.add(canonical[0] as FieldKey);
      }
      for (const data of [...new Set(table.holds)].sort(compareElementKeys)) {
        if (model.elements[data]?.kind !== "transactionData") continue;
        const grain = factChain(model, data).flatMap((key) => keyFields.get(key) ?? []);
        const missing = grain.filter((field) => !kept.has(field)).sort(compareElementKeys);
        if (missing.length === 0) continue;
        found.push(finding(src007, table, { table: table.key, data, fields: missing }));
      }
    }
    return found.sort(compareDiagnostics);
  },
};

/** The key fields each object declares (`key`), by key. */
function keyFieldsByObject(model: CompanyModel): Map<DataKey, FieldKey[]> {
  const byObject = new Map<DataKey, FieldKey[]>();
  for (const field of elementsOfKind(model, "field")) {
    if (!field.keyField) continue;
    const list = byObject.get(field.parent);
    if (list === undefined) byObject.set(field.parent, [field.key]);
    else list.push(field.key);
  }
  return byObject;
}
