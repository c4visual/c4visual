import type { OrgKey } from "../keys";
import type { Provenance } from "../source";
import type { CommonAttributes, ElementBase, Usage } from "./common";

/** `company` (spec §6). Exactly one per workspace (C4V-ORG-002). Key `org:<id>`. */
export type Company = ElementBase<"company", "org">;

/** `legalEntity` (Gesellschaft, Mandant), declared inside the company. Key `org:<id>`. */
export type LegalEntity = ElementBase<"legalEntity", "org">;

/** `site` (Werk, Standort), declared inside the company. Key `org:<id>`. */
export interface Site extends ElementBase<"site", "org"> {
  readonly city?: string;
  readonly legalEntity?: OrgKey;
}

/** What a `department` block can state, in the declaration as well as in a contribution. */
export interface DepartmentFields extends CommonAttributes {
  /** Parent department (C4V-ORG-001 on cycles). */
  readonly partOf?: OrgKey;
  readonly sites: readonly OrgKey[];
  /** The department's own `uses`. Its roles' usage is on the roles; spec §14 derives the union. */
  readonly uses: readonly Usage[];
}

/**
 * `department` (spec §12), declared by the one block of `departments/<id>/` that carries the
 * display name. Key `org:<id>`. Its roles, local elements and processes are elements of their own.
 */
export interface Department extends ElementBase<"department", "org">, DepartmentFields {}

/**
 * A further `department <id> { … }` block without a name, in another file of the same folder
 * (spec §3). Only in partial models; the merge folds contributions into the `Department`.
 */
export interface DepartmentContribution extends DepartmentFields {
  readonly department: OrgKey;
  readonly provenance: Provenance;
}

/** Elements of namespace `org`. */
export type OrgElement = Company | LegalEntity | Site | Department;
