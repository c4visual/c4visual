import { compareDiagnostics } from "../../diagnostic";
import { schemaDialect } from "../../dialect";
import { elementsOfKind } from "../../model";
import { finding, type Rule } from "../rule";

/**
 * C4V-SRC-020 (spec §8, spec 1.2, ADR-0042 §9): a schema has no dialect: no `dialect`, and its
 * `system` is no container whose `technology` the alias table matches (a system such as a SaaS
 * CRM has no technology). MCP and the context pack then give its joins as structured pairs and no
 * SQL text. Reported at the schema (`schema`).
 */
export const src020: Rule = {
  code: "C4V-SRC-020",
  severity: "info",
  check(model) {
    return elementsOfKind(model, "schema")
      .filter((schema) => schemaDialect(model, schema) === undefined)
      .map((schema) => finding(src020, schema, { schema: schema.key }))
      .sort(compareDiagnostics);
  },
};
