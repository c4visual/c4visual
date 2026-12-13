/**
 * The value stream maturity on the process map (#396): what the badge and the panel show, pure.
 * The score itself is `valueStreamMaturity` of `packages/model`, computed on the main thread from
 * the compiled model (a few journeys per stream, far cheaper than a layout); the compared ref's
 * model is the server's compile of that ref (`compiledQuery`), as every comparison reads it.
 */
import type { RefInfo } from "@c4visual/api-contract";
import { refKind } from "@c4visual/api-contract";
import {
  type CompanyModel,
  type ElementKey,
  type MaturityDimension,
  type MaturityLoss,
  maturityDimensionPercent,
  type ValueStreamMaturity,
} from "@c4visual/model";

/** A score of 1.0 to 10.0 with its one decimal, in the page's language: „8,2“. */
export function formatScore(score: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(score);
}

/** A dimension's score as whole percent, from its counts (`maturityDimensionPercent`, #422). */
export function percentOf(dimension: Pick<MaturityDimension, "score" | "criteria">): number {
  return maturityDimensionPercent(dimension);
}

/** A change with its sign, „+0,3“, „−2“, „0“, in the page's language. */
export function formatChange(value: number, locale: string, digits: number): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    signDisplay: "exceptZero",
  }).format(value);
}

/**
 * The refs a maturity can be compared with: `main` (unless shown), the snapshots and the
 * scenarios, and on a demo ref the other demo refs (the demo's Ist and Soll); never the ref shown.
 */
export function maturityCompareChoices(
  currentRef: string,
  refs: readonly RefInfo[],
): {
  readonly main: readonly string[];
  readonly snapshots: readonly string[];
  readonly scenarios: readonly string[];
  readonly demo: readonly string[];
} {
  const others = refs.filter((info) => info.name !== currentRef);
  const named = (kind: RefInfo["kind"]) =>
    others.filter((info) => info.kind === kind).map((info) => info.name);
  return {
    main: currentRef === "main" ? [] : ["main"],
    snapshots: named("snapshot"),
    scenarios: named("scenario"),
    demo: refKind(currentRef) === "demo" ? named("demo") : [],
  };
}

/** What the compared ref says about the value stream. */
export type MaturityComparison =
  | { readonly state: "loading" | "failed" | "missing" }
  | { readonly state: "ready"; readonly maturity: ValueStreamMaturity };

/** A dimension of the compared maturity, by id; undefined when it has no score. */
export function comparedDimension(
  comparison: MaturityComparison | undefined,
  dimension: MaturityDimension["dimension"],
): MaturityDimension | undefined {
  if (comparison?.state !== "ready" || !comparison.maturity.assessable) return undefined;
  return comparison.maturity.dimensions.find((entry) => entry.dimension === dimension);
}

/**
 * What a loss names beside its element, punctuation only, the names in the content's language:
 * a hint's reading process and data, a Medienbruch's data and systems, an archived follow-up, the
 * leading systems of a group with several.
 */
export function lossDetail(
  loss: MaturityLoss,
  name: (key: ElementKey) => string,
): string | undefined {
  const related = loss.related ?? [];
  switch (loss.reason) {
    case "openHandOffHint": {
      const [process, ...data] = related;
      if (process === undefined) return undefined;
      return data.length === 0
        ? `→ ${name(process)}`
        : `→ ${name(process)} (${data.map(name).join(", ")})`;
    }
    case "medienbruch": {
      const [data, from, to] = related;
      if (data === undefined || from === undefined || to === undefined) return undefined;
      return `${name(data)}: ${name(from)} → ${name(to)}`;
    }
    case "archivedFollowUp":
      return related.length === 0 ? undefined : `→ ${related.map(name).join(", ")}`;
    case "groupWithSeveralLeadingSystems":
      return related.length === 0 ? undefined : related.map(name).join(", ");
    default:
      return undefined;
  }
}

/**
 * What a loss of the target fit (spec 1.4) names: the step's system, and the expected systems and
 * categories (`stepOutsideTarget`) or the avoided ones it matches (`stepOnAvoidedSystem`), each
 * as the reader sees it (systems by name, categories by their label). The panel reads it as
 * „Excel statt CRM“; `undefined` for every other loss and for a local system's.
 */
export function targetLossParts(
  loss: MaturityLoss,
  name: (key: ElementKey) => string,
  category: (value: string) => string,
):
  | { readonly kind: "instead" | "avoided"; readonly system: string; readonly targets: string }
  | undefined {
  if (loss.reason !== "stepOutsideTarget" && loss.reason !== "stepOnAvoidedSystem") {
    return undefined;
  }
  // `related`: the stage, the system, then the expected or avoided systems.
  const [, system, ...systems] = loss.related ?? [];
  if (system === undefined) return undefined;
  const targets = [...(loss.categories ?? []).map(category), ...systems.map(name)];
  // An avoided system names itself: „Excel (gemieden: Tabellenkalkulation)“ only by category.
  const shown = loss.reason === "stepOnAvoidedSystem" ? [...new Set(targets)] : targets;
  return {
    kind: loss.reason === "stepOutsideTarget" ? "instead" : "avoided",
    system: name(system),
    targets: shown.join(", "),
  };
}

/** The step's name (or its id) of a process step a loss names. */
export function stepName(model: CompanyModel, loss: MaturityLoss): string | undefined {
  if (loss.step === undefined) return undefined;
  const process = model.elements[loss.key as `process:${string}`];
  const step =
    process?.kind === "process" ? process.steps.find((entry) => entry.id === loss.step) : undefined;
  return step?.name ?? loss.step;
}
