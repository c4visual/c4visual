/**
 * The content of the context pack's chunks as plain, locale-independent data (ADR-0013 update
 * 2026-11-28): keys, declared codes and the texts the files write, never a label of
 * `packages/i18n` and never a record (ADR-0040 §9). The Markdown of a chunk is rendered from it
 * (`markdown.ts`). Built from the derived business model (`semanticModel`, ADR-0040 §7),
 * every list in the model's order (sorted by stable keys), so the same model gives the same data.
 */

import {
  type Additivity,
  type CompanyModel,
  compareElementKeys,
  currencyOf,
  type DataField,
  type DataKey,
  type DimensionRef,
  elementsOfKind,
  type FieldType,
  type FilterOperator,
  fiscalYearStartOf,
  formulaText,
  type MasterData,
  type MeasureAggregation,
  type MeasureDirection,
  type MeasureKey,
  masterDataLineage,
  type OverTimeAggregation,
  type SemanticFact,
  type SemanticMeasure,
  type SemanticModel,
  type SnapshotKind,
  semanticModel,
  type WritingStep,
} from "@c4visual/model";
import { type DocumentsData, documentsContents } from "./documents";
import { type ContextPackNames, namesOf } from "./names";
import { type PhysicalData, physicalContents } from "./physical";

/** The pack's format version: raised only when a reader of the JSON would break. */
export const CONTEXT_PACK_FORMAT = 1;

/** The id of the header chunk; every other chunk's id is its element's key (invariant 3), but for the documents. */
export const CONTEXT_PACK_HEADER_ID = "header";

/** The kinds of chunk, in the pack's order. */
export const CONTEXT_PACK_CHUNK_KINDS = [
  "header",
  "masterData",
  "fact",
  "measure",
  "physical",
  "documents",
] as const;

export type ContextPackChunkKind = (typeof CONTEXT_PACK_CHUNK_KINDS)[number];

export type { ContextPackNames } from "./names";

/** One entry of the header's table of contents. */
export interface ContextPackEntry {
  readonly id: string;
  readonly kind: Exclude<ContextPackChunkKind, "header">;
  /** The element's display name. */
  readonly title: string;
}

/** The header chunk: what the whole pack is about. */
export interface HeaderData {
  readonly format: typeof CONTEXT_PACK_FORMAT;
  /** The company element's key, when the workspace declares one. */
  readonly company?: string;
  /** The company's display name. */
  readonly companyName?: string;
  /** `currency` of `c4visual.json` (ISO 4217), else EUR. */
  readonly currency: string;
  /** The month the fiscal year starts in, 1 (January) to 12. */
  readonly fiscalYearStart: number;
  /** The pack's language: its labels and its Markdown. */
  readonly locale: string;
  /** The commit the model was compiled from, when the caller names one. */
  readonly commit?: string;
  /** Every other chunk, in the pack's order. */
  readonly contents: readonly ContextPackEntry[];
}

/** A field as the pack describes it: what the file declares. */
export interface FieldData {
  readonly field: string;
  /** The attribute group that holds it (master data with groups). */
  readonly group?: string;
  readonly type?: FieldType;
  readonly keyField?: true;
  readonly unit?: string;
  readonly unitField?: string;
  readonly references?: string;
  /** The declared code list, in source order: codes as written, never records. */
  readonly values?: readonly { readonly code: string; readonly label?: string }[];
  readonly description?: string;
  readonly aliases?: readonly string[];
  readonly caveats?: readonly string[];
}

/** An attribute group of master data (an object without groups: its implicit group). */
export interface GroupData {
  /** The group's key, or the object's for an implicit group. */
  readonly group: string;
  readonly implicit?: true;
  readonly description?: string;
  readonly leading: readonly string[];
  readonly maintainedBy: readonly string[];
  readonly consumers: readonly string[];
}

