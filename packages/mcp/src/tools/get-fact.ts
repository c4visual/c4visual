import {
  type CompanyModel,
  type DataKey,
  fiscalYearStartOf,
  joinPaths,
  type SemanticFact,
  SNAPSHOT_KINDS,
} from "@c4visual/model";
import { z } from "zod";
import { McpToolError } from "../errors";
import { findingsAbout, semanticOf, writingStepOutput } from "../format/business";
import { namesOf } from "../format/names";
import { joinSummaries, storedTableOutput } from "../format/physical";
import { resolveElement } from "../search";
import * as out from "./output";
import { defineTool, refArgument, refOf } from "./tool";

/** The successful get_fact result, also registered as its MCP output schema. */
export const GetFactOutputSchema = z.strictObject({
  ...out.refFields,
  fact: out.key,
  grain: z
    .string()
    .optional()
    .describe("The grain's label, e.g. 'Eine Zeile je Rechnungsposition'."),
  keyFields: out.keys.describe("The grain: the key fields of the fact and of its headers."),
  degenerateDimensions: out.keys
    .optional()
    .describe("Key fields that are no dimension, no date and no org dimension (document numbers)."),
  header: out.key
    .optional()
    .describe("Its header (partOf): a line reaches the header's dimensions."),
  lines: out.keys.optional().describe("The transaction data whose header it is."),
  snapshot: z
    .enum(SNAPSHOT_KINDS)
    .optional()
    .describe("periodic: snapshot records (a stock), never summed over time."),
  origin: out.key.optional().describe("Where its records are created (its own or its header's)."),
  fields: out.keys.describe("Its own fields (get_data_object describes them)."),
  dimensions: z
    .array(
      z.strictObject({
        dimension: out.dimension,
        roles: z
          .array(out.fieldPath)
          .describe("Each reach of the dimension (its role) as the field path to it."),
        conformed: out.flag.describe(
          "Two facts or more reach it and each has its key available: the dimension is shared.",
        ),
      }),
    )
    .describe("The dimensions it reaches many-to-one, by dimension."),
  timeRoles: z
    .array(out.fieldPath)
    .optional()
    .describe("Its date fields and its headers' (the possible time fields of a KPI)."),
  fiscalYearStart: z
    .number()
    .int()
    .min(1)
    .max(12)
    .optional()
    .describe("The month the company's fiscal year starts in (1 = January); with timeRoles."),
  relatedFacts: z
    .array(z.strictObject({ fact: out.key, path: out.fieldPath }))
    .optional()
    .describe("Other transaction data its fields reference: related facts, never dimensions."),
  writtenBy: z.array(out.writingStep).optional().describe("The process steps that write it."),
  measures: out.keys.optional().describe("The KPIs computed over it (explain_measure)."),
  headersTruncated: out.flag.describe(
    "Its partOf chain is deeper than the derived model reads (64 headers): keyFields, dimensions, timeRoles and writtenBy take only its nearest headers.",
  ),
  physical: z
    .strictObject({
      tables: z
        .array(out.storedTable)
        .optional()
        .describe(
          "The tables that store it, in its source systems and the data warehouse, the leading first.",
        ),
      joins: z
        .array(out.joinSummary)
        .optional()
        .describe(
          "Per table that holds it and role: the join to each dimension table of the same system and layer (get_join_path has the column pairs and the header joins).",
        ),
      moreJoins: out.moreJoins,
    })
    .optional()
    .describe("Where it is stored in the databases and how its tables join; absent when nowhere."),
  diagnostics: out.diagnostics,
  names: out.names,
});

export type GetFactOutput = z.infer<typeof GetFactOutputSchema>;

