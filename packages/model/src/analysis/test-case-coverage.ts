import type { DocumentKey } from "../keys";
import type { CompanyModel } from "../model";
import type { Process } from "../types/process";
import { documentsByElement } from "./documents";
import type { StepSequence } from "./journey";

// Which steps of a process no test case describes, and on which branch they stand (#578, ADR-0049): told by the
// `describes` lines and the drawing alone, never by what a text says.

/** A way a process can take instead of another one. */
export interface ProcessBranch {
  /** The id of the drawn sequence flow, or of the event. */
  readonly id: string;
  /** `choice`: one of several ways out of a gateway or a step; `event`: what happens when an event occurs. */
  readonly kind: "choice" | "event";
  /** Where the ways part: the gateway or the step. Absent for an event that can occur anywhere. */
  readonly at?: { readonly id: string; readonly name?: string };
  /** The label of the flow or of the event. */
  readonly name?: string;
  /** The label of what the way leads to first, where that has one: it tells ways without a label apart. */
  readonly to?: string;
  /** The branch this one parts from. */
  readonly within?: string;
}

/** The branches of a drawing (`processBranches` in `packages/bpmn`). */
export interface ProcessBranches {
  /** In the drawn order. */
  readonly branches: readonly ProcessBranch[];
  /**
   * The innermost branch of each flow node that only this branch leads to, by the node's id. Nodes before a choice
   * and after its ways have joined again have no entry.
   */
  readonly nodes: Readonly<Record<string, string>>;
}

/** A step no test case describes. */
export interface UntestedStep {
  readonly id: string;
  readonly name: string;
  /** The innermost branch it stands on; absent on the common way. */
  readonly branch?: string;
}

export interface TestCaseCoverage {
  /** How many steps the process has, declared or drawn. */
  readonly steps: number;
  /** The steps no test case describes, in step order. */
  readonly untested: readonly UntestedStep[];
  /** The test cases for the process as a whole, by key. They count for no single step. */
  readonly wholeProcess: readonly DocumentKey[];
  /** All branches of the drawing, in the drawn order. */
  readonly branches: readonly ProcessBranch[];
  /** The branches without a step of their own, by id: whether a test case covers them is not checked. */
  readonly uncheckedBranches: readonly string[];
  /** `false` when the process names a drawing that could not be read, so nobody knows its branches. */
  readonly branchesKnown: boolean;
}

export interface ProcessStepName {
  readonly id: string;
  readonly name: string;
}

/**
 * The steps of a process, declared or only drawn (ADR-0049 §2), each once: in the order of `sequence`, then those the
 * drawing does not have, in written order. A step without a name is told by its id.
 */
export function processSteps(process: Process, sequence?: StepSequence): ProcessStepName[] {
  const drawn = sequence?.tasks ?? {};
  const names = new Map<string, string>();
  for (const [id, name] of Object.entries(drawn)) names.set(id, name.trim() || id);
  // Of two with one id the first counts (C4V-ID-001).
  for (const { id, name } of process.steps.toReversed()) names.set(id, name?.trim() || id);
  const ids = new Set([
    ...(sequence?.order ?? []),
    ...process.steps.map(({ id }) => id),
    ...Object.keys(drawn),
  ]);
  return [...ids].flatMap((id) => {
    const name = names.get(id);
    return name === undefined ? [] : [{ id, name }];
  });
}

/**
 * What the test cases of `process` leave open. A document of the kind `test_case` counts for the steps its `describes`
 * lines name, whether its text is here or in another system. `branches` comes from the drawing; without it no branch
 * is known.
 */
export function testCaseCoverage(
  model: CompanyModel,
  process: Process,
  { sequence, branches }: { sequence?: StepSequence; branches?: ProcessBranches } = {},
): TestCaseCoverage {
  const described = (documentsByElement(model)[process.key] ?? []).filter(
    ({ document }) => model.elements[document]?.documentKind === "test_case",
  );
  const tested = new Set(described.map(({ step }) => step));
  const branchOf = (id: string) =>
    branches !== undefined && Object.hasOwn(branches.nodes, id) ? branches.nodes[id] : undefined;
  const steps = processSteps(process, sequence);

  const outer = new Map(branches?.branches.map(({ id, within }) => [id, within]));
  const withStep = new Set<string>();
  for (const { id } of steps) {
    // Up to the first one that is known already: its outer branches are too.
    for (let at = branchOf(id); at !== undefined && !withStep.has(at); at = outer.get(at))
      withStep.add(at);
  }
  return {
    steps: steps.length,
    untested: steps
      .filter(({ id }) => !tested.has(id))
      .map((step) => {
        const branch = branchOf(step.id);
        return branch === undefined ? step : { ...step, branch };
      }),
    wholeProcess: described.flatMap(({ document, step }) => (step === undefined ? [document] : [])),
    branches: branches?.branches ?? [],
    uncheckedBranches: (branches?.branches ?? [])
      .filter(({ id }) => !withStep.has(id))
      .map(({ id }) => id),
    branchesKnown: branches !== undefined || process.bpmnFile === undefined,
  };
}
