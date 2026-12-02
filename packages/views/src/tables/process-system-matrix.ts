import {
  type CompanyModel,
  compareElementKeys,
  type ElementKey,
  elementsOfKind,
  type LandscapeKey,
  type OrgKey,
  type Process,
  type ProcessKey,
  type ProcessRuleContext,
  parseElementKey,
  processJourney,
  sequenceOf,
} from "@c4visual/model";
import { compareStrings, sortedUnique } from "../compare";
import { elementRefs } from "../nodes";
import type { ViewElementRefs } from "../types";

/**
 * The process × system matrix (docs/product/views.md, "Prozesse × Systeme"): which process
 * touches which system, as the number of its steps that run there. A table, not a graph: no
 * layout, no audience. The steps and their numbers are the process journey's (`processJourney`,
 * the BPMN step order of `context`, else the written order), so a cell's `steps` are the numbers
 * the journey page shows; steps missing from the BPMN order (C4V-PR-002) are not counted, as the
 * journey does not number them.
 */
export interface ProcessSystemMatrix {
  /**
   * The columns: every system a step of a row runs on, catalog systems first, then local ones,
   * each by name (`compareNames`), then key. Modules, containers and components count for their
   * system (`systemOf`); an asset is its own column.
   */
  readonly systems: readonly LandscapeKey[];
  /** By the owning department's name, then the process's name, then its key. */
  readonly rows: readonly ProcessSystemRow[];
  /** Every key the matrix references that resolves: processes, departments, systems and parts. */
  readonly refs: ViewElementRefs;
}

export interface ProcessSystemRow {
  readonly process: ProcessKey;
  /** The owning (declaring) department. */
  readonly department: OrgKey;
  /** The journey's step count (every numbered step). */
  readonly steps: number;
  /** Journey step numbers of the steps that run on no system ("ohne IT": paper, phone). */
  readonly withoutSystem: readonly number[];
  /** Only systems the process uses, in key order. */
  readonly cells: readonly ProcessSystemCell[];
}

export interface ProcessSystemCell {
  readonly system: LandscapeKey;
  /** 1-based journey step numbers of the steps that run on the system or one of its parts. */
  readonly steps: readonly number[];
  /** The parts those steps name (modules, containers, components), in key order. */
  readonly parts: readonly LandscapeKey[];
}

/** What `filterProcessSystemMatrix` narrows by. */
export interface ProcessSystemMatrixFilter {
  /** Only the processes this department owns. */
  readonly department?: OrgKey;
}

/**
 * The matrix of every process of `model`. `context.stepSequences` is the BPMN step order (as the
 * process rules and the journey view get it). `compareNames` orders rows and columns by name
 * (default: code units, the same in every runtime; a page passes its locale's collator).
 */
export function deriveProcessSystemMatrix(
  model: CompanyModel,
  context: ProcessRuleContext = {},
  compareNames: (a: string, b: string) => number = compareStrings,
): ProcessSystemMatrix {
  const nameOf = (key: ElementKey) => model.elements[key]?.name ?? pathOf(key);
  const rows = elementsOfKind(model, "process")
    .map((process) => matrixRow(model, process, context))
    .sort(
      (a, b) =>
        compareNames(nameOf(a.department), nameOf(b.department)) ||
        compareElementKeys(a.department, b.department) ||
        compareNames(nameOf(a.process), nameOf(b.process)) ||
        compareElementKeys(a.process, b.process),
    );
  const systems = columnsOf(model, rows, compareNames);
  const referenced: ElementKey[] = [
    ...systems,
    ...rows.flatMap((row) => [
      row.process,
      row.department,
      ...row.cells.flatMap((cell) => cell.parts),
    ]),
  ];
  return { systems, rows, refs: elementRefs(model, referenced) };
}

function matrixRow(
  model: CompanyModel,
  process: Process,
  context: ProcessRuleContext,
): ProcessSystemRow {
  const journey = processJourney(model, process, sequenceOf(context, process.key));
  const withoutSystem: number[] = [];
  const cells = new Map<LandscapeKey, { steps: number[]; parts: LandscapeKey[] }>();
  journey.steps.forEach((step, index) => {
    const number = index + 1;
    if (step.system === undefined) {
      withoutSystem.push(number);
      return;
    }
    let cell = cells.get(step.system);
    if (cell === undefined) {
      cell = { steps: [], parts: [] };
      cells.set(step.system, cell);
    }
    cell.steps.push(number);
    if (step.element !== undefined && step.element !== step.system) cell.parts.push(step.element);
  });
  return {
    process: process.key,
    department: process.department,
    steps: journey.steps.length,
    withoutSystem,
    cells: [...cells]
      .sort(([a], [b]) => compareElementKeys(a, b))
      .map(([system, cell]) => ({
        system,
        steps: cell.steps,
        parts: sortedUnique(cell.parts),
      })),
  };
}

/** The systems with a cell in `rows`: catalog first, then local, by name, then key. */
function columnsOf(
  model: CompanyModel,
  rows: readonly ProcessSystemRow[],
  compareNames: (a: string, b: string) => number,
): LandscapeKey[] {
  const local = (key: LandscapeKey) => (model.elements[key]?.provenance.local === true ? 1 : 0);
  const nameOf = (key: LandscapeKey) => model.elements[key]?.name ?? pathOf(key);
  return sortedUnique(rows.flatMap((row) => row.cells.map((cell) => cell.system))).sort(
    (a, b) => local(a) - local(b) || compareNames(nameOf(a), nameOf(b)) || compareElementKeys(a, b),
  );
}

function pathOf(key: ElementKey): string {
  return parseElementKey(key)?.path ?? key;
}

/**
 * The matrix narrowed by `filter`: the rows that pass, and of the columns those with a cell in one
 * of them, both in the matrix's order. An empty filter returns the matrix as it is.
 */
export function filterProcessSystemMatrix(
  matrix: ProcessSystemMatrix,
  filter: ProcessSystemMatrixFilter,
): ProcessSystemMatrix {
  if (filter.department === undefined) return matrix;
  const rows = matrix.rows.filter((row) => row.department === filter.department);
  const used = new Set(rows.flatMap((row) => row.cells.map((cell) => cell.system)));
  return { ...matrix, rows, systems: matrix.systems.filter((system) => used.has(system)) };
}

/** Per column of `matrix`, the number of its rows (processes) with a step on that system. */
export function processSystemTotals(
  matrix: ProcessSystemMatrix,
): Readonly<Record<LandscapeKey, number>> {
  const totals: Record<LandscapeKey, number> = {};
  for (const system of matrix.systems) totals[system] = 0;
  for (const row of matrix.rows) {
    for (const cell of row.cells) {
      if (Object.hasOwn(totals, cell.system)) totals[cell.system] = (totals[cell.system] ?? 0) + 1;
    }
  }
  return totals;
}
