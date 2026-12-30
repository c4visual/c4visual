/**
 * What depends on a system (ADR-0015, ADR-0004): for any system the reports
 * whose tool it is, the KPIs whose data it creates or leads or whose DWH tables it holds, the
 * process steps on it, the roles performing those steps, the interfaces bringing data into it,
 * the DWH tables on it or loading from its tables, and the local reports (Excel) fed from it by
 * an interface. Derived from the model, never declared. One pure analysis for MCP, the web's
 * „Was hängt an diesem System?“ and the Berichtswesen tile.
 *
 * - `dependentsOf(model, system)`: the dependents of one system in one model.
 * - `compareDependents(main, scenario, system)`: the same list for `main`, each dependent marked
 *   by what a scenario does to it: `stays` (it still depends on the system), `moved` („im
 *   Szenario umgezogen“: it exists, or a DWH table or an interface was replaced, and no longer
 *   depends on it) or `removed` (gone without a replacement).
 * - `contractEndReports(main, scenario?)`: the counts of the Berichtswesen tile, the reports on a
 *   platform with a contract end and how many of them a scenario moves.
 *
 * Systems are compared at system level (`systemOf`: modules, containers and components collapse
 * to their system). Plain JSON, every list sorted (keys with `compareElementKeys`, steps in their
 * process's written order), no clock. The one walk beyond linear is a KPI's formula operands,
 * bounded by `MAX_KPI_OPERANDS`; a replacement lists at most `MAX_REPLACEMENTS` elements.
 */

import { formulaOperands } from "../formula";
import {
  compareElementKeys,
  compareStrings,
  type DataKey,
  type ElementKey,
  type InterfaceKey,
  type LandscapeKey,
  type MeasureKey,
  type ProcessKey,
  type ReportKey,
  type RoleKey,
  type SchemaKey,
} from "../keys";
import { type CompanyModel, elementsOfKind } from "../model";
import { isArchivedProcess, portfolioFields } from "../portfolio";
import type { Interface } from "../types/interface";
import type { Measure } from "../types/measure";
import type { PerformerKey, Process, ProcessStep } from "../types/process";
import type { Report } from "../types/report";
import type { PhysicalTable } from "../types/schema";
import type { TableRole } from "../types/values";
import type { StepSequences } from "./journey";
import { distinctSorted, isLocalElement } from "./lineage";
import { type MeasureOrigin, type SemanticModel, semanticModel } from "./semantic-model";
import type { MeasurePhysicalOrigin, TableLineage } from "./semantic-physical";
import { systemOf } from "./system-of";

// ---------------------------------------------------------------------------------------------
// Types

/** A report whose tool (`system`) is the system. */
export interface ReportDependent {
  readonly report: ReportKey;
  /** Its tool as declared (a system or one of its parts). */
  readonly system: LandscapeKey;
  /** The KPIs it shows, by key. */
  readonly measures: readonly MeasureKey[];
}

/**
 * A KPI whose number depends on the system: the system creates the records of its data (the
 * origin of transaction data, else its header's) or leads its attribute group (master data), or
 * holds a DWH table storing its data or field. A formula depends through its operands.
 */
export interface MeasureDependent {
  readonly measure: MeasureKey;
  /**
   * The data whose records the system creates or whose group it leads: the KPI's own data and its
   * operands', the attribute group for master data, by key.
   */
  readonly data: readonly DataKey[];
  /** The DWH tables of the system that store the data or the field (its operands' too), by key. */
  readonly tables: readonly SchemaKey[];
}

/** A process step on the system (its `system`, collapsed). */
export interface StepDependent {
  readonly process: ProcessKey;
  /** The step id. */
  readonly step: string;
  readonly name?: string;
  /** The step's system or module, as declared. */
  readonly system: LandscapeKey;
}

/** A step of a process, by its id. */
export interface StepRef {
  readonly process: ProcessKey;
  readonly step: string;
}

/** A role performing steps on the system (the step's `role`, else its BPMN lane's performer). */
export interface RoleDependent {
  readonly role: RoleKey;
  /** Its steps on the system, by process, then the written order. */
  readonly steps: readonly StepRef[];
}

/**
 * Where an interface brings data into the system: as its `target`, as the `source` of a
 * bidirectional one (data flows both ways), or as the `middleware` it passes through.
 */
export type InterfaceEnd = "target" | "source" | "middleware";

/** An interface bringing data into the system. */
export interface InterfaceDependent {
  readonly interface: InterfaceKey;
  /** Its source, as declared. */
  readonly source: LandscapeKey;
  /** Its target, as declared. */
  readonly target: LandscapeKey;
  /** How it reaches the system (`target` before `source` before `middleware`). */
  readonly end: InterfaceEnd;
}

