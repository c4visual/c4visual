import {
  activeProcesses,
  compareElementKeys,
  type Department,
  elementsOfKind,
  handOffHintsOnStream,
  isCoreProcess,
  type OrgKey,
  type ProcessKey,
  processHandOffs,
  processReviewStatus,
  type StageKey,
  valueStreamsInOrder,
} from "@c4visual/model";
import { z } from "zod";
import { namesOf } from "../format/names";
import { resolveElement } from "../search";
import * as out from "./output";
import { stageTargetsOf } from "./stage-targets";
import { defineTool, refArgument, refOf } from "./tool";

/** The successful get_process_map result, also registered as its MCP output schema. */
export const GetProcessMapOutputSchema = z.strictObject({
  ...out.refFields,
  valueStreams: out.keys.describe("Every value stream of the workspace, in their order."),
  valueStream: out.key
    .optional()
    .describe("The value stream drawn; absent when the workspace declares none."),
  area: out.key.optional().describe("The area asked for: a department and those below it."),
  stages: out.keys.optional().describe("The stream's stages in their order: the map's columns."),
  targets: out.stageTargets.optional(),
  rows: z
    .array(
      z.strictObject({
        department: out.key,
        partOf: out.key.optional(),
        processes: z.array(z.strictObject({ process: out.key, stage: out.key })),
      }),
    )
    .optional()
    .describe(
      "The departments with core processes on the stream, the stream's order (who starts it first), each process with its stage.",
    ),
  management: out.keys.optional().describe("Management processes of the area (a band, no stage)."),
  support: out.keys.optional().describe("Support processes of the area (a band, no stage)."),
  unplaced: out.keys
    .optional()
    .describe(
      "Core processes placed on no value stream („Nicht zugeordnet“): those of the finding C4V-VS-006 and those without it because a step of a placed process calls them (`calls`, spec 1.5).",
    ),
  followUps: z
    .array(z.strictObject({ process: out.key, followUp: out.key }))
    .optional()
    .describe("Declared follow-ups (`triggers`) between processes on the map."),
  hints: z
    .array(z.strictObject({ process: out.key, followUp: out.key, data: out.keys }))
    .optional()
    .describe(
      "Hand-off hints (C4V-VS-004) between processes on the map: `followUp` reads the transaction data `process` writes, neither declared nor declined, and neither process calls the other (`calls`, spec 1.5).",
    ),
  reviewStatuses: z
    .record(z.string(), z.string())
    .optional()
    .describe(
      "The review status (`review_status`: draft, in_review, approved, rework) of every process on the map that has one, by process key; a process missing here has no status (never approved).",
    ),
  names: out.names,
});

export type GetProcessMapOutput = z.infer<typeof GetProcessMapOutputSchema>;

