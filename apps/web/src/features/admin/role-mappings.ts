/**
 * Presentation rules of "Rollen-Zuordnung" (docs/design/README.md, "Administration ·
 * Rollen-Zuordnung"): the departments a KeyUser mapping can name (`main`'s, or a typed id that
 * `main` does not declare yet), how a failed call reads, and the extra lines of the remove
 * confirmation. Pure functions; no React.
 */
import {
  DepartmentId,
  type RoleMapping,
  RoleMappingGroup,
  type UserRole,
} from "@c4visual/api-contract";
import { c4visualMonarch } from "@c4visual/dsl/monarch";
import { type CompanyModel, elementsOfKind, isPortablePathSegment } from "@c4visual/model";
import { z } from "zod";
import { ApiRequestError } from "../../lib/api";

/** A department of `main` that a KeyUser mapping can name: its id (the folder) and its name. */
export interface DepartmentChoice {
  /** The department id as a grant stores it: `einkauf` of `org:einkauf`. */
  readonly id: string;
  readonly name: string;
}

/**
 * The departments `main` declares, by name (then id) in the locale's order. Departments whose key
 * is no grant id (none should be) are left out.
 */
export function departmentChoices(
  model: CompanyModel | undefined,
  locale: string,
): readonly DepartmentChoice[] {
  if (model === undefined) return [];
  const collator = new Intl.Collator(locale);
  return elementsOfKind(model, "department")
    .map((department) => ({ id: department.key.slice("org:".length), name: department.name }))
    .filter((choice) => DepartmentId.safeParse(choice.id).success)
    .sort((a, b) => collator.compare(a.name, b.name) || (a.id < b.id ? -1 : 1));
}

/**
 * The ids a new department cannot take on `main`, each with the name of what holds it: the
 * top-level elements (systems, actors, zones, assets; not parts or `local` elements, whose keys
 * are dotted). A department with such an id is C4V-ID-003 (`<id>.x` paths would clash), so
 * `ensureDepartment` refuses it and a Key-User mapped to it never gets its department files. An
 * id that is a department of `main` too stays out: that department exists already.
 */
export function takenDepartmentIds(model: CompanyModel | undefined): ReadonlyMap<string, string> {
  const taken = new Map<string, string>();
  if (model === undefined) return taken;
  const departments = new Set(elementsOfKind(model, "department").map((item) => item.key));
  for (const element of elementsOfKind(model, "system", "actor", "zone", "asset")) {
    const id = element.key.slice("element:".length);
    if (id.includes(".") || departments.has(`org:${id}`)) continue;
    taken.set(id, element.name);
  }
  return taken;
}

/**
 * What `main` says about a mapping's department: `known` with its name, `unknown` when `main` is
 * loaded (or missing) and does not declare it ("nicht in main"), `pending` while `main` loads or
 * when it could not be read (the id alone, no chip).
 */
export type DepartmentLookup =
  | { readonly kind: "known"; readonly name: string }
  | { readonly kind: "unknown" }
  | { readonly kind: "pending" };

export function lookUpDepartment(
  choices: readonly DepartmentChoice[] | undefined,
  id: string,
): DepartmentLookup {
  if (choices === undefined) return { kind: "pending" };
  const choice = choices.find((item) => item.id === id);
  return choice === undefined ? { kind: "unknown" } : { kind: "known", name: choice.name };
}

/** Why a create failed: a field the server refused, a duplicate, or anything else. */
export type MappingProblem =
  | { readonly kind: "group" }
  | { readonly kind: "department" }
  | { readonly kind: "conflict" }
  | { readonly kind: "forbidden" }
  | { readonly kind: "unknown" }
  | { readonly kind: "failed" };

const BadRequestDetails = z.object({
  issues: z.array(z.object({ path: z.array(z.union([z.string(), z.number()])) })).optional(),
});

/** The problem of a failed `createRoleMapping` or `deleteRoleMapping` call. */
export function mappingProblem(error: unknown): MappingProblem {
  if (!(error instanceof ApiRequestError)) return { kind: "failed" };
  switch (error.code) {
    case "conflict":
      return { kind: "conflict" };
    case "forbidden":
      return { kind: "forbidden" };
    case "bad_request": {
      const details = BadRequestDetails.safeParse(error.details);
      const fields = new Set(
        (details.success ? (details.data.issues ?? []) : []).map((issue) => String(issue.path[0])),
      );
      if (fields.has("group")) return { kind: "group" };
      if (fields.has("department")) return { kind: "department" };
      return { kind: "failed" };
    }
    case "outcome_unknown":
      return { kind: "unknown" };
    default:
      return { kind: "failed" };
  }
}

