import { factRoles, semanticIndex } from "../../analysis/semantic-model";
import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import { fieldPathReach, fieldPathText } from "../../field-paths";
import { compareElementKeys, type DataKey } from "../../keys";
import { elementsOfKind } from "../../model";
import { canonicalMapping, tableColumns } from "../../schema-mappings";
import { tableRole } from "../../table-roles";
import type { DataPath } from "../../types/measure";
import { finding, type Rule } from "../rule";

/**
 * C4V-SRC-010 (info, spec §8, spec 1.2, ADR-0040 §4, ADR-0042 §2, §3): a DWH fact table has no
 * column for a role its fact reaches, so the role's dimension cannot be joined to it. The roles are
 * the derived model's (`factRoles`: the paths from the fact's and its headers' fields to a field
 * that references master data or is of `type site` or `legalEntity`, at most `MAX_ROLE_PATH` fields
 * and `MAX_ROLES_PER_FACT` roles). A fact table (`tableRole` `fact`) covers a role of the
 * transaction data it `holds` directly when one of its columns maps the role's path or a shorter
 * part of it from the start (in canonical form, `canonicalMapping`): the customer's column
 * `rechnung.kunde` also joins the customer group behind it (a snowflake through the customer's
 * table), and a `references` column counts (it maps the role its key stands for, ADR-0042 §2). Only
 * the shortest roles without a column are reported: a role behind one already reported is left
 * out. The date fields (`timeRoles`) are C4V-SRC-011's.
 *
 * Params: `table`, `data` (the fact) and `role` (the role's path as the DSL writes it, text). One
 * finding per table and role, at the table.
 */
export const src010: Rule = {
  code: "C4V-SRC-010",
  severity: "info",
  check(model) {
    const index = semanticIndex(model);
    const rolesOf = new Map<DataKey, readonly DataPath[]>();
    const found: Diagnostic[] = [];
    for (const table of elementsOfKind(model, "table")) {
      if (tableRole(model, table) !== "fact") continue;
      const mapped = new Set<string>();
      for (const column of tableColumns(model, table)) {
        if (column.maps === undefined || fieldPathReach(model, column.maps) === undefined) continue;
        mapped.add(pathIdentity(canonicalMapping(model, column.maps)));
      }
      for (const data of [...new Set(table.holds)].sort(compareElementKeys)) {
        const fact = model.elements[data];
        if (fact?.kind !== "transactionData") continue;
        let roles = rolesOf.get(data);
        if (roles === undefined) {
          roles = factRoles(index, fact)
            .map((role) => role.path)
            .sort((a, b) => a.length - b.length);
          rolesOf.set(data, roles);
        }
        const reported = new Set<string>();
        for (const path of roles) {
          const prefixes = path.map((_, end) => pathIdentity(path.slice(0, end + 1)));
          if (prefixes.some((prefix) => mapped.has(prefix) || reported.has(prefix))) continue;
          reported.add(pathIdentity(path));
          found.push(finding(src010, table, { table: table.key, data, role: fieldPathText(path) }));
        }
      }
    }
    return found.sort(compareDiagnostics);
  },
};

/** A field path as one comparable string (field keys contain no blank). */
function pathIdentity(path: DataPath): string {
  return path.join(" ");
}