/** A Stammdaten object's chunk. */
export interface MasterDataData {
  readonly object: string;
  readonly description?: string;
  /** The label of its key (`key "Kundennummer"`). */
  readonly businessKey?: string;
  readonly owner?: string;
  readonly aliases?: readonly string[];
  readonly caveats?: readonly string[];
  readonly groups: readonly GroupData[];
  /** Consumers of "at least one group" (declared on an object with groups). */
  readonly consumers?: readonly string[];
  readonly fields?: readonly FieldData[];
  /** The KPIs whose number comes from its records. */
  readonly measures?: readonly string[];
  readonly names: ContextPackNames;
}

/** A process step that writes data, with its display name. */
export interface WritingStepData {
  readonly process: string;
  readonly step: string;
  readonly name?: string;
  readonly system?: string;
  readonly data: string;
}

/** One dimension a fact reaches, with its roles (field paths). */
export interface FactDimensionData {
  readonly dimension: DimensionRef;
  readonly roles: readonly (readonly string[])[];
  readonly conformed?: true;
}

/** A fact's chunk: transaction data with fields. */
export interface FactData {
  readonly fact: string;
  readonly description?: string;
  readonly aliases?: readonly string[];
  readonly caveats?: readonly string[];
  readonly grain?: string;
  readonly keyFields: readonly string[];
  readonly degenerateDimensions?: readonly string[];
  readonly header?: string;
  readonly lines?: readonly string[];
  readonly snapshot?: SnapshotKind;
  readonly origin?: string;
  readonly fields: readonly FieldData[];
  readonly dimensions?: readonly FactDimensionData[];
  readonly timeRoles?: readonly (readonly string[])[];
  readonly relatedFacts?: readonly { readonly fact: string; readonly path: readonly string[] }[];
  readonly writtenBy?: readonly WritingStepData[];
  readonly measures?: readonly string[];
  readonly names: ContextPackNames;
}

/** Where a KPI's number comes from ("Woher kommt die Zahl?"). */
export interface MeasureOriginData {
  readonly field?: string;
  readonly data?: string;
  readonly group?: string;
  readonly leading?: readonly string[];
  readonly origin?: string;
  readonly writtenBy?: readonly WritingStepData[];
}

/** A KPI's chunk: what `explain_measure` answers, the reports included. */
export interface MeasureData {
  readonly measure: string;
  readonly department: string;
  readonly description?: string;
  readonly unit?: string;
  readonly unitPath?: readonly string[];
  readonly direction?: MeasureDirection;
  readonly target?: string;
  readonly additivity?: Additivity;
  readonly aliases?: readonly string[];
  readonly caveats?: readonly string[];
  readonly questions?: readonly string[];
  readonly from?: string;
  readonly aggregation?: MeasureAggregation;
  readonly overTime?: OverTimeAggregation;
  readonly fact?: string;
  readonly time?: readonly string[];
  readonly by?: readonly { readonly path: readonly string[]; readonly dimension?: DimensionRef }[];
  readonly where?: readonly {
    readonly path: readonly string[];
    readonly operator: FilterOperator;
    readonly values: readonly string[];
  }[];
  readonly formula?: string;
  readonly operands?: readonly string[];
  /** A formula's facts: those its operands' numbers come from. */
  readonly facts?: readonly string[];
  readonly origin?: MeasureOriginData;
  readonly reports?: readonly string[];
  readonly names: ContextPackNames;
}

/** A chunk's data, by its kind. */
export type ContextPackData =
  | { readonly kind: "header"; readonly data: HeaderData }
  | { readonly kind: "masterData"; readonly data: MasterDataData }
  | { readonly kind: "fact"; readonly data: FactData }
  | { readonly kind: "measure"; readonly data: MeasureData }
  | { readonly kind: "physical"; readonly data: PhysicalData }
  | { readonly kind: "documents"; readonly data: DocumentsData };

/** A chunk before rendering: id, kind, title and data. */
export type ChunkContent = ContextPackData & { readonly id: string; readonly title: string };

/**
 * The chunks of `model` (a compiled model) in the pack's order: header, Stammdaten objects, facts,
 * KPIs, each kind by key, then the physical chunks by fact and system (`physical.ts`) and the one of the documents (`documents.ts`). The header's title is set by the renderer (it is a label).
 */
