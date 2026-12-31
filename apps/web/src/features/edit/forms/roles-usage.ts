/**
 * "Wer nutzt was" in edit mode (docs/design/README.md "Editing in Mein Bereich", the
 * `EditSections` design), pure: the department's roles as drafts (Name, Personen, Systeme, removed
 * or not), the systems "System hinzufügen" offers, and the operations the drafts mean (ADR-0022):
 * `updateRole`, `removeUsage`, `addUsage` and `removeDeclaration` for the roles the department
 * has, `addRole` with its `uses` for new ones, all in one batch, so one proposal. Only roles and
 * their head count, no personal names (spec §12).
 */
import {
  type CompanyModel,
  type Diagnostic,
  type EditOperation,
  elementsOfKind,
  type LandscapeKey,
  type OrgKey,
  type RoleKey,
  type SourceLocation,
  type Usage,
} from "@c4visual/model";
import type { ChipsGroup } from "../../process-edit/step-link-form";
import type { Translate } from "../../views/names";
import { dslPath, findElement, qualifiedName } from "../../views/names";

/** One role box of the form: a role of the department, or a new one ("Rolle hinzufügen"). */
export interface RoleDraft {
  /** The box's id: the role's key, or `new:<n>` for a new role. */
  readonly id: string;
  /** The role the box edits; absent for a new role. */
  readonly role?: RoleKey;
  /** The Name field. */
  readonly name: string;
  /** The Personen field as typed (empty: no head count). */
  readonly count: string;
  /** Systeme: the targets of the role's `uses`, each once, in their order. */
  readonly uses: readonly LandscapeKey[];
  /** What the role uses each of them for, where the DSL says so: the form does not show it, but a system taken away takes it along. */
  readonly purposes?: Readonly<Partial<Record<LandscapeKey, string>>>;
  /** "Rolle entfernen" on a role of the department ("wird entfernt", "Rückgängig"). */
  readonly removed: boolean;
  /** The fields somebody typed in, also when they say the same again: that is what the person wants them to say. */
  readonly touched?: readonly ("name" | "count")[];
}

/** A role as Mein Bereich lists it (`RoleUsage` of `my-area-data.ts`). */
export interface RoleSource {
  readonly role: {
    readonly key: RoleKey;
    readonly name: string;
    readonly count?: number | undefined;
    readonly uses?: readonly Usage[];
  };
  readonly uses: readonly LandscapeKey[];
}

/** The drafts of the department's roles as they are: what the form starts from. */
export function roleDrafts(roles: readonly RoleSource[]): RoleDraft[] {
  return roles.map(({ role, uses }) => ({
    id: role.key,
    role: role.key,
    name: role.name,
    count: role.count === undefined ? "" : String(role.count),
    uses: [...new Set(uses)],
    ...purposesOf(role.uses ?? []),
    removed: false,
  }));
}

/** A system can stand in several statements, each with a purpose. */
function purposesOf(uses: readonly Usage[]): Pick<RoleDraft, "purposes"> {
  const all = new Map<LandscapeKey, string>();
  for (const { target, purpose } of uses) {
    const before = all.get(target);
    if (purpose !== undefined)
      all.set(target, before === undefined ? purpose : `${before}; ${purpose}`);
  }
  return all.size === 0 ? {} : { purposes: Object.fromEntries(all) };
}

/** A system that a draft takes from its role, and whose purpose somebody else has written or changed since. */
export interface PurposeSince {
  readonly old: RoleDraft;
  readonly target: LandscapeKey;
  readonly before: string | undefined;
  readonly now: string | undefined;
}

export function purposesSince(
  initial: readonly RoleDraft[],
  drafts: readonly RoleDraft[],
  now: readonly RoleDraft[],
): PurposeSince[] {
  return drafts.flatMap((draft): PurposeSince[] => {
    const [old, there] = [initial, now].map((all) => all.find(({ id }) => id === draft.id));
    if (old === undefined || there === undefined || draft.removed) return [];
    return old.uses
      .filter((target) => !draft.uses.includes(target) && there.uses.includes(target))
      .map((target) => ({
        ...{ old, target },
        ...{ before: old.purposes?.[target], now: there.purposes?.[target] },
      }))
      .filter(({ before, now: by }) => before !== by);
  });
}

/** An empty box for "Rolle hinzufügen". */
export function newRoleDraft(id: string): RoleDraft {
  return { id, name: "", count: "", uses: [], removed: false };
}

/**
 * The Personen field as a head count: `undefined` when empty, else the number typed. A value that
 * is no number becomes `-1`, which the schema refuses for the field (`NaN` would not survive the
 * preview's JSON round trip, where it reads as `null`: "remove the count").
 */
export function parseCount(text: string): number | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return undefined;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : -1;
}

const isMine = (draft: RoleDraft, old: RoleDraft, field: "name" | "count"): boolean =>
  draft.touched?.includes(field) === true ||
  (field === "name"
    ? draft.name.trim() !== old.name
    : parseCount(draft.count) !== parseCount(old.count));

