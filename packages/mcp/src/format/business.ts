/**
 * Shared pieces of the KPI and data-model tools (`explain_measure`, `get_data_object`,
 * `get_fact`; ADR-0013 update 2026-11-28, ADR-0040 §7): the derived business model once per
 * compiled model, fields and writing steps in their compact output form, and the findings about a
 * set of keys. Plain functions of the model, no clock (invariant 2).
 */

import type { Locale } from "@c4visual/i18n";
import {
  type CompanyModel,
  type DataField,
  type Diagnostic,
  type SemanticModel,
  semanticModel,
  type WritingStep,
} from "@c4visual/model";
import { type DiagnosticOutput, diagnosticOutput } from "./diagnostics";

const SEMANTIC = new WeakMap<CompanyModel, SemanticModel>();

/** `semanticModel(model)`, computed once per compiled model (hosts cache compile results). */
export function semanticOf(model: CompanyModel): SemanticModel {
  let semantic = SEMANTIC.get(model);
  if (semantic === undefined) {
    semantic = semanticModel(model);
    SEMANTIC.set(model, semantic);
  }
  return semantic;
}

/** A field as the KPI and data-model tools answer it: declared facts only, never records. */
export function fieldOutput(field: DataField) {
  return {
    field: field.key,
    ...(field.group === undefined ? {} : { group: field.group }),
    ...(field.type === undefined ? {} : { type: field.type }),
    ...(field.keyField ? { keyField: true as const } : {}),
    ...(field.unit === undefined ? {} : { unit: field.unit }),
    ...(field.unitField === undefined ? {} : { unitField: field.unitField }),
    ...(field.references === undefined ? {} : { references: field.references }),
    ...(field.values.length === 0
      ? {}
      : {
          values: field.values.map((value) => ({
            code: value.code,
            ...(value.label === undefined ? {} : { label: value.label }),
          })),
        }),
    ...(field.description === undefined ? {} : { description: field.description }),
    ...(field.aliases.length === 0 ? {} : { aliases: field.aliases }),
    ...(field.caveats.length === 0 ? {} : { caveats: field.caveats }),
  };
}

/** A writing step with its display name (the BPMN task name the engine fills in). */
export function writingStepOutput(model: CompanyModel, step: WritingStep) {
  const process = model.elements[step.process];
  const name =
    process?.kind === "process"
      ? process.steps.find((candidate) => candidate.id === step.step)?.name
      : undefined;
  return {
    process: step.process,
    step: step.step,
    ...(name === undefined ? {} : { name }),
    ...(step.system === undefined ? {} : { system: step.system }),
    data: step.data,
  };
}

/** The findings whose target is one of `keys`, in the compile result's order. */
export function findingsAbout(
  diagnostics: readonly Diagnostic[],
  keys: ReadonlySet<string>,
  model: CompanyModel,
  locale: Locale,
): DiagnosticOutput[] {
  return diagnostics
    .filter((diagnostic) => diagnostic.target !== undefined && keys.has(diagnostic.target))
    .map((diagnostic) => diagnosticOutput(diagnostic, model, locale));
}
