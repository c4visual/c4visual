/**
 * „Kennzahl vorschlagen“ and „Bericht vorschlagen“, pure: the operations their
 * fields mean (`addMeasure`, `addReport` of ADR-0022's update 2026-11-28) and what the
 * report form offers. Both declare in the department's own folder (ADR-0040: KPIs and reports live only
 * in department folders), so a Key-User proposes them without an exception (ADR-0007).
 */
import {
  type AddMeasure,
  type AddReport,
  type CompanyModel,
  compareElementKeys,
  elementsOfKind,
  type LandscapeKey,
  type MeasureDirection,
  type MeasureKey,
  type OrgKey,
  type PerformerKey,
  suggestId,
} from "@c4visual/model";
import type { LinkOption } from "../../process-edit/link-options";
import { dslPath, qualifiedName } from "../../views/names";

/**
 * The lines of a list field („Andere Namen“, „Hinweise“, „Beispielfragen“: one entry per line),
 * trimmed, without blank lines and each once (the schema wants every item once).
 */
export function textLines(text: string): string[] {
  const lines = text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  return [...new Set(lines)];
}

/** The fields of „Kennzahl vorschlagen“, as typed. */
export interface MeasureInput {
  readonly department: OrgKey;
  readonly name: string;
  /** Expert mode only: the typed id; blank lets the planner derive it from the name. */
  readonly id?: string;
  /** „Definition“: the measure's `description`. */
  readonly definition: string;
  readonly unit: string;
  /** „Richtung“; `undefined` for „nicht angegeben“. */
  readonly direction: MeasureDirection | undefined;
  readonly target: string;
  /** „Andere Namen“, one per line. */
  readonly aliases: string;
  /** „Hinweise“, one per line. */
  readonly caveats: string;
  /** „Beispielfragen“, one per line. */
  readonly questions: string;
}

/**
 * The form's operation: one `addMeasure` with the trimmed name (an empty one is the schema's to
 * refuse, so the field gets marked) and every field that holds text, trimmed; the lists one entry
 * per line.
 */
export function measureOperations(input: MeasureInput): AddMeasure[] {
  const id = input.id?.trim() ?? "";
  const definition = input.definition.trim();
  const unit = input.unit.trim();
  const target = input.target.trim();
  const aliases = textLines(input.aliases);
  const caveats = textLines(input.caveats);
  const questions = textLines(input.questions);
  return [
    {
      op: "addMeasure",
      department: input.department,
      name: input.name.trim(),
      ...(id === "" ? {} : { id }),
      ...(definition === "" ? {} : { description: definition }),
      ...(unit === "" ? {} : { unit }),
      ...(input.direction === undefined ? {} : { direction: input.direction }),
      ...(target === "" ? {} : { target }),
      ...(aliases.length === 0 ? {} : { aliases }),
      ...(caveats.length === 0 ? {} : { caveats }),
      ...(questions.length === 0 ? {} : { questions }),
    },
  ];
}

/** The fields of „Bericht vorschlagen“, as chosen. */
export interface ReportInput {
  readonly department: OrgKey;
  readonly name: string;
  /** Expert mode only: the typed id; blank lets the planner derive it from the name. */
  readonly id?: string;
  /** „Werkzeug“; `undefined` for „nicht angegeben“. */
  readonly system: LandscapeKey | undefined;
  readonly measures: readonly MeasureKey[];
  readonly recipients: readonly PerformerKey[];
  /** „Rhythmus“: written `trigger schedule "…"`. */
  readonly schedule: string;
}

/** The form's operation: one `addReport` with the trimmed name and every field that is set. */
export function reportOperations(input: ReportInput): AddReport[] {
  const id = input.id?.trim() ?? "";
  const schedule = input.schedule.trim();
  return [
    {
      op: "addReport",
      department: input.department,
      name: input.name.trim(),
      ...(id === "" ? {} : { id }),
      ...(input.system === undefined ? {} : { system: input.system }),
      ...(input.measures.length === 0 ? {} : { measures: [...input.measures] }),
      ...(input.recipients.length === 0 ? {} : { recipients: [...input.recipients] }),
      ...(schedule === "" ? {} : { schedule }),
    },
  ];
}

/**
 * The choices of „Werkzeug“ (a report's `system`: a system, also a `local` one of the department,
 * C4V-KPI-010): the catalog's systems, then the department's own local tools, each by label.
 * Never another department's local tool, which the planner refuses.
 */
export function reportTools(
  model: CompanyModel,
  department: OrgKey,
  locale: string,
): { readonly catalog: LinkOption<LandscapeKey>[]; readonly local: LinkOption<LandscapeKey>[] } {
  const collator = new Intl.Collator(locale);
  const systems = elementsOfKind(model, "system")
    .map((system) => ({
      system,
      option: {
        key: system.key as LandscapeKey,
        label: qualifiedName(model, system.key),
        path: dslPath(system.key),
      },
    }))
    .sort(
      (a, b) =>
        collator.compare(a.option.label, b.option.label) ||
        compareElementKeys(a.option.key, b.option.key),
    );
  return {
    catalog: systems.filter(({ system }) => !system.provenance.local).map(({ option }) => option),
    local: systems
      .filter(
        ({ system }) => system.provenance.local && system.provenance.department === department,
      )
      .map(({ option }) => ({ ...option, local: true as const })),
  };
}

/** The KPIs a report may show, under the department that owns them. */
export interface MeasureGroup {
  readonly department: OrgKey;
  readonly options: readonly LinkOption<MeasureKey>[];
}

/**
 * The choices of „Kennzahlen“ (a report's `measures`: KPIs of any department): the form's
 * department first, then the others by name, each group's KPIs by name.
 */
export function reportMeasures(
  model: CompanyModel,
  department: OrgKey,
  locale: string,
): MeasureGroup[] {
  const collator = new Intl.Collator(locale);
  const groups = new Map<OrgKey, LinkOption<MeasureKey>[]>();
  for (const measure of elementsOfKind(model, "measure")) {
    const options = groups.get(measure.department) ?? [];
    options.push({ key: measure.key, label: measure.name, path: dslPath(measure.key) });
    groups.set(measure.department, options);
  }
  const name = (key: OrgKey) => qualifiedName(model, key);
  return [...groups]
    .sort(
      ([a], [b]) =>
        Number(b === department) - Number(a === department) ||
        collator.compare(name(a), name(b)) ||
        compareElementKeys(a, b),
    )
    .map(([key, options]) => ({
      department: key,
      options: options.sort(
        (a, b) => collator.compare(a.label, b.label) || compareElementKeys(a.key, b.key),
      ),
    }));
}

/** The id the planner would derive for a new KPI or report named `name` (Expert mode's hint). */
export function suggestedKpiId(
  name: string,
  model: CompanyModel,
  kind: "measure" | "report",
): string {
  const taken = new Set(elementsOfKind(model, kind).map((element) => element.id));
  return suggestId(name, taken, kind);
}