export const getProcessMapTool = defineTool({
  name: "get_process_map",
  title: "Get process map",
  description: [
    "Returns a value stream's process map as data (ADR-0043): its stages as columns, the departments with the core processes placed on its stages, the management and support processes, the core processes placed on no value stream, and the follow-ups and hand-off hints between them.",
    "`valueStream` is a value stream key or id (default: the workspace's first); `area` a department key or id, which narrows the map to it and the departments below it.",
    "Returns { ref, commit?, valueStreams, valueStream?, area?, stages?, targets?, rows?, management?, support?, unplaced?, followUps?, hints?, reviewStatuses?, names }: rows = [{ department, partOf?, processes: [{ process, stage }] }] in the stream's order; followUps = [{ process, followUp }] declared with `triggers`; hints = [{ process, followUp, data }] suggested by data flows (C4V-VS-004), neither declared nor declined and without a call between the two; targets = [{ stage, expectsCategories?, expectsSystems?, avoidsCategories?, avoidsSystems?, guidelines? }], the value stream's target per stage (spec 1.4), absent without one; a step outside it is the info C4V-VS-010; reviewStatuses = { process key: draft | in_review | approved | rework } for the processes on the map that have a review status. Without any value stream only `valueStreams: []` and `names`. A process's own hand-offs are in get_element and get_process_journey (`handOffs`).",
    'Example: get_process_map {"valueStream":"auftragsabwicklung"} -> {"valueStream":"valueStream:auftragsabwicklung","stages":["stage:auftragsabwicklung.auftrag",…],"rows":[{"department":"org:vertrieb","partOf":"org:geschaeftsfuehrung","processes":[{"process":"process:o2c","stage":"stage:auftragsabwicklung.auftrag"}]},…],"followUps":[{"process":"process:o2c","followUp":"process:p2p"}],…}',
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
    area: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .optional()
      .describe("Department key or id, e.g. 'org:vertrieb': the map of it and those below it."),
  },
  output: GetProcessMapOutputSchema,
  permission: "read",
  readsRef: true,
  async run(args, call) {
    const compiled = await call.compiled();
    const { model } = compiled.result;
    const streams = valueStreamsInOrder(model);
    const valueStreams = streams.map((entry) => entry.valueStream.key);
    const chosen =
      args.valueStream === undefined
        ? streams[0]
        : (() => {
            const element = resolveElement(model, args.valueStream, {
              namespaces: ["valueStream"],
              kinds: ["valueStream"],
            });
            return streams.find((entry) => entry.valueStream.key === element.key);
          })();
    const departments = new Map<OrgKey, Department>(
      elementsOfKind(model, "department").map((department) => [department.key, department]),
    );
    const area =
      args.area === undefined ? undefined : areaOf(departments, resolveArea(model, args.area));
    if (chosen === undefined) {
      const body = { valueStreams };
      return { ...refOf(compiled), ...body, names: namesOf(model, body) };
    }
    const streamKey = chosen.valueStream.key;
    const order = new Map(chosen.stages.map((stage, index) => [stage.key, index]));
    const handOffs = processHandOffs(model);
    const inArea = (department: OrgKey) => area === undefined || area.has(department);

    // As the map: core processes on this stream in their department's row, management and
    // support processes in the bands, core processes on no stream „Nicht zugeordnet“; a process
    // placed only on other streams belongs to their maps.
    const placed = new Map<OrgKey, { process: ProcessKey; stage: StageKey }[]>();
    const management: ProcessKey[] = [];
    const support: ProcessKey[] = [];
    const unplaced: ProcessKey[] = [];
    for (const process of [...activeProcesses(model)].sort((a, b) =>
      compareElementKeys(a.key, b.key),
    )) {
      if (!inArea(process.department)) continue;
      const places = handOffs[process.key]?.places ?? [];
      const place = places.find((entry) => entry.valueStream === streamKey);
      if (place === undefined && places.length > 0) continue;
      if (isCoreProcess(process)) {
        if (place === undefined) unplaced.push(process.key);
        else {
          const row = placed.get(process.department) ?? [];
          row.push({ process: process.key, stage: place.stage });
          placed.set(process.department, row);
        }
      } else if (process.category === "management") management.push(process.key);
      else support.push(process.key);
    }
    const first = (department: OrgKey) =>
      Math.min(...(placed.get(department) ?? []).map((entry) => order.get(entry.stage) ?? 0));
    const rows = [...placed.keys()]
      .sort((a, b) => first(a) - first(b) || compareElementKeys(a, b))
      .map((department) => {
        const parent = departments.get(department)?.partOf;
        return {
          department,
          ...(parent === undefined ? {} : { partOf: parent }),
          processes: (placed.get(department) ?? []).sort(
            (a, b) =>
              (order.get(a.stage) ?? 0) - (order.get(b.stage) ?? 0) ||
              compareElementKeys(a.process, b.process),
          ),
        };
      });
    const drawn = new Set<ProcessKey>([
      ...rows.flatMap((row) => row.processes.map((entry) => entry.process)),
      ...management,
      ...support,
      ...unplaced,
    ]);
    const followUps: { process: ProcessKey; followUp: ProcessKey }[] = [];
    const hints: { process: ProcessKey; followUp: ProcessKey; data: string[] }[] = [];
    for (const process of [...drawn].sort(compareElementKeys)) {
      const own = handOffs[process];
      for (const followUp of own?.followUps ?? [])
        if (drawn.has(followUp)) followUps.push({ process, followUp });
      for (const hint of handOffHintsOnStream(handOffs, process, streamKey))
        if (drawn.has(hint.process))
          hints.push({ process, followUp: hint.process, data: [...hint.data] });
    }
    const targets = stageTargetsOf(chosen);
    const reviewStatuses: Record<string, string> = {};
    for (const process of [...drawn].sort(compareElementKeys)) {
      const element = model.elements[process];
      const status = element?.kind === "process" ? processReviewStatus(model, element) : undefined;
      if (status !== undefined) reviewStatuses[process] = status;
    }
    const body = {
      valueStreams,
      valueStream: streamKey,
      ...(args.area === undefined || area === undefined ? {} : { area: [...area][0] as OrgKey }),
      stages: chosen.stages.map((stage) => stage.key),
      ...(targets.length === 0 ? {} : { targets }),
      rows,
      ...(management.length === 0 ? {} : { management }),
      ...(support.length === 0 ? {} : { support }),
      ...(unplaced.length === 0 ? {} : { unplaced }),
      ...(followUps.length === 0 ? {} : { followUps }),
      ...(hints.length === 0 ? {} : { hints }),
      ...(Object.keys(reviewStatuses).length === 0 ? {} : { reviewStatuses }),
    };
    return { ...refOf(compiled), ...body, names: namesOf(model, body) };
  },
});

/** The department `reference` names; a key or id of another kind is refused (`wrong_kind`). */
function resolveArea(model: Parameters<typeof resolveElement>[0], reference: string): OrgKey {
  return resolveElement(model, reference, { namespaces: ["org"], kinds: ["department"] })
    .key as OrgKey;
}

/** The department and every department below it (`partOf`, transitively), the department first. */
function areaOf(departments: ReadonlyMap<OrgKey, Department>, key: OrgKey): Set<OrgKey> {
  const area = new Set<OrgKey>([key]);
  for (let grown = true; grown; ) {
    grown = false;
    for (const department of departments.values()) {
      if (
        !area.has(department.key) &&
        department.partOf !== undefined &&
        area.has(department.partOf)
      ) {
        area.add(department.key);
        grown = true;
      }
    }
  }
  return area;
}
