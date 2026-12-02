/**
 * Merge of per-file partial models into one company model
 * ([spec §14](../../../docs/reference/language-specification.md#14-merge-semantics), step 4).
 *
 * - **Union with provenance.** Every element keeps the provenance its file gave it.
 * - **Duplicates.** Declarations are ordered by file, then position. The first declaration of a key
 *   is kept; every further one is dropped and reported at its identifier: C4V-FILE-003 when both
 *   are departments (declared twice), otherwise C4V-ID-001 with `file` = the kept declaration's
 *   file. This covers duplicates within a file and across files.
 * - **Department contributions** (spec §3) fold into the kept declaration: their `uses` are
 *   appended after the declaration's own, in file order. Roles, local elements and processes of a
 *   contribution block are elements of their own and need no folding. A contribution must not set
 *   what only the declaration states (`partOf`, `sites`, `description`, `tags`, `url`,
 *   `properties`): C4V-FILE-004 per keyword, and the declaration's values stay. A display name
 *   makes a block a declaration, so a second named block is C4V-FILE-003. Contributions to a
 *   department that is never declared are C4V-FILE-003 each and add nothing.
 * - **Property scales** (`propertyScale`, spec §5): the first declaration of a property (by file,
 *   then position) counts; every further one is reported at its property key (C4V-VAL-004, with
 *   `file` = the kept declaration's file) and dropped.
 * - **Deterministic:** the result depends only on the content of the partials, not on their
 *   order. Elements are indexed in key order.
 */

import { compareDiagnostics, type Diagnostic } from "./diagnostic";
import { compareElementKeys, compareStrings, type ElementKey, type OrgKey } from "./keys";
import type { CompanyModel, ModelElement, PartialModel, PropertyScale } from "./model";
import { compareRanges, compareSourceLocations, type Provenance, selectionOf } from "./source";
import type { Department, DepartmentContribution } from "./types/org";

export interface MergeResult {
  readonly model: CompanyModel;
  /** C4V-ID-001, C4V-FILE-003, C4V-FILE-004 and C4V-VAL-004, sorted with `compareDiagnostics`. */
  readonly diagnostics: readonly Diagnostic[];
}

/** Merges the partial models of all files of a workspace (any order) into one company model. */
export function merge(partials: readonly PartialModel[]): MergeResult {
  const diagnostics: Diagnostic[] = [];

  const kept = new Map<ElementKey, ModelElement>();
  const declarations = partials.flatMap((partial) => partial.elements).sort(compareDeclarations);
  for (const element of declarations) {
    const first = kept.get(element.key);
    if (first === undefined) kept.set(element.key, element);
    else diagnostics.push(duplicate(element, first));
  }

  for (const [key, contributions] of contributionsByDepartment(partials)) {
    const declaration = kept.get(key);
    if (declaration?.kind !== "department") {
      diagnostics.push(...contributions.map(neverDeclared));
      continue;
    }
    diagnostics.push(...contributions.flatMap(reservedAttributes));
    kept.set(key, withContributions(declaration, contributions));
  }

  const scales = propertyScales(partials, diagnostics);
  return {
    model: {
      elements: index(kept.values()),
      ...(scales === undefined ? {} : { propertyScales: scales }),
    },
    diagnostics: diagnostics.sort(compareDiagnostics),
  };
}

// ---------------------------------------------------------------------------------------------
// Property scales

/** The first scale per property, in property order; `undefined` when none is declared. */
function propertyScales(
  partials: readonly PartialModel[],
  diagnostics: Diagnostic[],
): CompanyModel["propertyScales"] {
  const declared = partials
    .flatMap((partial) => partial.propertyScales ?? [])
    .sort(
      (a, b) =>
        compareSourceLocations(a.provenance, b.provenance) ||
        compareStrings(a.property, b.property) ||
        compareJson(a, b),
    );
  if (declared.length === 0) return undefined;
  const kept = new Map<string, PropertyScale>();
  for (const scale of declared) {
    const first = kept.get(scale.property);
    if (first === undefined) {
      kept.set(scale.property, scale);
      continue;
    }
    diagnostics.push({
      code: "C4V-VAL-004",
      severity: "warning",
      params: { property: scale.property, file: first.provenance.file },
      source: { file: scale.provenance.file, range: scale.provenance.selectionRange },
    });
  }
  // Own data properties also for free-text keys such as `__proto__` (an assignment would set the
  // prototype instead).
  return Object.fromEntries(
    [...kept.keys()].sort(compareStrings).map((property) => [property, kept.get(property)]),
  ) as Record<string, PropertyScale>;
}

