import { DICTIONARY_LIMITS, DICTIONARY_MATCHES, type DictionaryHit } from "@c4visual/api-contract";
import { z } from "zod";
import { renderMcpMessage } from "../errors";
import {
  describedAs,
  descriptionField,
  FOREIGN_TEXT_NOTE,
  isOpen,
  knowledgeOf,
  oneLined,
  sourceFacts,
  sourceFactsOf,
  sourcesAbout,
  TODAY_NOTE,
} from "../format/knowledge";
import { namesOf } from "../format/names";
import { resolveElement } from "../search";
import { systemArgument } from "./list-knowledge-sources";
import * as out from "./output";
import { cursorArgument, defineTool, paginate, refArgument, refOf } from "./tool";

/** Tables named for each dictionary; `total` counts all. */
const HITS = 20;

/** Dictionaries one call searches: each is read through, which takes up to a second. */
const DICTIONARIES = 5;

/** Characters of a description in a hit; get_table has the whole one. */
const DESCRIPTION = 200;

/** The names of a table as the list has them; absent: the list does not say. */
export const tableNames = {
  database: z.string().optional(),
  schema: z.string().optional(),
  name: z.string(),
};

export const namesOfTable = ({ database, schema, name }: Omit<DictionaryHit, "found">) => ({
  ...(database === null ? {} : { database }),
  ...(schema === null ? {} : { schema }),
  name,
});

/** The successful search_tables result, also registered as its MCP output schema. */
export const SearchTablesOutputSchema = z.strictObject({
  ...out.refFields,
  dictionaries: z
    .array(
      z.strictObject({
        ...sourceFacts,
        uploadedAt: z.string().describe("The day the list is from."),
        total: out.count.describe("All tables that fit; `tables` has the first of them."),
        tables: z.array(
          z.strictObject({
            table: z.string().describe("The table's id, for get_table."),
            ...tableNames,
            columns: out.count,
            match: z
              .enum(DICTIONARY_MATCHES)
              .optional()
              .describe(
                "Why: the table's name, a key column, a column, a name that begins with the text, one that contains it, or words of a description.",
              ),
            found: z
              .array(z.strictObject({ name: z.string(), foreignText: descriptionField }))
              .optional()
              .describe("The first columns that show why, long descriptions cut."),
          }),
        ),
        note: z.string().optional().describe("For your user, when nothing was found."),
      }),
    )
    .describe("One entry per dictionary that was searched. Empty: there is none you may read."),
  nextCursor: z
    .string()
    .optional()
    .describe("There are more dictionaries, not searched yet: pass it as `cursor`."),
  notForAi: z
    .array(z.strictObject({ element: out.key, name: z.string() }))
    .optional()
    .describe(
      "Sources about these systems that the company does not open to AI clients; a dictionary may be among them, and was not searched.",
    ),
  names: out.names,
});

export type SearchTablesOutput = z.infer<typeof SearchTablesOutputSchema>;

export const searchTablesTool = defineTool({
  name: "search_tables",
  title: "Search tables",
  description: [
    "Finds tables and columns in the data dictionaries, the uploaded lists of all tables and columns of a system: by whole names first, then by their beginnings and parts, then by words of the column descriptions.",
    "`text` is a name or a part of it (MARA, kundennr, /BIC/AZ), or words that all have to be in the table, in the language of the list; under three letters only whole names. One search per call: try another term, or the same one in German and English, before you give up. The model describes only the few tables that matter and says what they mean: for those find_source and get_join_path are better.",
    "No hit means that the name is not in the uploaded list, which need not be complete. Never tell your user that the table or field does not exist: pass on `note`.",
    FOREIGN_TEXT_NOTE,
    TODAY_NOTE,
    "Returns { ref, commit?, dictionaries: [{ source, element, name, state, version, …, uploadedAt, total, tables: [{ table, database?, schema?, name, columns, match?, found? }], note? }], nextCursor?, notForAi?, names }: five dictionaries a call, so name the system when you know it; get_table gives all columns of a table.",
    'Example: search_tables {"element":"erp","text":"kundennr"} -> {"dictionaries":[{"source":"9b2d…","element":"element:erp","name":"ERP-Datenbank","state":"not-approved",…,"uploadedAt":"2027-03-01T08:00:00.000Z","total":1,"tables":[{"table":"3f0a…","schema":"dbo","name":"RECHNUNGSKOPF","columns":42,"match":"begins","found":[{"name":"KUNDENNR","foreignText":"> Kunde der Rechnung"}]}]}],"names":{"element:erp":"ERP"}}',
  ].join("\n"),
  input: {
    ref: refArgument,
    element: systemArgument,
    text: z
      .string()
      .trim()
      .min(1)
      .max(DICTIONARY_LIMITS.name)
      .regex(/^\P{Cc}*$/u, "Expected one line")
      .describe("What to look for."),
    cursor: cursorArgument,
  },
  output: SearchTablesOutputSchema,
  permission: "read",
  readsRef: true,
  async run(args, call) {
    const compiled = await call.compiled();
    const { result } = compiled;
    const element =
      args.element === undefined
        ? undefined
        : resolveElement(result.model, args.element, {
            namespaces: ["element"],
            kinds: ["system", "module"],
          });
    const sources = await sourcesAbout(call, compiled, element);
    const dictionaries: SearchTablesOutput["dictionaries"] = [];
    const notForAi = sources
      .filter(({ details }) => details === null)
      .map(({ element, name }) => ({ element, name }));
    const { page, nextCursor } = paginate(
      sources
        .filter(isOpen)
        .filter(({ details }) => details.kind === "dictionary" && details.live !== null),
      DICTIONARIES,
      args.cursor,
    );
    // One after the other: each reads a whole list.
    for (const source of page) {
      const { id, name } = source;
      const answer = await knowledgeOf(call).tables(id, args.text);
      // Closed or deleted since the list of sources was read: the others still answer.
      if ("refused" in answer) {
        if (answer.refused === "not_for_ai") notForAi.push({ element: source.element, name });
        continue;
      }
      const { tables, total, uploadedAt } = oneLined(answer);
      dictionaries.push({
        ...sourceFactsOf(call, compiled, source),
        uploadedAt,
        total,
        tables: tables.slice(0, HITS).map((hit) => ({
          table: hit.key,
          ...namesOfTable(hit),
          columns: hit.columns,
          ...(hit.match === null ? {} : { match: hit.match }),
          ...(hit.found.length === 0
            ? {}
            : {
                found: hit.found.map(({ name, description }) => ({
                  name,
                  ...describedAs(description, DESCRIPTION),
                })),
              }),
        })),
        ...(total > 0
          ? {}
          : {
              note: renderMcpMessage(
                {
                  key: "notInUploadedList",
                  params: { text: args.text, name, day: uploadedAt.slice(0, 10) },
                },
                call.ctx.locale,
              ),
            }),
      });
    }
    const body = {
      dictionaries,
      ...(nextCursor === undefined ? {} : { nextCursor }),
      ...(notForAi.length === 0 ? {} : { notForAi }),
    };
    return {
      ...refOf(compiled),
      ...body,
      names: namesOf(
        result.model,
        [...dictionaries, ...notForAi].map(({ element }) => element),
      ),
    };
  },
});
