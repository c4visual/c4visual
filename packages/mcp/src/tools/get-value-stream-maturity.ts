import {
  MATURITY_DIMENSIONS,
  MATURITY_LOSS_REASONS,
  type MaturityDimension,
  valueStreamMaturity,
  valueStreamsInOrder,
} from "@c4visual/model";
import { z } from "zod";
import { namesOf } from "../format/names";
import { resolveElement } from "../search";
import * as out from "./output";
import { stageTargetsOf } from "./stage-targets";
import { defineTool, refArgument, refOf } from "./tool";

const DIMENSION_IDS = MATURITY_DIMENSIONS.map((entry) => entry.dimension) as [
  MaturityDimension["dimension"],
  ...MaturityDimension["dimension"][],
];
const CRITERION_IDS = MATURITY_DIMENSIONS.flatMap((entry) => entry.criteria) as [
  MaturityDimension["criteria"][number]["criterion"],
  ...MaturityDimension["criteria"][number]["criterion"][],
];

/** The successful get_value_stream_maturity result, also registered as its MCP output schema. */
export const GetValueStreamMaturityOutputSchema = z.strictObject({
  ...out.refFields,
  valueStreams: out.keys.describe("Every value stream of the workspace, in their order."),
  valueStream: out.key
    .optional()
    .describe("The value stream assessed; absent when the workspace declares none."),
  score: z
    .number()
    .optional()
    .describe("The maturity from 1.0 to 10.0 (one decimal); absent when not assessable yet."),
  notAssessable: z
    .enum(["noStages", "noProcesses"])
    .optional()
    .describe(
      "Why the value stream has no score yet: it has no stages, or no core process stands on one.",
    ),
  dimensions: z
    .array(
      z.strictObject({
        dimension: z.enum(DIMENSION_IDS),
        weight: out.count.describe(
          "The fixed weight; the six always present add up to 100, targetFit adds 15 (share = weight / sum of the weights present).",
        ),
        score: z.number().describe("0 to 1: the mean of the criteria that count anything."),
        empty: out.flag.describe("Nothing on the stream counts for it yet: it scores 0."),
        criteria: z.array(
          z.strictObject({ criterion: z.enum(CRITERION_IDS), met: out.count, total: out.count }),
        ),
        losses: z
          .array(
            z.strictObject({
              reason: z.enum(MATURITY_LOSS_REASONS),
              key: out.key,
              step: z.string().optional(),
              related: out.keys.optional(),
              categories: z.array(z.string()).optional(),
              code: z.string().optional(),
            }),
          )
          .optional()
          .describe("The elements that lost points, at most 100, by criterion and key."),
        lossCount: out.count.optional().describe("Every loss, also beyond the listed ones."),
      }),
    )
    .optional()
    .describe(
      "The dimensions in their fixed order (targetFit only when the stream states a target); absent when not assessable yet.",
    ),
  targets: out.stageTargets.optional(),
  names: out.names,
});

export type GetValueStreamMaturityOutput = z.infer<typeof GetValueStreamMaturityOutputSchema>;

