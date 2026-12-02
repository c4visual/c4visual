import { type CompanyModel, type SemanticModel, semanticModel } from "@c4visual/model";
import type { ViewLabel } from "../types";
import { key } from "./labels";

/**
 * How far the KPIs and the derived business model reach the physical layer (docs/product/views.md,
 * „Datenquellen und DWH“: „Bis zur Quelle belegt“): the counts of
 * `PhysicalCoverage` against the business model's KPIs, facts and dimensions. This table
 * counts nothing of its own.
 */
export interface SourceCoverage {
  /** Every KPI. */
  readonly measures: number;
  /** KPIs whose origin reaches a source column (`PhysicalCoverage.sourced`). */
  readonly sourced: number;
  /** Every fact of the derived model. */
  readonly facts: number;
  /** Facts with a DWH fact table. */
  readonly factTables: number;
  /** Every dimension of the derived model. */
  readonly dimensions: number;
  /** Dimensions with a DWH dimension table. */
  readonly dimensionTables: number;
}

/** The parts of the coverage line, in order. */
export const SOURCE_COVERAGE_LINE = ["sourced", "factTables", "dimensionTables"] as const;

/**
 * The physical coverage of `model` from `semantic` (default: `semanticModel(model)`; a caller that
 * has it passes it).
 */
export function deriveSourceCoverage(
  model: CompanyModel,
  semantic: SemanticModel = semanticModel(model),
): SourceCoverage {
  const { coverage } = semantic.physical;
  return {
    measures: semantic.coverage.measures.length,
    sourced: coverage.sourced.length,
    facts: coverage.facts.length,
    factTables: coverage.facts.filter((fact) => fact.tables.length > 0).length,
    dimensions: coverage.dimensions.length,
    dimensionTables: coverage.dimensions.filter((dimension) => dimension.tables.length > 0).length,
  };
}

/** The totals each part of the line counts against. */
const TOTALS = {
  sourced: "measures",
  factTables: "facts",
  dimensionTables: "dimensions",
} as const satisfies Record<(typeof SOURCE_COVERAGE_LINE)[number], keyof SourceCoverage>;

/**
 * The coverage line as labels (the page joins them with " · "): „3 von 14 Kennzahlen bis zur
 * Quelle belegt“, „2 von 6 Bewegungsdaten mit Faktentabelle“, „1 von 5 Dimensionen mit
 * Dimensionstabelle“ (i18next plurals by `count`).
 */
export function sourceCoverageLine(coverage: SourceCoverage): ViewLabel[] {
  return SOURCE_COVERAGE_LINE.map((part) =>
    key(`views.table.sourceCoverage.line.${part}`, {
      count: coverage[part],
      total: coverage[TOTALS[part]],
    }),
  );
}
