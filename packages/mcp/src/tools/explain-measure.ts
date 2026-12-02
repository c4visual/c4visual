import {
  type CompanyModel,
  type DataKey,
  type DataPath,
  FILTER_OPERATORS,
  fiscalYearStartOf,
  formulaText,
  type JoinPath,
  joinPaths,
  MEASURE_AGGREGATIONS,
  MEASURE_DIRECTIONS,
  type Measure,
  type MeasureOrigin,
  OVER_TIME_AGGREGATIONS,
} from "@c4visual/model";
import { z } from "zod";
import { findingsAbout, semanticOf, writingStepOutput } from "../format/business";
import { namesOf } from "../format/names";
import {
  columnLineageOutput,
  joinSummaries,
  storedColumnOutput,
  storedTableOutput,
} from "../format/physical";
import { resolveElement } from "../search";
import * as out from "./output";
import { defineTool, refArgument, refOf } from "./tool";

/** The successful explain_measure result, also registered as its MCP output schema. */
export const ExplainMeasureOutputSchema = z.strictObject({
  ...out.refFields,
  measure: out.key,
  department: out.key.describe("The owning department: the one whose block declares the KPI."),
  description: z.string().optional().describe("The KPI's definition."),
  unit: z.string().optional().describe("The result's unit, as written (e.g. 'EUR', '%')."),
  unitPath: out.fieldPath.optional().describe("The field that holds the unit row by row."),
  direction: z.enum(MEASURE_DIRECTIONS).optional().describe("Which way the number gets better."),
  target: z.string().optional().describe("The target as free text, never checked against data."),
  additivity: z
    .enum(["additive", "semiAdditive", "nonAdditive"])
    .optional()
    .describe(
      "additive: may be summed over every dimension; semiAdditive: over every dimension but time (a stock); nonAdditive: never summed, recompute it from the facts. Absent for a KPI not linked to data.",
    ),
  aliases: z.array(z.string()).optional().describe("Other names the business uses."),
  caveats: z.array(z.string()).optional().describe("Pitfalls of reading the number."),
  questions: z.array(z.string()).optional().describe("Example questions it answers."),
  from: out.key
    .optional()
    .describe("The field it aggregates, or the data whose records it counts."),
  aggregation: z.enum(MEASURE_AGGREGATIONS).optional(),
  overTime: z
    .enum(OVER_TIME_AGGREGATIONS)
    .optional()
    .describe("How it is aggregated over time (a snapshot: last)."),
  fact: out.key.optional().describe("The transaction data (fact) its records come from."),
  time: out.fieldPath.optional().describe("The time field it is reported over."),
  fiscalYearStart: z
    .number()
    .int()
    .min(1)
    .max(12)
    .optional()
    .describe("The month the company's fiscal year starts in (1 = January); with `time`."),
  by: z
    .array(z.strictObject({ path: out.fieldPath, dimension: out.dimension.optional() }))
    .optional()
    .describe("Its breakdowns, in source order, each with the dimension it breaks down by."),
  where: z
    .array(
      z.strictObject({
        path: out.fieldPath,
        operator: z.enum(FILTER_OPERATORS),
        values: z.array(z.string()).describe("The codes (or true/false) as written."),
      }),
    )
    .optional()
    .describe("Its filters, ANDed: the records whose field value is in (or notIn) the values."),
  formula: z
    .string()
    .optional()
    .describe(
      "The arithmetic over other KPIs (by id) and numbers, e.g. '(umsatz - nettoumsatz) / umsatz * 100'.",
    ),
  operands: out.keys.optional().describe("The KPIs the formula computes with."),
  facts: out.keys
    .optional()
    .describe("A formula's facts: the facts its operands' numbers come from."),
  origin: z
    .strictObject({
      field: out.key.optional(),
      data: out.key.optional().describe("The data whose records it aggregates."),
      group: out.key.optional().describe("The attribute group of master data."),
      leading: out.keys.optional().describe("The group's leading systems (master data)."),
      origin: out.key
        .optional()
        .describe("Where the fact's records are created (transaction data)."),
      writtenBy: z
        .array(out.writingStep)
        .optional()
        .describe("The process steps that write the data."),
    })
    .optional()
    .describe(
      "Where the number comes from: field → group → leading system or origin → steps; absent for a formula or a KPI not linked to data.",
    ),
  reports: out.keys.optional().describe("The reports that show it."),
  physical: z
    .strictObject({
      sourceColumns: z
        .array(out.storedColumn)
        .optional()
        .describe("The source systems' columns that store its `from` field, the leading first."),
      dwhColumns: z
        .array(out.storedColumn)
        .optional()
        .describe("The data-warehouse columns that store its `from` field."),
      sourceTables: z
        .array(out.storedTable)
        .optional()
        .describe(
          "The source systems' tables that store the data it aggregates, the leading first.",
        ),
      dwhTables: z
        .array(out.storedTable)
        .optional()
        .describe("The data-warehouse tables that store the data it aggregates."),
      lineage: z
        .array(out.columnLineage)
        .optional()
        .describe("Per data-warehouse column of dwhColumns: where it is loaded from."),
      joins: z
        .array(out.joinSummary)
        .optional()
        .describe(
          "Its fact's joins for its time field, breakdowns and filters, per table that holds the fact (get_join_path has the column pairs).",
        ),
      moreJoins: out.moreJoins,
    })
    .optional()
    .describe(
      "Where the number is stored in the databases (Woher kommt die Zahl?, down to the column): absent when no table stores its data.",
    ),
  diagnostics: out.diagnostics,
  names: out.names,
});