/** A DWH table on the system, or loading from one of the system's tables (`loadsFrom`). */
export interface TableDependent {
  readonly table: SchemaKey;
  /** The table's system (`tableSystem`); absent if none resolves. */
  readonly system?: LandscapeKey;
  /** Its derived role (never `source`: a source table is the system's own data). */
  readonly role: TableRole;
  /** The table is on the system. */
  readonly on: boolean;
  /** The system's tables it loads from, read transitively (bounded as `TableLineage.sources`), by key. */
  readonly loadsFrom: readonly SchemaKey[];
}

/**
 * Why a local report's sources are a caveat: a local tool has no schema (`local schema` stays
 * out, ADR-0042 §13), so where in it the KPIs' data sits is not modelled, only the interfaces
 * that feed it.
 */
export type LocalReportCaveat = "sourcesNotModelled";

/** A report on a `local` tool (an Excel file) that an interface feeds from the system. */
export interface LocalReportDependent {
  readonly report: ReportKey;
  /** Its local tool, as declared. */
  readonly system: LandscapeKey;
  /** The interfaces bringing the system's data into the tool, by key. */
  readonly via: readonly InterfaceKey[];
  /** The KPIs it shows, by key. */
  readonly measures: readonly MeasureKey[];
  readonly caveat: LocalReportCaveat;
}

/** What depends on one system. */
export interface SystemDependents {
  /** The system (`systemOf` the key asked for). */
  readonly system: LandscapeKey;
  readonly reports: readonly ReportDependent[];
  readonly measures: readonly MeasureDependent[];
  /** By process, then the written order. */
  readonly steps: readonly StepDependent[];
  readonly roles: readonly RoleDependent[];
  readonly interfaces: readonly InterfaceDependent[];
  readonly tables: readonly TableDependent[];
  readonly localReports: readonly LocalReportDependent[];
  /**
   * The archived processes (`isArchivedProcess`) with a step on the system, by key. Nobody does
   * that work any more, so neither their steps nor the roles of these are dependents (#851).
   */
  readonly archivedProcesses: readonly ProcessKey[];
}

/** The kinds of dependents, in the order of `SystemDependents`. */
export type DependentKind =
  "reports" | "measures" | "steps" | "roles" | "interfaces" | "tables" | "localReports";

/** What a scenario does to a dependent of `main`. */
export type ScenarioMark = "stays" | "moved" | "removed";

/** A dependent's mark in a compared scenario. */
export interface ScenarioMove {
  /**
   * `stays`: it still depends on the system in the scenario. `moved` („im Szenario umgezogen“):
   * it exists in the scenario, or a DWH table or an interface was replaced, and it no longer
   * depends on the system. `removed`: gone without a replacement.
   */
  readonly mark: ScenarioMark;
  /**
   * The systems it depends on in the scenario that it did not depend on in `main`, by key: where
   * it moved to. Empty unless `moved` (also empty when it moved to no system, a step done by
   * hand).
   */
  readonly to: readonly LandscapeKey[];
  /**
   * For a DWH table or an interface gone from the scenario: the scenario's tables (same `dbt`
   * name, or the same role and what it holds) or interfaces (same source system, carrying some of
   * the same data) standing in for it, by key, at most `MAX_REPLACEMENTS`. Empty otherwise.
   */
  readonly replacedBy: readonly ElementKey[];
}

/** A dependent of `main` with its mark in the scenario. */
export type Compared<T> = T & { readonly scenario: ScenarioMove };

/** How many dependents of a kind there are and what the scenario does to them. */
export interface DependentCounts {
  readonly total: number;
  readonly moved: number;
  readonly removed: number;
}

/** `main`'s dependents of a system, each marked by what a scenario does to it. */
export interface DependentsComparison {
  readonly system: LandscapeKey;
  readonly reports: readonly Compared<ReportDependent>[];
  readonly measures: readonly Compared<MeasureDependent>[];
  readonly steps: readonly Compared<StepDependent>[];
  readonly roles: readonly Compared<RoleDependent>[];
  readonly interfaces: readonly Compared<InterfaceDependent>[];
  readonly tables: readonly Compared<TableDependent>[];
  readonly localReports: readonly Compared<LocalReportDependent>[];
  /** `main`'s, as in `SystemDependents`: they do not count. */
  readonly archivedProcesses: readonly ProcessKey[];
  readonly counts: Readonly<Record<DependentKind, DependentCounts>>;
}

