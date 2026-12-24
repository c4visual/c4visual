/**
 * What the step-linking pickers offer (web-step-linking-panel, web-step-linking-lanes-expert):
 * only the kinds a position accepts (spec §16), so `linkStep` and `setLanePerformer` never refuse
 * a pick with `wrong_kind`. A step's `system` takes a system or a module; `reads` and `writes`
 * take Stammdaten, their attribute groups and Bewegungsdaten; `via` takes interfaces; a step's
 * `role` and a lane take a role, an actor or a department; its `calls` takes a process of any
 * department (ADR-0048). Local elements are offered too: a
 * reference to another department's local element is written with its full path
 * (`referenceText` of `@c4visual/dsl`).
 */
import {
  type CompanyModel,
  type DataKey,
  elementsOfKind,
  type InterfaceKey,
  isArchivedProcess,
  type LandscapeKey,
  type PerformerKey,
  type Process,
  type ProcessKey,
  type ProcessStep,
} from "@c4visual/model";
import { dslPath, qualifiedName } from "../views/names";

/** One choice of a picker. */
export interface LinkOption<K extends string> {
  readonly key: K;
  /** As the audience reads it: "ERP · Vertrieb", "Material · Disposition". */
  readonly label: string;
  /** The DSL path (`erp.vertrieb`), shown beside the label in Expert mode. */
  readonly path: string;
  /** A department's `local` element (shadow IT, ADR-0003): the System field's "lokal" chip. */
  readonly local?: true;
}

/** The kinds of `reads` and `writes` items, in the order the data picker groups them. */
export type DataOptionGroup = "masterData" | "transactionData";

export interface DataOption extends LinkOption<DataKey> {
  /** Stammdaten and their attribute groups, or Bewegungsdaten. */
  readonly group: DataOptionGroup;
}

/** The kinds of performers, in the order the role pickers group them. */
export type PerformerOptionGroup = "role" | "actor" | "department";

export interface PerformerOption extends LinkOption<PerformerKey> {
  readonly group: PerformerOptionGroup;
}

/** A process a step can name as the one that describes it (`calls`, ADR-0048). */
export interface ProcessOption extends LinkOption<ProcessKey> {
  readonly department: Process["department"];
  /** The heading it stands under in the menu. */
  readonly departmentName: string;
  /** Never offered; a step that names it already still shows its name. */
  readonly archived?: true;
}

export interface LinkOptions {
  /** Systems and modules (spec §16: step `system`), sorted by label. */
  readonly systems: readonly LinkOption<LandscapeKey>[];
  /** Stammdaten with their groups, then Bewegungsdaten (spec §16: `reads`, `writes`), each sorted by label. */
  readonly data: readonly DataOption[];
  /** Interfaces (spec §16: `via`), sorted by label. */
  readonly interfaces: readonly LinkOption<InterfaceKey>[];
  /**
   * Roles, then actors, then departments (spec §16: step `role`, lane `role` / `actor` /
   * `department`), each sorted by label. A role whose name another role has too carries its
   * department: "Leitung · Vertrieb".
   */
  readonly performers: readonly PerformerOption[];
  /**
   * Every process (step `calls`), sorted by department, then name; the archived ones are marked,
   * and the menu leaves them out.
   */
  readonly processes: readonly ProcessOption[];
}

/** Kinds a step's `system` accepts (spec §16). */
export const STEP_SYSTEM_KINDS = ["system", "module"] as const;
/** Kinds `reads` and `writes` accept (spec §16). */
export const STEP_DATA_KINDS = ["masterData", "attributeGroup", "transactionData"] as const;
/** Kinds `via` accepts (spec §16). */
export const STEP_VIA_KINDS = ["interface"] as const;
/** Kinds a step's `role` and a lane accept (spec §16; a lane writes `role`, `actor` or `department`). */
export const PERFORMER_KINDS = ["role", "actor", "department"] as const;

/** The kind a step's `calls` accepts (spec §13). */
export const STEP_CALLS_KINDS = ["process"] as const;

