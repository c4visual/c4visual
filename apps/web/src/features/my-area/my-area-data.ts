/**
 * Presentation data of "Mein Bereich" (the KeyUser design): one department's roles and the systems
 * they use, its processes, the steps other departments perform in them, the systems it owns, the
 * Stammdaten groups it maintains, the KPIs and reports it owns and the findings it should
 * review. Pure functions of the compiled model.
 */
import {
  type AttributeGroup,
  activeProcesses,
  type CompanyModel,
  compareElementKeys,
  type Diagnostic,
  departmentFindingFilter,
  elementsOfKind,
  type LandscapeKey,
  type MasterData,
  type Measure,
  type ModelElement,
  type OrgKey,
  processJourney,
  type Report,
  type Role,
  type RoleKey,
  sequenceOf,
} from "@c4visual/model";
import { type InstructionGroup, instructionGroups } from "../documents/instructions-data";
import { type ProcessSummary, processSummary } from "../process-journey/journey-data";
import type { Compiled } from "../views/compiled";

/**
 * The department the page shows: the one in the URL, else the user's first department scope,
 * else the first department of the model by key. `undefined` when the model has none.
 */
export function myAreaDepartment(
  model: CompanyModel,
  requested: OrgKey | undefined,
  scope: readonly OrgKey[],
): OrgKey | undefined {
  const departments = elementsOfKind(model, "department").map((department) => department.key);
  const known = new Set<string>(departments);
  if (requested !== undefined && known.has(requested)) return requested;
  return scopeDepartment(model, scope) ?? departments[0];
}

/**
 * The user's own department in a model: the first of the department scope that the model
 * declares, `undefined` when it declares none of them (Mein Bereich, and the diagnostics list's
 * Key-User default).
 */
export function scopeDepartment(model: CompanyModel, scope: readonly OrgKey[]): OrgKey | undefined {
  const known = new Set<string>(elementsOfKind(model, "department").map((element) => element.key));
  return scope.find((key) => known.has(key));
}

/**
 * A role with the systems (or parts, assets) it uses, as written in its `uses`: each target once,
 * in the order of its first statement (two statements naming it with different purposes are one
 * chip on the card).
 */
export interface RoleUsage {
  readonly role: Role;
  readonly uses: readonly LandscapeKey[];
}

/** Steps of the department's processes performed by roles of another department. */
export interface ForeignSteps {
  readonly department: OrgKey;
  readonly roles: readonly RoleKey[];
  readonly steps: number;
}

/** One maintained Stammdaten group: an `AttributeGroup`, or a `MasterData` without groups. */
export interface MaintainedGroup {
  readonly group: AttributeGroup | MasterData;
  /** The object of a group; the object itself for an implicit group. */
  readonly object: MasterData;
  readonly leadingSystems: readonly LandscapeKey[];
  readonly consumers: readonly LandscapeKey[];
  /** Findings about the group, or about its object as a whole. */
  readonly findings: readonly Diagnostic[];
}

/**
 * A Stammdaten group as `maintainedBy` sees it (spec §8): an attribute group with its object, or
 * a master-data object without `group` blocks, which is its own (implicit) group.
 */
export interface MasterDataGroup {
  readonly group: AttributeGroup | MasterData;
  /** The object of a group; the object itself for an implicit group. */
  readonly object: MasterData;
}

/** Every Stammdaten group of the model: the attribute groups, then the objects without groups. */
export function masterDataGroups(model: CompanyModel): MasterDataGroup[] {
  const objects = new Map(elementsOfKind(model, "masterData").map((data) => [data.key, data]));
  const groups = elementsOfKind(model, "attributeGroup");
  const grouped = new Set<string>(groups.map((group) => group.parent));
  return [
    ...groups.flatMap((group) => {
      const object = objects.get(group.parent as MasterData["key"]);
      return object === undefined ? [] : [{ group, object }];
    }),
    ...[...objects.values()]
      .filter((object) => !grouped.has(object.key))
      .map((object) => ({ group: object, object })),
  ];
}

export interface DepartmentArea {
  readonly key: OrgKey;
  readonly name: string;
  readonly partOf?: OrgKey;
  readonly sites: readonly OrgKey[];
  readonly roles: readonly RoleUsage[];
  /** The sum of the roles' `count`; `undefined` when no role states one. */
  readonly people?: number;
  readonly processes: readonly ProcessSummary[];
  readonly foreignSteps: readonly ForeignSteps[];
  /** Systems the department owns (`owner`), local ones included. */
  readonly ownedSystems: readonly LandscapeKey[];
  readonly maintained: readonly MaintainedGroup[];
  /**
   * The KPIs and the reports the department owns, declared in its folder (ADR-0040), by key:
   * „Kennzahlen und Berichte“.
   */
  readonly measures: readonly Measure[];
  readonly reports: readonly Report[];
  /** What to review, in the diagnostics' sorted order. */
  readonly findings: readonly Diagnostic[];
}

/**
 * „Unsere Anleitungen“: the department's own work instructions and test cases by process, those of no process last. Not
 * those of the departments below it: each of them has its own area.
 */
