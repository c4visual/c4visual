import { compareDiagnostics } from "../../diagnostic";
import { elementsOfKind } from "../../model";
import type { DataField } from "../../types/data";
import { normalizeName } from "../loc/loc-002";
import { finding, type Rule } from "../rule";
import { fieldsByObject } from "./fields";

/**
 * C4V-MD-009 (info, spec §8, spec 1.1): a master-data object has fields, and its `key "…"` label
 * names none of its key fields. The label stays the object's label; the key fields (`key` on a
 * field) say which fields identify a record. A key field matches when its display name or one of
 * its aliases equals the label as C4V-LOC-002 normalizes names (case, umlauts, spaces and
 * punctuation ignored: "Kunden-Nummer" is "Kundennummer"). Flag the field the label names with
 * `key`, or declare it.
 *
 * Only an object with fields and a label is checked: without fields, or with a label that
 * normalizes to nothing, there is nothing to compare (a workspace without fields gets no
 * finding). One finding per object, at the object: `data` is the object, `label`
 * the label as written.
 */
export const md009: Rule = {
  code: "C4V-MD-009",
  severity: "info",
  check(model) {
    const fields = fieldsByObject(model);
    return elementsOfKind(model, "masterData")
      .flatMap((object) => {
        const own = fields.get(object.key) ?? [];
        const label = object.businessKey;
        if (own.length === 0 || label === undefined) return [];
        const wanted = normalizeName(label);
        if (wanted === "" || own.some((field) => namesKeyField(field, wanted))) return [];
        return [finding(md009, object, { data: object.key, label })];
      })
      .sort(compareDiagnostics);
  },
};

/** `true` for a key field whose display name or one of whose aliases normalizes to `wanted`. */
function namesKeyField(field: DataField, wanted: string): boolean {
  return (
    field.keyField && [field.name, ...field.aliases].some((name) => normalizeName(name) === wanted)
  );
}