/**
 * Why a typed department id ("Andere Abteilung") cannot be sent: `invalid` when it is no
 * `lower_snake_case` DSL identifier of at most 64 characters (spec §2, the `departments/<id>/`
 * folder), `reserved` for a DSL keyword (`department system` would not parse), `taken` for the id
 * of a top-level element of `main` (`takenDepartmentIds`, C4V-ID-003), `device` for a Windows
 * device name (`con`, `prn`, `aux`, `nul`, `com1`-`com9`, `lpt1`-`lpt9`): Windows cannot check
 * out the folder `departments/<id>/`, so `ensureDepartment` refuses the id.
 * `undefined`: fine.
 */
export type TypedDepartmentProblem = "invalid" | "reserved" | "device" | "taken";

const LOWER_SNAKE_CASE = /^[a-z_][a-z0-9_]{0,63}$/;
let keywords: ReadonlySet<string> | undefined;

/** `taken`: `takenDepartmentIds` of `main`; empty while `main` loads or when it has none. */
export function typedDepartmentProblem(
  id: string,
  taken: ReadonlyMap<string, string> = new Map(),
): TypedDepartmentProblem | undefined {
  if (!LOWER_SNAKE_CASE.test(id) || !DepartmentId.safeParse(id).success) return "invalid";
  keywords ??= new Set(c4visualMonarch.keywords);
  if (keywords.has(id)) return "reserved";
  if (!isPortablePathSegment(id)) return "device";
  return taken.has(id) ? "taken" : undefined;
}

/** The form's department fields: a department of `main` (`department`) or a typed id (`other`). */
export interface DepartmentFields {
  readonly department: string;
  readonly other: string;
}

/** The department a KeyUser mapping names: the typed id when there is one, else the chosen one. */
export function mappingDepartment(form: DepartmentFields): string {
  const other = form.other.trim();
  return other !== "" ? other : form.department;
}

/**
 * The department fields' own checks before sending, for a mapping and a direct assignment alike:
 * for a Key-User, `department` when neither a department is chosen nor an id typed, `other` when
 * the typed id cannot be used (`taken`: `takenDepartmentIds` of `main`); nothing for the other
 * roles.
 */
export function departmentProblems(
  form: DepartmentFields & { readonly role: UserRole },
  taken?: ReadonlyMap<string, string>,
): {
  readonly department: boolean;
  readonly other: TypedDepartmentProblem | undefined;
} {
  if (form.role !== "keyuser") return { department: false, other: undefined };
  const other = form.other.trim();
  if (other !== "") return { department: false, other: typedDepartmentProblem(other, taken) };
  return { department: !DepartmentId.safeParse(form.department).success, other: undefined };
}

/**
 * The mapping form's own checks before sending: the group as the contract takes it, and the
 * department fields (`departmentProblems`, with `main`'s `takenDepartmentIds`).
 */
export function formProblems(
  form: DepartmentFields & { readonly group: string; readonly role: UserRole },
  taken?: ReadonlyMap<string, string>,
): {
  readonly group: boolean;
  readonly department: boolean;
  readonly other: TypedDepartmentProblem | undefined;
} {
  return {
    group: !RoleMappingGroup.safeParse(form.group).success,
    ...departmentProblems(form, taken),
  };
}

/**
 * The extra lines of the remove confirmation for an admin mapping: it may be the admin's own
 * (`self`), and then either the local admin stays (`localAdminStays`) or, without one, nobody
 * keeps the administration once the last admin mapping goes (`lastAdmin`). `localAdmin` is
 * `undefined` while the login methods are unknown: no claim either way.
 */
export type RemovalNote = "self" | "localAdminStays" | "lastAdmin";

export function removalNotes(
  mapping: RoleMapping,
  mappings: readonly RoleMapping[],
  localAdmin: boolean | undefined,
): readonly RemovalNote[] {
  if (mapping.role !== "admin") return [];
  if (localAdmin === true) return ["self", "localAdminStays"];
  const admins = mappings.filter((item) => item.role === "admin" && item.id !== mapping.id);
  return localAdmin === false && admins.length === 0 ? ["self", "lastAdmin"] : ["self"];
}