export type ExplainMeasureOutput = z.infer<typeof ExplainMeasureOutputSchema>;

export const explainMeasureTool = defineTool({
  name: "explain_measure",
  title: "Explain KPI",
  description: [
    "Explains one KPI (Kennzahl, measure): what it means, who owns its definition, how it is computed from the business data and where its number comes from (Woher kommt die Zahl?). Use it before writing a report or a query for a KPI, so the agreed definition is used instead of a guess. Only declared meaning, never data records.",
    "`measure` is a measure key or id from search_elements (e.g. 'measure:nettoumsatz' or 'nettoumsatz'); search_elements also finds a KPI by its other names (aliases).",
    "Returns { ref, commit?, measure, department, description?, unit?, unitPath?, direction?, target?, additivity?, aliases?, caveats?, questions?, from?, aggregation?, overTime?, fact?, time?, fiscalYearStart?, by?, where?, formula?, operands?, facts?, origin?, reports?, physical?, diagnostics?, names }:",
    "department = the owner; description = the definition; from + aggregation + overTime = what is aggregated and how (a semi-additive KPI such as a stock is never summed over time); fact = the transaction data (get_fact explains it); time, by and where are field paths (field keys, one per '->' hop) from the fact; formula = arithmetic over other KPIs (operands); origin = field → attribute group → leading system (master data) or origin system (transaction data) → the process steps that write the data; reports = the reports that show it; fiscalYearStart = the month the fiscal year starts (1-12); physical = the source and data-warehouse columns and tables that store it (with qualified physical names), the lineage of the warehouse columns and the fact's joins for `time`, `by` and `where` (find_source and get_join_path give more).",
    'Example: explain_measure {"measure":"nettoumsatz"} -> {"measure":"measure:nettoumsatz","department":"org:geschaeftsfuehrung","description":"Fakturierter Nettowert nach Gutschriften.","unit":"EUR","additivity":"additive","aliases":["Umsatz","Net sales"],"from":"field:rechnungsposition.nettowert","aggregation":"sum","fact":"data:rechnungsposition","time":["field:rechnung.datum"],"by":[{"path":["field:rechnung.kunde","field:kunde.branche"],"dimension":"data:kunde"},…],"where":[{"path":[…],"operator":"notIn","values":["SO"]}],"origin":{"field":"field:rechnungsposition.nettowert","data":"data:rechnungsposition","origin":"element:erp","writtenBy":[…]},"reports":["report:monatsbericht"],…}',
  ].join("\n"),
  input: {
    ref: refArgument,
    measure: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .describe("The KPI: a measure key or id, e.g. 'measure:nettoumsatz' or 'nettoumsatz'."),
  },
  output: ExplainMeasureOutputSchema,
  permission: "read",
  readsRef: true,
  async run(args, call) {
    const compiled = await call.compiled();
    const { model, diagnostics } = compiled.result;
    const measure = resolveElement(model, args.measure, {
      namespaces: ["measure"],
      kinds: ["measure"],
    }) as Measure;
    const semantic = semanticOf(model).measures.find((entry) => entry.measure === measure.key);
    // Every compiled measure has its entry; a missing one is the model's bug (internal_error).
    if (semantic === undefined) throw new Error(`no semantic measure for ${measure.key}`);
    const origin = semantic.origin;
    const reports = origin.reports;
    const findings = findingsAbout(diagnostics, new Set([measure.key]), model, call.ctx.locale);
    const body = {
      measure: measure.key,
      department: measure.department,
      ...(measure.description === undefined ? {} : { description: measure.description }),
      ...(measure.unit === undefined ? {} : { unit: measure.unit }),
      ...(measure.unitPath === undefined ? {} : { unitPath: measure.unitPath }),
      ...(measure.direction === undefined ? {} : { direction: measure.direction }),
      ...(measure.targetValue === undefined ? {} : { target: measure.targetValue }),
      ...(semantic.additivity === undefined ? {} : { additivity: semantic.additivity }),
      ...(measure.aliases.length === 0 ? {} : { aliases: measure.aliases }),
      ...(measure.caveats.length === 0 ? {} : { caveats: measure.caveats }),
      ...(measure.questions.length === 0 ? {} : { questions: measure.questions }),
      ...(measure.from === undefined ? {} : { from: measure.from }),
      ...(measure.aggregation === undefined ? {} : { aggregation: measure.aggregation }),
      ...(measure.overTime === undefined ? {} : { overTime: measure.overTime }),
      ...(semantic.fact === undefined ? {} : { fact: semantic.fact }),
      ...(measure.time === undefined
        ? {}
        : { time: measure.time, fiscalYearStart: fiscalYearStartOf(model) }),
      ...(semantic.breakdowns.length === 0
        ? {}
        : {
            by: semantic.breakdowns.map((breakdown) => ({
              path: breakdown.path,
              ...(breakdown.dimension === undefined ? {} : { dimension: breakdown.dimension }),
            })),
          }),
      ...(measure.where.length === 0
        ? {}
        : {
            where: measure.where.map((filter) => ({
              path: filter.path,
              operator: filter.operator,
              values: filter.values,
            })),
          }),
      ...(measure.formula === undefined ? {} : { formula: formulaText(measure.formula) }),
      ...(semantic.operands.length === 0 ? {} : { operands: semantic.operands }),
      ...(measure.formula === undefined || semantic.facts.length === 0
        ? {}
        : { facts: semantic.facts }),
      ...originOutput(model, origin),
      ...(reports.length === 0 ? {} : { reports }),
      ...physicalOutput(model, measure, semantic.fact),
      ...(findings.length === 0 ? {} : { diagnostics: findings }),
    };
    return { ...refOf(compiled), ...body, names: namesOf(model, body) };
  },
});