/** A platform with a contract end and the reports on it. */
export interface ContractEndPlatform {
  /** A system that sets a valid `contract_end` (well-known property, spec §5). */
  readonly system: LandscapeKey;
  /** Its `contract_end`, an ISO date. */
  readonly contractEnd: string;
  /** The reports whose tool it is, by key. */
  readonly reports: readonly ReportKey[];
  /** Of them, those the scenario runs on another tool, by key (empty without a scenario). */
  readonly moved: readonly ReportKey[];
  /** Of them, those the scenario no longer has, by key (empty without a scenario). */
  readonly removed: readonly ReportKey[];
}

/** The Berichtswesen tile's counts („n Berichte auf Plattform mit Vertragsende“). */
export interface ContractEndReports {
  /** Every report. */
  readonly reports: number;
  /** The reports on a platform with a contract end. */
  readonly onContractEnd: number;
  /** Of them, those the scenario moves to another tool. */
  readonly moved: number;
  /** Of them, those the scenario removes. */
  readonly removed: number;
  /** The platforms with a contract end and at least one report, by key. */
  readonly platforms: readonly ContractEndPlatform[];
}

/** What the analysis reads beyond the model. */
export interface DependentsOptions {
  /**
   * The step sequences of the compile (`CompileResult.stepSequences`): their BPMN lanes give the
   * performer of a step without its own `role`. Without them only a step's `role` counts.
   */
  readonly stepSequences?: StepSequences;
  /** `semanticModel(model)`, when the caller has it already. */
  readonly semantic?: SemanticModel;
}

// ---------------------------------------------------------------------------------------------
// Caps against hostile files

/** The most measures one KPI's walk visits through its formula operands, itself included. */
export const MAX_KPI_OPERANDS = 64;

/** The most replacements one gone DWH table or interface lists, the first by key. */
export const MAX_REPLACEMENTS = 64;

// ---------------------------------------------------------------------------------------------
// The dependents of one system

/** What depends on `system` (a system or one of its parts: its system counts) in `model`. */
export function dependentsOf(
  model: CompanyModel,
  system: LandscapeKey,
  options: DependentsOptions = {},
): SystemDependents {
  return dependentsIn(context(model, options), systemOf(model, system));
}

function dependentsIn(ctx: Context, system: LandscapeKey): SystemDependents {
  const { model } = ctx;
  const reports: ReportDependent[] = [];
  const localReports: LocalReportDependent[] = [];
  for (const report of ctx.reports) {
    if (report.system === undefined) continue;
    if (systemOf(model, report.system) === system) {
      reports.push({
        report: report.key,
        system: report.system,
        measures: distinctSorted(report.measures),
      });
      continue;
    }
    const via = localReportAnchors(ctx, report).get(system);
    if (via !== undefined) {
      localReports.push({
        report: report.key,
        system: report.system,
        via: distinctSorted(via),
        measures: distinctSorted(report.measures),
        caveat: "sourcesNotModelled",
      });
    }
  }

  const measures: MeasureDependent[] = [];
  for (const measure of ctx.measures.values()) {
    const anchor = measureAnchors(ctx, measure.key).get(system);
    if (anchor === undefined) continue;
    measures.push({
      measure: measure.key,
      data: distinctSorted(anchor.data),
      tables: distinctSorted(anchor.tables),
    });
  }

  const steps: StepDependent[] = [];
  for (const { process, step, system: stepSystem } of ctx.steps) {
    if (stepSystem !== system || step.system === undefined) continue;
    steps.push({
      process: process.key,
      step: step.id,
      ...(step.name === undefined ? {} : { name: step.name }),
      system: step.system,
    });
  }

  const roles: RoleDependent[] = [];
  for (const role of [...ctx.stepsByRole.keys()].sort(compareElementKeys)) {
    const on = roleAnchors(ctx, role).get(system);
    if (on !== undefined) roles.push({ role, steps: on });
  }

  const interfaces: InterfaceDependent[] = [];
  for (const element of ctx.interfaces) {
    const end = interfaceAnchors(model, element).get(system);
    if (end === undefined) continue;
    interfaces.push({
      interface: element.key,
      source: element.source,
      target: element.target,
      end,
    });
  }

  const tables: TableDependent[] = [];
  for (const lineage of ctx.semantic.physical.tables) {
    const anchor = tableAnchors(ctx, lineage).get(system);
    if (anchor === undefined) continue;
    tables.push({
      table: lineage.table,
      ...(lineage.system === undefined ? {} : { system: lineage.system }),
      role: lineage.role,
      on: anchor.on,
      loadsFrom: distinctSorted(anchor.loadsFrom),
    });
  }

  const archivedProcesses = ctx.archived
    .filter((process) =>
      process.steps.some(
        (step) => step.system !== undefined && systemOf(model, step.system) === system,
      ),
    )
    .map(({ key }) => key);

  return {
    system,
    reports,
    measures,
    steps,
    roles,
    interfaces,
    tables,
    localReports,
    archivedProcesses,
  };
}