export function chunkContents(
  model: CompanyModel,
  locale: string,
  commit: string | undefined,
): ChunkContent[] {
  const semantic = semanticModel(model);
  const lineages = new Map(masterDataLineage(model).map((entry) => [entry.object, entry]));
  const fieldIndex = new Map<DataKey, DataField[]>();
  for (const field of elementsOfKind(model, "field")) {
    if (field.parent === undefined) continue;
    const list = fieldIndex.get(field.parent as DataKey);
    if (list === undefined) fieldIndex.set(field.parent as DataKey, [field]);
    else list.push(field);
  }
  const objects = [...elementsOfKind(model, "masterData")]
    .sort((a, b) => compareElementKeys(a.key, b.key))
    .map((object): ChunkContent => {
      return {
        id: object.key,
        kind: "masterData",
        title: object.name,
        data: masterDataData(model, semantic, object, lineages.get(object.key), fieldIndex),
      };
    });
  const conformed = new Set(
    semantic.dimensions.filter((entry) => entry.conformed).map((entry) => entry.dimension),
  );
  const facts = [...semantic.facts]
    .sort((a, b) => compareElementKeys(a.fact, b.fact))
    .map(
      (fact): ChunkContent => ({
        id: fact.fact,
        kind: "fact",
        title: model.elements[fact.fact]?.name ?? fact.fact,
        data: factData(model, fact, conformed, fieldIndex),
      }),
    );
  const measures = [...semantic.measures]
    .sort((a, b) => compareElementKeys(a.measure, b.measure))
    .map(
      (measure): ChunkContent => ({
        id: measure.measure,
        kind: "measure",
        title: model.elements[measure.measure]?.name ?? measure.measure,
        data: measureData(model, measure),
      }),
    );
  const rest = [
    ...objects,
    ...facts,
    ...measures,
    ...physicalContents(model, semantic),
    ...documentsContents(model),
  ];
  const company = elementsOfKind(model, "company")[0];
  const header: HeaderData = {
    format: CONTEXT_PACK_FORMAT,
    ...(company === undefined ? {} : { company: company.key, companyName: company.name }),
    currency: currencyOf(model),
    fiscalYearStart: fiscalYearStartOf(model),
    locale,
    ...(commit === undefined ? {} : { commit }),
    contents: rest.map((chunk) => ({
      id: chunk.id,
      kind: chunk.kind as ContextPackEntry["kind"],
      title: chunk.title,
    })),
  };
  return [
    { id: CONTEXT_PACK_HEADER_ID, kind: "header", title: company?.name ?? "", data: header },
    ...rest,
  ];
}

// ---------------------------------------------------------------------------------------------
// Stammdaten

function masterDataData(
  model: CompanyModel,
  semantic: SemanticModel,
  object: MasterData,
  lineage: ReturnType<typeof masterDataLineage>[number] | undefined,
  fieldIndex: ReadonlyMap<DataKey, readonly DataField[]>,
): MasterDataData {
  const groups: GroupData[] = (lineage?.groups ?? []).map((group) => {
    const element = model.elements[group.data];
    const description = group.implicit ? undefined : element?.description;
    return {
      group: group.data,
      ...(group.implicit ? { implicit: true as const } : {}),
      ...(description === undefined ? {} : { description }),
      leading: group.leading.map((leading) => leading.element),
      maintainedBy: group.maintainedBy,
      consumers: group.consumers.map((consumer) => consumer.element),
    };
  });
  const consumers = (lineage?.consumers ?? []).map((consumer) => consumer.element);
  const fields = fieldsOf(fieldIndex, object.key);
  const measures = semantic.measures
    .filter((measure) => measure.origin.data === object.key)
    .map((measure) => measure.measure);
  const body = {
    object: object.key,
    ...(object.description === undefined ? {} : { description: object.description }),
    ...(object.businessKey === undefined ? {} : { businessKey: object.businessKey }),
    ...(lineage?.owner === undefined ? {} : { owner: lineage.owner }),
    ...(object.aliases.length === 0 ? {} : { aliases: object.aliases }),
    ...(object.caveats.length === 0 ? {} : { caveats: object.caveats }),
    groups,
    ...(consumers.length === 0 ? {} : { consumers }),
    ...(fields.length === 0 ? {} : { fields }),
    ...(measures.length === 0 ? {} : { measures }),
  };
  return { ...body, names: namesOf(model, body) };
}

