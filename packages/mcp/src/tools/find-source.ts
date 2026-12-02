import { type FieldKey, findSource } from "@c4visual/model";
import { z } from "zod";
import { namesOf } from "../format/names";
import { columnLineageOutput, storedColumnOutput } from "../format/physical";
import { resolveElement } from "../search";
import * as out from "./output";
import { defineTool, refArgument, refOf } from "./tool";

/** The successful find_source result, also registered as its MCP output schema. */
export const FindSourceOutputSchema = z.strictObject({
  ...out.refFields,
  field: out.key,
  sources: z
    .array(out.storedColumn)
    .optional()
    .describe(
      "The columns of operational systems' tables that store it, the leading system's first (where it is created and maintained).",
    ),
  dwh: z
    .array(out.storedColumn)
    .optional()
    .describe("The columns of data-warehouse tables that store it, the leading system's first."),
  lineage: z
    .array(out.columnLineage)
    .optional()
    .describe("For each of `dwh`: the columns it is loaded from and the source columns behind it."),
  names: out.names,
});

export type FindSourceOutput = z.infer<typeof FindSourceOutputSchema>;

export const findSourceTool = defineTool({
  name: "find_source",
  title: "Find source",
  description: [
    "Returns where a business field is stored in the physical databases (Woher kommt der Wert?): the columns of the operational systems' tables that store it, the data-warehouse columns that store it and the column lineage between them (loadsFrom, ADR-0042). Use it to read a field from the right column and to prefer the data warehouse for analytics. Only declared structure, never data records.",
    "`field` is a field key or id (e.g. 'field:rechnungsposition.nettowert' or 'rechnungsposition.nettowert'; get_data_object lists an object's fields). A column that is a foreign key to a surrogate key (`references`) stands for a role, not for the value, and is never listed.",
    "Returns { ref, commit?, field, sources?: [{ column, physicalName?, sql?, table, datatype?, system?, role, leading? }], dwh?: [same], lineage?: [{ column, table, field, sources?, ambiguous?, origins? }], names }:",
    "sources = source columns (leading: in the system that leads the field's group or creates its records); dwh = warehouse columns; lineage = per warehouse column the columns it is loaded from (ambiguous: two or more, C4V-SRC-016) and the source columns behind them (origins). physicalName is the qualified name as written, sql the same name in the schema's SQL dialect (absent without a dialect). All lists absent: no column stores the field.",
    'Example: find_source {"field":"rechnungsposition.nettowert"} -> {"field":"field:rechnungsposition.nettowert","sources":[{"column":"schema:erp_dbo.rechnungsposition.nettowert","physicalName":"ERPDB.dbo.RECHNUNGSPOS.NETTO","sql":"ERPDB.dbo.RECHNUNGSPOS.NETTO","table":"schema:erp_dbo.rechnungsposition","datatype":"DECIMAL(15,2)","system":"element:erp","role":"source","leading":true}],"dwh":[{"column":"schema:erp_report.umsatz.nettowert",…,"role":"fact"}],"lineage":[{"column":"schema:erp_report.umsatz.nettowert","table":"schema:erp_report.umsatz","field":"field:rechnungsposition.nettowert","sources":["schema:erp_dbo.rechnungsposition.nettowert"],"origins":["schema:erp_dbo.rechnungsposition.nettowert"]}],"names":{…}}',
  ].join("\n"),
  input: {
    ref: refArgument,
    field: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .describe(
        "A field: a key or id, e.g. 'field:rechnungsposition.nettowert' or 'kunde.branche'.",
      ),
  },
  output: FindSourceOutputSchema,
  permission: "read",
  readsRef: true,
  async run(args, call) {
    const compiled = await call.compiled();
    const { model } = compiled.result;
    const field = resolveElement(model, args.field, { namespaces: ["field"], kinds: ["field"] });
    const found = findSource(model, field.key as FieldKey);
    const body = {
      field: found.field,
      ...(found.sources.length === 0
        ? {}
        : { sources: found.sources.map((column) => storedColumnOutput(model, column)) }),
      ...(found.dwh.length === 0
        ? {}
        : { dwh: found.dwh.map((column) => storedColumnOutput(model, column)) }),
      ...(found.lineage.length === 0 ? {} : { lineage: found.lineage.map(columnLineageOutput) }),
    };
    return { ...refOf(compiled), ...body, names: namesOf(model, body) };
  },
});
