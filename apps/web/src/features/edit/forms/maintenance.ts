/**
 * "Pflege ändern" on „Unsere Daten“, pure: which Stammdaten groups a department's
 * check list shows and offers, and the `setMaintainedBy` operations its boxes mean (ADR-0026).
 */
import {
  type CompanyModel,
  compareElementKeys,
  type DataKey,
  type EditOperation,
  type MasterData,
  type OrgKey,
} from "@c4visual/model";
import { type MasterDataGroup, masterDataGroups } from "../../my-area/my-area-data";

/**
 * The groups whose maintenance the department records: those declared in the catalog, and the
 * groups of the department's own `local masterData` (spec §12). Another department's local groups
 * stay out: their file is that department's (ADR-0026 grants no exception there). By key.
 */
export function maintainableGroups(model: CompanyModel, department: OrgKey): MasterDataGroup[] {
  return masterDataGroups(model)
    .filter(({ group }) => {
      const owner = group.provenance.department;
      return owner === undefined || owner === department;
    })
    .sort((a, b) => compareElementKeys(a.group.key, b.group.key));
}

/** The check list's first rows: the groups whose `maintainedBy` names the department, by key. */
export function maintainedKeys(groups: readonly MasterDataGroup[], department: OrgKey): DataKey[] {
  return groups
    .filter(({ group }) => group.maintainedBy.includes(department))
    .map(({ group }) => group.key);
}

/**
 * The form's operations: one `setMaintainedBy` per listed group whose box differs from the
 * group's `maintainedBy` today, in the list's order; none for an untouched list.
 */
export function maintenanceOperations(
  groups: readonly MasterDataGroup[],
  department: OrgKey,
  listed: readonly DataKey[],
  checked: ReadonlySet<DataKey>,
): EditOperation[] {
  const byKey = new Map(groups.map((entry) => [entry.group.key as string, entry]));
  return listed.flatMap((key) => {
    const entry = byKey.get(key);
    if (entry === undefined) return [];
    const maintains = checked.has(key);
    if (entry.group.maintainedBy.includes(department) === maintains) return [];
    return [{ op: "setMaintainedBy", group: key, department, maintains }];
  });
}

/**
 * Whether unchecking leaves the group without a department ("danach: keine Abteilung"): the box
 * is off, the department maintains the group today and no other department does.
 */
export function leavesNoDepartment(
  entry: MasterDataGroup,
  department: OrgKey,
  checked: boolean,
): boolean {
  const { maintainedBy } = entry.group;
  return (
    !checked &&
    maintainedBy.includes(department) &&
    maintainedBy.every((other) => other === department)
  );
}

/**
 * One heading of "Gruppe hinzufügen": the groups of one object, or with `object` undefined the
 * other objects' groups ("Weitere").
 */
export interface AddableSection {
  readonly object?: MasterData;
  readonly groups: readonly MasterDataGroup[];
}

/**
 * The groups "Gruppe hinzufügen" offers: every maintainable group not listed yet. The objects the
 * list already has a group of come first, each under its own heading; the other objects' groups
 * follow under one ("Weitere"). Objects by name, groups by name within their object.
 */
export function addableSections(
  groups: readonly MasterDataGroup[],
  listed: readonly DataKey[],
  locale: string,
): AddableSection[] {
  const shown = new Set<string>(listed);
  const listedObjects = new Set<string>(
    groups.filter(({ group }) => shown.has(group.key)).map(({ object }) => object.key),
  );
  const byName = (a: MasterDataGroup, b: MasterDataGroup) =>
    a.object.name.localeCompare(b.object.name, locale) ||
    compareElementKeys(a.object.key, b.object.key) ||
    a.group.name.localeCompare(b.group.name, locale) ||
    compareElementKeys(a.group.key, b.group.key);
  const offered = groups.filter(({ group }) => !shown.has(group.key)).sort(byName);
  const sections: AddableSection[] = [];
  const own = new Map<string, MasterDataGroup[]>();
  const more: MasterDataGroup[] = [];
  for (const entry of offered) {
    if (!listedObjects.has(entry.object.key)) {
      more.push(entry);
      continue;
    }
    const list = own.get(entry.object.key);
    if (list !== undefined) {
      list.push(entry);
      continue;
    }
    const created = [entry];
    own.set(entry.object.key, created);
    sections.push({ object: entry.object, groups: created });
  }
  return more.length === 0 ? sections : [...sections, { groups: more }];
}
