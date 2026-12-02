import { masterDataObjects } from "../../analysis/lineage";
import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import { normalizeName } from "../loc/loc-002";
import { finding, type Rule } from "../rule";
import { fieldsByObject } from "./fields";

/**
 * C4V-MD-010 (info, spec §8, spec 1.1): an `attributes` entry of a master-data object or of one of
 * its groups equals the display name of one of the object's fields. The field says the same with
 * a key of its own, so the informal entry can go: "Attribute in Felder umwandeln"
 * (`attributesToFields`) turns the remaining entries into fields. Names compare as
 * C4V-LOC-002 normalizes them (case, umlauts, spaces and punctuation ignored); the field may sit
 * in any group of the object.
 *
 * Only an object with fields is checked, so a workspace without fields gets no finding. One
 * finding per entry (a repeated entry of one block once), at the element that lists it (the
 * object or the group): `data` is that element, `attribute` the entry as written, `field` the
 * field (the smallest key among several of that name).
 */
export const md010: Rule = {
  code: "C4V-MD-010",
  severity: "info",
  check(model) {
    const fields = fieldsByObject(model);
    const findings: Diagnostic[] = [];
    for (const { object, groups } of masterDataObjects(model)) {
      const own = fields.get(object.key) ?? [];
      if (own.length === 0) continue;
      for (const holder of [object, ...groups]) {
        const seen = new Set<string>();
        for (const attribute of holder.attributes) {
          const name = normalizeName(attribute);
          if (name === "" || seen.has(name)) continue;
          seen.add(name);
          const field = own.find((candidate) => normalizeName(candidate.name) === name);
          if (field === undefined) continue;
          findings.push(finding(md010, holder, { data: holder.key, attribute, field: field.key }));
        }
      }
    }
    return findings.sort(compareDiagnostics);
  },
};
