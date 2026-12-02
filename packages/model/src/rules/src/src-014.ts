import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import { foldIdentifier, schemaDialect } from "../../dialect";
import { elementsOfKind } from "../../model";
import { compareSourceLocations, selectionOf } from "../../source";
import type { PhysicalSchema } from "../../types/schema";
import { finding, type Rule } from "../rule";

/**
 * C4V-SRC-014 (spec §8, spec 1.2, ADR-0042 §1): two `schema` blocks for the same system or
 * container, database and physical schema. A block is exactly one physical schema, so the second
 * says the same twice. The `system` keys compare as written (two containers are two database
 * servers); the database and the schema name compare in the block's dialect's folded case
 * (`foldIdentifier`), and a missing database is one value. The first block (by file, then
 * position) is kept; each later one is reported at its identifier (`schema`) with the first
 * (`first`). A schema without `system` is never compared.
 */
export const src014: Rule = {
  code: "C4V-SRC-014",
  severity: "error",
  check(model) {
    const seen = new Map<string, PhysicalSchema>();
    const found: Diagnostic[] = [];
    const schemas = [...elementsOfKind(model, "schema")].sort((a, b) =>
      compareSourceLocations(selectionOf(a.provenance), selectionOf(b.provenance)),
    );
    for (const schema of schemas) {
      if (schema.system === undefined) continue;
      const dialect = schemaDialect(model, schema);
      const database =
        schema.database === undefined ? "" : `=${foldIdentifier(schema.database, dialect)}`;
      const identity = [schema.system, database, foldIdentifier(schema.name, dialect)].join(
        "\u0000",
      );
      const first = seen.get(identity);
      if (first === undefined) seen.set(identity, schema);
      else found.push(finding(src014, schema, { schema: schema.key, first: first.key }));
    }
    return found.sort(compareDiagnostics);
  },
};