// ---------------------------------------------------------------------------------------------
// The compare of two models (main and a scenario)

/** Per model: what the analysis reads beyond the model. */
export interface CompareOptions {
  readonly main?: DependentsOptions;
  readonly scenario?: DependentsOptions;
}

/**
 * `main`'s dependents of `system`, each marked by what `scenario` does to it (ADR-0004: a
 * scenario is a branch of the same workspace, so keys identify the same element). A dependent
 * `stays` while it still depends on the system in the scenario, is `moved` („im Szenario
 * umgezogen“) when it exists there and no longer does, and `removed` when the scenario no longer
 * has it. A step of a process the scenario archives is `removed`. A DWH table or an interface gone from the scenario counts as moved when the scenario
 * replaces it (`ScenarioMove.replacedBy`), and stays when a replacement is still on the system.
 */
export function compareDependents(
  main: CompanyModel,
  scenario: CompanyModel,
  system: LandscapeKey,
  options: CompareOptions = {},
): DependentsComparison {
  const before = context(main, options.main);
  const after = context(scenario, options.scenario);
  const target = systemOf(main, system);
  const dependents = dependentsIn(before, target);
  const mark = (was: Iterable<LandscapeKey>, now: ReadonlySet<LandscapeKey> | undefined) =>
    scenarioMove(target, new Set(was), now, []);

  /**
   * A report's anchors in either kind, so a report that switches between a local tool and a
   * system keeps the system it depends on: its tool's system and, off a local tool, its feeders.
   */
  const reportMark = (key: ReportKey) => {
    const was = reportIn(before, key);
    const now = reportIn(after, key);
    return mark(
      was === undefined ? [target] : anyReportAnchors(before, was),
      now === undefined ? undefined : anyReportAnchors(after, now),
    );
  };
  const reports = dependents.reports.map((dependent) => ({
    ...dependent,
    scenario: reportMark(dependent.report),
  }));
  const measures = dependents.measures.map((dependent) => ({
    ...dependent,
    scenario: mark(
      measureAnchors(before, dependent.measure).keys(),
      after.measures.has(dependent.measure)
        ? new Set(measureAnchors(after, dependent.measure).keys())
        : undefined,
    ),
  }));
  const steps = dependents.steps.map((dependent) => {
    const step = after.stepByRef.get(stepRefKey(dependent));
    return {
      ...dependent,
      scenario: mark(
        [target],
        step === undefined ? undefined : new Set(step.system === undefined ? [] : [step.system]),
      ),
    };
  });
  const roles = dependents.roles.map((dependent) => ({
    ...dependent,
    scenario: mark(
      roleAnchors(before, dependent.role).keys(),
      after.model.elements[dependent.role]?.kind === "role"
        ? new Set(roleAnchors(after, dependent.role).keys())
        : undefined,
    ),
  }));
  const interfaces = dependents.interfaces.map((dependent) => ({
    ...dependent,
    scenario: interfaceMove(before, after, target, dependent.interface),
  }));
  const tables = dependents.tables.map((dependent) => ({
    ...dependent,
    scenario: tableMove(before, after, target, dependent.table),
  }));
  const localReports = dependents.localReports.map((dependent) => ({
    ...dependent,
    scenario: reportMark(dependent.report),
  }));

  return {
    system: target,
    reports,
    measures,
    steps,
    roles,
    interfaces,
    tables,
    localReports,
    archivedProcesses: dependents.archivedProcesses,
    counts: {
      reports: countsOf(reports),
      measures: countsOf(measures),
      steps: countsOf(steps),
      roles: countsOf(roles),
      interfaces: countsOf(interfaces),
      tables: countsOf(tables),
      localReports: countsOf(localReports),
    },
  };
}

/**
 * The mark of a dependent: `removed` without a counterpart (`now` undefined), `stays` while the
 * counterpart still depends on `system`, else `moved` to the systems it depends on now and did
 * not before.
 */