export const getValueStreamMaturityTool = defineTool({
  name: "get_value_stream_maturity",
  title: "Get value stream maturity",
  description: [
    "Returns a value stream's maturity score from 1.0 to 10.0, computed by fixed rules from the model (the same commit gives the same score; no AI sets it), with its six weighted dimensions: coverage (20: stages with a process, core processes placed (one without a stage that a placed process calls is not counted), BPMN diagrams, approved processes), flow (20: follow-ups recorded or declined against open hand-off hints, processes with predecessor and follow-up, follow-ups not archived), systemSupport (20: steps with a system, handovers without Medienbruch, no local shadow IT), data (15: transaction data read later, one leading system per Stammdaten group, described fields), steering (10: transaction data with a KPI, processes with business_owner, with lifecycle) and consistency (15: no C4V-VS-001/-002/-003/-007/-008 finding). A seventh, targetFit (15 beside the others' 100, spec 1.4), only when the value stream states a target (`expects`/`avoids`): the steps with a system that run in an expected system or category; an avoided or local system misses.",
    "`valueStream` is a value stream key or id (default: the workspace's first); `ref` reads a snapshot or scenario, so two calls compare a value stream between refs (Ist → today → Soll).",
    "Returns { ref, commit?, valueStreams, valueStream?, score?, notAssessable?, dimensions?, targets?, names }: dimensions = [{ dimension, weight, score (0–1), empty?, criteria: [{ criterion, met, total }], losses?: [{ reason, key, step?, related?, categories?, code? }], lossCount? }]; a loss's step is a step id of the process `key`; related names what else it concerns (an open hint's reading process and data, a Medienbruch's data, writing and reading system, an archived follow-up, several leading systems; a target miss's stage, system, then the expected or avoided systems, with the expected or avoided categories in categories); code is the finding's code; targets = the target per stage as in get_process_map. Archived processes are left out.",
    'Example: get_value_stream_maturity {"valueStream":"auftragsabwicklung"} -> {"valueStream":"valueStream:auftragsabwicklung","score":6.4,"dimensions":[{"dimension":"coverage","weight":20,"score":0.75,"criteria":[{"criterion":"stagesWithProcess","met":4,"total":4},…],"losses":[{"reason":"processWithoutBpmn","key":"process:p2p"}],"lossCount":1},…],…}',
  ].join("\n"),
  input: {
    ref: refArgument,
    valueStream: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .optional()
      .describe(
        "Value stream key or id, e.g. 'valueStream:auftragsabwicklung'; default: the first.",
      ),
  },
  output: GetValueStreamMaturityOutputSchema,
  permission: "read",
  readsRef: true,
  async run(args, call) {
    const compiled = await call.compiled();
    const { model } = compiled.result;
    const streams = valueStreamsInOrder(model);
    const valueStreams = streams.map((entry) => entry.valueStream.key);
    const chosen =
      args.valueStream === undefined
        ? streams[0]?.valueStream
        : resolveElement(model, args.valueStream, {
            namespaces: ["valueStream"],
            kinds: ["valueStream"],
          });
    const maturity =
      chosen === undefined
        ? undefined
        : valueStreamMaturity(model, chosen.key as `valueStream:${string}`, compiled.result);
    if (maturity === undefined) {
      const body = { valueStreams };
      return { ...refOf(compiled), ...body, names: namesOf(model, body) };
    }
    const stream = streams.find((entry) => entry.valueStream.key === maturity.valueStream);
    const targets = stream === undefined ? [] : stageTargetsOf(stream);
    const body = maturity.assessable
      ? {
          valueStreams,
          valueStream: maturity.valueStream,
          score: maturity.score,
          ...(targets.length === 0 ? {} : { targets }),
          dimensions: maturity.dimensions.map((dimension) => ({
            dimension: dimension.dimension,
            weight: dimension.weight,
            score: dimension.score,
            ...(dimension.empty ? { empty: true as const } : {}),
            criteria: dimension.criteria.map((entry) => ({ ...entry })),
            ...(dimension.lossCount === 0
              ? {}
              : {
                  losses: dimension.losses.map((loss) => ({
                    reason: loss.reason,
                    key: loss.key,
                    ...(loss.step === undefined ? {} : { step: loss.step }),
                    ...(loss.related === undefined ? {} : { related: [...loss.related] }),
                    ...(loss.categories === undefined ? {} : { categories: [...loss.categories] }),
                    ...(loss.code === undefined ? {} : { code: loss.code }),
                  })),
                  lossCount: dimension.lossCount,
                }),
          })),
        }
      : { valueStreams, valueStream: maturity.valueStream, notAssessable: maturity.reason };
    return { ...refOf(compiled), ...body, names: namesOf(model, body) };
  },
});
