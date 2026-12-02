import {
  type CompanyModel,
  compareElementKeys,
  type DataKey,
  type SemanticModel,
  type SourceLocation,
  semanticModel,
} from "@c4visual/model";
import { compareStrings } from "../compare";
import { elementRefs } from "../nodes";
import type { ViewElementRefs, ViewLabel } from "../types";
import { key, type TableLabelRows, TECHNICAL_COLUMNS, technicalCells, text } from "./labels";

/**
 * The coverage of the Datenmodell tab (docs/product/views.md, „Kennzahlen und Daten“): the line
 * above the bus matrix („14 Kennzahlen · 8 mit Daten verknüpft · …“) and the fields per fact. The
 * counts are the derived model's (`SemanticModel.coverage`): this table counts nothing of its own.
 */
export interface DataCoverage {
  /** Every KPI. */
  readonly measures: number;
  /** KPIs linked to data (`from` or `formula`). */
  readonly linked: number;
  /** KPIs with a definition (`description`). */
  readonly defined: number;
  /** KPIs with a time field (or a formula whose operands all have one). */
  readonly timed: number;
  /** One per fact, by name, then key. */
  readonly facts: readonly DataCoverageFact[];
  /** The facts, by key. */
  readonly refs: ViewElementRefs;
}

export interface DataCoverageFact {
  readonly fact: DataKey;
  readonly name: string;
  /** Its own fields. */
  readonly fields: number;
  /** Those of them with a meaning (`description`). */
  readonly described: number;
  /** The declaration block, for the Expert source link. */
  readonly declaredAt: SourceLocation;
}

/** The parts of the coverage line, in order. */
export const DATA_COVERAGE_LINE = ["measures", "linked", "defined", "timed"] as const;

/** The columns of the fields-per-fact table, in order. */
export const DATA_COVERAGE_COLUMNS = ["fact", "fields", "described"] as const;

/**
 * The coverage of `model` from `semantic` (default: `semanticModel(model)`; a caller that has it
 * passes it). Facts are sorted by name with `compareNames` (default: code units; a page passes
 * its locale's collator), then by key.
 */
export function deriveDataCoverage(
  model: CompanyModel,
  semantic: SemanticModel = semanticModel(model),
  compareNames: (a: string, b: string) => number = compareStrings,
): DataCoverage {
  const { coverage } = semantic;
  const facts = coverage.facts
    .flatMap((entry): DataCoverageFact[] => {
      const element = model.elements[entry.fact];
      if (element === undefined) return [];
      return [
        {
          fact: entry.fact,
          name: element.name,
          fields: entry.fields,
          described: entry.described,
          declaredAt: { file: element.provenance.file, range: element.provenance.range },
        },
      ];
    })
    .sort((a, b) => compareNames(a.name, b.name) || compareElementKeys(a.fact, b.fact));
  return {
    measures: coverage.measures.length,
    linked: coverage.linked.length,
    defined: coverage.defined.length,
    timed: coverage.timed.length,
    facts,
    refs: elementRefs(
      model,
      facts.map((fact) => fact.fact),
    ),
  };
}

/**
 * The coverage line as labels (the page joins them with " · "): „14 Kennzahlen“, „8 mit Daten
 * verknüpft“, „10 mit Definition“, „6 mit Zeitbezug“ (i18next plurals by `count`).
 */
export function dataCoverageLine(coverage: DataCoverage): ViewLabel[] {
  return DATA_COVERAGE_LINE.map((part) =>
    key(`views.table.coverage.line.${part}`, { count: coverage[part] }),
  );
}

/**
 * The fields per fact as label rows for a download (`tableTexts` → `tableCsv`, the web's
 * `.xlsx`): the header, then one row per fact of `facts` (the shown ones, in their order) with
 * its number of fields and of described fields; in Expert mode (`technical`) also the DSL path
 * and the source.
 */
export function dataCoverageLabels(
  coverage: DataCoverage,
  facts: readonly DataCoverageFact[] = coverage.facts,
  technical = false,
): TableLabelRows {
  const header = [
    ...DATA_COVERAGE_COLUMNS.map((column) => key(`views.table.coverage.column.${column}`)),
    ...(technical ? TECHNICAL_COLUMNS.map((column) => key(`views.table.column.${column}`)) : []),
  ];
  return [
    header,
    ...facts.map((fact) => [
      text(fact.name),
      text(String(fact.fields)),
      text(String(fact.described)),
      ...(technical ? technicalCells(fact.fact, fact.declaredAt) : []),
    ]),
  ];
}
