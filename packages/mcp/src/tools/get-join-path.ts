import {
  type CompanyModel,
  type DataPath,
  type FieldKey,
  type JoinTarget,
  joinPaths,
  type LandscapeKey,
  type SemanticFact,
} from "@c4visual/model";
import { z } from "zod";
import { McpToolError } from "../errors";
import { semanticOf } from "../format/business";
import { namesOf } from "../format/names";
import { headerJoinOutput, joinPathOutput, joinTables } from "../format/physical";
import { resolveElement } from "../search";
import * as out from "./output";
import { cursorArgument, defineTool, paginate, refArgument, refOf } from "./tool";

/** The most header joins one answer lists (a hostile workspace could have thousands). */
export const MAX_HEADER_JOINS_PER_ANSWER = 50;

/** The successful get_join_path result, also registered as its MCP output schema. */
export const GetJoinPathOutputSchema = z.strictObject({
  ...out.refFields,
  fact: out.key,
  total: out.count.describe("How many join paths match, on all pages."),
  joins: z
    .array(out.joinPath)
    .describe(
      "The join paths: per fact table (in its source systems and the data warehouse) and role, to each dimension table of the same system and layer; by fact table, dimension, role, dimension table.",
    ),
  headerJoins: z
    .array(out.headerJoin)
    .optional()
    .describe(
      "First page only: each line table's join to its header's tables (partOf), for header fields such as a filter on the invoice type; at most 50.",
    ),
  tables: z
    .array(out.joinTable)
    .describe("The tables this page names, with their qualified physical names (FROM / JOIN)."),
  nextCursor: z.string().optional().describe("Pass it as `cursor` for the next page."),
  names: out.names,
});

export type GetJoinPathOutput = z.infer<typeof GetJoinPathOutputSchema>;

