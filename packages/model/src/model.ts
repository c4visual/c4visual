import type { InstructionWarningSettings } from "./analysis/work-instructions";
import {
  type CapabilityKey,
  compareElementKeys,
  type DataKey,
  type DocumentKey,
  type ElementKey,
  type FieldKey,
  type InterfaceKey,
  type LandscapeKey,
  type MeasureKey,
  type Namespace,
  type OrgKey,
  type ProcessKey,
  type ReportKey,
  type RoleKey,
  type SchemaKey,
  type StageKey,
  type ValueStreamKey,
} from "./keys";
import type { Provenance } from "./source";
import type { Capability } from "./types/capability";
import type { DataElement, DataField } from "./types/data";
import type { ModelDocument } from "./types/document";
import type { Interface } from "./types/interface";
import type { LandscapeElement } from "./types/landscape";
import type { Measure } from "./types/measure";
import type { DepartmentContribution, OrgElement } from "./types/org";
import type { Process } from "./types/process";
import type { Report } from "./types/report";
import type { Role } from "./types/role";
import type { PhysicalElement } from "./types/schema";
import type { Stage, ValueStream } from "./types/value-stream";

/** Every element that has a key, discriminated by `kind`. */
export type ModelElement =
  | OrgElement
  | LandscapeElement
  | DataElement
  | Interface
  | Capability
  | Process
  | Role
  | Measure
  | Report
  | DataField
  | PhysicalElement
  | ValueStream
  | Stage
  | ModelDocument;

export type ElementKind = ModelElement["kind"];

export type ElementOfKind<K extends ElementKind> = Extract<ModelElement, { readonly kind: K }>;

/** The element types of each namespace. */
export interface NamespaceElements {
  readonly org: OrgElement;
  readonly element: LandscapeElement;
  readonly data: DataElement;
  readonly interface: Interface;
  readonly capability: Capability;
  readonly process: Process;
  readonly role: Role;
  readonly measure: Measure;
  readonly report: Report;
  readonly field: DataField;
  readonly schema: PhysicalElement;
  readonly valueStream: ValueStream;
  readonly stage: Stage;
  readonly document: ModelDocument;
}

export type ElementOfNamespace<N extends Namespace> = NamespaceElements[N];

type NamespaceOfKind<K extends ElementKind> =
  ElementOfKind<K>["key"] extends ElementKey<infer N> ? N : never;

/** The namespace of every element kind: the table of spec §4 as data. */
export const KIND_NAMESPACE = {
  company: "org",
  legalEntity: "org",
  site: "org",
  department: "org",
  actor: "element",
  system: "element",
  module: "element",
  container: "element",
  component: "element",
  zone: "element",
  asset: "element",
  masterData: "data",
  attributeGroup: "data",
  transactionData: "data",
  interface: "interface",
  capability: "capability",
  process: "process",
  role: "role",
  measure: "measure",
  report: "report",
  field: "field",
  schema: "schema",
  table: "schema",
  column: "schema",
  valueStream: "valueStream",
  stage: "stage",
  document: "document",
} as const satisfies { readonly [K in ElementKind]: NamespaceOfKind<K> };

/**
 * Elements by key. Indexing with a key of one namespace yields that namespace's element type
 * (`elements["data:material"]` is a `DataElement | undefined`).
 */
export interface ElementIndex {
  readonly [key: OrgKey]: OrgElement;
  readonly [key: LandscapeKey]: LandscapeElement;
  readonly [key: DataKey]: DataElement;
  readonly [key: InterfaceKey]: Interface;
  readonly [key: CapabilityKey]: Capability;
  readonly [key: ProcessKey]: Process;
  readonly [key: RoleKey]: Role;
  readonly [key: MeasureKey]: Measure;
  readonly [key: ReportKey]: Report;
  readonly [key: FieldKey]: DataField;
  readonly [key: SchemaKey]: PhysicalElement;
  readonly [key: ValueStreamKey]: ValueStream;
  readonly [key: StageKey]: Stage;
  readonly [key: DocumentKey]: ModelDocument;
}

/**
 * The merged company model: plain, JSON-serializable data.
 *
 * References between elements are keys. In a model compiled with reference errors (C4V-REF-*) a
 * key may not resolve, so lookups must handle `undefined`.
 */