/** The origin of a KPI's number, absent when nothing is known (a formula, no data link). */
function originOutput(model: CompanyModel, origin: MeasureOrigin) {
  const body = {
    ...(origin.field === undefined ? {} : { field: origin.field }),
    ...(origin.data === undefined ? {} : { data: origin.data }),
    ...(origin.group === undefined ? {} : { group: origin.group }),
    ...(origin.leading.length === 0 ? {} : { leading: origin.leading }),
    ...(origin.origin === undefined ? {} : { origin: origin.origin }),
    ...(origin.writtenBy.length === 0
      ? {}
      : { writtenBy: origin.writtenBy.map((step) => writingStepOutput(model, step)) }),
  };
  return Object.keys(body).length === 0 ? {} : { origin: body };
}

/**
 * Where the KPI's number is stored (`SemanticPhysical.measures`): the columns of its `from`
 * field and the tables of its data, split into source and data-warehouse ones, the lineage of
 * the warehouse columns, and its fact's joins for its time field and breakdowns.
 * Absent when nothing is stored.
 */
function physicalOutput(model: CompanyModel, measure: Measure, fact: DataKey | undefined) {
  const semantic = semanticOf(model);
  const origin = semantic.physical.measures.find((entry) => entry.measure === measure.key);
  if (origin === undefined) return {};
  const dwh = new Set<string>(origin.dwhColumns.map((column) => column.column));
  const lineage = semantic.physical.columns.filter((entry) => dwh.has(entry.column));
  // A breakdown or filter path may run past the fact's role into the dimension's attributes
  // (`kunde.branche`): it goes through the fact roles whose path is a prefix of it.
  const reaching: DataPath[] = [
    ...(semantic.measures.find((entry) => entry.measure === measure.key)?.breakdowns ?? []).map(
      (breakdown) => breakdown.path,
    ),
    ...measure.where.map((filter) => filter.path),
  ];
  const factRoles = semantic.facts.find((entry) => entry.fact === fact)?.roles ?? [];
  const roles: DataPath[] = [
    ...(measure.time === undefined ? [] : [measure.time]),
    ...factRoles
      .map((entry) => entry.path)
      .filter((path) =>
        reaching.some(
          (through) => path.length <= through.length && path.every((key, i) => through[i] === key),
        ),
      ),
  ];
  const joins: JoinPath[] = [];
  if (fact !== undefined) {
    const seen = new Set<string>();
    for (const role of roles) {
      const text = role.join(" ");
      if (seen.has(text)) continue;
      seen.add(text);
      joins.push(...joinPaths(model, { fact, role }).joins);
    }
  }
  const body = {
    ...(origin.sourceColumns.length === 0
      ? {}
      : { sourceColumns: origin.sourceColumns.map((column) => storedColumnOutput(model, column)) }),
    ...(origin.dwhColumns.length === 0
      ? {}
      : { dwhColumns: origin.dwhColumns.map((column) => storedColumnOutput(model, column)) }),
    ...(origin.sourceTables.length === 0
      ? {}
      : { sourceTables: origin.sourceTables.map((table) => storedTableOutput(model, table)) }),
    ...(origin.dwhTables.length === 0
      ? {}
      : { dwhTables: origin.dwhTables.map((table) => storedTableOutput(model, table)) }),
    ...(lineage.length === 0 ? {} : { lineage: lineage.map(columnLineageOutput) }),
  };
  // Joins alone (a fact no table of this KPI stores) say nothing about the number.
  if (Object.keys(body).length === 0) return {};
  return { physical: { ...body, ...joinSummaries(joins) } };
}