function scenarioMove(
  system: LandscapeKey,
  before: ReadonlySet<LandscapeKey>,
  now: ReadonlySet<LandscapeKey> | undefined,
  replacedBy: readonly ElementKey[],
): ScenarioMove {
  if (now === undefined) return { mark: "removed", to: [], replacedBy };
  if (now.has(system)) return { mark: "stays", to: [], replacedBy };
  return {
    mark: "moved",
    to: distinctSorted([...now].filter((key) => !before.has(key))),
    replacedBy,
  };
}

function countsOf(list: readonly { readonly scenario: ScenarioMove }[]): DependentCounts {
  return {
    total: list.length,
    moved: list.filter((item) => item.scenario.mark === "moved").length,
    removed: list.filter((item) => item.scenario.mark === "removed").length,
  };
}

function tableMove(
  before: Context,
  after: Context,
  system: LandscapeKey,
  key: SchemaKey,
): ScenarioMove {
  const main = new Set(tableAnchors(before, before.tables.get(key) as TableLineage).keys());
  const same = after.tables.get(key);
  if (same !== undefined) {
    return scenarioMove(system, main, new Set(tableAnchors(after, same).keys()), []);
  }
  const table = before.model.elements[key];
  if (table?.kind !== "table") return scenarioMove(system, main, undefined, []);
  const candidates = new Set<SchemaKey>();
  if (table.dbt !== undefined) {
    for (const found of after.tablesByDbt.get(table.dbt) ?? []) {
      if (!(found in before.model.elements)) candidates.add(found);
    }
  }
  const signature = tableSignature(before, table);
  if (signature !== undefined) {
    for (const found of after.tablesBySignature.get(signature) ?? []) {
      if (!(found in before.model.elements)) candidates.add(found);
    }
  }
  return replaced(system, main, distinctSorted(candidates), (found) =>
    tableAnchors(after, after.tables.get(found) as TableLineage),
  );
}

function interfaceMove(
  before: Context,
  after: Context,
  system: LandscapeKey,
  key: InterfaceKey,
): ScenarioMove {
  const element = before.model.elements[key] as Interface;
  const main = new Set(interfaceAnchors(before.model, element).keys());
  const same = after.model.elements[key];
  if (same?.kind === "interface") {
    return scenarioMove(system, main, new Set(interfaceAnchors(after.model, same).keys()), []);
  }
  const source = systemOf(before.model, element.source);
  const carried = new Set(element.carries);
  const candidates = (after.interfacesBySource.get(source) ?? []).filter(
    (found) =>
      !(found.key in before.model.elements) && found.carries.some((data) => carried.has(data)),
  );
  return replaced(system, main, distinctSorted(candidates.map((found) => found.key)), (found) =>
    interfaceAnchors(after.model, after.model.elements[found] as Interface),
  );
}

/** The mark of a gone table or interface by its replacements (`removed` without one). */
function replaced<K extends ElementKey>(
  system: LandscapeKey,
  before: ReadonlySet<LandscapeKey>,
  candidates: readonly K[],
  anchorsOf: (key: K) => ReadonlyMap<LandscapeKey, unknown>,
): ScenarioMove {
  const replacedBy = candidates.slice(0, MAX_REPLACEMENTS);
  if (replacedBy.length === 0) return scenarioMove(system, before, undefined, []);
  const now = new Set<LandscapeKey>();
  for (const key of replacedBy) for (const anchor of anchorsOf(key).keys()) now.add(anchor);
  return scenarioMove(system, before, now, replacedBy);
}

// ---------------------------------------------------------------------------------------------
// The Berichtswesen tile

/**
 * The reports on a platform with a contract end (a system setting a valid `contract_end`,
 * spec §5; whether it ends soon is C4V-VAL-009's, date-relative) and, with a `scenario`, how many
 * of them it moves to another tool or removes. No clock: the date is the property's.
 */
export function contractEndReports(
  main: CompanyModel,
  scenario?: CompanyModel,
): ContractEndReports {
  const all = elementsOfKind(main, "report");
  const byPlatform = new Map<LandscapeKey, { contractEnd: string; reports: Report[] }>();
  for (const report of all) {
    if (report.system === undefined) continue;
    const platform = systemOf(main, report.system);
    const element = main.elements[platform];
    if (element === undefined) continue;
    const end = portfolioFields(main, element).find((f) => f.key === "contract_end")?.value;
    if (end === undefined) continue;
    const entry = byPlatform.get(platform) ?? { contractEnd: end, reports: [] };
    entry.reports.push(report);
    byPlatform.set(platform, entry);
  }
  const platforms = [...byPlatform.entries()]
    .sort(([a], [b]) => compareElementKeys(a, b))
    .map(([system, { contractEnd, reports }]): ContractEndPlatform => {
      const moved: ReportKey[] = [];
      const removed: ReportKey[] = [];
      if (scenario !== undefined) {
        for (const report of reports) {
          const now = scenario.elements[report.key];
          if (now?.kind !== "report") removed.push(report.key);
          else if (now.system === undefined || systemOf(scenario, now.system) !== system) {
            moved.push(report.key);
          }
        }
      }
      return {
        system,
        contractEnd,
        reports: reports.map((report) => report.key),
        moved,
        removed,
      };
    });
  const sum = (pick: (platform: ContractEndPlatform) => readonly unknown[]) =>
    platforms.reduce((total, platform) => total + pick(platform).length, 0);
  return {
    reports: all.length,
    onContractEnd: sum((platform) => platform.reports),
    moved: sum((platform) => platform.moved),
    removed: sum((platform) => platform.removed),
    platforms,
  };
}

