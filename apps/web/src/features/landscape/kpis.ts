/**
 * The KPI row of the company landscape (Management design, docs/design/README.md):
 * systems, interfaces, manual interfaces, shadow IT to review, Medienbrüche and OT direct access.
 * Counts of the model and its findings; nothing here is a rule of its own. At company size a tile
 * names only the first few departments, processes or interfaces (`shownNames`), those with the
 * most findings first, and leads to where its number is listed (`findingsTarget`).
 */
import {
  type CompanyModel,
  compareElementKeys,
  type Diagnostic,
  type DiagnosticCode,
  type ElementKey,
  elementsOfKind,
  isaLevelOf,
} from "@c4visual/model";
import type { Audience } from "@c4visual/views";
import { type FindingTarget, findingTarget } from "../views/findings";
import { findElement } from "../views/text";

export interface LandscapeKpis {
  /** Internal systems (not `external`): all, catalog, local. */
  readonly systems: { readonly total: number; readonly catalog: number; readonly local: number };
  /** Interfaces, and those with an endpoint on the shop floor (ISA-95 levels 0–2). */
  readonly interfaces: { readonly total: number; readonly shopFloor: number };
  /** Interfaces with `protocol manual`. */
  readonly manual: number;
  /**
   * Local elements to review (C4V-LOC-001), per owning department: the department with the most
   * first, then by key.
   */
  readonly shadowIt: {
    readonly total: number;
    readonly departments: readonly { readonly department: ElementKey; readonly count: number }[];
  };
  /** Medienbrüche (C4V-PR-003) and the processes they are in: the one with the most first. */
  readonly medienbrueche: { readonly total: number; readonly processes: readonly ElementKey[] };
  /** Interfaces that bypass level 3 (C4V-OT-001): the one with the most findings first. */
  readonly otDirect: { readonly total: number; readonly interfaces: readonly ElementKey[] };
}

const OT_LEVEL = 2;

function targetsOf(diagnostics: readonly Diagnostic[], code: string): ElementKey[] {
  return diagnostics
    .filter((diagnostic) => diagnostic.code === code && diagnostic.target !== undefined)
    .map((diagnostic) => diagnostic.target as ElementKey);
}

/** Each key with how often it occurs: the most frequent first, then by key (deterministic). */
function counted(
  keys: readonly ElementKey[],
): { readonly key: ElementKey; readonly count: number }[] {
  const counts = new Map<ElementKey, number>();
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  return [...counts]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || compareElementKeys(a.key, b.key));
}

/** The distinct keys, the most frequent first (`counted`). */
function unique(keys: readonly ElementKey[]): ElementKey[] {
  return counted(keys).map((entry) => entry.key);
}

export function landscapeKpis(
  model: CompanyModel,
  diagnostics: readonly Diagnostic[],
): LandscapeKpis {
  const systems = elementsOfKind(model, "system").filter((system) => !system.external);
  const local = systems.filter((system) => system.provenance.local).length;
  const interfaces = elementsOfKind(model, "interface");
  const shopFloor = interfaces.filter((item) =>
    [item.source, item.target].some((end) => (isaLevelOf(model, end) ?? 4) <= OT_LEVEL),
  ).length;

  const shadow = targetsOf(diagnostics, "C4V-LOC-001");
  const owners = shadow
    .map((key) => findElement(model, key)?.provenance.department)
    .filter((department) => department !== undefined);
  const medienbrueche = targetsOf(diagnostics, "C4V-PR-003");
  const otDirect = targetsOf(diagnostics, "C4V-OT-001");

  return {
    systems: { total: systems.length, catalog: systems.length - local, local },
    interfaces: { total: interfaces.length, shopFloor },
    manual: interfaces.filter((item) => item.protocol === "manual").length,
    shadowIt: {
      total: shadow.length,
      departments: counted(owners).map(({ key, count }) => ({ department: key, count })),
    },
    medienbrueche: { total: medienbrueche.length, processes: unique(medienbrueche) },
    otDirect: { total: otDirect.length, interfaces: unique(otDirect) },
  };
}

/** The most names a tile's meta line lists before it sums up the rest ("und 9 weitere"). */
export const KPI_NAMES = 3;

/**
 * The names a tile shows and how many it leaves out: up to `KPI_NAMES`, and a fourth
 * instead of "und 1 weitere", which takes as much room as the name. The Main design draws one and
 * two names; they stay as they are.
 */
export function shownNames<T>(names: readonly T[]): {
  readonly shown: readonly T[];
  readonly more: number;
} {
  if (names.length <= KPI_NAMES + 1) return { shown: names, more: 0 };
  return { shown: names.slice(0, KPI_NAMES), more: names.length - KPI_NAMES };
}

/**
 * Where a KPI tile leads: a finding's view, "Architektur" (the catalog tree, or its interface
 * catalogue, all of it or the manual interfaces only), the review queue or the diagnostics.
 */
export type KpiTarget =
  | Exclude<FindingTarget, { readonly view: "diagnostics" }>
  | { readonly view: "catalog" }
  | { readonly view: "interfaces"; readonly manual?: true }
  /** "Prüfung", tab "Lokale Elemente": the shadow IT to review. */
  | { readonly view: "localElements" }
  /** The diagnostics list, filtered by the code of the findings the tile counts. */
  | { readonly view: "diagnostics"; readonly code?: DiagnosticCode };

/**
 * Where the tile of the findings `code` leads, `undefined` without such a finding (the
 * tile is no link then). Findings about one element lead to the view that shows it, as their card
 * under "Auffälligkeiten" would (`findingTarget`: a process its journey, an interface its system
 * context). Findings about several lead to the diagnostics list filtered by their code,
 * which lists exactly the findings the tile counts; "Alle Diagnosen" stays the way to every finding.
 */
export function findingsTarget(
  model: CompanyModel,
  diagnostics: readonly Diagnostic[],
  code: DiagnosticCode,
  options: { readonly audience: Audience; readonly ref: string },
): KpiTarget | undefined {
  const findings = diagnostics.filter((diagnostic) => diagnostic.code === code);
  const [first] = findings;
  if (first === undefined) return undefined;
  const list: KpiTarget = { view: "diagnostics", code };
  if (first.target === undefined || findings.some((item) => item.target !== first.target)) {
    return list;
  }
  const target = findingTarget(model, first, options);
  return target.view === "diagnostics" ? list : target;
}
