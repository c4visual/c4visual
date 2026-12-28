// One process as the AI reads it: its steps as they run, its branches, and the systems, interfaces and data around them. The part that
// the drafts of test cases (#578) and of documents (#577) share. Pure and deterministic.

import {
  type CompanyModel,
  type DataKey,
  type InterfaceKey,
  type LandscapeKey,
  type OrgKey,
  type PerformerKey,
  type ProcessBranch,
  type ProcessBranches,
  type ProcessKey,
  type ProcessRuleContext,
  type ProcessStep,
  processSteps,
  sequenceOf,
  stepPerformer,
  systemOf,
} from "@c4visual/model";
import {
  compact,
  dataEntries,
  interfaceEntries,
  type ReviewData,
  type ReviewInterface,
  type ReviewSystem,
  systemEntries,
} from "./context-elements";

/** What is over a limit is left out and shown: steps and branches as a count, the rest of a description as `…`. Names have none. */
export const PROCESS_CONTEXT_LIMITS = {
  steps: 150,
  branches: 150,
  /** The characters of one declared description. */
  description: 2_000,
} as const;

/** The compile a context is built from (a `CompileResult` is one). */
export interface ProcessContextInput extends ProcessRuleContext {
  readonly model: CompanyModel;
}

export interface DescribedStep {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  /** The innermost branch it stands on. */
  readonly branch?: string;
  readonly performer?: PerformerKey;
  readonly system?: LandscapeKey;
  readonly manual?: true;
  readonly reads?: readonly DataKey[];
  readonly writes?: readonly DataKey[];
  readonly via?: readonly InterfaceKey[];
  /** The process that describes the step in full; its own documents are not part of the context. */
  readonly calls?: ProcessKey;
}

export interface DescribedProcess {
  readonly key: ProcessKey;
  readonly name: string;
  readonly description?: string;
  readonly department: OrgKey;
  /** In step order. */
  readonly steps: readonly DescribedStep[];
  readonly stepsCut?: number;
  /** In the drawn order; absent without one. */
  readonly branches?: readonly ProcessBranch[];
  readonly branchesCut?: number;
  /** The process has a drawing that cannot be read, so its branches are not known. */
  readonly branchesUnknown?: true;
}

export interface ProcessContext {
  readonly process: DescribedProcess;
  /** By key: what the steps run in and use, and the ends of the interfaces. */
  readonly systems: readonly ReviewSystem[];
  readonly interfaces: readonly ReviewInterface[];
  readonly data: readonly ReviewData[];
}

/**
 * `process` on `compiled`, or `undefined` when there is no such process. `branches` come from its drawing (`processBranches` in
 * `packages/bpmn`), when it has one that can be read. Every step and branch it names is in it.
 */
export function processContext(
  compiled: ProcessContextInput,
  process: ProcessKey,
  { branches }: { readonly branches?: ProcessBranches } = {},
): ProcessContext | undefined {
  const { model } = compiled;
  const element = Object.hasOwn(model.elements, process) ? model.elements[process] : undefined;
  if (element?.kind !== "process") return undefined;
  const sequence = sequenceOf(compiled, process);
  const declared = new Map<string, ProcessStep>(
    element.steps.toReversed().map((step) => [step.id, step]),
  );
  const systems = new Set<LandscapeKey>();
  const interfaces = new Set<InterfaceKey>();
  const data = new Set<DataKey>();
  const all = processSteps(element, sequence);
  const kept = all.slice(0, PROCESS_CONTEXT_LIMITS.steps);
  const drawn = branches?.branches ?? [];
  const branchIds = keptBranches(
    drawn,
    kept.map(({ id }) => branchOf(branches, id)),
  );
  const keptBranch = (id: string | undefined) =>
    id !== undefined && branchIds.has(id) ? id : undefined;
  const steps = kept.map(({ id, name }) => {
    const step = declared.get(id);
    if (step?.system !== undefined) systems.add(step.system).add(systemOf(model, step.system));
    for (const key of step?.via ?? []) interfaces.add(key);
    for (const key of [...(step?.reads ?? []), ...(step?.writes ?? [])]) data.add(key);
    return compact<DescribedStep>({
      id,
      name,
      description: described(step?.description),
      branch: keptBranch(branchOf(branches, id)),
      performer: stepPerformer(element, id, step, sequence),
      system: step?.system,
      manual: step?.manual ? true : undefined,
      reads: [...(step?.reads ?? [])],
      writes: [...(step?.writes ?? [])],
      via: [...(step?.via ?? [])],
      calls:
        step?.calls !== undefined && model.elements[step.calls]?.kind === "process"
          ? step.calls
          : undefined,
    });
  });
  // First the interfaces: they add their ends and what they carry.
  const interfaceList = interfaceEntries(model, interfaces, systems, data);
  return {
    process: compact<DescribedProcess>({
      key: process,
      name: element.name,
      description: described(element.description),
      department: element.department,
      steps,
      stepsCut: all.length > steps.length ? all.length - steps.length : undefined,
      branches: drawn
        .filter(({ id }) => branchIds.has(id))
        .map((branch) => compact<ProcessBranch>({ ...branch, within: keptBranch(branch.within) })),
      branchesCut: drawn.length > branchIds.size ? drawn.length - branchIds.size : undefined,
      branchesUnknown: branches === undefined && element.bpmnFile !== undefined ? true : undefined,
    }),
    systems: systemEntries(model, systems),
    interfaces: interfaceList,
    data: dataEntries(model, data),
  };
}

function branchOf(branches: ProcessBranches | undefined, step: string): string | undefined {
  return branches !== undefined && Object.hasOwn(branches.nodes, step)
    ? branches.nodes[step]
    : undefined;
}

/** The branches within the limit: first those the steps stand on, with the ones around them, then the others as drawn. */
function keptBranches(
  all: readonly ProcessBranch[],
  ofSteps: readonly (string | undefined)[],
): ReadonlySet<string> {
  const outer = new Map(all.map(({ id, within }) => [id, within]));
  const kept = new Set<string>();
  const add = (id: string) => {
    if (kept.size < PROCESS_CONTEXT_LIMITS.branches) kept.add(id);
  };
  for (const branch of ofSteps)
    for (let at = branch; at !== undefined && !kept.has(at); at = outer.get(at)) {
      if (kept.size >= PROCESS_CONTEXT_LIMITS.branches) break;
      add(at);
    }
  for (const { id } of all) add(id);
  return kept;
}

function described(text: string | undefined): string | undefined {
  const limit = PROCESS_CONTEXT_LIMITS.description;
  return text !== undefined && text.length > limit ? `${text.slice(0, limit)} …` : text;
}
