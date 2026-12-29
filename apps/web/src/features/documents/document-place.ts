/** Who answers for a document about an element, by the model's rule for `describes` (ADR-0049 §4). Pure. */
import {
  type CompanyModel,
  type DocumentTarget,
  describedTarget,
  type ModelElement,
  type OrgKey,
} from "@c4visual/model";

/** What a guide in the catalog may be about: a system, a module or an interface of the catalog, never a `local` one. */
export function catalogTarget(
  model: CompanyModel,
  key: string,
): DocumentTarget["target"] | undefined {
  const target = key as DocumentTarget["target"];
  return describedTarget(model, {}, { target }) === undefined ? undefined : target;
}

/** The department of a process, the catalog for what a guide may be about, `undefined` for everything else. */
export function documentPlaceOf(
  model: CompanyModel,
  element: ModelElement,
): OrgKey | "catalog" | undefined {
  if (element.kind === "process") return element.department;
  return catalogTarget(model, element.key) === undefined ? undefined : "catalog";
}