/** The pickers' choices for `model`, labelled in `locale`'s collation. */
export function linkOptions(model: CompanyModel, locale: string): LinkOptions {
  const collator = new Intl.Collator(locale);
  const byLabel = (a: { readonly label: string }, b: { readonly label: string }) =>
    collator.compare(a.label, b.label);
  const option = <K extends string>(key: K) => ({
    key,
    label: qualifiedName(model, key),
    path: dslPath(key),
  });
  const systems = elementsOfKind(model, ...STEP_SYSTEM_KINDS)
    .map((element) => ({
      ...option(element.key),
      ...(element.provenance.local ? { local: true as const } : {}),
    }))
    .sort(byLabel);
  const data = elementsOfKind(model, ...STEP_DATA_KINDS)
    .map(
      (element): DataOption => ({
        ...option(element.key),
        group: element.kind === "transactionData" ? "transactionData" : "masterData",
      }),
    )
    .sort((a, b) => (a.group === b.group ? byLabel(a, b) : a.group === "masterData" ? -1 : 1));
  const interfaces = elementsOfKind(model, ...STEP_VIA_KINDS)
    .map((element) => option(element.key))
    .sort(byLabel);
  return {
    systems,
    data,
    interfaces,
    performers: performerOptions(model, byLabel),
    processes: processOptions(model, collator),
  };
}

function processOptions(model: CompanyModel, collator: Intl.Collator): ProcessOption[] {
  return elementsOfKind(model, ...STEP_CALLS_KINDS)
    .map(
      (process): ProcessOption => ({
        key: process.key,
        label: process.name,
        path: dslPath(process.key),
        department: process.department,
        departmentName: qualifiedName(model, process.department),
        ...(isArchivedProcess(model, process) ? { archived: true as const } : {}),
      }),
    )
    .sort(
      (a, b) =>
        collator.compare(a.departmentName, b.departmentName) ||
        (a.department < b.department ? -1 : a.department > b.department ? 1 : 0) ||
        collator.compare(a.label, b.label),
    );
}

function performerOptions(
  model: CompanyModel,
  byLabel: (a: { readonly label: string }, b: { readonly label: string }) => number,
): PerformerOption[] {
  const roles = elementsOfKind(model, "role");
  const names = new Map<string, number>();
  for (const role of roles) names.set(role.name, (names.get(role.name) ?? 0) + 1);
  const option = (key: PerformerKey, label: string, group: PerformerOptionGroup) => ({
    key,
    label,
    path: dslPath(key),
    group,
  });
  return [
    roles
      .map((role) =>
        option(
          role.key,
          (names.get(role.name) ?? 0) > 1
            ? `${role.name} · ${qualifiedName(model, role.department)}`
            : role.name,
          "role",
        ),
      )
      .sort(byLabel),
    elementsOfKind(model, "actor")
      .map((actor) => option(actor.key, actor.name, "actor"))
      .sort(byLabel),
    elementsOfKind(model, "department")
      .map((department) => option(department.key, department.name, "department"))
      .sort(byLabel),
  ].flat();
}

/**
 * What the form shows of a step: its system, "ohne IT", the data it reads and writes, the
 * interfaces it uses (`via`), its own role (`performer`, without the lane's) and the process
 * that describes it (`calls`).
 */
export interface StepLinkValue {
  readonly system?: LandscapeKey;
  readonly manual: boolean;
  readonly reads: readonly DataKey[];
  readonly writes: readonly DataKey[];
  readonly via: readonly InterfaceKey[];
  readonly performer?: PerformerKey;
  readonly calls?: ProcessKey;
}

/** A task without a step: nothing linked yet. */
export const UNLINKED: StepLinkValue = { manual: false, reads: [], writes: [], via: [] };

/** The step's links as the form shows them; a task without a step shows `UNLINKED`. */
export function stepLinkValue(step: ProcessStep | undefined): StepLinkValue {
  if (step === undefined) return UNLINKED;
  return {
    ...(step.system === undefined ? {} : { system: step.system }),
    manual: step.manual,
    reads: step.reads,
    writes: step.writes,
    via: step.via,
    ...(step.performer === undefined ? {} : { performer: step.performer }),
    ...(step.calls === undefined ? {} : { calls: step.calls }),
  };
}

/** Whether two lists of a step (`reads`, `writes`, `via`) hold the same keys; their order says nothing. */
export function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  const before = new Set(a);
  const after = new Set(b);
  return before.size === after.size && [...after].every((key) => before.has(key));
}

/** Whether two steps link the same: the lists by `sameKeys`; name and provenance do not count. */
export function sameStepLinks(a: StepLinkValue, b: StepLinkValue): boolean {
  return (
    a.system === b.system &&
    a.manual === b.manual &&
    a.performer === b.performer &&
    a.calls === b.calls &&
    sameKeys(a.reads, b.reads) &&
    sameKeys(a.writes, b.writes) &&
    sameKeys(a.via, b.via)
  );
}

/** The step of a process with this BPMN (or DSL) id: the first, as `linkStep` edits it. */
export function stepOf(process: Process | undefined, id: string): ProcessStep | undefined {
  return process?.steps.find((step) => step.id === id);
}
