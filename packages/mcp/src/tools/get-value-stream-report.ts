import {
  VALUE_STREAM_REPORT_DIMENSIONS,
  VALUE_STREAM_REPORT_SEVERITIES,
  type ValueStreamReport,
} from "@c4visual/api-contract";
import { valueStreamsInOrder } from "@c4visual/model";
import { z } from "zod";
import { McpToolError } from "../errors";
import { namesOf } from "../format/names";
import { resolveElement } from "../search";
import * as out from "./output";
import { defineTool, refOf } from "./tool";

const point = z.strictObject({
  text: z.string().describe("Plain text."),
  dimension: z.enum(VALUE_STREAM_REPORT_DIMENSIONS),
  severity: z.enum(VALUE_STREAM_REPORT_SEVERITIES),
  refs: out.keys.describe("The elements the point is about."),
  alsoAffects: out.keys
    .optional()
    .describe(
      "Other value streams a suggested change affects: a process of the point stands on them too.",
    ),
});

/** The successful get_value_stream_report result, also registered as its MCP output schema. */
export const GetValueStreamReportOutputSchema = z.strictObject({
  ...out.refFields,
  valueStreams: out.keys.describe("Every value stream of the workspace, in their order."),
  valueStream: out.key.optional().describe("The value stream of the report."),
  report: z
    .strictObject({
      id: z.string().describe("The report id, for `report`."),
      commit: z.string().describe("The commit of main it judged."),
      stale: out.flag.describe("main has moved since: the report judged an older state."),
      createdAt: z.string(),
      locale: z.enum(["de", "en"]),
      model: z.string().describe("The AI model that wrote it."),
      promptVersion: z.string(),
      score: z
        .number()
        .optional()
        .describe("The rule-based maturity score (1.0–10.0) at that commit; never the AI's."),
      by: z.string().describe("Who started it (a display name), or 'schedule'."),
      overall: z.string(),
      strengths: z.array(point),
      weaknesses: z.array(point),
      ideas: z.array(point),
      interviews: z
        .array(z.strictObject({ process: out.key, startedAt: z.string() }))
        .optional()
        .describe("Process interviews about a process it names, started after it."),
      cut: z
        .strictObject({
          processes: z.number().optional(),
          findings: z.number().optional(),
          measures: z.number().optional(),
          processesWithStepsCut: z.number().optional(),
        })
        .optional()
        .describe(
          "The AI read a cut context: the processes, findings and KPIs left out and the processes whose steps were cut; absent when it read the whole value stream.",
        ),
    })
    .optional()
    .describe("The report; absent when the value stream has none yet."),
  names: out.names,
});

export type GetValueStreamReportOutput = z.infer<typeof GetValueStreamReportOutputSchema>;

function reportOutput(report: ValueStreamReport, mainCommit: string | undefined) {
  const points = (list: ValueStreamReport["strengths"]) =>
    list.map((entry) => ({
      text: entry.text,
      dimension: entry.dimension,
      severity: entry.severity,
      refs: [...entry.refs],
      ...(entry.alsoAffects?.length ? { alsoAffects: [...entry.alsoAffects] } : {}),
    }));
  return {
    id: report.id,
    commit: report.commit,
    ...(mainCommit !== undefined && mainCommit !== report.commit ? { stale: true as const } : {}),
    createdAt: report.createdAt,
    locale: report.locale,
    model: report.model,
    promptVersion: report.promptVersion,
    ...(report.score === null ? {} : { score: report.score }),
    by: report.author.kind === "schedule" ? "schedule" : (report.author.name ?? report.author.id),
    overall: report.overall,
    strengths: points(report.strengths),
    weaknesses: points(report.weaknesses),
    ideas: points(report.ideas),
    ...(report.interviews.length > 0
      ? { interviews: report.interviews.map((entry) => ({ ...entry })) }
      : {}),
    ...(report.cut === undefined ? {} : { cut: { ...report.cut } }),
  };
}

export const getValueStreamReportTool = defineTool({
  name: "get_value_stream_report",
  title: "Get value stream report",
  description: [
    "Returns the AI review report of a value stream: an overall comment and its strengths, weaknesses and ideas, each with the maturity dimension it belongs to, a severity (low, medium, high), the element keys it is about (`refs`) and, for a change that also concerns other value streams a process stands on, those streams (`alsoAffects`). An Expert or admin makes a report in the app; it judges a commit of main (`stale` when main has moved since) and carries the rule-based maturity score of that commit, which the AI never sets. The report's text is the AI's assessment, not a fact of the model.",
    "`valueStream` is a value stream key or id (default: the workspace's first): the newest report of it; `report` is a report id (from the app) instead.",
    "Returns { ref, commit?, valueStreams, valueStream?, report?: { id, commit, stale?, createdAt, locale, model, promptVersion, score?, by, overall, strengths, weaknesses, ideas: [{ text, dimension, severity, refs, alsoAffects? }], interviews?: [{ process, startedAt }] }, names }; report is absent when the value stream has none yet.",
    'Example: get_value_stream_report {"valueStream":"auftragsabwicklung"} -> {"valueStream":"valueStream:auftragsabwicklung","report":{"id":"6f1c…","commit":"4f2a…","score":6.4,"by":"Anna Huber","overall":"…","weaknesses":[{"text":"Der Auftrag wird von Hand ins ERP übertragen.","dimension":"systemSupport","severity":"high","refs":["process:auftrag_erfassen","element:erp"]}],…},…}',
  ].join("\n"),
  input: {
    valueStream: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .optional()
      .describe(
        "Value stream key or id, e.g. 'valueStream:auftragsabwicklung'; default: the first.",
      ),
    report: z.uuid().optional().describe("A report id: that report instead of the newest."),
  },
  output: GetValueStreamReportOutputSchema,
  permission: "read",
  readsRef: true,
  async run(args, call) {
    const { ctx } = call;
    const compiled = await call.compiled();
    const { model } = compiled.result;
    const valueStreams = valueStreamsInOrder(model).map((entry) => entry.valueStream.key);
    const read = ctx.valueStreamReport;
    let report: ValueStreamReport | undefined;
    let valueStream: string | undefined;
    if (args.report !== undefined) {
      report = read === undefined ? undefined : await read.call(ctx, { report: args.report });
      if (report === undefined)
        throw new McpToolError("not_found", {
          key: "reportNotFound",
          params: { report: args.report },
        });
      valueStream = report.valueStream;
    } else {
      valueStream =
        args.valueStream === undefined
          ? valueStreams[0]
          : resolveElement(model, args.valueStream, {
              namespaces: ["valueStream"],
              kinds: ["valueStream"],
            }).key;
      report =
        valueStream === undefined || read === undefined
          ? undefined
          : await read.call(ctx, { valueStream });
    }
    const body = {
      valueStreams,
      ...(valueStream === undefined ? {} : { valueStream }),
      ...(report === undefined ? {} : { report: reportOutput(report, compiled.commit) }),
    };
    return { ...refOf(compiled), ...body, names: namesOf(model, body) };
  },
});
