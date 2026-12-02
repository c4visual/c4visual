/**
 * Derived usage relations ([spec §14](../../../docs/reference/language-specification.md#14-merge-semantics), step 8):
 * who uses which system, computed from `uses` statements (departments, roles, actors) and process
 * steps. Pure functions of the merged model; outputs are sorted by key.
 */

import {
  compareElementKeys,
  compareStrings,
  type LandscapeKey,
  type OrgKey,
  type ProcessKey,
  type RoleKey,
} from "./keys";
import { type CompanyModel, elementsOfKind } from "./model";
import type { Usage } from "./types/common";

/** One element a department uses: its own `uses` and those of its roles together (spec §12). */
export interface DepartmentUsage {
  readonly department: OrgKey;
  /** As written in `uses`: a system, module, container, component or asset. */
  readonly target: LandscapeKey;
  /** The system `target` is or belongs to. Absent for assets and unresolved targets. */
  readonly system?: LandscapeKey;
  /** Who states the usage: the department itself and/or its roles, sorted by key. */
  readonly by: readonly (OrgKey | RoleKey)[];
  /** The statements' purpose texts, without duplicates, in code-unit order. */
  readonly purposes: readonly string[];
}

/**
 * Department usage = the department's own `uses` (declaration and contributions) plus its roles'
 * `uses`, one entry per department and target, sorted by department, then target. Only declared
 * departments appear; group the entries by `system` for system usage per department.
 */
export function departmentUsage(model: CompanyModel): readonly DepartmentUsage[] {
  const statements: { department: OrgKey; by: OrgKey | RoleKey; usage: Usage }[] = [];
  const departments = elementsOfKind(model, "department");
  for (const department of departments) {
    for (const usage of department.uses) {
      statements.push({ department: department.key, by: department.key, usage });
    }
  }
  const declared = new Set(departments.map((department) => department.key));
  for (const role of elementsOfKind(model, "role")) {
    if (!declared.has(role.department)) continue;
    for (const usage of role.uses) {
      statements.push({ department: role.department, by: role.key, usage });
    }
  }

  const entries = new Map<
    string,
    { department: OrgKey; target: LandscapeKey; by: Set<OrgKey | RoleKey>; purposes: Set<string> }
  >();
  for (const { department, by, usage } of statements) {
    const id = `${department} ${usage.target}`;
    const entry = entries.get(id) ?? {
      department,
      target: usage.target,
      by: new Set(),
      purposes: new Set(),
    };
    entry.by.add(by);
    if (usage.purpose !== undefined) entry.purposes.add(usage.purpose);
    entries.set(id, entry);
  }

  return [...entries.values()]
    .sort(
      (a, b) =>
        compareElementKeys(a.department, b.department) || compareElementKeys(a.target, b.target),
    )
    .map(({ department, target, by, purposes }) => {
      const system = systemOf(model, target);
      return {
        department,
        target,
        ...(system === undefined ? {} : { system }),
        by: [...by].sort(compareElementKeys),
        purposes: [...purposes].sort(compareStrings),
      };
    });
}

/** Something that uses a system: a department (own `uses`), role, actor or process. */
export type SystemUser = OrgKey | RoleKey | LandscapeKey | ProcessKey;

/** The direct users of one system. */
export interface SystemUsers {
  readonly system: LandscapeKey;
  /** Sorted by key; empty when nothing uses the system (C4V-SYS-002). */
  readonly users: readonly SystemUser[];
}

/**
 * Every system with its direct users, sorted by system key: departments through their own `uses`,
 * roles and actors through theirs, processes through steps that run on the system. Using a part
 * (`erp.pps`, `erp.app.api`) counts for its system. A department whose roles use a system is not
 * listed itself; `departmentUsage` has that union.
 */
export function systemUsers(model: CompanyModel): readonly SystemUsers[] {
  const systems = elementsOfKind(model, "system");
  const users = new Map(systems.map((system) => [system.key, new Set<SystemUser>()]));
  const add = (user: SystemUser, target: LandscapeKey) => {
    const system = systemOf(model, target);
    if (system !== undefined) users.get(system)?.add(user);
  };
  for (const user of elementsOfKind(model, "department", "role", "actor")) {
    for (const usage of user.uses) add(user.key, usage.target);
  }
  for (const process of elementsOfKind(model, "process")) {
    for (const step of process.steps) {
      if (step.system !== undefined) add(process.key, step.system);
    }
  }
  return systems.map((system) => ({
    system: system.key,
    users: [...(users.get(system.key) ?? [])].sort(compareElementKeys),
  }));
}

/**
 * The system an element is or belongs to: parts walk up `parent` (component → container →
 * system). `undefined` for assets, actors, zones and keys that do not resolve.
 */
function systemOf(model: CompanyModel, key: LandscapeKey): LandscapeKey | undefined {
  let element = model.elements[key];
  // Parts nest at most component → container → system; the bound guards malformed models.
  for (let depth = 0; element !== undefined && depth < 3; depth++) {
    switch (element.kind) {
      case "system":
        return element.key;
      case "module":
      case "container":
      case "component":
        element = model.elements[element.parent];
        break;
      default:
        return undefined;
    }
  }
  return undefined;
}
