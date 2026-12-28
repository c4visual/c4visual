import type { ElementKey } from "@c4visual/model";
import { z } from "zod";
import { resolveElement, searchElements } from "../search";
import * as out from "./output";
import { cursorArgument, defineTool, paginate, refArgument, refOf } from "./tool";

/** The successful search_elements result, also registered as its MCP output schema. */
export const SearchElementsOutputSchema = z.strictObject({
  ...out.refFields,
  total: out.count.describe("How many elements match, on all pages."),
  items: z.array(
    z.strictObject({
      key: out.key,
      kind: z.enum(out.ELEMENT_KINDS),
      name: z.string(),
      local: out.flag.describe("An unreviewed department-local element (shadow IT)."),
    }),
  ),
  nextCursor: z.string().optional().describe("Pass it as `cursor` for the next page."),
});

export type SearchElementsOutput = z.infer<typeof SearchElementsOutputSchema>;

export const searchElementsTool = defineTool({
  name: "search_elements",
  title: "Search elements",
  description: [
    "Finds elements of the company architecture model (organization, systems and their modules, Stammdaten = master data and its attribute groups and fields, transaction data, interfaces, capabilities, processes, roles, OT assets, KPIs = measures and reports, documents = work instructions, test cases and guides to systems, physical schemas with their tables and columns) by words and filters.",
    "Every word must occur in the key, display name, an alias (the other names of KPIs, reports, fields and data, e.g. 'Umsatz' finds the KPI Nettoumsatz; for schemas, tables and columns the physical name, also qualified like 'RECHNUNGSPOS.NETTO', and a table's dbt model), description or a tag; matching ignores case, accents and umlauts (ä = ae, ß = ss). Without `query` it lists all elements matching the filters. Best matches first, then by key.",
    "Returns { ref, commit?, total, items: [{ key, kind, name, local? }], nextCursor? }. `key` (namespace:path, e.g. element:erp.vertrieb, data:material.dispo, process:o2c) is the id for get_element and the other tools; `local: true` marks unreviewed department-local elements (shadow IT).",
    'Example: search_elements {"query":"stückliste"} -> {"ref":"main","total":5,"items":[{"key":"data:stueckliste","kind":"masterData","name":"Stückliste"},{"key":"data:stueckliste.fertigung","kind":"attributeGroup","name":"Fertigungsstückliste"},…]}',
    'Example: search_elements {"kinds":["system"],"limit":50} lists every system.',
  ].join("\n"),
  input: {
    ref: refArgument,
    query: z
      .string()
      .max(200)
      .optional()
      .describe("Words to look for, e.g. 'erp vertrieb' or 'Kundenstamm'."),
    kinds: z
      .array(z.enum(out.ELEMENT_KINDS))
      .max(out.ELEMENT_KINDS.length)
      .optional()
      .describe(
        "Only these element kinds, e.g. ['system','module'] or ['measure']. masterData and attributeGroup are Stammdaten; transactionData are documents such as orders; measure = KPI (Kennzahl); field = a field of master or transaction data; document = a work instruction, test case or system guide (get_document gives its text; its words are not searched here); schema, table and column = the physical database objects.",
      ),
    department: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe(
        "Only elements declared in this department's folder (its roles, processes and local elements): a department key or id, e.g. 'org:einkauf' or 'einkauf'.",
      ),
    local: z
      .boolean()
      .optional()
      .describe("true: only local (shadow IT) elements; false: only reviewed/catalog elements."),
    limit: z.number().int().min(1).max(50).default(20).describe("Page size, 1-50 (default 20)."),
    cursor: cursorArgument,
  },
  output: SearchElementsOutputSchema,
  permission: "read",
  readsRef: true,
  async run(args, call) {
    const compiled = await call.compiled();
    const { model } = compiled.result;
    const department =
      args.department === undefined
        ? undefined
        : (resolveElement(model, args.department, { kinds: ["department"] }).key as ElementKey);
    const found = searchElements(model, {
      ...(args.query === undefined ? {} : { query: args.query }),
      ...(args.kinds === undefined ? {} : { kinds: args.kinds }),
      ...(department === undefined ? {} : { department }),
      ...(args.local === undefined ? {} : { local: args.local }),
    });
    const { page, nextCursor } = paginate(found, args.limit, args.cursor);
    return {
      ...refOf(compiled),
      total: found.length,
      items: page.map((element) => ({
        key: element.key,
        kind: element.kind,
        name: element.name,
        ...(element.provenance.local ? { local: true as const } : {}),
      })),
      ...(nextCursor === undefined ? {} : { nextCursor }),
    };
  },
});