// ---------------------------------------------------------------------------------------------
// What the analysis looks up, once per call and model

interface PlacedStep {
  readonly process: Process;
  readonly step: ProcessStep;
  /** `systemOf` the step's system; absent without one. */
  readonly system?: LandscapeKey;
}

interface MeasureAnchor {
  readonly data: Set<DataKey>;
  readonly tables: Set<SchemaKey>;
}

interface TableAnchor {
  on: boolean;
  readonly loadsFrom: SchemaKey[];
}

interface Context {
  readonly model: CompanyModel;
  readonly semantic: SemanticModel;
  readonly reports: readonly Report[];
  readonly measures: ReadonlyMap<MeasureKey, Measure>;
  readonly interfaces: readonly Interface[];
  /** Every step of a process in use with its system, by process, then the written order. */
  readonly steps: readonly PlacedStep[];
  /** The archived processes, by key; none of their steps is in the lists around this one. */
  readonly archived: readonly Process[];
  /** The first step of each id per process (`stepRefKey`). */
  readonly stepByRef: ReadonlyMap<string, PlacedStep>;
  /** The steps each role performs, by process, then the written order. */
  readonly stepsByRole: ReadonlyMap<RoleKey, readonly PlacedStep[]>;
  /** The lineage of each table the physical layer read. */
  readonly tables: ReadonlyMap<SchemaKey, TableLineage>;
  /** The DWH tables by `dbt` name and by what they store (`tableSignature`). */
  readonly tablesByDbt: ReadonlyMap<string, readonly SchemaKey[]>;
  readonly tablesBySignature: ReadonlyMap<string, readonly SchemaKey[]>;
  /** The interfaces by the system of their source. */
  readonly interfacesBySource: ReadonlyMap<LandscapeKey, readonly Interface[]>;
  /** Per receiving system, the systems feeding it and the interfaces that do. */
  readonly feeders: ReadonlyMap<LandscapeKey, ReadonlyMap<LandscapeKey, InterfaceKey[]>>;
  /** Each measure's origin and physical origin from `semantic`. */
  readonly origins: ReadonlyMap<MeasureKey, MeasureOrigin>;
  readonly physicalOrigins: ReadonlyMap<MeasureKey, MeasurePhysicalOrigin>;
  /** Each measure's own anchors (`ownMeasureAnchors`), filled on demand. */
  readonly ownAnchors: Map<MeasureKey, ReadonlyMap<LandscapeKey, MeasureAnchor>>;
}

