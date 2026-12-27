import { compareElementKeys, type ProcessKey, type StageKey } from "../keys";
import { type CompanyModel, elementsOfKind } from "../model";
import { activeProcesses } from "../portfolio";
import { documentsByElement } from "./documents";
import { processHandOffs } from "./process-handoffs";

/**
 * When a missing work instruction is a warning (C4V-DOC-006, ADR-0050), in the order the app offers it:
 * once the department has an instruction of its own, from the start, or not at all.
 */
export const INSTRUCTION_WARNINGS = ["automatic", "always", "never"] as const;
export type InstructionWarnings = (typeof INSTRUCTION_WARNINGS)[number];

/**
 * `workInstructionWarnings` of `c4visual.json` (spec §3, spec 1.7): the company's choice and those of
 * single departments by key (`org:<id>`), sorted. Only valid choices; a key may name no department.
 */
export interface InstructionWarningSettings {
  readonly company?: InstructionWarnings;
  readonly departments?: Readonly<Record<string, InstructionWarnings>>;
}

export function isInstructionWarnings(value: unknown): value is InstructionWarnings {
  return (INSTRUCTION_WARNINGS as readonly unknown[]).includes(value);
}

/** A department's own choice, `undefined` when it follows the company. */
export function ownInstructionWarnings(
  { workInstructionWarnings }: Pick<CompanyModel, "workInstructionWarnings">,
  department: string,
): InstructionWarnings | undefined {
  const departments = workInstructionWarnings?.departments ?? {};
  return Object.hasOwn(departments, department) ? departments[department] : undefined;
}

/** What applies to a department, or without one to the company: `automatic` when nothing is chosen. */
export function instructionWarningsOf(
  model: Pick<CompanyModel, "workInstructionWarnings">,
  department?: string,
): InstructionWarnings {
  const own = department === undefined ? undefined : ownInstructionWarnings(model, department);
  return own ?? model.workInstructionWarnings?.company ?? "automatic";
}

/**
 * The departments that have a work instruction of their own: a text or a link, whatever it describes and
 * whatever finding it has. Test cases and the catalog's guides to systems are none.
 */
export function departmentsWithInstructions(model: CompanyModel): ReadonlySet<string> {
  const departments = new Set<string>();
  for (const { documentKind, department } of elementsOfKind(model, "document"))
    if (documentKind === "work_instruction" && department !== undefined)
      departments.add(department);
  return departments;
}

/**
 * The active processes on a stage of a value stream without a work instruction (spec §13), whatever
 * their category and whatever the settings say; with the first stage in the order of the value streams.
 * A `work_instruction` that describes the process or one of its steps answers it, and so does one of a
 * process that a step calls directly. A document with a finding of its own (a missing file, a step that
 * is gone) still answers: one mistake, one finding.
 */
export function processesWithoutInstruction(
  model: CompanyModel,
): { readonly process: ProcessKey; readonly stage: StageKey }[] {
  const handOffs = processHandOffs(model);
  const placed = activeProcesses(model).flatMap((process) => {
    const [first] = handOffs[process.key]?.places ?? [];
    return first === undefined ? [] : [{ process, stage: first.stage }];
  });
  if (placed.length === 0) return [];
  const documents = documentsByElement(model);
  const instructed = (key: ProcessKey): boolean =>
    (documents[key] ?? []).some(
      ({ document }) => model.elements[document]?.documentKind === "work_instruction",
    );
  return placed
    .filter(
      ({ process }) =>
        !instructed(process.key) &&
        !process.steps.some(({ calls }) => calls !== undefined && instructed(calls)),
    )
    .map(({ process, stage }) => ({ process: process.key, stage }))
    .sort((a, b) => compareElementKeys(a.process, b.process));
}