/** The fields of `object`, by key. */
function fieldsOf(
  fieldIndex: ReadonlyMap<DataKey, readonly DataField[]>,
  object: DataKey,
): FieldData[] {
  return [...(fieldIndex.get(object) ?? [])]
    .sort((a, b) => compareElementKeys(a.key, b.key))
    .map(fieldData);
}

function fieldData(field: DataField): FieldData {
  return {
    field: field.key,
    ...(field.group === undefined ? {} : { group: field.group }),
    ...(field.type === undefined ? {} : { type: field.type }),
    ...(field.keyField ? { keyField: true as const } : {}),
    ...(field.unit === undefined ? {} : { unit: field.unit }),
    ...(field.unitField === undefined ? {} : { unitField: field.unitField }),
    ...(field.references === undefined ? {} : { references: field.references }),
    ...(field.values.length === 0
      ? {}
      : {
          values: field.values.map((value) => ({
            code: value.code,
            ...(value.label === undefined ? {} : { label: value.label }),
          })),
        }),
    ...(field.description === undefined ? {} : { description: field.description }),
    ...(field.aliases.length === 0 ? {} : { aliases: field.aliases }),
    ...(field.caveats.length === 0 ? {} : { caveats: field.caveats }),
  };
}

// ---------------------------------------------------------------------------------------------
// Facts

function factData(
  model: CompanyModel,
  fact: SemanticFact,
  conformed: ReadonlySet<DimensionRef>,
  fieldIndex: ReadonlyMap<DataKey, readonly DataField[]>,
): FactData {
  const element = model.elements[fact.fact];
  const declared = element?.kind === "transactionData" ? element : undefined;
  const dimensions: { dimension: DimensionRef; roles: (readonly string[])[]; conformed?: true }[] =
    [];
  // `roles` are sorted by dimension, then path: consecutive roles share their dimension.
  for (const role of fact.roles) {
    const last = dimensions.at(-1);
    if (last?.dimension === role.dimension) last.roles.push(role.path);
    else {
      dimensions.push({
        dimension: role.dimension,
        roles: [role.path],
        ...(conformed.has(role.dimension) ? { conformed: true as const } : {}),
      });
    }
  }
  const body = {
    fact: fact.fact,
    ...(declared?.description === undefined ? {} : { description: declared.description }),
    ...(declared === undefined || declared.aliases.length === 0
      ? {}
      : { aliases: declared.aliases }),
    ...(declared === undefined || declared.caveats.length === 0
      ? {}
      : { caveats: declared.caveats }),
    ...(fact.grain === undefined ? {} : { grain: fact.grain }),
    keyFields: fact.keyFields,
    ...(fact.degenerateDimensions.length === 0
      ? {}
      : { degenerateDimensions: fact.degenerateDimensions }),
    ...(fact.header === undefined ? {} : { header: fact.header }),
    ...(fact.lines.length === 0 ? {} : { lines: fact.lines }),
    ...(fact.snapshot === undefined ? {} : { snapshot: fact.snapshot }),
    ...(fact.origin === undefined ? {} : { origin: fact.origin }),
    fields: fieldsOf(fieldIndex, fact.fact),
    ...(dimensions.length === 0 ? {} : { dimensions }),
    ...(fact.timeRoles.length === 0 ? {} : { timeRoles: fact.timeRoles }),
    ...(fact.relatedFacts.length === 0
      ? {}
      : {
          relatedFacts: fact.relatedFacts.map((related) => ({
            fact: related.fact,
            path: related.path,
          })),
        }),
    ...(fact.writtenBy.length === 0
      ? {}
      : { writtenBy: fact.writtenBy.map((step) => writingStepData(model, step)) }),
    ...(fact.measures.length === 0 ? {} : { measures: fact.measures }),
  };
  return { ...body, names: namesOf(model, body) };
}