function context(model: CompanyModel, options: DependentsOptions = {}): Context {
  const semantic = options.semantic ?? semanticModel(model);
  const steps: PlacedStep[] = [];
  const stepByRef = new Map<string, PlacedStep>();
  const stepsByRole = new Map<RoleKey, PlacedStep[]>();
  const archived: Process[] = [];
  for (const process of elementsOfKind(model, "process")) {
    if (isArchivedProcess(model, process)) {
      archived.push(process);
      continue;
    }
    const lanes = options.stepSequences?.[process.key]?.lanes;
    for (const step of process.steps) {
      const placed: PlacedStep = {
        process,
        step,
        ...(step.system === undefined ? {} : { system: systemOf(model, step.system) }),
      };
      steps.push(placed);
      const ref = stepRefKey({ process: process.key, step: step.id });
      if (!stepByRef.has(ref)) stepByRef.set(ref, placed);
      const performer = step.performer ?? lanePerformer(process, step.id, lanes);
      if (performer !== undefined && model.elements[performer]?.kind === "role") {
        push(stepsByRole, performer as RoleKey, placed);
      }
    }
  }

  const tables = new Map(semantic.physical.tables.map((lineage) => [lineage.table, lineage]));
  const tablesByDbt = new Map<string, SchemaKey[]>();
  const tablesBySignature = new Map<string, SchemaKey[]>();
  for (const lineage of semantic.physical.tables) {
    if (lineage.role === "source") continue;
    const table = model.elements[lineage.table];
    if (table?.kind !== "table") continue;
    if (table.dbt !== undefined) push(tablesByDbt, table.dbt, table.key);
    const signature = tableSignature({ model, tables }, table);
    if (signature !== undefined) push(tablesBySignature, signature, table.key);
  }

  const interfaces = elementsOfKind(model, "interface");
  const interfacesBySource = new Map<LandscapeKey, Interface[]>();
  const feeders = new Map<LandscapeKey, Map<LandscapeKey, InterfaceKey[]>>();
  const feed = (receiver: LandscapeKey, sender: LandscapeKey, key: InterfaceKey) => {
    if (receiver === sender) return;
    let bySender = feeders.get(receiver);
    if (bySender === undefined) {
      bySender = new Map();
      feeders.set(receiver, bySender);
    }
    push(bySender, sender, key);
  };
  for (const element of interfaces) {
    const source = systemOf(model, element.source);
    const target = systemOf(model, element.target);
    push(interfacesBySource, source, element);
    feed(target, source, element.key);
    if (element.bidirectional) feed(source, target, element.key);
  }

  return {
    model,
    semantic,
    reports: elementsOfKind(model, "report"),
    measures: new Map(elementsOfKind(model, "measure").map((m) => [m.key, m])),
    interfaces,
    steps,
    archived,
    stepByRef,
    stepsByRole,
    tables,
    tablesByDbt,
    tablesBySignature,
    interfacesBySource,
    feeders,
    origins: new Map(semantic.measures.map((m) => [m.measure, m.origin])),
    physicalOrigins: new Map(semantic.physical.measures.map((m) => [m.measure, m])),
    ownAnchors: new Map(),
  };
}

function lanePerformer(
  process: Process,
  stepId: string,
  lanes: Readonly<Record<string, string>> | undefined,
): PerformerKey | undefined {
  if (lanes === undefined || !Object.hasOwn(lanes, stepId)) return undefined;
  const lane = lanes[stepId];
  return process.lanes.find((candidate) => candidate.id === lane)?.performer;
}

function stepRefKey(ref: StepRef): string {
  return `${ref.process}\u0000${ref.step}`;
}

function reportIn(ctx: Context, key: ReportKey): Report | undefined {
  const element = ctx.model.elements[key];
  return element?.kind === "report" ? element : undefined;
}

/**
 * What a DWH table stores, to find its replacement in a scenario: its role, what it `holds`, its
 * org dimensions and its kind. `undefined` for a table that names none of them.
 */
function tableSignature(
  ctx: Pick<Context, "model" | "tables">,
  table: PhysicalTable,
): string | undefined {
  if (table.holds.length === 0 && table.holdsOrg.length === 0 && table.tableKind === undefined) {
    return undefined;
  }
  const role = ctx.tables.get(table.key)?.role ?? "source";
  return JSON.stringify([
    role,
    distinctSorted(table.holds),
    [...new Set(table.holdsOrg)].sort(compareStrings),
    table.tableKind ?? "",
  ]);
}

// ---------------------------------------------------------------------------------------------
// Anchors: the systems a dependent depends on, with why

function reportAnchors(ctx: Context, report: Report): ReadonlySet<LandscapeKey> {
  return new Set(report.system === undefined ? [] : [systemOf(ctx.model, report.system)]);
}

/** Every system a report depends on: its tool's system and the systems feeding a local tool. */
function anyReportAnchors(ctx: Context, report: Report): ReadonlySet<LandscapeKey> {
  return new Set([...reportAnchors(ctx, report), ...localReportAnchors(ctx, report).keys()]);
}

/** The systems feeding a report's local tool and the interfaces that do (none off a local tool). */
function localReportAnchors(
  ctx: Context,
  report: Report,
): ReadonlyMap<LandscapeKey, readonly InterfaceKey[]> {
  if (report.system === undefined) return EMPTY;
  const tool = systemOf(ctx.model, report.system);
  if (!isLocalElement(ctx.model, tool)) return EMPTY;
  return ctx.feeders.get(tool) ?? EMPTY;
}

/**
 * A KPI's anchors: its own (`ownMeasureAnchors`) and, through its formula, its operands',
 * transitively, at most `MAX_KPI_OPERANDS` measures (a loop over a queue, each measure once).
 */
