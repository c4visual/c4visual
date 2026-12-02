import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import { foldIdentifier, schemaDialect } from "../../dialect";
import type { SchemaKey } from "../../keys";
import { elementsOfKind } from "../../model";
import { compareSourceLocations, selectionOf } from "../../source";
import type { PhysicalColumn, PhysicalTable } from "../../types/schema";
import type { SqlDialect } from "../../types/values";
import { finding, type Rule } from "../rule";

/**
 * C4V-SRC-008 (spec §8, spec 1.2, ADR-0042 §1): two tables of a schema, or two columns of a
 * table, have the same physical name, compared in the schema dialect's folded case
 * (`foldIdentifier`): SQL Server and an unknown dialect compare case-insensitively, Oracle and DB2
 * fold to upper case, and on PostgreSQL two names that differ only in case are distinct. The
 * first declaration (by file, then position) keeps the name; each later one is reported at its
 * identifier (`element`) with the one it collides with (`first`).
 */
export const src008: Rule = {
  code: "C4V-SRC-008",
  severity: "error",
  check(model) {
    const dialects = new Map<SchemaKey, SqlDialect | undefined>(
      elementsOfKind(model, "schema").map((schema) => [schema.key, schemaDialect(model, schema)]),
    );
    const tables = elementsOfKind(model, "table");
    const schemaOfTable = new Map<SchemaKey, SchemaKey>(
      tables.map((table) => [table.key, table.parent]),
    );
    const dialectOf = (element: PhysicalTable | PhysicalColumn): SqlDialect | undefined =>
      dialects.get(
        (element.kind === "table" ? element.parent : schemaOfTable.get(element.parent)) ??
          element.parent,
      );
    const elements = [...tables, ...elementsOfKind(model, "column")].sort((a, b) =>
      compareSourceLocations(selectionOf(a.provenance), selectionOf(b.provenance)),
    );
    const seen = new Map<string, PhysicalTable | PhysicalColumn>();
    const found: Diagnostic[] = [];
    for (const element of elements) {
      const name = `${element.parent}\u0000${foldIdentifier(element.name, dialectOf(element))}`;
      const first = seen.get(name);
      if (first === undefined) seen.set(name, element);
      else found.push(finding(src008, element, { element: element.key, first: first.key }));
    }
    return found.sort(compareDiagnostics);
  },
};