/** A writing step with its display name (the BPMN task name the engine fills in). */
function writingStepData(model: CompanyModel, step: WritingStep): WritingStepData {
  const process = model.elements[step.process];
  const name =
    process?.kind === "process"
      ? process.steps.find((candidate) => candidate.id === step.step)?.name
      : undefined;
  return {
    process: step.process,
    step: step.step,
    ...(name === undefined ? {} : { name }),
    ...(step.system === undefined ? {} : { system: step.system }),
    data: step.data,
  };
}

// ---------------------------------------------------------------------------------------------
// KPIs

function measureData(model: CompanyModel, semantic: SemanticMeasure): MeasureData {
  const element = model.elements[semantic.measure as MeasureKey];
  // Every semantic measure is a compiled measure; the guard only narrows the type.
  if (element?.kind !== "measure") throw new Error(`no measure ${semantic.measure}`);
  const measure = element;
  const origin = semantic.origin;
  const originBody = {
    ...(origin.field === undefined ? {} : { field: origin.field }),
    ...(origin.data === undefined ? {} : { data: origin.data }),
    ...(origin.group === undefined ? {} : { group: origin.group }),
    ...(origin.leading.length === 0 ? {} : { leading: origin.leading }),
    ...(origin.origin === undefined ? {} : { origin: origin.origin }),
    ...(origin.writtenBy.length === 0
      ? {}
      : { writtenBy: origin.writtenBy.map((step) => writingStepData(model, step)) }),
  };
  const body = {
    measure: measure.key,
    department: measure.department,
    ...(measure.description === undefined ? {} : { description: measure.description }),
    ...(measure.unit === undefined ? {} : { unit: measure.unit }),
    ...(measure.unitPath === undefined ? {} : { unitPath: measure.unitPath }),
    ...(measure.direction === undefined ? {} : { direction: measure.direction }),
    ...(measure.targetValue === undefined ? {} : { target: measure.targetValue }),
    ...(semantic.additivity === undefined ? {} : { additivity: semantic.additivity }),
    ...(measure.aliases.length === 0 ? {} : { aliases: measure.aliases }),
    ...(measure.caveats.length === 0 ? {} : { caveats: measure.caveats }),
    ...(measure.questions.length === 0 ? {} : { questions: measure.questions }),
    ...(measure.from === undefined ? {} : { from: measure.from }),
    ...(measure.aggregation === undefined ? {} : { aggregation: measure.aggregation }),
    ...(measure.overTime === undefined ? {} : { overTime: measure.overTime }),
    ...(semantic.fact === undefined ? {} : { fact: semantic.fact }),
    ...(measure.time === undefined ? {} : { time: measure.time }),
    ...(semantic.breakdowns.length === 0
      ? {}
      : {
          by: semantic.breakdowns.map((breakdown) => ({
            path: breakdown.path,
            ...(breakdown.dimension === undefined ? {} : { dimension: breakdown.dimension }),
          })),
        }),
    ...(measure.where.length === 0
      ? {}
      : {
          where: measure.where.map((filter) => ({
            path: filter.path,
            operator: filter.operator,
            values: filter.values,
          })),
        }),
    ...(measure.formula === undefined ? {} : { formula: formulaText(measure.formula) }),
    ...(semantic.operands.length === 0 ? {} : { operands: semantic.operands }),
    ...(measure.formula === undefined || semantic.facts.length === 0
      ? {}
      : { facts: semantic.facts }),
    ...(Object.keys(originBody).length === 0 ? {} : { origin: originBody }),
    ...(origin.reports.length === 0 ? {} : { reports: origin.reports }),
  };
  return { ...body, names: namesOf(model, body) };
}