// ---------------------------------------------------------------------------------------------
// Duplicates

function duplicate(element: ModelElement, first: ModelElement): Diagnostic {
  const source = selectionOf(element.provenance);
  if (element.kind === "department" && first.kind === "department") {
    return {
      code: "C4V-FILE-003",
      severity: "error",
      params: { department: element.key },
      target: element.key,
      source,
    };
  }
  return {
    code: "C4V-ID-001",
    severity: "error",
    params: { id: element.key, file: first.provenance.file },
    target: element.key,
    source,
  };
}

// ---------------------------------------------------------------------------------------------
// Department contributions

/** Contributions grouped by department, each group in file order. */
function contributionsByDepartment(
  partials: readonly PartialModel[],
): ReadonlyMap<OrgKey, readonly DepartmentContribution[]> {
  const groups = new Map<OrgKey, DepartmentContribution[]>();
  const contributions = partials
    .flatMap((partial) => partial.contributions)
    .sort(
      (a, b) =>
        compareProvenance(a.provenance, b.provenance) ||
        compareElementKeys(a.department, b.department) ||
        compareJson(a, b),
    );
  for (const contribution of contributions) {
    const group = groups.get(contribution.department) ?? [];
    group.push(contribution);
    groups.set(contribution.department, group);
  }
  return groups;
}

function withContributions(
  declaration: Department,
  contributions: readonly DepartmentContribution[],
): Department {
  return {
    ...declaration,
    uses: [...declaration.uses, ...contributions.flatMap((contribution) => contribution.uses)],
  };
}

function neverDeclared(contribution: DepartmentContribution): Diagnostic {
  return {
    code: "C4V-FILE-003",
    severity: "error",
    params: { department: contribution.department },
    target: contribution.department,
    source: selectionOf(contribution.provenance),
  };
}

/** What only the declaration may state, by DSL keyword (the display name is in the header). */
const RESERVED_ATTRIBUTES: readonly (readonly [
  keyword: string,
  isSet: (contribution: DepartmentContribution) => boolean,
])[] = [
  ["partOf", (c) => c.partOf !== undefined],
  ["sites", (c) => c.sites.length > 0],
  ["description", (c) => c.description !== undefined],
  ["tags", (c) => c.tags.length > 0],
  ["url", (c) => c.url !== undefined],
  ["properties", (c) => Object.keys(c.properties).length > 0],
];

function reservedAttributes(contribution: DepartmentContribution): Diagnostic[] {
  return RESERVED_ATTRIBUTES.filter(([, isSet]) => isSet(contribution)).map(([keyword]) => ({
    code: "C4V-FILE-004",
    severity: "error",
    params: { department: contribution.department, keyword },
    target: contribution.department,
    source: selectionOf(contribution.provenance),
  }));
}

// ---------------------------------------------------------------------------------------------
// Order

/** Source order across files: file, position, then content as a tie-breaker. */
function compareDeclarations(a: ModelElement, b: ModelElement): number {
  return (
    compareProvenance(a.provenance, b.provenance) ||
    compareElementKeys(a.key, b.key) ||
    compareStrings(a.kind, b.kind) ||
    compareJson(a, b)
  );
}

function compareProvenance(a: Provenance, b: Provenance): number {
  return compareSourceLocations(a, b) || compareRanges(a.selectionRange, b.selectionRange);
}

/**
 * Last resort for declarations at the very same place (never produced by a parser): keeps the
 * order total, so the result never depends on the order of the partials.
 */
function compareJson(a: object, b: object): number {
  return compareStrings(JSON.stringify(a), JSON.stringify(b));
}

/** The elements indexed by key, inserted in key order (deterministic JSON). */
function index(elements: Iterable<ModelElement>): CompanyModel["elements"] {
  const sorted = [...elements].sort((a, b) => compareElementKeys(a.key, b.key));
  const result: Record<string, ModelElement> = {};
  for (const element of sorted) result[element.key] = element;
  return result as CompanyModel["elements"];
}
