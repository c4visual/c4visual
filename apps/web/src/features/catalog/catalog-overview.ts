/**
 * The "Überblick" panel of "Architektur" before an element is chosen: what the catalog
 * holds (the tree's counts per catalog group and department) and what needs attention (open
 * findings by severity, the local elements still to review). Counts of the tree and the compiled
 * diagnostics; nothing here is a rule of its own.
 */
import {
  type CompanyModel,
  compareElementKeys,
  type Department,
  type Diagnostic,
  type ModelElement,
} from "@c4visual/model";
import { countSeverities, type SeverityCounts } from "../diagnostics/render";
import { findElement } from "../views/names";
import type { CatalogGroupId, CatalogTree } from "./catalog-tree";

/** The code of a local element awaiting review (shadow IT, spec §12). */
export const LOCAL_REVIEW_CODE = "C4V-LOC-001";

export interface CatalogOverview {
  /** Every catalog group in tree order, with the count the tree shows. */
  readonly groups: readonly { readonly id: CatalogGroupId; readonly count: number }[];
  /** The departments in tree order: their own elements and how many of them are local. */
  readonly departments: readonly {
    readonly department: Department;
    readonly count: number;
    readonly local: number;
  }[];
  /** All findings of the commit per severity. */
  readonly severities: SeverityCounts;
  /** Local elements with C4V-LOC-001, by department name, then name, then key. */
  readonly review: readonly {
    readonly element: ModelElement;
    readonly department: Department | undefined;
  }[];
}

export function catalogOverview(
  tree: CatalogTree,
  model: CompanyModel,
  diagnostics: readonly Diagnostic[],
  locale: string,
): CatalogOverview {
  const collator = new Intl.Collator(locale);
  const targets = new Set(
    diagnostics
      .filter((diagnostic) => diagnostic.code === LOCAL_REVIEW_CODE)
      .flatMap((diagnostic) => (diagnostic.target === undefined ? [] : [diagnostic.target])),
  );
  const review = [...targets]
    .flatMap((key) => {
      const element = findElement(model, key);
      if (element === undefined) return [];
      const owner = element.provenance.department;
      const department = owner === undefined ? undefined : findElement(model, owner);
      return [
        {
          element,
          department: department?.kind === "department" ? department : undefined,
        },
      ];
    })
    .sort(
      (a, b) =>
        collator.compare(a.department?.name ?? "", b.department?.name ?? "") ||
        collator.compare(a.element.name, b.element.name) ||
        compareElementKeys(a.element.key, b.element.key),
    );
  return {
    groups: tree.groups.map((group) => ({ id: group.id, count: group.elements.length })),
    departments: tree.departments.map((entry) => ({
      department: entry.department,
      count: entry.elements.length,
      local: entry.local,
    })),
    severities: countSeverities(diagnostics),
    review,
  };
}
