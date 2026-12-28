import { z } from "zod";
import {
  FOREIGN_TEXT_NOTE,
  KnowledgeSourcesOutputSchema,
  sourcesAbout,
  sourcesOutput,
  TODAY_NOTE,
} from "../format/knowledge";
import { namesOf } from "../format/names";
import { resolveElement } from "../search";
import * as out from "./output";
import { cursorArgument, defineTool, paginate, refArgument, refOf } from "./tool";

/** The successful list_knowledge_sources result, also registered as its MCP output schema. */
export const ListKnowledgeSourcesOutputSchema = z.strictObject({
  ...out.refFields,
  total: out.count,
  sources: KnowledgeSourcesOutputSchema,
  nextCursor: z.string().optional().describe("There are more: pass it as `cursor`."),
  names: out.names,
});

export type ListKnowledgeSourcesOutput = z.infer<typeof ListKnowledgeSourcesOutputSchema>;

/** The `element` argument of the knowledge tools. */
export const systemArgument = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .optional()
  .describe(
    "A system or module, e.g. 'element:erp' or 'erp.einkauf': a system includes its modules, a module its system. Default: all systems.",
  );

export const listKnowledgeSourcesTool = defineTool({
  name: "list_knowledge_sources",
  title: "List knowledge sources",
  description: [
    "Lists what the company has collected about its systems beside its own documents: documentation of the vendor or of others (files, wikis) and data dictionaries, the uploaded lists of a system's tables and columns.",
    "Use get_knowledge_page to read documentation, search_tables and get_table for a dictionary. The company's own documents (get_document) and the model come first: where both answer a question, the company's own counts.",
    FOREIGN_TEXT_NOTE,
    TODAY_NOTE,
    "Returns { ref, commit?, total, sources, nextCursor?, names }: sources = [{ source, element, name, kind (files, wiki, dictionary), state, lifecycle?, publisher, version, language?, rightsHolder, licence, ended?, page?, inUseSince?, pages?, tables?, columns?, uploadedAt?, incomplete? }], or { element, name, notForAi, page? } for one the company does not open to AI clients: say so, a person reads it in the app.",
    'Example: list_knowledge_sources {"element":"erp"} -> {"total":1,"sources":[{"source":"7c9e6679-7425-40de-944b-e07fc1f90ae7","element":"element:erp","name":"Handbuch Einkauf","kind":"files","state":"not-approved","publisher":"vendor","version":"unknown",…,"pages":212}],"names":{"element:erp":"ERP"}}',
  ].join("\n"),
  input: {
    ref: refArgument,
    element: systemArgument,
    limit: z.number().int().min(1).max(100).default(25).describe("Page size, 1-100 (default 25)."),
    cursor: cursorArgument,
  },
  output: ListKnowledgeSourcesOutputSchema,
  permission: "read",
  readsRef: true,
  async run(args, call) {
    const compiled = await call.compiled();
    const { model } = compiled.result;
    const element =
      args.element === undefined
        ? undefined
        : resolveElement(model, args.element, {
            namespaces: ["element"],
            kinds: ["system", "module"],
          });
    const all = await sourcesAbout(call, compiled, element);
    const { page, nextCursor } = paginate(all, args.limit, args.cursor);
    const body = {
      total: all.length,
      sources: sourcesOutput(call, compiled, page),
      ...(nextCursor === undefined ? {} : { nextCursor }),
    };
    return { ...refOf(compiled), ...body, names: namesOf(model, body) };
  },
});
