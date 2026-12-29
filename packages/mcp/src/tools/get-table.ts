import type { DictionaryTableResponse } from "@c4visual/api-contract";
import { z } from "zod";
import {
  addressOf,
  describedAs,
  descriptionField,
  FOREIGN_TEXT_NOTE,
  given,
  KnowledgeSourceOutputSchema,
  knowledgeOf,
  oneLined,
  sourceFactsOf,
  sourceOf,
  TODAY_NOTE,
  tableBelow,
} from "../format/knowledge";
import { namesOf } from "../format/names";
import { offsetOf, PART_LENGTH } from "../format/parts";
import * as out from "./output";
import { namesOfTable, tableNames } from "./search-tables";
import { cursorArgument, defineTool, refArgument, refOf } from "./tool";

/** Columns in one answer, fewer when their descriptions are long (`PART_LENGTH`). */
const COLUMNS = 200;

const differs = <Value extends z.ZodType>(value: Value) =>
  z.strictObject({ model: value, list: value }).optional();

/** The successful get_table result, also registered as its MCP output schema. */
export const GetTableOutputSchema = z.strictObject({
  ...out.refFields,
  source: KnowledgeSourceOutputSchema,
  uploadedAt: z.string().describe("The day the list is from."),
  table: z.string(),
  address: z
    .string()
    .optional()
    .describe("The table in the app, in Expert mode: give it to your user."),
  ...tableNames,
  columnCount: out.count,
  columns: z.array(
    z.strictObject({
      name: z.string(),
      type: z.string().optional(),
      key: z
        .boolean()
        .optional()
        .describe("Part of the table's key; absent: the list does not say."),
      foreignText: descriptionField,
      model: z
        .array(
          z.strictObject({
            column: out.key,
            stores: out.fieldPath.optional(),
            type: differs(z.string()).describe("Only where the two say something different."),
            key: differs(z.boolean()).describe("Only where the two say something different."),
          }),
        )
        .optional()
        .describe("The columns of the model this one is."),
    }),
  ),
  nextCursor: z.string().optional().describe("There are more columns: pass it as `cursor`."),
  model: z
    .array(
      z.strictObject({
        table: out.key,
        fitsSeveral: out.flag.describe(
          "Other tables of the list fit it as well, so nobody knows that it is this one.",
        ),
        notInList: out.keys
          .optional()
          .describe("Columns the model has and this table of the uploaded list does not."),
      }),
    )
    .optional()
    .describe("The tables of the company's model this one can be; absent: the model has none."),
  names: out.names,
});

export type GetTableOutput = z.infer<typeof GetTableOutputSchema>;

export const getTableTool = defineTool({
  name: "get_table",
  title: "Get table",
  description: [
    "Returns one table of a data dictionary with its columns (type, key, description), and what the company's model says about them: which table of the model it is, which field each column stores, and where type or key differ. Never data records.",
    "`source` and `table` come from search_tables. The model says what a column means for the company, the dictionary only what its database says: where both speak, the model counts, and a difference is something to mention, not to decide.",
    FOREIGN_TEXT_NOTE,
    TODAY_NOTE,
    "Returns { ref, commit?, source, uploadedAt, table, address?, database?, schema?, name, columnCount, columns: [{ name, type?, key?, foreignText?, model? }], nextCursor?, model?, names }: up to 200 columns at a time, fewer with long descriptions, get the next ones with `cursor`.",
    'Example: get_table {"source":"7c9e6679-7425-40de-944b-e07fc1f90ae7","table":"0123456789abcdef0123456789abcdef"} -> {"name":"RECHNUNGSKOPF","schema":"dbo","columnCount":42,"columns":[{"name":"KUNDEN_NR","type":"nvarchar(10)","key":false,"model":[{"column":"schema:erp_dbo.rechnungskopf.kunde","stores":["field:rechnung.kunde"]}]},…],"model":[{"table":"schema:erp_dbo.rechnungskopf"}],…}',
  ].join("\n"),
  input: {
    ref: refArgument,
    source: z.uuid().describe("The id of a dictionary."),
    table: z
      .string()
      .trim()
      .regex(/^[0-9a-f]{32}$/, "Expected a table's id")
      .describe("The id of a table of it."),
    cursor: cursorArgument,
  },
  output: GetTableOutputSchema,
  permission: "read",
  readsRef: true,
  async run(args, call) {
    const compiled = await call.compiled();
    const source = await sourceOf(call, compiled, args.source, "tables");
    const table = oneLined(
      given(
        await knowledgeOf(call).table(source.id, args.table, compiled.ref),
        source,
        "knowledgeTableNotFound",
      ),
    );
    // The table and the day of the list are in the cursor, so that parts of two are never put together.
    const id = `${table.key.slice(0, 8)}-${Date.parse(table.uploadedAt).toString(36)}`;
    const start = args.cursor === undefined ? 0 : offsetOf(args.cursor, id, table.columns.length);
    const end = endOf(table.columns, start);
    const described = table.described ?? [];
    const body = {
      source: sourceFactsOf(call, compiled, source),
      uploadedAt: table.uploadedAt,
      table: table.key,
      address: addressOf(call, compiled.ref, source, tableBelow(table.key)),
      ...namesOfTable({ ...table, columns: 0, match: null }),
      columnCount: table.columns.length,
      columns: table.columns.slice(start, end).map((column) => {
        const known = modelColumns(described, column.name);
        return {
          name: column.name,
          ...(column.type === null ? {} : { type: column.type }),
          ...(column.key === null ? {} : { key: column.key }),
          ...describedAs(column.description),
          ...(known.length === 0 ? {} : { model: known }),
        };
      }),
      ...(end < table.columns.length ? { nextCursor: `${id}.${end}` } : {}),
      ...(described.length === 0
        ? {}
        : {
            model: described.map(({ table, found, columns }) => {
              const missing = columns.filter(({ found }) => found.length === 0);
              return {
                table,
                ...(found.length > 1 ? { fitsSeveral: true as const } : {}),
                ...(missing.length === 0 ? {} : { notInList: missing.map(({ column }) => column) }),
              };
            }),
          }),
    };
    return {
      ...refOf(compiled),
      ...body,
      names: namesOf(compiled.result.model, [
        body.source,
        body.model,
        body.columns.map(({ model }) => model),
      ]),
    };
  },
});

/** The columns of the model that are the column `name` of the list, without a doubt. */
function modelColumns(described: NonNullable<DictionaryTableResponse["described"]>, name: string) {
  return described.flatMap(({ columns }) =>
    columns
      .filter(({ found }) => found.length === 1 && found[0] === name)
      .map(({ column, maps, type, key }) => ({
        column,
        ...(maps.length === 0 ? {} : { stores: maps }),
        ...(type === undefined ? {} : { type }),
        ...(key === undefined ? {} : { key }),
      })),
  );
}

/** Where a part that begins at `start` ends: after `COLUMNS`, or before the descriptions are longer than a part of a text. */
function endOf(columns: DictionaryTableResponse["columns"], start: number): number {
  let end = start;
  let length = 0;
  while (end < columns.length && end - start < COLUMNS) {
    length += columns[end]?.description?.length ?? 0;
    if (length > PART_LENGTH && end > start) break;
    end += 1;
  }
  return end;
}
