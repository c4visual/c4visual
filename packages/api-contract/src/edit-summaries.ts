/** Shared leaf schemas: edit requests and proposal metadata must not import each other. */
import {
  DIFF_SUMMARY_ELEMENT_CHANGES,
  DIFF_SUMMARY_SCALE_CHANGES,
  type ElementKind,
  INSTRUCTION_WARNINGS,
  INTERVIEW_OPERATION_KINDS,
  KIND_NAMESPACE,
} from "@c4visual/model";
import { z } from "zod";
import { ElementKeySchema } from "./primitives";

const EditParamSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()).readonly(),
]);
export const EditParamsSchema = z.record(z.string(), EditParamSchema).readonly();

/** An `OperationSummary` of `@c4visual/model`: `{ op, params }`, rendered by `packages/i18n`. */
export const OperationSummarySchema = z
  .strictObject({
    op: z.enum(INTERVIEW_OPERATION_KINDS),
    params: EditParamsSchema,
  })
  .readonly();

/** A line about an element: `step` comes with the step changes, `from` with `stepRenamed`. */
const ElementDiffSummarySchema = z
  .strictObject({
    change: z.enum(DIFF_SUMMARY_ELEMENT_CHANGES),
    key: ElementKeySchema,
    kind: z.enum(Object.keys(KIND_NAMESPACE) as [ElementKind, ...ElementKind[]]),
    name: z.string(),
    step: z.string().optional(),
    from: z.string().optional(),
  })
  .readonly();

/** A line about a value scale: no element, so no key, kind or name, only its property. */
const ScaleDiffSummarySchema = z
  .strictObject({
    change: z.enum(DIFF_SUMMARY_SCALE_CHANGES),
    property: z.string().min(1),
  })
  .readonly();

const currency = z.string().regex(/^[A-Z]{3}$/u);
const month = z.int().min(1).max(12);
const currencyChange = z.strictObject({
  setting: z.literal("currency"),
  before: currency,
  after: currency,
});
const fiscalYearChange = z.strictObject({
  setting: z.literal("fiscalYearStart"),
  before: month,
  after: month,
});
const instructionWarnings = z.enum(INSTRUCTION_WARNINGS).nullable();
/**
 * Of the company, or of the one department with its name. `department` is a plain string pattern: MCP
 * clients get this schema as JSON Schema, which knows no custom types.
 */
const instructionWarningsChange = z.strictObject({
  setting: z.literal("workInstructionWarnings"),
  department: z.templateLiteral(["org:", z.string()]).optional(),
  name: z.string().optional(),
  before: instructionWarnings,
  after: instructionWarnings,
});

/** A change to an effective workspace setting in a model comparison. */
export const WorkspaceSettingChangeSchema = z
  .discriminatedUnion("setting", [currencyChange, fiscalYearChange, instructionWarningsChange])
  .readonly();

const settingSummary = { change: z.literal("workspaceSettingChanged") };
const WorkspaceSettingSummarySchema = z
  .discriminatedUnion("setting", [
    currencyChange.extend(settingSummary),
    fiscalYearChange.extend(settingSummary),
    instructionWarningsChange.extend(settingSummary),
  ])
  .readonly();

/**
 * A `DiffSummary` of `@c4visual/model`: one line of what a change of files does to the
 * model (`summarizeDiff`), rendered by `packages/i18n` (`edit.diffSummary.<change>`). Of an
 * element (`{ change, key, kind, name, step?, from? }`, with the display names of its side) or
 * of a value scale that differs (`{ change, property }`).
 */
export const DiffSummarySchema = z.union([
  ElementDiffSummarySchema,
  ScaleDiffSummarySchema,
  WorkspaceSettingSummarySchema,
]);