export interface CompanyModel {
  /** Every element of every namespace. Inserted in key order, so JSON output is deterministic. */
  readonly elements: ElementIndex;
  /**
   * The declared value scales (`propertyScale`, spec §5) by property key, inserted in key order
   * (code-unit order). Absent when the workspace declares none. Keys are free text, so look them
   * up with `Object.hasOwn` (or `propertyScaleOf`), never with `in`.
   */
  readonly propertyScales?: Readonly<Record<string, PropertyScale>>;
  /**
   * The currency of `cost_per_year` (spec §3, §5): `currency` of `c4visual.json` as its ISO 4217
   * code. Absent when the settings name none (or no valid one); read it with `currencyOf`, which
   * answers EUR then.
   */
  readonly currency?: string;
  /**
   * The month the fiscal year starts in (spec §3, spec 1.1): `fiscalYearStart` of `c4visual.json`,
   * 1 (January) to 12. Absent when the settings name none (or no valid one); read it with
   * `fiscalYearStartOf`, which answers 1 (January) then.
   */
  readonly fiscalYearStart?: number;
  /**
   * Which departments are told about missing work instructions (spec §3, spec 1.7):
   * `workInstructionWarnings` of `c4visual.json`. Absent when the settings name no valid choice; read it
   * with `instructionWarningsOf`, which answers `automatic` then.
   */
  readonly workInstructionWarnings?: InstructionWarningSettings;
}

/**
 * `propertyScale criticality "niedrig", "mittel", "hoch"` (spec §5): the values of a property in
 * order, from lowest to highest. A value outside them is C4V-VAL-003; the capability heatmap
 * grades its tiles by this order.
 */
export interface PropertyScale {
  /** The property key, as in `CommonAttributes.properties`. */
  readonly property: string;
  /** From lowest to highest, as written; a value listed twice ranks at its first position. */
  readonly values: readonly string[];
  /** The whole declaration; `selectionRange` is its property key. */
  readonly provenance: Omit<Provenance, "department" | "local">;
}

/** The declared scale of a property, if the model has one. */
export function propertyScaleOf(
  model: Pick<CompanyModel, "propertyScales">,
  property: string,
): PropertyScale | undefined {
  const scales = model.propertyScales;
  return scales !== undefined && Object.hasOwn(scales, property) ? scales[property] : undefined;
}

/**
 * What one `.c4v` file declares (spec §14, step 3), before the merge. Unlike `CompanyModel` it can
 * hold duplicate keys (C4V-ID-001).
 */
export interface PartialModel {
  /** POSIX path relative to the workspace root. */
  readonly file: string;
  /**
   * Declared elements in source order, including parts, roles, local elements, processes,
   * measures, reports, fields, schemas, tables and columns, value streams,
   * stages and documents.
   */
  readonly elements: readonly ModelElement[];
  /** Department blocks of this file that only contribute to a department declared elsewhere. */
  readonly contributions: readonly DepartmentContribution[];
  /** The file's `propertyScale` declarations in source order (catalog files only). */
  readonly propertyScales?: readonly PropertyScale[];
}

/**
 * The files of a workspace at one ref: POSIX path relative to the workspace root (no leading
 * `./` or `/`) → UTF-8 content. `packages/workspace` produces it; the engine consumes it.
 */
export type FileSet = ReadonlyMap<string, string>;

/**
 * Every element, sorted by key. Prefer it over `Object.values(model.elements)`, which TypeScript
 * types as `any[]` because `ElementIndex` has only template-literal index signatures.
 */
export function allElements(model: CompanyModel): readonly ModelElement[] {
  return (Object.values(model.elements) as ModelElement[]).sort((a, b) =>
    compareElementKeys(a.key, b.key),
  );
}

/** The elements of the given kinds, sorted by key: `elementsOfKind(model, "system", "module")`. */
export function elementsOfKind<K extends ElementKind>(
  model: CompanyModel,
  ...kinds: readonly [K, ...K[]]
): readonly ElementOfKind<K>[] {
  const wanted: readonly ElementKind[] = kinds;
  return allElements(model).filter((element): element is ElementOfKind<K> =>
    wanted.includes(element.kind),
  );
}