/** A name or a number that somebody else has changed since the form was opened, and the form as well, to something else. */
export interface RoleSince {
  readonly old: RoleDraft;
  readonly now: RoleDraft;
  readonly field: "name" | "count";
}

/** What the drafts replace of `now`. Systems are added and taken away one by one, so none of them is; what goes with a removed role is `elementsSince`. */
export function rolesSince(
  initial: readonly RoleDraft[],
  drafts: readonly RoleDraft[],
  now: readonly RoleDraft[],
): RoleSince[] {
  const present = new Map(now.map((draft) => [draft.id, draft]));
  const before = new Map(initial.map((draft) => [draft.id, draft]));
  const same = (field: "name" | "count", a: RoleDraft, b: RoleDraft) =>
    field === "name"
      ? a.name.trim() === b.name.trim()
      : parseCount(a.count) === parseCount(b.count);
  return drafts.flatMap((draft): RoleSince[] => {
    const [old, there] = [before.get(draft.id), present.get(draft.id)];
    if (old === undefined || there === undefined || draft.removed) return [];
    return (["name", "count"] as const)
      .filter(
        (field) =>
          isMine(draft, old, field) && !same(field, old, there) && !same(field, draft, there),
      )
      .map((field) => ({ old, now: there, field }));
  });
}

/** The form's batch and, per operation, the id of the box it comes from. */
export interface RolesUsageOperations {
  readonly operations: readonly EditOperation[];
  /** `rows[i]`: the `RoleDraft.id` of `operations[i]`. */
  readonly rows: readonly string[];
}

/**
 * The operations of the drafts, box by box in the form's order: for a role of the department
 * `removeDeclaration` when it is removed, else `updateRole` (a changed name, trimmed; a changed
 * head count, `null` when emptied), `removeUsage` for each system taken away and `addUsage` for
 * each one added; for a new box `addRole` with its head count and systems as `uses`. Nothing for
 * a box as it was, or a new box that was removed again. `now`: the roles as they are by now; what somebody else did to
 * them in the same way is not done again, and a role that is gone is held against what the form showed.
 */
export function rolesUsageOperations(
  department: OrgKey,
  initial: readonly RoleDraft[],
  drafts: readonly RoleDraft[],
  now: readonly RoleDraft[] = initial,
): RolesUsageOperations {
  const before = new Map(initial.map((draft) => [draft.id, draft]));
  const present = new Map(now.map((draft) => [draft.id, draft]));
  const operations: EditOperation[] = [];
  const rows: string[] = [];
  const push = (row: string, operation: EditOperation) => {
    operations.push(operation);
    rows.push(row);
  };
  for (const draft of drafts) {
    const name = draft.name.trim();
    const count = parseCount(draft.count);
    const old = before.get(draft.id);
    if (draft.role === undefined || old === undefined) {
      if (draft.removed) continue;
      push(draft.id, {
        op: "addRole",
        department,
        name,
        ...(count === undefined ? {} : { count }),
        ...(draft.uses.length === 0 ? {} : { uses: draft.uses.map((target) => ({ target })) }),
      });
      continue;
    }
    const role = draft.role;
    const there = present.get(draft.id);
    if (draft.removed) {
      if (there !== undefined) push(draft.id, { op: "removeDeclaration", element: role });
      continue;
    }
    const { name: nameNow, count: countNow, uses: usesNow } = there ?? old;
    const update = {
      ...(isMine(draft, old, "name") && name !== nameNow ? { name } : {}),
      ...(isMine(draft, old, "count") && count !== parseCount(countNow)
        ? { count: count ?? null }
        : {}),
    };
    if (Object.keys(update).length > 0) push(draft.id, { op: "updateRole", role, ...update });
    for (const target of old.uses) {
      if (!draft.uses.includes(target) && usesNow.includes(target))
        push(draft.id, { op: "removeUsage", by: role, target });
    }
    for (const target of draft.uses) {
      if (!old.uses.includes(target) && !usesNow.includes(target))
        push(draft.id, { op: "addUsage", by: role, target });
    }
  }
  return { operations, rows };
}

/** The fields of a box: Name, Personen and Systeme. */
export type RoleField = "name" | "count" | "systems";

/**
 * The box field that shows a refusal of `field` of `operation` (the schema's, a 400's or the
 * planner's `failedField`); `undefined` for one the form shows as a note (a removed role).
 */
export function roleFieldOf(
  operation: EditOperation,
  field: string | undefined,
): RoleField | undefined {
  switch (operation.op) {
    case "addRole":
      if (field === "uses") return "systems";
      return field === "name" || field === "count" ? field : undefined;
    case "updateRole":
      return field === "name" || field === "count" ? field : undefined;
    case "addUsage":
    case "removeUsage":
      return field === "target" ? "systems" : undefined;
    default:
      return undefined;
  }
}

