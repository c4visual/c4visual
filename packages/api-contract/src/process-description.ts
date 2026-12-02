import {
  type ElementKey,
  isElementKey,
  isProcessDescriptionId,
  isProcessDescriptionText,
  PROCESS_DESCRIPTION_LIMITS as LIMIT,
  type Namespace,
  PROCESS_OPEN_POINT_REASONS,
  validateProcessDescription,
} from "@c4visual/model";
import { z } from "zod";

const Id = z.string().refine(isProcessDescriptionId, "Expected a safe nonreserved DSL/XML id");
const text = (max: number = LIMIT.name, multiline = false) =>
  z
    .string()
    .refine(
      (value) => isProcessDescriptionText(value, max, multiline),
      "Expected nonempty XML-safe text within the limit",
    );
const reference = <N extends Namespace>(namespace: N) =>
  z.custom<ElementKey<N>>(
    (value) =>
      typeof value === "string" && value.length <= LIMIT.key && isElementKey(value, namespace),
    "Expected a bounded element reference",
  );
/** What `manual` means (spec §13), for the model-facing interview tool schemas. */
export const MANUAL_STEP_DESCRIPTION =
  "Performed without any IT system (paper, phone); not for re-typing between systems — the compiler reports that as a Medienbruch.";
/**
 * What a lane's performer is, for the model-facing interview tool schemas: a lane whose
 * performer the participant does not know is the department lane ("department lane
 * where role is unknown"), plus an open point naming the unknown performer.
 */
export const LANE_PERFORMER_DESCRIPTION =
  "Who performs the lane's steps: a role key (role:<department>.<role>) of this department, another department's existing role, or exactly this department's key (org:<department>) when the participant does not know who performs them. Never null, empty or a system. For an unknown performer keep the steps in this department's lane and add an openPoint (reason unknown_reference) naming the unknown performer; never drop the step.";
/** What the block kinds mean, for the model-facing interview tool schemas. */
const PARALLEL_SPLIT_DESCRIPTION =
  "Work that happens at the same time: every branch runs, and the paired parallelJoin waits for all of them. Branches carry no labels; never use it for a choice.";
const LOOP_JOIN_DESCRIPTION =
  "Where a repeated part begins: its one outgoing flow leads into the repeated steps, and the repeat flow of its loopSplit comes back here.";
const LOOP_SPLIT_DESCRIPTION =
  "The question after a repeated part: the repeat flow goes back to its loopJoin, the exit flow continues. Both flows carry the participant's answer as label.";
const Links = z
  .strictObject({
    system: reference("element").optional(),
    reads: z.array(reference("data")).max(LIMIT.links).readonly().optional(),
    writes: z.array(reference("data")).max(LIMIT.links).readonly().optional(),
    manual: z.boolean().describe(MANUAL_STEP_DESCRIPTION).optional(),
    via: z.array(reference("interface")).max(LIMIT.links).readonly().optional(),
  })
  .readonly();
const base = { id: Id, lane: Id };
const Node = z.discriminatedUnion("kind", [
  z.strictObject({ ...base, kind: z.literal("noneStart"), name: text().optional() }).readonly(),
  z.strictObject({ ...base, kind: z.literal("noneEnd"), name: text().optional() }).readonly(),
  z
    .strictObject({ ...base, kind: z.literal("task"), name: text(), links: Links.optional() })
    .readonly(),
  z
    .strictObject({
      ...base,
      kind: z.literal("xorSplit"),
      name: text(),
      pairedJoin: Id.optional(),
      branches: z
        .array(z.strictObject({ flow: Id, label: text() }).readonly())
        .min(2)
        .max(3)
        .readonly(),
    })
    .readonly(),
  z.strictObject({ ...base, kind: z.literal("xorJoin"), split: Id }).readonly(),
  z
    .strictObject({
      ...base,
      kind: z.literal("parallelSplit"),
      name: text().optional(),
      pairedJoin: Id,
      branches: z
        .array(z.strictObject({ flow: Id }).readonly())
        .min(2)
        .max(3)
        .readonly(),
    })
    .describe(PARALLEL_SPLIT_DESCRIPTION)
    .readonly(),
  z.strictObject({ ...base, kind: z.literal("parallelJoin"), split: Id }).readonly(),
  z
    .strictObject({ ...base, kind: z.literal("loopJoin"), loop: Id })
    .describe(LOOP_JOIN_DESCRIPTION)
    .readonly(),
  z
    .strictObject({
      ...base,
      kind: z.literal("loopSplit"),
      name: text(),
      join: Id,
      repeat: z.strictObject({ flow: Id, label: text() }).readonly(),
      exit: z.strictObject({ flow: Id, label: text() }).readonly(),
    })
    .describe(LOOP_SPLIT_DESCRIPTION)
    .readonly(),
]);
/** Strict supported input shape plus the model's pure graph validator. No BPMN runtime dependency. */
export const ProcessDescriptionSchema = z
  .strictObject({
    id: Id,
    name: text(),
    department: reference("org"),
    pool: z.strictObject({ id: Id }).readonly(),
    lanes: z
      .array(
        z
          .strictObject({
            id: Id,
            name: text(),
            performer: z
              .union([reference("role"), reference("org")])
              .describe(LANE_PERFORMER_DESCRIPTION),
          })
          .readonly(),
      )
      .min(1)
      .max(LIMIT.lanes)
      .readonly(),
    nodes: z.array(Node).min(1).max(LIMIT.nodes).readonly(),
    flows: z
      .array(z.strictObject({ id: Id, source: Id, target: Id }).readonly())
      .min(1)
      .max(LIMIT.flows)
      .readonly(),
    openPoints: z
      .array(
        z
          .strictObject({
            reason: z.enum(PROCESS_OPEN_POINT_REASONS),
            statement: text(LIMIT.statement, true),
          })
          .readonly(),
      )
      .max(LIMIT.openPoints)
      .readonly(),
  })
  .readonly()
  .superRefine((value, context) => {
    for (const issue of validateProcessDescription(value))
      context.addIssue({ code: "custom", path: [...issue.path], message: issue.reason });
  });
