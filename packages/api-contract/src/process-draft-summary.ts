import {
  type DataKey,
  isElementKey,
  PROCESS_APPROXIMATION_REASONS,
  PROCESS_OPEN_POINT_REASONS,
  type ProcessDraftOpenPoint,
  type ProcessDraftSummary,
  type ProcessKey,
} from "@c4visual/model";
import { z } from "zod";

const ProcessKeySchema = z.custom<ProcessKey>((value) => isElementKey(value, "process"));
const DataKeySchema = z.custom<DataKey>((value) => isElementKey(value, "data"));
export const ProcessDraftOpenPointSchema: z.ZodType<ProcessDraftOpenPoint> = z.discriminatedUnion(
  "kind",
  [
    z.strictObject({
      kind: z.literal("unsupported"),
      reason: z.enum(PROCESS_OPEN_POINT_REASONS),
      statement: z.string().max(2000),
    }),
    z.strictObject({
      kind: z.literal("approximation"),
      reason: z.enum(PROCESS_APPROXIMATION_REASONS),
      process: ProcessKeySchema,
      split: z.string().max(100),
      join: z.string().max(100),
      data: DataKeySchema,
      writers: z.array(z.string().max(100)).max(100).readonly(),
    }),
  ],
);
export const ProcessDraftSummarySchema: z.ZodType<ProcessDraftSummary> = z.strictObject({
  process: ProcessKeySchema,
  tasks: z.int().min(0).max(100),
  lanes: z.int().min(0).max(32),
  laneNames: z
    .array(z.strictObject({ id: z.string().min(1).max(100), name: z.string().min(1).max(200) }))
    .max(32)
    .readonly()
    .optional(),
  approximate: z.boolean(),
  openPoints: z.array(ProcessDraftOpenPointSchema).max(4096).readonly(),
});