export function departmentDocuments(
  compiled: Pick<Compiled, "model" | "stepSequences">,
  department: OrgKey,
  locale: string,
): InstructionGroup[] {
  return instructionGroups(compiled, { list: "department", department }, locale);
}

function elementOf(model: CompanyModel, key: string): ModelElement | undefined {
  const elements = model.elements as Readonly<Record<string, ModelElement | undefined>>;
  return Object.hasOwn(elements, key) ? elements[key] : undefined;
}

/** The department's roles with what each of them uses, once. */
export const departmentRoles = (model: CompanyModel, department: OrgKey): RoleUsage[] =>
  elementsOfKind(model, "role")
    .filter((role) => role.department === department)
    .map((role) => ({ role, uses: [...new Set(role.uses.map((usage) => usage.target))] }));

/** Everything the page shows about `department`; `undefined` if the model lacks it. */
export function departmentArea(compiled: Compiled, department: OrgKey): DepartmentArea | undefined {
  const { model, diagnostics } = compiled;
  const declaration = elementOf(model, department);
  if (declaration?.kind !== "department") return undefined;

  const roles = departmentRoles(model, department);
  const counts = roles.flatMap(({ role }) => (role.count === undefined ? [] : [role.count]));

  // An archived process (`lifecycle end_of_life`, #272) is not the department's daily work.
  const processes = activeProcesses(model).filter((process) => process.department === department);
  const foreign = new Map<OrgKey, { roles: Set<RoleKey>; steps: number }>();
  for (const process of processes) {
    const journey = processJourney(model, process, sequenceOf(compiled, process.key));
    for (const step of journey.steps) {
      const performer = step.performer === undefined ? undefined : elementOf(model, step.performer);
      const other =
        performer?.kind === "role"
          ? performer.department
          : performer?.kind === "department"
            ? performer.key
            : undefined;
      if (other === undefined || other === department) continue;
      const entry = foreign.get(other) ?? { roles: new Set(), steps: 0 };
      if (performer?.kind === "role") entry.roles.add(performer.key);
      entry.steps += 1;
      foreign.set(other, entry);
    }
  }

  const ownedSystems = elementsOfKind(model, "system")
    .filter((system) => system.owner === department)
    .map((system) => system.key);

  const maintained: MaintainedGroup[] = [];
  for (const { group, object } of masterDataGroups(model)) {
    if (!group.maintainedBy.includes(department)) continue;
    maintained.push({
      group,
      object,
      leadingSystems: group.leadingSystems,
      consumers: group.consumers,
      findings: diagnostics.filter(
        (diagnostic) => diagnostic.target === group.key || diagnostic.target === object.key,
      ),
    });
  }
  maintained.sort((a, b) => compareElementKeys(a.group.key, b.group.key));

  // The one department rule (model), shared with the diagnostics API and `list_diagnostics`.
  const findings = diagnostics.filter(departmentFindingFilter(model, [department]));

  return {
    key: department,
    name: declaration.name,
    ...(declaration.partOf === undefined ? {} : { partOf: declaration.partOf }),
    sites: declaration.sites,
    roles,
    ...(counts.length === 0 ? {} : { people: counts.reduce((sum, count) => sum + count, 0) }),
    processes: processes.map((process) => processSummary(model, diagnostics, compiled, process)),
    foreignSteps: [...foreign]
      .sort(([a], [b]) => compareElementKeys(a, b))
      .map(([key, entry]) => ({
        department: key,
        roles: [...entry.roles].sort(compareElementKeys),
        steps: entry.steps,
      })),
    ownedSystems,
    maintained,
    measures: elementsOfKind(model, "measure")
      .filter((measure) => measure.department === department)
      .sort((a, b) => compareElementKeys(a.key, b.key)),
    reports: elementsOfKind(model, "report")
      .filter((report) => report.department === department)
      .sort((a, b) => compareElementKeys(a.key, b.key)),
    findings,
  };
}

/** What a finding is about, in the words of a department: the area of its code, the technical ones together. */
const FINDING_KINDS = {
  PR: "processes",
  DOC: "documents",
  MD: "masterData",
  IF: "interfaces",
  KPI: "kpis",
  LOC: "local",
  VS: "valueStreams",
  SYS: "systems",
  CAP: "capabilities",
  OT: "shopFloor",
  SRC: "dataSources",
} as const;

export type FindingKind = (typeof FINDING_KINDS)[keyof typeof FINDING_KINDS] | "files";

export interface FindingGroup {
  readonly kind: FindingKind;
  readonly findings: readonly Diagnostic[];
}

/** The findings by kind (#573), each group in their order, the group with the first finding first. */
export function findingGroups(findings: readonly Diagnostic[]): readonly FindingGroup[] {
  const groups = new Map<FindingKind, Diagnostic[]>();
  for (const finding of findings) {
    const area = finding.code.split("-")[1] as keyof typeof FINDING_KINDS;
    const kind = FINDING_KINDS[area] ?? "files";
    groups.set(kind, [...(groups.get(kind) ?? []), finding]);
  }
  return [...groups].map(([kind, of]) => ({ kind, findings: of }));
}
