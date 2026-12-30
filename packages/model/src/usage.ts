/**
 * Derived usage relations ([spec §14](../../../docs/reference/language-specification.md#14-merge-semantics), step 8):
 * who uses which system, computed from `uses` statements (departments, roles, actors) and process
 * steps. Pure functions of the merged model; outputs are sorted by key.
 */

import { systemOf } from "./analysis/system-of";
import {
  compareElementKeys,
  compareStrings,
  type LandscapeKey,
  type OrgKey,
  type ProcessKey,
  type RoleKey,
} from "./keys";
import { type CompanyModel, elementsOfKind } from "./model";
import { isArchivedProcess } from "./portfolio";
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
      const system = owningSystem(model, target);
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
  /** Sorted by key; empty when nothing uses the system (C4V-SYS-002). No archived process. */
  readonly users: readonly SystemUser[];
  /** The archived processes (`isArchivedProcess`) whose steps name it: no use, but worth showing. */
  readonly archived: readonly ProcessKey[];
}

/**
 * Every system with its direct users, sorted by system key: departments through their own `uses`,
 * roles and actors through theirs, processes through steps that run on the system. An archived
 * process does not run any more: it is no user and stands apart. Using a part
 * (`erp.pps`, `erp.app.api`) counts for its system. A department whose roles use a system is not
 * listed itself; `departmentUsage` has that union.
 */
export function systemUsers(model: CompanyModel): readonly SystemUsers[] {
  const systems = elementsOfKind(model, "system");
  const users = new Map(systems.map((system) => [system.key, new Set<SystemUser>()]));
  const archived = new Map(systems.map((system) => [system.key, new Set<ProcessKey>()]));
  const add = (user: SystemUser, target: LandscapeKey) => {
    const system = owningSystem(model, target);
    if (system !== undefined) users.get(system)?.add(user);
  };
  for (const user of elementsOfKind(model, "department", "role", "actor")) {
    for (const usage of user.uses) add(user.key, usage.target);
  }
  for (const process of elementsOfKind(model, "process")) {
    const isArchived = isArchivedProcess(model, process);
    for (const step of process.steps) {
      if (step.system === undefined) continue;
      if (!isArchived) {
        add(process.key, step.system);
        continue;
      }
      const system = owningSystem(model, step.system);
      if (system !== undefined) archived.get(system)?.add(process.key);
    }
  }
  return systems.map((system) => ({
    system: system.key,
    users: [...(users.get(system.key) ?? [])].sort(compareElementKeys),
    archived: [...(archived.get(system.key) ?? [])].sort(compareElementKeys),
  }));
}

/** The systems that a step of a process in use runs on (a part counts for its system). */
export function systemsUsedByProcesses(model: CompanyModel): ReadonlySet<LandscapeKey> {
  return new Set(
    systemUsers(model)
      .filter(({ users }) => users.some((user) => user.startsWith("process:")))
      .map(({ system }) => system),
  );
}

/**
 * The system an element belongs to (the shared `systemOf`: parts collapse to their system), kept
 * only when that is a declared system: `undefined` for assets, actors, zones and keys that do not
 * resolve, which `systemOf` returns as they are.
 */
function owningSystem(model: CompanyModel, key: LandscapeKey): LandscapeKey | undefined {
  const system = systemOf(model, key);
  return model.elements[system]?.kind === "system" ? system : undefined;
}