export const getFactTool = defineTool({
  name: "get_fact",
  title: "Get fact",
  description: [
    "Returns one fact of the derived business model: transaction data with fields (Bewegungsdaten such as Rechnungsposition), as a report or data-warehouse star sees it. Use it to know what one record is, which dimensions it can be broken down by and which KPIs are computed over it. Only declared structure, never data records.",
    "`fact` is a transaction-data key or id (e.g. 'data:rechnungsposition' or 'rechnungsposition'); transaction data without fields is no fact yet (not_found).",
    "Returns { ref, commit?, fact, grain?, keyFields, degenerateDimensions?, header?, lines?, snapshot?, origin?, fields, dimensions, timeRoles?, fiscalYearStart?, relatedFacts?, writtenBy?, measures?, headersTruncated?, physical?, diagnostics?, names }:",
    "keyFields = the grain (its key fields plus its headers'); header and lines = the header-line structure (partOf); snapshot periodic = never summed over time; dimensions = master data (data:<key>) or the org dimensions 'site' and 'legalEntity', each with its roles (field paths, one key per '->' hop) and conformed when shared with other facts; timeRoles = the date fields; writtenBy = the process steps that write it or its header; measures = the KPIs over it; headersTruncated = a chain of headers deeper than the model reads (64), so the inherited lists are cut; fiscalYearStart = the month the fiscal year starts (1-12); physical = the tables that store it (with qualified physical names) and their joins per role, each with its SQL 'ON …' fragments or why it is not derivable (get_join_path gives the column pairs).",
    'Example: get_fact {"fact":"rechnungsposition"} -> {"fact":"data:rechnungsposition","grain":"Eine Zeile je Rechnungsposition","keyFields":["field:rechnung.nummer","field:rechnungsposition.position"],"header":"data:rechnung","origin":"element:erp","dimensions":[{"dimension":"data:kunde","roles":[["field:rechnung.kunde"]]},{"dimension":"data:material","roles":[["field:rechnungsposition.material"]]},{"dimension":"site","roles":[["field:rechnung.werk"]]}],"timeRoles":[["field:rechnung.datum"]],"measures":["measure:nettoumsatz"],…}',
  ].join("\n"),
  input: {
    ref: refArgument,
    fact: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .describe("Transaction data with fields: a key or id, e.g. 'data:rechnungsposition'."),
  },
  output: GetFactOutputSchema,
  permission: "read",
  readsRef: true,
  async run(args, call) {
    const compiled = await call.compiled();
    const { model, diagnostics } = compiled.result;
    const element = resolveElement(model, args.fact, {
      namespaces: ["data"],
      kinds: ["transactionData"],
    });
    const semantic = semanticOf(model);
    const fact = semantic.facts.find((entry) => entry.fact === element.key);
    if (fact === undefined) {
      throw new McpToolError("not_found", { key: "notAFact", params: { key: element.key } });
    }
    const conformed = new Set(
      semantic.dimensions.filter((entry) => entry.conformed).map((entry) => entry.dimension),
    );
    const findings = findingsAbout(
      diagnostics,
      new Set([fact.fact, ...fact.fields]),
      model,
      call.ctx.locale,
    );
    const body = {
      ...factBody(fact, conformed),
      ...(fact.timeRoles.length === 0 ? {} : { fiscalYearStart: fiscalYearStartOf(model) }),
      ...(fact.relatedFacts.length === 0 ? {} : { relatedFacts: fact.relatedFacts }),
      ...(fact.writtenBy.length === 0
        ? {}
        : { writtenBy: fact.writtenBy.map((step) => writingStepOutput(model, step)) }),
      ...(fact.measures.length === 0 ? {} : { measures: fact.measures }),
      ...(fact.headersTruncated === true ? { headersTruncated: true as const } : {}),
      ...physicalOutput(model, fact.fact),
      ...(findings.length === 0 ? {} : { diagnostics: findings }),
    };
    return { ...refOf(compiled), ...body, names: namesOf(model, body) };
  },
});

/** The structure of `fact`: grain, header and lines, fields and the dimensions with their roles. */
function factBody(fact: SemanticFact, conformed: ReadonlySet<string>) {
  const dimensions: { dimension: string; roles: (readonly string[])[]; conformed?: true }[] = [];
  // `roles` are sorted by dimension, then path: consecutive roles share their dimension.
  for (const role of fact.roles) {
    const last = dimensions.at(-1);
    if (last?.dimension === role.dimension) last.roles.push(role.path);
    else {
      dimensions.push({
        dimension: role.dimension,
        roles: [role.path],
        ...(conformed.has(role.dimension) ? { conformed: true as const } : {}),
      });
    }
  }
  return {
    fact: fact.fact,
    ...(fact.grain === undefined ? {} : { grain: fact.grain }),
    keyFields: fact.keyFields,
    ...(fact.degenerateDimensions.length === 0
      ? {}
      : { degenerateDimensions: fact.degenerateDimensions }),
    ...(fact.header === undefined ? {} : { header: fact.header }),
    ...(fact.lines.length === 0 ? {} : { lines: fact.lines }),
    ...(fact.snapshot === undefined ? {} : { snapshot: fact.snapshot }),
    ...(fact.origin === undefined ? {} : { origin: fact.origin }),
    fields: fact.fields,
    dimensions,
    ...(fact.timeRoles.length === 0 ? {} : { timeRoles: fact.timeRoles }),
  };
}

/**
 * The tables that store the fact and their joins per role: `storage.objects` of
 * the physical layer and `joinPaths`; absent when no table stores it.
 */
function physicalOutput(model: CompanyModel, fact: DataKey) {
  const stored =
    semanticOf(model).physical.storage.objects.find((entry) => entry.data === fact)?.tables ?? [];
  const summaries = joinSummaries(joinPaths(model, { fact }).joins);
  if (stored.length === 0 && summaries.joins === undefined) return {};
  return {
    physical: {
      ...(stored.length === 0
        ? {}
        : { tables: stored.map((table) => storedTableOutput(model, table)) }),
      ...summaries,
    },
  };
}
