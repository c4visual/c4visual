import {
  type CompanyModel,
  type Diagnostic,
  isElementKey,
  type ModelDiff,
  type ModelElement,
  SEVERITIES,
  type StepSequences,
} from "@c4visual/model";
import { z } from "zod";
import { WorkspaceSettingChangeSchema } from "./edit-summaries";

// Payloads whose types are owned elsewhere. They are not re-modelled in zod: zod can't infer the
// model's template-literal `ElementIndex`, and a second definition would drift. Each schema is a
// `z.custom<T>` with a shallow structural check, enough to reject a wrong payload (an error body,
// a different resource) without re-validating what the engine produced.

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A compiled `CompanyModel` (checked: an object with an `elements` object). */
export const CompanyModelSchema = z.custom<CompanyModel>(
  (value) => isRecord(value) && isRecord(value.elements),
  "Expected a compiled company model",
);

/** One `ModelElement` (checked: `kind`, `key` and `name`). */
export const ModelElementSchema = z.custom<ModelElement>(
  (value) =>
    isRecord(value) &&
    typeof value.kind === "string" &&
    isElementKey(value.key) &&
    typeof value.name === "string",
  "Expected a model element",
);

/** One `Diagnostic` (checked: `code`, `severity` and `params`). */
export const DiagnosticSchema = z.custom<Diagnostic>(
  (value) =>
    isRecord(value) &&
    typeof value.code === "string" &&
    value.code.startsWith("C4V-") &&
    (SEVERITIES as readonly unknown[]).includes(value.severity) &&
    isRecord(value.params),
  "Expected a diagnostic",
);

function isStringList(value: unknown): boolean {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/**
 * One `PropertyScaleChange` of a diff: the property, what happened to its scale, and the values
 * of the sides that declare it (`after` of an added scale, `before` of a removed one, both of a
 * changed one).
 */
function isPropertyScaleChange(value: unknown): boolean {
  if (!isRecord(value) || typeof value.property !== "string") return false;
  const before = value.before === undefined ? null : isStringList(value.before);
  const after = value.after === undefined ? null : isStringList(value.after);
  switch (value.change) {
    case "added":
      return before === null && after === true;
    case "removed":
      return before === true && after === null;
    case "changed":
      return before === true && after === true;
    default:
      return false;
  }
}

/**
 * The model's semantic `diff` of two compiled models (`ModelDiff`; checked: `added`, `removed`
 * and `changed` arrays, entries with an element key, changed ones with `fields`; the value
 * scales that differ, `propertyScales`, when the diff has any).
 */
export const ModelDiffSchema = z.custom<ModelDiff>(
  (value) =>
    isRecord(value) &&
    [value.added, value.removed, value.changed].every(
      (entries) =>
        Array.isArray(entries) &&
        entries.every((entry: unknown) => isRecord(entry) && isElementKey(entry.key)),
    ) &&
    (value.changed as readonly Record<string, unknown>[]).every((entry) =>
      Array.isArray(entry.fields),
    ) &&
    (value.propertyScales === undefined ||
      (Array.isArray(value.propertyScales) && value.propertyScales.every(isPropertyScaleChange))) &&
    (value.workspaceSettings === undefined ||
      (Array.isArray(value.workspaceSettings) &&
        value.workspaceSettings.every(
          (setting) => WorkspaceSettingChangeSchema.safeParse(setting).success,
        ))),
  "Expected a model diff",
);

/**
 * The BPMN step order per process key (`StepSequences`), what the process rules and the journey
 * view use (checked: an object).
 */
export const StepSequencesSchema = z.custom<StepSequences>(
  (value) => isRecord(value),
  "Expected step sequences by process key",
);