export const getJoinPathTool = defineTool({
  name: "get_join_path",
  title: "Get join path",
  description: [
    "Returns how a fact's table joins its dimension tables in the physical databases (the join predicates C4visual derives from the declared schemas, tables and columns, ADR-0042), so a SQL query uses the right columns instead of guessed ones: per table that holds the fact, in each system that stores it (its source systems and the data warehouse), and per role of the fact (get_fact lists them). Only join predicates, never a whole query and never data records.",
    "`fact` is a transaction-data key or id (e.g. 'data:rechnungsposition'). Narrow it with `role` (a field path from the fact, as get_fact's `dimensions[].roles` gives it, e.g. ['field:rechnung.kunde']), `dimension` (a master-data key or id, 'site', 'legalEntity' or 'date') and `system` (a system or container key or id). Without them: every role in every system.",
    "Returns { ref, commit?, fact, total, joins: [{ role, dimension, factTable, system?, layer, table?, derivable?, blocked?, missing?, dialect?, steps: [{ kind, from, fromAlias, to, alias, pairs: [{ from, to, field? }], history?, fragment? }] }], headerJoins?, tables: [{ table, physicalName?, sql? }], nextCursor?, names }:",
    "a step's `fragment` is the SQL 'ON …' text in the schema's dialect with the aliases f (fact table), h (header) and d (dimension); a schema without a dialect gives the column pairs and no SQL text; a join the files do not determine has no `derivable` and says why (`blocked`, `missing` key fields): never guess it. `history` is the validity condition of a historized dimension (in `fragment`). `tables[].sql` is the qualified name for FROM and JOIN; `names` gives each column's physical name.",
    'Example: get_join_path {"fact":"rechnungsposition","role":["field:rechnung.kunde"]} -> {"fact":"data:rechnungsposition","total":2,"joins":[{"role":["field:rechnung.kunde"],"dimension":"data:kunde","factTable":"schema:erp_dbo.rechnungsposition","system":"element:erp","layer":"source","blocked":"noDimensionTable",…},{"role":["field:rechnung.kunde"],"dimension":"data:kunde","factTable":"schema:erp_report.umsatz","system":"element:erp","layer":"dwh","table":"schema:erp_report.dim_kunde","derivable":true,"dialect":"tsql","steps":[{"kind":"references","from":"schema:erp_report.umsatz","fromAlias":"f","to":"schema:erp_report.dim_kunde","alias":"d","pairs":[{"from":"schema:erp_report.umsatz.kunde_key","to":"schema:erp_report.dim_kunde.kunde_key"}],"fragment":"ON f.KUNDE_KEY = d.KUNDE_KEY"}]}],"tables":[{"table":"schema:erp_report.umsatz","physicalName":"ERPDB.report.UMSATZ","sql":"ERPDB.report.UMSATZ"},…],…}',
  ].join("\n"),
  input: {
    ref: refArgument,
    fact: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .describe("Transaction data with fields: a key or id, e.g. 'data:rechnungsposition'."),
    role: z
      .array(z.string().trim().min(1).max(300))
      .min(1)
      .max(6)
      .optional()
      .describe(
        "Only this role: its field path from the fact, one field key or id per '->' hop, e.g. ['field:rechnung.kunde'] or ['rechnung.kunde','kunde.kundengruppe'].",
      ),
    dimension: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .optional()
      .describe(
        "Only the roles reaching this dimension: a master-data key or id ('data:kunde', 'kunde'), 'site', 'legalEntity' or 'date'.",
      ),
    system: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .optional()
      .describe(
        "Only the fact tables of this system (a container counts as its system), e.g. 'element:erp' or 'erp'.",
      ),
    limit: z.number().int().min(1).max(50).default(20).describe("Page size, 1-50 (default 20)."),
    cursor: cursorArgument,
  },
  output: GetJoinPathOutputSchema,
  permission: "read",
  readsRef: true,
  async run(args, call) {
    const compiled = await call.compiled();
    const { model } = compiled.result;
    const element = resolveElement(model, args.fact, {
      namespaces: ["data"],
      kinds: ["transactionData"],
    });
    const fact = semanticOf(model).facts.find((entry) => entry.fact === element.key);
    if (fact === undefined) {
      throw new McpToolError("not_found", { key: "notAFact", params: { key: element.key } });
    }
    const role = args.role === undefined ? undefined : roleOf(model, fact, args.role);
    const target =
      args.dimension === undefined ? undefined : dimensionOf(model, fact, args.dimension);
    const system =
      args.system === undefined
        ? undefined
        : (resolveElement(model, args.system, {
            namespaces: ["element"],
            kinds: ["system", "container", "module"],
          }).key as LandscapeKey);
    const found = joinPaths(model, {
      fact: fact.fact,
      ...(role === undefined ? {} : { role }),
      ...(target === undefined ? {} : { target }),
      ...(system === undefined ? {} : { system }),
    });
    const { page, nextCursor } = paginate(found.joins, args.limit, args.cursor);
    const headers =
      args.cursor === undefined ? found.headerJoins.slice(0, MAX_HEADER_JOINS_PER_ANSWER) : [];
    const body = {
      fact: fact.fact,
      total: found.joins.length,
      joins: page.map(joinPathOutput),
      ...(headers.length === 0 ? {} : { headerJoins: headers.map(headerJoinOutput) }),
      tables: joinTables(model, page, headers),
      ...(nextCursor === undefined ? {} : { nextCursor }),
    };
    return { ...refOf(compiled), ...body, names: namesOf(model, body) };
  },
});

/** The role `path` names: field keys or ids, one per hop; `not_found` unless it is the fact's. */
function roleOf(model: CompanyModel, fact: SemanticFact, path: readonly string[]): DataPath {
  const keys = path.map(
    (hop) =>
      resolveElement(model, hop, { namespaces: ["field"], kinds: ["field"] }).key as FieldKey,
  );
  const text = keys.join(" ");
  const known = [...fact.roles.map((entry) => entry.path), ...fact.timeRoles];
  if (!known.some((candidate) => candidate.join(" ") === text)) {
    throw new McpToolError("not_found", {
      key: "notARole",
      params: { path: keys.join(" -> "), fact: fact.fact },
    });
  }
  return keys;
}

/** The dimension `text` names; `not_found` unless one of the fact's roles reaches it. */
function dimensionOf(model: CompanyModel, fact: SemanticFact, text: string): JoinTarget {
  let target: JoinTarget;
  if (text === "site" || text === "legalEntity" || text === "date") target = text;
  else {
    target = resolveElement(model, text, { namespaces: ["data"], kinds: ["masterData"] })
      .key as JoinTarget;
  }
  const reached =
    target === "date"
      ? fact.timeRoles.length > 0
      : fact.roles.some((entry) => entry.dimension === target);
  if (!reached) {
    throw new McpToolError("not_found", {
      key: "notADimension",
      params: { dimension: target, fact: fact.fact },
    });
  }
  return target;
}