function measureAnchors(ctx: Context, key: MeasureKey): ReadonlyMap<LandscapeKey, MeasureAnchor> {
  const result = new Map<LandscapeKey, MeasureAnchor>();
  const seen = new Set<MeasureKey>([key]);
  const queue: MeasureKey[] = [key];
  for (let at = 0; at < queue.length; at++) {
    const current = queue[at] as MeasureKey;
    for (const [system, anchor] of ownMeasureAnchors(ctx, current)) {
      const into = result.get(system) ?? { data: new Set(), tables: new Set() };
      for (const data of anchor.data) into.data.add(data);
      for (const table of anchor.tables) into.tables.add(table);
      result.set(system, into);
    }
    const formula = ctx.measures.get(current)?.formula;
    if (formula === undefined) continue;
    for (const operand of formulaOperands(formula)) {
      if (seen.has(operand) || !ctx.measures.has(operand)) continue;
      if (seen.size >= MAX_KPI_OPERANDS) break;
      seen.add(operand);
      queue.push(operand);
    }
  }
  return result;
}

/**
 * A KPI's own anchors: the system that creates its data's records (`MeasureOrigin.origin`) or
 * leads its group (`MeasureOrigin.leading`), and the systems of the DWH tables storing its data
 * or field (`MeasurePhysicalOrigin.dwhTables`, `dwhColumns`).
 */
function ownMeasureAnchors(
  ctx: Context,
  key: MeasureKey,
): ReadonlyMap<LandscapeKey, MeasureAnchor> {
  const known = ctx.ownAnchors.get(key);
  if (known !== undefined) return known;
  const result = new Map<LandscapeKey, MeasureAnchor>();
  const at = (system: LandscapeKey): MeasureAnchor => {
    const collapsed = systemOf(ctx.model, system);
    const anchor = result.get(collapsed) ?? { data: new Set(), tables: new Set() };
    result.set(collapsed, anchor);
    return anchor;
  };
  const origin = ctx.origins.get(key);
  if (origin?.data !== undefined) {
    if (origin.origin !== undefined) at(origin.origin).data.add(origin.data);
    for (const leading of origin.leading) at(leading).data.add(origin.group ?? origin.data);
  }
  const physical = ctx.physicalOrigins.get(key);
  for (const table of physical?.dwhTables ?? []) {
    if (table.system !== undefined) at(table.system).tables.add(table.table);
  }
  for (const column of physical?.dwhColumns ?? []) {
    if (column.system !== undefined) at(column.system).tables.add(column.table);
  }
  ctx.ownAnchors.set(key, result);
  return result;
}

/** A role's steps per system (`systemOf` the step's system), by process, then written order. */
function roleAnchors(ctx: Context, role: RoleKey): ReadonlyMap<LandscapeKey, StepRef[]> {
  const result = new Map<LandscapeKey, StepRef[]>();
  for (const placed of ctx.stepsByRole.get(role) ?? []) {
    if (placed.system === undefined) continue;
    push(result, placed.system, { process: placed.process.key, step: placed.step.id });
  }
  return result;
}

/** The systems an interface brings data into and how (`target` before `source` before `middleware`). */
function interfaceAnchors(
  model: CompanyModel,
  element: Interface,
): ReadonlyMap<LandscapeKey, InterfaceEnd> {
  const result = new Map<LandscapeKey, InterfaceEnd>();
  result.set(systemOf(model, element.target), "target");
  if (element.bidirectional) {
    const source = systemOf(model, element.source);
    if (!result.has(source)) result.set(source, "source");
  }
  if (element.middleware !== undefined) {
    const middleware = systemOf(model, element.middleware);
    if (!result.has(middleware)) result.set(middleware, "middleware");
  }
  return result;
}

/**
 * A DWH table's anchors: its own system (`on`) and the systems of the tables it loads from,
 * transitively (`loadsFrom`). A source table has none.
 */
function tableAnchors(ctx: Context, lineage: TableLineage): ReadonlyMap<LandscapeKey, TableAnchor> {
  const result = new Map<LandscapeKey, TableAnchor>();
  if (lineage.role === "source") return result;
  const at = (system: LandscapeKey): TableAnchor => {
    const anchor = result.get(system) ?? { on: false, loadsFrom: [] };
    result.set(system, anchor);
    return anchor;
  };
  if (lineage.system !== undefined) at(lineage.system).on = true;
  for (const source of lineage.sources) {
    const system = ctx.tables.get(source)?.system;
    if (system !== undefined) at(system).loadsFrom.push(source);
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// Helpers

const EMPTY: ReadonlyMap<never, never> = new Map<never, never>();

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else list.push(value);
}
