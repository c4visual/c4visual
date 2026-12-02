/**
 * The rows of "Bewegungsdaten", pure: one per transaction data of
 * the model, read from the derived business model of `@c4visual/model` (`semanticModel`)
 * where the record is a fact (transaction data with fields of its own), else from its declaration.
 * Bewegungsdaten · Ursprung · Körnung · Kopf · Felder · Kennzahlen · Stichtag; the record page
 * reads the same row, plus the lines and the steps that write it.
 */
import {
  type CompanyModel,
  compareElementKeys,
  type DataKey,
  type ElementKey,
  elementsOfKind,
  type LandscapeKey,
  type MeasureKey,
  type SemanticModel,
  type SnapshotKind,
  type SourceLocation,
  type TransactionData,
  type WritingStep,
} from "@c4visual/model";

export interface TransactionRow {
  readonly data: DataKey;
  readonly name: string;
  /**
   * Ursprung: where the records are created, the record's `origin`, else its nearest header's (a
   * line is created with its header), as the business model reads it.
   */
  readonly origin?: LandscapeKey;
  /** Körnung: the grain's label (`grain "Eine Zeile je …"`). */
  readonly grain?: string;
  /** Kopf: the header (`partOf`), when it is transaction data. */
  readonly header?: DataKey;
  /** The transaction data whose header this record is, by name, then key. */
  readonly lines: readonly DataKey[];
  /** Felder: the number of the record's own fields. */
  readonly fields: number;
  /** Kennzahlen: the KPIs over it (the business model's `measures`), by name, then key. */
  readonly measures: readonly MeasureKey[];
  /** Stichtag: `snapshot periodic`, the records are periodic snapshots. */
  readonly snapshot?: SnapshotKind;
  /** The steps that write it or one of its headers (the business model's `writtenBy`). */
  readonly writtenBy: readonly WritingStep[];
  readonly declaredAt: SourceLocation;
}

/**
 * Every transaction data of `model` by name (`compareNames`, the page's collator), then key. A
 * caller that has the derived business model passes it.
 */
export function transactionRows(
  model: CompanyModel,
  semantic: SemanticModel,
  compareNames: (a: string, b: string) => number,
): TransactionRow[] {
  const facts = new Map(semantic.facts.map((fact) => [fact.fact, fact]));
  const all = elementsOfKind(model, "transactionData");
  const byName = <K extends ElementKey>(keys: readonly K[]): K[] =>
    [...keys].sort(
      (a, b) => compareNames(nameOf(model, a), nameOf(model, b)) || compareElementKeys(a, b),
    );
  const fieldCount = new Map<DataKey, number>();
  for (const field of elementsOfKind(model, "field")) {
    fieldCount.set(field.parent, (fieldCount.get(field.parent) ?? 0) + 1);
  }
  return all
    .map((element): TransactionRow => {
      const fact = facts.get(element.key);
      const header = headerOf(model, element);
      const origin = fact?.origin ?? originOf(model, element);
      return {
        data: element.key,
        name: element.name,
        ...(origin === undefined ? {} : { origin }),
        ...(element.grain === undefined ? {} : { grain: element.grain }),
        ...(header === undefined ? {} : { header }),
        lines: byName(
          all
            .filter((line) => line.partOf === element.key && line.key !== element.key)
            .map((line) => line.key),
        ),
        fields: fieldCount.get(element.key) ?? 0,
        measures: byName(fact?.measures ?? []),
        ...(element.snapshot === undefined ? {} : { snapshot: element.snapshot }),
        writtenBy: fact?.writtenBy ?? [],
        declaredAt: { file: element.provenance.file, range: element.provenance.range },
      };
    })
    .sort((a, b) => compareNames(a.name, b.name) || compareElementKeys(a.data, b.data));
}

function nameOf(model: CompanyModel, key: ElementKey): string {
  return model.elements[key]?.name ?? key;
}

function headerOf(model: CompanyModel, element: TransactionData): DataKey | undefined {
  if (element.partOf === undefined || element.partOf === element.key) return undefined;
  return model.elements[element.partOf]?.kind === "transactionData" ? element.partOf : undefined;
}

/** The record's `origin`, else its nearest header's; a `partOf` cycle (C4V-MD-007) ends the walk. */
function originOf(model: CompanyModel, element: TransactionData): LandscapeKey | undefined {
  const seen = new Set<DataKey>();
  let current: TransactionData | undefined = element;
  while (current !== undefined && !seen.has(current.key)) {
    if (current.origin !== undefined) return current.origin;
    seen.add(current.key);
    const next: TransactionData | undefined =
      current.partOf === undefined ? undefined : asTransaction(model, current.partOf);
    current = next;
  }
  return undefined;
}

function asTransaction(model: CompanyModel, key: DataKey): TransactionData | undefined {
  const element = model.elements[key];
  return element?.kind === "transactionData" ? element : undefined;
}