/** Kinds a `uses` target takes (spec §16), in the order "System hinzufügen" groups them. */
export const USAGE_KINDS = ["system", "module", "container", "asset"] as const;

/**
 * What "System hinzufügen" offers: the catalog's systems, modules, containers and assets, each
 * kind under its heading, then the department's own local tools ("Eigene Werkzeuge"); never
 * another department's local element. Sorted by name in `locale`.
 */
export function usageOptions(
  model: CompanyModel,
  department: OrgKey,
  locale: string,
  t: Translate,
): ChipsGroup[] {
  const collator = new Intl.Collator(locale);
  const option = (key: LandscapeKey) => ({
    key,
    label: qualifiedName(model, key),
    path: dslPath(key),
  });
  const sorted = (keys: readonly LandscapeKey[]) =>
    keys.map(option).sort((a, b) => collator.compare(a.label, b.label));
  const elements = elementsOfKind(model, ...USAGE_KINDS);
  const groups: ChipsGroup[] = USAGE_KINDS.map((kind) => ({
    heading: t(`elementKind.${kind}`, { ns: "enums" }),
    options: sorted(
      elements
        .filter((element) => element.kind === kind && !element.provenance.local)
        .map((element) => element.key),
    ),
  }));
  groups.push({
    heading: t("edit.forms.roles.localTools"),
    options: sorted(
      elements
        .filter(
          (element) => element.provenance.local && element.provenance.department === department,
        )
        .map((element) => element.key),
    ),
  });
  return groups.filter((group) => group.options.length > 0);
}

/**
 * The removed role a new error is about, so the gate's note says what would break ("Order-to-Cash
 * nutzt die Rolle „Vertriebsinnendienst“ noch.") instead of an unknown reference: a C4V-REF-001
 * on an element (a process's lane or step) whose reference is the role's id or its path.
 */
export function removedRoleOf(
  diagnostic: Diagnostic,
  removed: readonly RoleKey[],
): RoleKey | undefined {
  if (diagnostic.code !== "C4V-REF-001" || diagnostic.target === undefined) return undefined;
  const reference = diagnostic.params.reference;
  if (typeof reference !== "string") return undefined;
  return removed.find((role) => {
    const path = dslPath(role);
    return reference === path || reference === path.slice(path.lastIndexOf(".") + 1);
  });
}

/** The lane a removed role's error is about: the lane's BPMN id and the process's drawing. */
export interface BrokenLane {
  readonly lane: string;
  /** The process's `.bpmn`, for the lane's name; absent without one (the id is the name). */
  readonly bpmnFile?: string;
}

/**
 * The lane each error about a removed role is on, so the gate's note names it ("… noch (Lane
 * „Vertriebsinnendienst“)", the `EditSections` design). The errors of a process and role
 * are its `lane` and `step` statements with that role as performer, one each: on the head in
 * source order, the errors on the plan in source order (removing the role's declaration moves the
 * text after it but never reorders it), so the n-th error is the n-th statement. An error on a
 * step has no lane; when the counts differ none of the process's errors has one.
 */
export function brokenLanes(
  model: CompanyModel,
  errors: readonly Diagnostic[],
  removed: readonly RoleKey[],
): ReadonlyMap<Diagnostic, BrokenLane> {
  const groups = new Map<string, { process: string; role: RoleKey; errors: Diagnostic[] }>();
  for (const error of errors) {
    const role = removedRoleOf(error, removed);
    if (role === undefined || error.target === undefined || error.source === undefined) continue;
    const id = `${error.target} ${role}`;
    const group = groups.get(id) ?? { process: error.target, role, errors: [] };
    group.errors.push(error);
    groups.set(id, group);
  }
  const lanes = new Map<Diagnostic, BrokenLane>();
  for (const group of groups.values()) {
    const process = findElement(model, group.process);
    if (process?.kind !== "process") continue;
    const statements = [
      ...process.lanes
        .filter((lane) => lane.performer === group.role)
        .map((lane) => ({ lane: lane.id, source: lane.provenance })),
      ...process.steps
        .filter((step) => step.performer === group.role)
        .map((step) => ({ lane: undefined, source: step.provenance })),
    ].sort((a, b) => compareLocations(a.source, b.source));
    if (statements.length !== group.errors.length) continue;
    const sorted = [...group.errors].sort((a, b) =>
      a.source === undefined || b.source === undefined ? 0 : compareLocations(a.source, b.source),
    );
    sorted.forEach((error, index) => {
      const lane = statements[index]?.lane;
      if (lane === undefined) return;
      lanes.set(error, {
        lane,
        ...(process.bpmnFile === undefined ? {} : { bpmnFile: process.bpmnFile }),
      });
    });
  }
  return lanes;
}

/** By file, then start position. */
function compareLocations(a: SourceLocation, b: SourceLocation): number {
  if (a.file !== b.file) return a.file < b.file ? -1 : 1;
  return (
    a.range.start.line - b.range.start.line || a.range.start.character - b.range.start.character
  );
}
