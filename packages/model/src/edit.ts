import {
  type CapabilityKey,
  type DataKey,
  type DocumentKey,
  type ElementKey,
  type FieldKey,
  type InterfaceKey,
  type LandscapeKey,
  type MeasureKey,
  type OrgKey,
  type ProcessKey,
  parseElementKey,
  type ReportKey,
  type RoleKey,
  type SchemaKey,
  type StageKey,
  type ValueStreamKey,
} from "./keys";
import type { ReviewStatus } from "./portfolio";
import type { Usage } from "./types/common";
import type { FieldValue } from "./types/data";
import type { DocumentTarget } from "./types/document";
import type { DataPath, MeasureFilter, MeasureFormula } from "./types/measure";
import type { PerformerKey } from "./types/process";
import type { SchemaLanding } from "./types/schema";
import type {
  DocumentKind,
  FieldType,
  HistoryRole,
  IsaLevel,
  MeasureAggregation,
  MeasureDirection,
  OrgDimension,
  OverTimeAggregation,
  ProcessCategory,
  SnapshotKind,
  SqlDialect,
  TableKind,
  Trigger,
} from "./types/values";

// Semantic edit operations (ADR-0022): the one vocabulary in which guided forms, review-queue
// actions, the BPMN step-linking panel and the interview's draft tools change the model.
// `dsl` plans an operation into minimal text edits, `engine` applies a batch, `api-contract`
// validates it (`EditOperationSchema`, a type test proves it equals `EditOperation`).
//
// Field rules: existing elements are named by their key; a field that is present is set, a list
// replaces the old list, `null` removes the value; an absent field stays as it is. New
// declarations take an optional `id` (a DSL identifier); without one the planner suggests it.
// The vocabulary is closed and additive: variants and optional fields are added, never renamed,
// changed in meaning or removed, so stored operations stay readable.

/**
 * Every operation name, in the order of ADR-0022, then ADR-0026's `setMaintainedBy`, the
 * metadata operations, ADR-0032's catalog operations and its organization and capability
 * operations (update 2026-11-14), `renameProcess` (2026-11-17), the department
 * operations of KPIs and reports (ADR-0022 update 2026-11-28) and the field and record
 * structure operations (same update), the schema operations (ADR-0022 update
 * 2026-11-29), the value stream operations (2026-12-05), `removeProcess` (2026-12-06) and
 * `archiveProcess` and `restoreProcess` (2026-12-06, #272) and `setProcessReviewStatus`
 * (2026-12-12, #402) and the document operations (2026-12-27, #562). Append only;
 * `packages/i18n` renders a summary per name (`edit.summary.<op>`).
 */
export const EDIT_OPERATION_KINDS = [
  "setDescription",
  "ensureDepartment",
  "addRole",
  "updateRole",
  "addUsage",
  "removeUsage",
  "addLocalSystem",
  "addLocalInterface",
  "addProcess",
  "removeDeclaration",
  "linkStep",
  "setLanePerformer",
  "removeStep",
  "setProcessBpmn",
  "mapLocal",
  "promoteLocal",
  "setMaintainedBy",
  "setDepartmentPartOf",
  "setDepartmentSites",
  "setProcessCategory",
  "setProcessCapabilities",
  "addSystem",
  "addInterface",
  "addMasterData",
  "addMasterDataGroup",
  "setElementField",
  "setProperty",
  "addTransactionData",
  "setOrigin",
  "addSite",
  "addCapability",
  "supportCapability",
  "renameProcess",
  "addMeasure",
  "addReport",
  "setMeasureField",
  "setReportField",
  "addField",
  "attributesToFields",
  "setGrain",
  "setPartOf",
  "setSnapshot",
  "addSchema",
  "addTable",
  "addColumn",
  "setSchemaField",
  "setTableField",
  "setColumnField",
  "addValueStream",
  "addStage",
  "setProcessStage",
  "addFollowUp",
  "removeFollowUp",
  "declineHandOff",
  "removeProcess",
  "archiveProcess",
  "restoreProcess",
  "setProcessReviewStatus",
  "addDocument",
  "renameDocument",
  "setDocumentField",
  "removeDocument",
] as const;

export type EditOperationKind = (typeof EDIT_OPERATION_KINDS)[number];

/**
 * The catalog operations (ADR-0032): they declare elements of `catalog/`, which IT owns
 * (ADR-0003), so only Experts' channels send them (the import, later forms); the interview never
 * offers them (ADR-0017: one department). `addSite`, `addCapability` and `supportCapability`
 * write the company block, the capability map and a system's `supports`. `setProperty` may also
 * address capabilities and the org structure, a department's declaration block under
 * `departments/<id>/` included, and set who answers for a process; planned-path authorization decides which files it may touch. The
 * field and record structure operations write the catalog's Stammdaten file, also a department's
 * `local` data; ADR-0041's key-user exception (`addField`, `setElementField` on a field,
 * `keyUserFieldOperation`) is the server's and the interview's, which
 * offers those two in their key-user form. The schema operations (ADR-0022 update
 * 2026-11-29: "IT only") write physical schemas, tables and columns, which live only in
 * `catalog/` (ADR-0042 §1); no exception covers them. The value stream operations (ADR-0043, spec
 * 1.3) write `catalog/` too; a process's place and hand-offs are department operations. Append
 * with each new catalog operation.
 */
export const CATALOG_OPERATION_KINDS = [
  "addSystem",
  "addInterface",
  "addMasterData",
  "addMasterDataGroup",
  "setElementField",
  "setProperty",
  "addTransactionData",
  "setOrigin",
  "addSite",
  "addCapability",
  "supportCapability",
  "addField",
  "attributesToFields",
  "setGrain",
  "setPartOf",
  "setSnapshot",
  "addSchema",
  "addTable",
  "addColumn",
  "setSchemaField",
  "setTableField",
  "setColumnField",
  "addValueStream",
  "addStage",
] as const satisfies readonly EditOperationKind[];

export type CatalogOperationKind = (typeof CATALOG_OPERATION_KINDS)[number];

/** `true` for an operation name of `CATALOG_OPERATION_KINDS`. */
export function isCatalogOperationKind(op: string): op is CatalogOperationKind {
  return (CATALOG_OPERATION_KINDS as readonly string[]).includes(op);
}

/**
 * The department operations on a process's place and hand-offs (ADR-0043, spec 1.3): they edit
 * the process's department file (planned-path authorization, ADR-0021). The interview drafts them
 * for its own department's processes (ADR-0017 update 2026-12-06).
 */
export const HAND_OFF_OPERATION_KINDS = [
  "setProcessStage",
  "addFollowUp",
  "removeFollowUp",
  "declineHandOff",
] as const satisfies readonly EditOperationKind[];

/** The document operations (ADR-0022 update 2026-12-27, ADR-0049). */
export const DOCUMENT_OPERATION_KINDS = [
  "addDocument",
  "renameDocument",
  "setDocumentField",
  "removeDocument",
] as const satisfies readonly EditOperationKind[];

/** `true` for a document operation: the interview does not draft with them yet (#562). */
export function isDocumentOperationKind(op: string): boolean {
  return (DOCUMENT_OPERATION_KINDS as readonly string[]).includes(op);
}

/** Sets (`string`) or removes (`null`) the `description` of any keyed declaration. */
export interface SetDescription {
  readonly op: "setDescription";
  readonly element: ElementKey;
  readonly description: string | null;
}

/**
 * Makes sure the department is declared: creates `departments/<id>/<id>.c4v` with
 * `department <id> "<name>" {}` when it is missing, and does nothing otherwise.
 */
export interface EnsureDepartment {
  readonly op: "ensureDepartment";
  readonly department: OrgKey;
  /** Display name of a new declaration; an existing one keeps its name. */
  readonly name: string;
}

/** Declares a `role` in the department (no personal names, spec §12). */
export interface AddRole {
  readonly op: "addRole";
  readonly department: OrgKey;
  readonly name: string;
  readonly id?: string;
  /** Number of people in the role. */
  readonly count?: number;
  readonly description?: string;
  /** Written as the role's `uses`; targets are systems, modules, containers or assets. */
  readonly uses?: readonly Usage[];
}

/** Changes a role's display name or head count; `count: null` removes the `count` statement. */
export interface UpdateRole {
  readonly op: "updateRole";
  readonly role: RoleKey;
  readonly name?: string;
  readonly count?: number | null;
}

/**
 * Adds `target` to the `uses` of a department or one of its roles: appended to a statement with
 * the same purpose, or a new statement. Idempotent.
 */
export interface AddUsage {
  readonly op: "addUsage";
  readonly by: OrgKey | RoleKey;
  /** System, module, container or asset. */
  readonly target: LandscapeKey;
  readonly purpose?: string;
}

/** Removes `target` from the `uses` of a department or role: the item, or the whole statement. */
export interface RemoveUsage {
  readonly op: "removeUsage";
  readonly by: OrgKey | RoleKey;
  readonly target: LandscapeKey;
}

/** Declares a `local system` in the department (shadow IT, ADR-0003; raises C4V-LOC-001). */
export interface AddLocalSystem {
  readonly op: "addLocalSystem";
  readonly department: OrgKey;
  readonly name: string;
  readonly id?: string;
  /** Open set, see `KNOWN_SYSTEM_CATEGORIES`. */
  readonly category?: string;
  readonly description?: string;
  /** `external` (spec §7): operated by a third party, such as a partner's portal. */
  readonly external?: boolean;
  /** The department or its roles that use the new system: `uses` written in the same edit. */
  readonly usedBy?: readonly (OrgKey | RoleKey)[];
}

/** Declares a `local interface` in the department (spec §9, §12). */
export interface AddLocalInterface {
  readonly op: "addLocalInterface";
  readonly department: OrgKey;
  readonly name: string;
  readonly id?: string;
  /** System, module, container, component, asset or actor. */
  readonly source: LandscapeKey;
  readonly target: LandscapeKey;
  /** `<->` instead of `->`. */
  readonly bidirectional?: boolean;
  /** Open set, see `KNOWN_INTERFACE_PROTOCOLS`; `manual` raises C4V-IF-002. */
  readonly protocol?: string;
  /** Open set, see `KNOWN_DATA_FORMATS`. */
  readonly format?: string;
  readonly trigger?: Trigger;
  readonly carries?: readonly DataKey[];
  readonly description?: string;
}

/**
 * One step of a new process, in written order (spec §13). Its explicit id is preserved, otherwise
 * suggested from its name; with `AddProcess.bpmn`, it must match a BPMN flow-node id (C4V-PR-002).
 */
export interface NewProcessStep {
  readonly name: string;
  readonly system?: LandscapeKey;
  readonly reads?: readonly DataKey[];
  readonly writes?: readonly DataKey[];
  /** Optional DSL identifier, unique within this process; generated BPMN must use the same id. */
  readonly id?: string;
}

/**
 * Declares a `process` at its same-kind ID neighbour, else the named-declaration kind fallback,
 * preserving existing author order. Also the interview's "set process steps" draft
 * tool.
 */
export interface AddProcess {
  readonly op: "addProcess";
  readonly department: OrgKey;
  readonly name: string;
  readonly id?: string;
  /** Workspace path of the `.bpmn` file (the planner writes it relative to the `.c4v` file). */
  readonly bpmn?: string;
  /**
   * Named steps in written order; explicit ids are preserved, omitted ones suggested without
   * colliding with any explicit id or earlier suggestion. With `bpmn`, the final ids must be the
   * BPMN file's flow-node ids.
   */
  readonly steps?: readonly NewProcessStep[];
  /**
   * The new process's `review_status` (ADR-0022 update 2026-12-12, #402): written into a
   * `properties` block of the declaration. The interview sets `draft` on every process it
   * creates (ADR-0017 update 2026-12-12). Absent: no status („ohne Status“).
   */
  readonly reviewStatus?: ReviewStatus;
}

/**
 * Removes a role or a `local` declaration with its parts and comments. References to it stay, so
 * the "no new errors" gate refuses a removal that breaks something.
 */
export interface RemoveDeclaration {
  readonly op: "removeDeclaration";
  /** A role, or a local system, interface, masterData or transactionData. */
  readonly element: RoleKey | LandscapeKey | InterfaceKey | DataKey;
}

/**
 * Links a process step (spec §13): creates it when missing (with BPMN at the place the step order
 * hints, else after the last step; without BPMN a new step needs a `name`), then sets the present
 * fields. No AI draft writes `calls`: the interview's form of the operation leaves it out, and a
 * draft from a value stream report is refused with it (ADR-0022 update 2026-12-23).
 */
export interface LinkStep {
  readonly op: "linkStep";
  readonly process: ProcessKey;
  /** The BPMN flow-node id, or the DSL step id of a process without BPMN. */
  readonly step: string;
  readonly name?: string | null;
  readonly system?: LandscapeKey | null;
  readonly reads?: readonly DataKey[];
  readonly writes?: readonly DataKey[];
  readonly via?: readonly InterfaceKey[];
  /** The step's `role` statement: a role, an actor or a department. */
  readonly performer?: PerformerKey | null;
  /** Performed without IT (paper, phone). */
  readonly manual?: boolean;
  /**
   * The process that describes the step in full (`calls`, spec 1.5, ADR-0048), of any department:
   * a read-only reference. `null` removes it.
   */
  readonly calls?: ProcessKey | null;
}

/** Sets the performer of a BPMN lane (`lane <id> { role … }`), or removes the lane (`null`). */
export interface SetLanePerformer {
  readonly op: "setLanePerformer";
  readonly process: ProcessKey;
  /** The BPMN id of the lane or participant. */
  readonly lane: string;
  readonly performer: PerformerKey | null;
}

/** Removes a step declaration (the fix of C4V-PR-002). */
export interface RemoveStep extends LastLineAnswer {
  readonly op: "removeStep";
  readonly process: ProcessKey;
  readonly step: string;
}

/** Sets (a workspace path) or removes (`null`) the process's `bpmn` file. */
export interface SetProcessBpmn {
  readonly op: "setProcessBpmn";
  readonly process: ProcessKey;
  readonly bpmn: string | null;
}

/**
 * Review queue (spec §14 step 7): rewrites every reference to the local element to the catalog
 * element `target` of the same namespace, then deletes the local declaration. Renames
 * `local -> target`.
 */
export interface MapLocal {
  readonly op: "mapLocal";
  readonly local: LandscapeKey | InterfaceKey | DataKey;
  readonly target: LandscapeKey | InterfaceKey | DataKey;
}

/**
 * Review queue (spec §14 step 6): moves the local declaration with its parts and comments into a
 * catalog file, beside its id neighbour of the same keyword (as `AddSystem`), and drops `local`.
 * Renames `element:<dept>.x -> element:x` (parts included).
 */
export interface PromoteLocal {
  readonly op: "promoteLocal";
  readonly local: LandscapeKey | InterfaceKey | DataKey;
  /** Catalog file (`catalog/**\/*.c4v`, new or existing); default: the file for the kind. */
  readonly file?: string;
  /** The catalog id, when the local id is taken there; default: the local id. */
  readonly id?: string;
}

/**
 * Records whether a department maintains a Stammdaten group (Pflegeverantwortung, spec §8,
 * ADR-0026): `maintains: true` adds it to the group's `maintainedBy` (a new statement when there
 * is none), `false` removes it (the statement when the list becomes empty). Idempotent; it
 * changes this one department in this one list and nothing else. A KeyUser proposal may reach a
 * catalog file with it, for its own department only (ADR-0026).
 */
export interface SetMaintainedBy {
  readonly op: "setMaintainedBy";
  /**
   * An attribute group (`data:kunde.kontakt`), or a master-data object without `group` blocks,
   * whose object-level statements are its implicit group (`data:arbeitsplan`).
   */
  readonly group: DataKey;
  /** A declared department. */
  readonly department: OrgKey;
  readonly maintains: boolean;
}

/** Set/clear a department's parent; never moves a declaration between departments. */
export interface SetDepartmentPartOf {
  readonly op: "setDepartmentPartOf";
  readonly department: OrgKey;
  readonly partOf: OrgKey | null;
}
/** Replace the department's sites; an empty list removes every sites statement. */
export interface SetDepartmentSites {
  readonly op: "setDepartmentSites";
  readonly department: OrgKey;
  readonly sites: readonly OrgKey[];
}
/** Set/clear the existing process category. Descriptions use SetDescription. */
export interface SetProcessCategory {
  readonly op: "setProcessCategory";
  readonly process: ProcessKey;
  readonly category: ProcessCategory | null;
}
/**
 * Changes a department process's display name (2026-11-17: the interview renames a process it no
 * longer describes truly). The key stays, so steps, links and diagrams follow. No edit for the
 * same name; `not_found` if the process is not declared, `not_department_owned` outside a
 * department file.
 */
export interface RenameProcess {
  readonly op: "renameProcess";
  readonly process: ProcessKey;
  readonly name: string;
}
/** Link only existing catalog capabilities; an empty list removes the links. */
export interface SetProcessCapabilities {
  readonly op: "setProcessCapabilities";
  readonly process: ProcessKey;
  readonly capabilities: readonly CapabilityKey[];
}

/**
 * Declares a catalog `system` (spec §7, ADR-0032: the import's systems sheet, later forms) in
 * `file`, else in the catalog file `promoteLocal` would choose for a system: after the file's
 * system with the greatest smaller id, else before the one with the smallest id, at the end of
 * a file without systems. Not idempotent (a second plan refuses the taken id).
 */
export interface AddSystem {
  readonly op: "addSystem";
  readonly name: string;
  /** The catalog id; default: suggested from `name`. */
  readonly id?: string;
  /** Catalog file (`catalog/**\/*.c4v`, new or existing); default: as `promoteLocal`. */
  readonly file?: string;
  /** Open set, see `KNOWN_SYSTEM_CATEGORIES`. */
  readonly category?: string;
  readonly vendor?: string;
  /** The responsible department. */
  readonly owner?: OrgKey;
  /** ISA-95 level; default from `category` (spec §7). */
  readonly level?: IsaLevel;
  /** Sites (Werke) the system runs at. */
  readonly sites?: readonly OrgKey[];
  /** Operated by a third party (spec §7): no owner required. */
  readonly external?: boolean;
  readonly description?: string;
  readonly url?: string;
  readonly tags?: readonly string[];
}

/**
 * Declares a catalog `interface` (spec §9, ADR-0032: the import's interfaces sheet, later forms)
 * in `file`, else in the catalog file `promoteLocal` would choose for an interface, beside its id
 * neighbour among the file's interfaces (as `AddSystem`). Not idempotent.
 */
export interface AddInterface {
  readonly op: "addInterface";
  readonly name: string;
  /** The catalog id; default: suggested from `name`. */
  readonly id?: string;
  /** Catalog file (`catalog/**\/*.c4v`, new or existing); default: as `promoteLocal`. */
  readonly file?: string;
  /** System, module, container, component, asset or actor. */
  readonly source: LandscapeKey;
  readonly target: LandscapeKey;
  /** `<->` instead of `->`. */
  readonly bidirectional?: boolean;
  /** Open set, see `KNOWN_INTERFACE_PROTOCOLS`; `manual` raises C4V-IF-002. */
  readonly protocol?: string;
  /** Open set, see `KNOWN_DATA_FORMATS`. */
  readonly format?: string;
  readonly trigger?: Trigger;
  readonly carries?: readonly DataKey[];
  /** The system or module the interface runs through (an EAI or EDI system). */
  readonly middleware?: LandscapeKey;
  /** The responsible department. */
  readonly owner?: OrgKey;
  readonly description?: string;
}

/**
 * Declares a catalog `masterData` object (spec §8, ADR-0032: the import's Stammdaten sheet, later
 * forms) in the catalog file `promoteLocal` would choose for data, beside its id neighbour among
 * the file's `masterData` declarations (as `AddSystem`). Its groups follow with
 * `AddMasterDataGroup` (a new object has none, which C4V-MD-001 reports until one lands).
 * Not idempotent (a second plan refuses the taken id).
 */
export interface AddMasterData {
  readonly op: "addMasterData";
  readonly name: string;
  /** The catalog id; default: suggested from `name`. */
  readonly id?: string;
  /** The business key (`key "Materialnummer"`). */
  readonly key?: string;
  /** The accountable department (Datenverantwortung). */
  readonly owner?: OrgKey;
}

/**
 * Adds an attribute group to a catalog `masterData` object (spec §8, ADR-0005, ADR-0032): one row
 * of the Stammdaten matrix. With `name`, a `group <id> "<name>" { … }` block (key
 * `data:<object>.<id>`); without, the object's implicit group, written as object-level statements
 * (key `data:<object>`). An object has either named groups or the implicit group (C4V-MD-005).
 * Exactly one `leading` system (ADR-0005, invariant 6). Not idempotent.
 */
export interface AddMasterDataGroup {
  readonly op: "addMasterDataGroup";
  /** The catalog master-data object (`data:<id>`). */
  readonly object: DataKey;
  /** The group's id; default: suggested from `name`. Only with `name`. */
  readonly id?: string;
  /** The group's display name; absent for the implicit group. */
  readonly name?: string;
  /** The leading system or module. */
  readonly leading: LandscapeKey;
  /** Departments that maintain the data (Pflegeverantwortung). */
  readonly maintainedBy?: readonly OrgKey[];
  /** Systems, modules, containers or assets that use the group. */
  readonly consumers?: readonly LandscapeKey[];
  /** The informal attribute list (`attributes "Benennung", …`). */
  readonly attributes?: readonly string[];
}

/**
 * The catalog elements `SetElementField` addresses, by the shape of the key
 * (ADR-0032): `element:<id>` a system, `interface:<id>` an interface, `data:<id>` a Stammdaten
 * object (its object-level statements, which are also its implicit group),
 * `data:<object>.<group>` a named attribute group and `capability:<id>` a capability,
 * which takes `name` only (the import's rename; its other fields have their own operations), and
 * `field:<object>.<field>` a field of a catalog object, `field:<department>.<object>.<field>`
 * one of a department's `local` object (spec 1.1, ADR-0040). Whether the key is declared and of that kind
 * the planner checks. A `data:<id>` that names transaction data takes `name` only (and
 * `SetProperty`): its `origin` is `SetOrigin`'s (ADR-0032 update 2026-11-14). `SetProperty` uses
 * `propertyTargetKind`, which extends these kinds.
 */
export type ElementFieldKind =
  "system" | "interface" | "masterData" | "attributeGroup" | "capability" | "field";

/**
 * The closed field list per kind (ADR-0032): what
 * `SetElementField` may set. `consumers` on a Stammdaten object is its object-level statement
 * (its implicit group's consumers), on a named group the group's; `attributes` likewise
 * (the informal attribute list). `leading` is no field:
 * the import never changes a leader (ADR-0005); `maintainedBy` is `SetMaintainedBy`'s (ADR-0026).
 * A field's (ADR-0022 update 2026-11-28) are its statements one to one (ADR-0041): `name`
 * its display name, `description` its meaning, `type`, `keyField` the `key` flag, `unit` a
 * literal unit and `unitField` a field of the record that holds the unit (both the `unit`
 * statement), `values` the code list (`value` lines), `references`, `aliases` and `caveats`.
 * Append only.
 */
export const ELEMENT_FIELDS = {
  system: [
    "name",
    "category",
    "vendor",
    "owner",
    "level",
    "sites",
    "external",
    "url",
    "tags",
    "description",
  ],
  interface: [
    "name",
    "protocol",
    "format",
    "trigger",
    "middleware",
    "carries",
    "owner",
    "description",
  ],
  masterData: ["name", "key", "owner", "consumers", "attributes"],
  attributeGroup: ["name", "consumers", "attributes"],
  capability: ["name"],
  field: [
    "name",
    "description",
    "type",
    "keyField",
    "unit",
    "unitField",
    "values",
    "references",
    "aliases",
    "caveats",
  ],
} as const satisfies Readonly<Record<ElementFieldKind, readonly string[]>>;

/** A field of `ELEMENT_FIELDS`, of any kind. */
export type ElementField = (typeof ELEMENT_FIELDS)[ElementFieldKind][number];

/** Every field of `ELEMENT_FIELDS`, each once, in the order the kinds list them. */
export const ELEMENT_FIELD_NAMES: readonly ElementField[] = [
  ...new Set(Object.values(ELEMENT_FIELDS).flat()),
];

/**
 * The kind a `SetElementField` key addresses, or `undefined` for another key. `SetProperty` uses
 * `propertyTargetKind`, which extends these kinds.
 */
export function elementFieldKind(key: string): ElementFieldKind | undefined {
  const parsed = parseElementKey(key);
  if (parsed === undefined) return undefined;
  const depth = parsed.segments.length;
  if (parsed.namespace === "element" && depth === 1) return "system";
  if (parsed.namespace === "interface" && depth === 1) return "interface";
  if (parsed.namespace === "data" && depth === 1) return "masterData";
  if (parsed.namespace === "data" && depth === 2) return "attributeGroup";
  if (parsed.namespace === "capability" && depth === 1) return "capability";
  // A catalog object's field, or a field of a department's `local` object (ADR-0040).
  if (parsed.namespace === "field" && (depth === 2 || depth === 3)) return "field";
  return undefined;
}

/**
 * The key of a catalog system, interface, Stammdaten object, attribute group, capability or
 * field.
 */
export type ElementFieldTarget = LandscapeKey | InterfaceKey | DataKey | CapabilityKey | FieldKey;

/**
 * The declarations `SetProperty` addresses, by the shape of the key: the `ElementFieldKind`s
 * (an `element:<id>` any declaration of that shape: a system, actor, zone or asset), and a
 * capability `capability:<id>`, a module `element:<system>.<module>` and the org
 * structure `org:<id>` (company, legal entity, site, department; ADR-0009). A process
 * `process:<id>` takes the keys of `PROCESS_PROPERTIES` only (ADR-0022 update 2026-12-28). Whether
 * the key is declared and of that kind the planner checks.
 */
export type PropertyTargetKind = ElementFieldKind | "module" | "org" | "process";

/**
 * The properties of a process that `SetProperty` may set: who answers for it. Its `lifecycle` and `review_status` have operations
 * of their own (`archiveProcess`, `setProcessReviewStatus`) with rules nobody should get around here.
 */
export const PROCESS_PROPERTIES = ["business_owner"] as const;

/** Whether `SetProperty` may set `key` on a declaration of `kind`. */
export function isSettableProperty(kind: PropertyTargetKind, key: string): boolean {
  return kind !== "process" || (PROCESS_PROPERTIES as readonly string[]).includes(key);
}

/** The kind a `SetProperty` key addresses, or `undefined` for another key. */
export function propertyTargetKind(key: string): PropertyTargetKind | undefined {
  const kind = elementFieldKind(key);
  if (kind !== undefined) return kind;
  const parsed = parseElementKey(key);
  if (parsed === undefined) return undefined;
  const depth = parsed.segments.length;
  if (parsed.namespace === "element" && depth === 2) return "module";
  if (parsed.namespace === "org" && depth === 1) return "org";
  if (parsed.namespace === "process" && depth === 1) return "process";
  return undefined;
}

/** The key of a declaration `SetProperty` addresses (`propertyTargetKind`). */
export type PropertyTarget = ElementFieldTarget | CapabilityKey | OrgKey | ProcessKey;

/**
 * Sets or clears one field of an existing catalog element (ADR-0032: a re-import updates
 * rows instead of duplicating them; the forms too). Exactly one field is present, and it
 * is one of the kind's `ELEMENT_FIELDS` (`elementFieldKind(element)`). The planner replaces the
 * field's first statement (the one the builder reads) or inserts one; a list replaces the whole
 * list (its statements become one), `external: false` removes the flag. `null` on a scalar field
 * and the empty list on a list field remove every statement of the field (ADR-0022 field rules);
 * `name` and `external` take no `null`. The key never changes (invariant 3): `name` sets the
 * display name only. Idempotent.
 */
export interface SetElementField {
  readonly op: "setElementField";
  readonly element: ElementFieldTarget;
  /** The display name; the id stays. */
  readonly name?: string;
  /** A system's category: open set, see `KNOWN_SYSTEM_CATEGORIES`. */
  readonly category?: string | null;
  readonly vendor?: string | null;
  /** The responsible department of a system, interface or Stammdaten object. */
  readonly owner?: OrgKey | null;
  readonly level?: IsaLevel | null;
  /** The sites a system runs at; empty removes them. */
  readonly sites?: readonly OrgKey[];
  /** `true` writes the `external` flag, `false` removes it. */
  readonly external?: boolean;
  readonly url?: string | null;
  /** Empty removes the tags. */
  readonly tags?: readonly string[];
  readonly description?: string | null;
  /** An interface's protocol: open set, see `KNOWN_INTERFACE_PROTOCOLS`. */
  readonly protocol?: string | null;
  /** An interface's format: open set, see `KNOWN_DATA_FORMATS`. */
  readonly format?: string | null;
  readonly trigger?: Trigger | null;
  /** The system or module an interface runs through. */
  readonly middleware?: LandscapeKey | null;
  /** The data an interface carries; empty removes them. */
  readonly carries?: readonly DataKey[];
  /** A Stammdaten object's business key (`key "Materialnummer"`). */
  readonly key?: string | null;
  /**
   * Systems, modules, containers or assets that use a group (an object: its implicit group);
   * empty removes them.
   */
  readonly consumers?: readonly LandscapeKey[];
  /**
   * The informal attribute list of a group (an object: its object-level `attributes`);
   * empty removes it.
   */
  readonly attributes?: readonly string[];
  /** A field's `type`: what it holds. */
  readonly type?: FieldType | null;
  /** `true` writes a field's `key` flag (a key field of its record), `false` removes it. */
  readonly keyField?: boolean;
  /** A field's literal unit (`unit "EUR"`); `null` removes its `unit`, whichever form. */
  readonly unit?: string | null;
  /**
   * The field of the same record (or of its `partOf` header) that holds a field's unit
   * (`unit waehrung`); `null` removes its `unit`, whichever form.
   */
  readonly unitField?: FieldKey | null;
  /** A field's code list (`value "MB" "Maschinenbau"` lines), in order; empty removes it. */
  readonly values?: readonly FieldValue[];
  /** What a field references: a master-data object or transaction data. */
  readonly references?: DataKey | null;
  /** A field's other names (`aliases`); empty removes them. */
  readonly aliases?: readonly string[];
  /** A field's pitfalls (one `caveat` each); empty removes them. */
  readonly caveats?: readonly string[];
}

/**
 * Sets or removes one `properties` entry (spec §5: portfolio data such as `lifecycle "active"`)
 * of an existing declaration (`PropertyTarget`, `propertyTargetKind`): a string replaces the
 * value of the first entry with the key (the one the builder reads) or adds the entry; `null`
 * removes every entry with the key, and a `properties` block left empty with it.
 * Idempotent.
 */
export interface SetProperty {
  readonly op: "setProperty";
  readonly element: PropertyTarget;
  /** The property key, written bare when it is an identifier, else quoted. */
  readonly key: string;
  readonly value: string | null;
}

/**
 * `true` for an operation that clears a catalog value: `setElementField` with `null` or
 * an empty list, `setProperty` with `null`, `setGrain`, `setPartOf` and `setSnapshot` with `null`,
 * and `setSchemaField`, `setTableField` and `setColumnField` with `null`, an empty list
 * or a flag set to `false`. The import routes refuse these (ADR-0032: an import
 * never clears a value; the editor and the forms do).
 */
export function clearsCatalogValue(operation: EditOperation): boolean {
  if (operation.op === "setProperty") return operation.value === null;
  if (operation.op === "setGrain") return operation.grain === null;
  if (operation.op === "setPartOf") return operation.partOf === null;
  if (operation.op === "setSnapshot") return operation.snapshot === null;
  if (
    operation.op === "setSchemaField" ||
    operation.op === "setTableField" ||
    operation.op === "setColumnField"
  ) {
    return Object.values(operation).some(
      (value) => value === null || value === false || (Array.isArray(value) && value.length === 0),
    );
  }
  if (operation.op !== "setElementField") return false;
  return ELEMENT_FIELD_NAMES.some((field) => {
    const value = operation[field];
    return value === null || (Array.isArray(value) && value.length === 0);
  });
}

/**
 * Declares a catalog `transactionData` object (spec §8, ADR-0032 update 2026-11-14: a Bewegungsdaten
 * row of the import's Stammdaten sheet, later forms) in the catalog file `promoteLocal` would
 * choose for data, beside its id neighbour among the file's `transactionData` declarations (as
 * `AddSystem`), with its `origin` when given. Not idempotent (a second plan refuses the taken id).
 */
export interface AddTransactionData {
  readonly op: "addTransactionData";
  readonly name: string;
  /** The catalog id; default: suggested from `name`. */
  readonly id?: string;
  /** The system or module where the records are created. */
  readonly origin?: LandscapeKey;
}

/**
 * Sets the `origin` of an existing catalog `transactionData` object (spec §8, ADR-0032 update
 * 2026-11-14: the import's Stammdaten sheet, later forms): replaces its first `origin` statement
 * (the one the builder reads) or inserts one. Idempotent.
 */
export interface SetOrigin {
  readonly op: "setOrigin";
  /** The catalog transaction data (`data:<id>`). */
  readonly data: DataKey;
  /** The system or module where the records are created. */
  readonly origin: LandscapeKey;
}

/**
 * Declares a `site` (Werk, Standort; spec §6) in the workspace's `company` block (ADR-0032 update
 * 2026-11-14: a site the import's systems sheet names): after the company's last site,
 * else after its last legal entity, else as the block's last child. The workspace has exactly one
 * company (C4V-ORG-002); without one, or with several, the planner refuses (`not_found`,
 * `duplicate_declaration`). Not idempotent (a second plan refuses the taken id).
 */
export interface AddSite {
  readonly op: "addSite";
  readonly name: string;
  /** The site's id; default: suggested from `name`. */
  readonly id?: string;
  /** `city "<city>"`. */
  readonly city?: string;
}

/**
 * Declares a catalog `capability` (spec §10; ADR-0032 update 2026-11-14: the import's
 * capabilities sheet): inside `parent`'s block (a brace-less parent gets one), after its last
 * child capability; without `parent` at the top level of the catalog file with the most
 * capabilities (else `catalog/capabilities.c4v`, created when missing), beside its id neighbour.
 * Capability ids are global (spec §10). Not idempotent.
 */
export interface AddCapability {
  readonly op: "addCapability";
  readonly name: string;
  /** The capability's id; default: suggested from `name`. */
  readonly id?: string;
  /** The capability it is nested in (L1 → L2 → L3). */
  readonly parent?: CapabilityKey;
  readonly description?: string;
}

/**
 * Adds `capability` to the `supports` of a catalog system or module (spec §7, §10; ADR-0032
 * update 2026-11-14: the "supported by" column of the import's capabilities sheet):
 * appended to its first `supports` statement, or a new statement. Idempotent; it only adds.
 */
export interface SupportCapability {
  readonly op: "supportCapability";
  /** A catalog system (`element:<id>`) or module (`element:<system>.<module>`). */
  readonly element: LandscapeKey;
  readonly capability: CapabilityKey;
}

/**
 * Declares a `measure` (Kennzahl, KPI; spec §12, spec 1.1, ADR-0040) in the department's block
 * of a file under `departments/<id>/` (ADR-0040: KPIs live only in department folders; ADR-0022 update
 * 2026-11-28), beside its id neighbour among the department's measures. Brace-less without
 * statements; with them in the example's order: `description`, `aliases`, `unit`, `direction`,
 * `target`, then one `caveat` and one `question` per item. Measure ids are global (spec §4).
 * Idempotent: a measure of the department with this id (or one of the suggested ids when `id` is
 * absent), this name and every given field already set is no edit; a given id declared otherwise
 * refuses (`id_taken`).
 */
export interface AddMeasure {
  readonly op: "addMeasure";
  readonly department: OrgKey;
  readonly name: string;
  /** The measure's id; default: suggested from `name`. */
  readonly id?: string;
  /** The agreed definition (C4V-KPI-001 asks for one). */
  readonly description?: string;
  /** The unit of the result (`unit "EUR"`). */
  readonly unit?: string;
  /** Which way the number gets better. */
  readonly direction?: MeasureDirection;
  /** The target as free text (`target "≥ 95 %"`), never checked against data. */
  readonly target?: string;
  /** Other names the business uses (`aliases "Umsatz", "Net sales"`). */
  readonly aliases?: readonly string[];
  /** Pitfalls of reading the number: one `caveat` statement each. */
  readonly caveats?: readonly string[];
  /** Example questions the measure answers: one `question` statement each. */
  readonly questions?: readonly string[];
}

/**
 * Declares a `report` (Bericht; spec §12, spec 1.1, ADR-0040) in the department's block of a file
 * under `departments/<id>/`, beside its id neighbour among the department's reports.
 * Brace-less without statements; with them in the example's order: `description`, `aliases`,
 * `system`, `measures`, `recipients`, `trigger schedule`. Report ids are global (spec §4).
 * Idempotent as `AddMeasure`.
 */
export interface AddReport {
  readonly op: "addReport";
  readonly department: OrgKey;
  readonly name: string;
  /** The report's id; default: suggested from `name`. */
  readonly id?: string;
  /** The tool the report runs on: a system, also a `local` one of the department (C4V-KPI-010). */
  readonly system?: LandscapeKey;
  /** The KPIs it shows, measures of any department. */
  readonly measures?: readonly MeasureKey[];
  /** Who receives it: departments, roles and actors. */
  readonly recipients?: readonly PerformerKey[];
  /** Its rhythm, written `trigger schedule "<schedule>"` (`"monatlich, 3. Werktag"`). */
  readonly schedule?: string;
  readonly description?: string;
  /** Other names the business uses. */
  readonly aliases?: readonly string[];
}

/**
 * The closed field list of `SetMeasureField` (ADR-0022 update 2026-11-28): one statement of a
 * measure each; `caveats` and `questions` stand for the repeated `caveat` and `question`
 * statements, `by` and `where` for the repeated `by` and `where` lines. The business
 * statements come first, then the data links (`MEASURE_DATA_LINK_FIELDS`). Append
 * only.
 */
export const MEASURE_FIELDS = [
  "description",
  "unit",
  "direction",
  "target",
  "aliases",
  "caveats",
  "questions",
  "from",
  "aggregation",
  "time",
  "overTime",
  "by",
  "where",
  "formula",
] as const;

export type MeasureField = (typeof MEASURE_FIELDS)[number];

/**
 * The data links of a measure among `MEASURE_FIELDS` (spec 1.1, ADR-0040 §5): what
 * it is computed from and how. Modelling work, the Expert's: the interview drafts none of them in
 * its focus (ADR-0017 update 2026-11-28), its schema leaves them out.
 */
export const MEASURE_DATA_LINK_FIELDS = [
  "from",
  "aggregation",
  "time",
  "overTime",
  "by",
  "where",
  "formula",
] as const satisfies readonly MeasureField[];

/**
 * Sets or clears one field of an existing measure in its department's folder (ADR-0022 update
 * 2026-11-28; the KPI forms, the import's `measures` sheet, the interview). Exactly one field of
 * `MEASURE_FIELDS` is present. The planner replaces the field's first statement (the one the
 * builder reads) or inserts one in the example's order; a list replaces the whole list (`aliases`
 * becomes one statement, `caveats` and `questions` one statement per item, `by` and `where` one
 * line per item: kept lines stay as written, the others are added or removed as statements).
 * `null` on a scalar field and the empty list on a list field remove every statement of the
 * field. References (`from`, every path segment, every `formula` operand) are keys, written as
 * the linker resolves them (ADR-0040). The key never changes (invariant 3). Idempotent.
 */
export interface SetMeasureField {
  readonly op: "setMeasureField";
  readonly measure: MeasureKey;
  readonly description?: string | null;
  readonly unit?: string | null;
  readonly direction?: MeasureDirection | null;
  readonly target?: string | null;
  /** Empty removes them. */
  readonly aliases?: readonly string[];
  /** Empty removes them. */
  readonly caveats?: readonly string[];
  /** Empty removes them. */
  readonly questions?: readonly string[];
  /**
   * What it is computed from (`from`): a numeric field, or a transactionData or masterData to
   * count (`data:<object>`, also a department's `local` one).
   */
  readonly from?: FieldKey | DataKey | null;
  readonly aggregation?: MeasureAggregation | null;
  /** The time field, a field path (`[field:rechnung.datum]`), as `Measure.time`. */
  readonly time?: DataPath | null;
  readonly overTime?: OverTimeAggregation | null;
  /** The breakdowns, field paths, each once; empty removes them. */
  readonly by?: readonly DataPath[];
  /** The filters, each once, ANDed; empty removes them. */
  readonly where?: readonly MeasureFilter[];
  /** The arithmetic over other measures, as `Measure.formula` (`formulaText` writes it). */
  readonly formula?: MeasureFormula | null;
}

/**
 * The closed field list of `SetReportField` (ADR-0022 update 2026-11-28): one statement of a
 * report each; `schedule` is its `trigger schedule "…"`. Append only.
 */
export const REPORT_FIELDS = [
  "system",
  "measures",
  "recipients",
  "schedule",
  "description",
  "aliases",
] as const;

export type ReportField = (typeof REPORT_FIELDS)[number];

/**
 * Sets or clears one field of an existing report in its department's folder (ADR-0022 update
 * 2026-11-28), with `SetMeasureField`'s rules: exactly one field of `REPORT_FIELDS`, the first
 * statement replaced or one inserted, a list replaces the list, `null` and the empty list remove
 * the field's statements. `schedule` replaces the report's `trigger` (also an `ondemand` one) with
 * `trigger schedule "…"`; `null` removes the trigger. Idempotent.
 */
export interface SetReportField {
  readonly op: "setReportField";
  readonly report: ReportKey;
  /** A system, also a `local` one of the department (C4V-KPI-010). */
  readonly system?: LandscapeKey | null;
  /** Empty removes them. */
  readonly measures?: readonly MeasureKey[];
  /** Departments, roles and actors; empty removes them. */
  readonly recipients?: readonly PerformerKey[];
  readonly schedule?: string | null;
  readonly description?: string | null;
  /** Empty removes them. */
  readonly aliases?: readonly string[];
}

/**
 * Declares a `field` (spec §8, spec 1.1, ADR-0040; ADR-0022 update 2026-11-28) in the
 * record of `data`: an attribute group `data:<object>.<group>`, a master-data object without
 * groups `data:<object>` (its implicit group) or transaction data `data:<object>`, in the catalog
 * or a department's `local` one (`data:<department>.<object>…`). It goes after the holder's last
 * field, else after the holder's statements in the example's order. Brace-less without
 * statements, one statement on the field's line (`{ key }`), more in a block, in the example's
 * order: `key`, `type`, `unit`, `references`, the `value` lines, `description`, `aliases`, then
 * one `caveat` per item. Field ids are unique per object across its groups (C4V-ID-001).
 *
 * The present optional fields are the attributes it sets, one to one (ADR-0041: a key user's
 * `addField` sets only `id`, `name`, `description`, `values`, `aliases`, `caveats`). Idempotent:
 * a field of the holder with this id (or one of the suggested ids when `id` is absent), this name
 * and every given attribute already set is no edit; a given id declared otherwise refuses
 * (`id_taken`).
 */
export interface AddField {
  readonly op: "addField";
  /** The attribute group, master-data object (implicit group) or transaction data. */
  readonly data: DataKey;
  readonly name: string;
  /** The field's id; default: suggested from `name`. */
  readonly id?: string;
  /** The field's meaning. */
  readonly description?: string;
  /** What it holds (`type amount`). */
  readonly type?: FieldType;
  /** `true` writes the `key` flag: a key field of its record (several make a compound key). */
  readonly keyField?: boolean;
  /** A literal unit (`unit "EUR"`); at most one of `unit` and `unitField`. */
  readonly unit?: string;
  /** The field of the same record (or of its `partOf` header) that holds the unit. */
  readonly unitField?: FieldKey;
  /** The code list: one `value "<code>" "<label>"` line each, in order. */
  readonly values?: readonly FieldValue[];
  /** What it references: a master-data object or transaction data. */
  readonly references?: DataKey;
  /** Other names the business uses. */
  readonly aliases?: readonly string[];
  /** Pitfalls of reading the field: one `caveat` statement each. */
  readonly caveats?: readonly string[];
}

/**
 * „Attribute in Felder umwandeln“ (the conversion C4V-MD-010 asks for, the plan's
 * adoption path step 2): the informal `attributes` list of `data` (an attribute group, or a
 * master-data object without groups: its implicit group) becomes fields in one operation. Every
 * entry that names no field of the object yet becomes `field <id> "<entry>"` (the id suggested
 * from the entry, unique in the object), in list order, where the holder's first `attributes`
 * statement stood; an entry that names a field already (C4V-MD-010) adds nothing. Every
 * `attributes` statement of the holder goes. Idempotent: a holder without `attributes` is no
 * edit.
 */
export interface AttributesToFields {
  readonly op: "attributesToFields";
  /** The attribute group, or the master-data object without groups. */
  readonly data: DataKey;
}

/**
 * Sets (`string`) or removes (`null`) the `grain` label of transaction data (spec §8, spec 1.1:
 * `grain "Eine Zeile je Rechnungsposition"`). Idempotent.
 */
export interface SetGrain {
  readonly op: "setGrain";
  /** The transaction data. */
  readonly data: DataKey;
  readonly grain: string | null;
}

/**
 * Sets (a transaction data key) or removes (`null`) the `partOf` header of transaction data
 * (spec §8, spec 1.1): a line inherits the header's key and dimensions. Idempotent.
 */
export interface SetPartOf {
  readonly op: "setPartOf";
  /** The transaction data (the line). */
  readonly data: DataKey;
  /** The header: transaction data. */
  readonly partOf: DataKey | null;
}

/**
 * Sets or removes (`null`) the `snapshot` kind of transaction data (spec §8, spec 1.1:
 * `snapshot periodic`, records never summed over time). Idempotent.
 */
export interface SetSnapshot {
  readonly op: "setSnapshot";
  /** The transaction data. */
  readonly data: DataKey;
  readonly snapshot: SnapshotKind | null;
}

// ── Physical schemas (ADR-0022 update 2026-11-29, ADR-0042) ──────────────────
// Catalog operations for Experts and admins only ("IT only"): a schema, its tables and columns
// live in `catalog/` (ADR-0042 §1). References (`system`, `holds`, `loadsFrom`, `references`,
// every segment of `maps`) are keys, written as the linker resolves them; a physical name is the
// quoted display name, written as given.

/**
 * What a table stores (`holds`, ADR-0042 §2): a masterData, a group or a transactionData by key,
 * or an org dimension by its keyword (`site`, `legalEntity`, §5).
 */
export type TableHolding = DataKey | OrgDimension;

/**
 * Declares `schema <id> "<name>" { system … }` (spec 1.2, ADR-0042 §1): one physical schema of one
 * system or container, in `file` (a `catalog/**\/*.c4v` path, new or existing), else in
 * `catalog/schemas/<system>.c4v` (the system's top-level id), beside its id neighbour among the
 * file's schemas. Its statements in the example's order: `description`, `system`, `database`,
 * `landing`, `dialect`, one `caveat` per item. Not idempotent (a second plan refuses the taken id).
 */
export interface AddSchema {
  readonly op: "addSchema";
  /** The physical schema name (its display name, `"dbo"`). */
  readonly name: string;
  /** The system or container the schema belongs to (`system erp.db`). */
  readonly system: LandscapeKey;
  /** The schema's id; default: suggested from the system's top-level id and `name` (`erp_dbo`). */
  readonly id?: string;
  /** The catalog file; default `catalog/schemas/<system>.c4v`. */
  readonly file?: string;
  readonly description?: string;
  readonly database?: string;
  readonly landing?: SchemaLanding;
  readonly dialect?: SqlDialect;
  readonly caveats?: readonly string[];
}

/**
 * A column of `AddTable` and `AddColumn` (spec 1.2, ADR-0042 §2): its physical name, an optional
 * id (default: suggested from the name, unique in its table) and the fields of `COLUMN_FIELDS`.
 * One line in the example's order (`key`, `surrogate`, `references`, `datatype`, `maps`,
 * `history`), a block when it has a `description` or a `caveat`.
 */
export interface NewColumn {
  /** The physical column name (its display name, `"RECHNUNG_NR"`). */
  readonly name: string;
  readonly id?: string;
  readonly description?: string;
  /** Part of the table's key (`key`). */
  readonly key?: boolean;
  /** The physical type as text (`datatype "NVARCHAR(10)"`). */
  readonly datatype?: string;
  /** The field the column stores, a field path (`maps`). */
  readonly maps?: DataPath;
  /** A physical foreign key: a `key` column of another table (`references`). */
  readonly references?: SchemaKey;
  /** A DWH-generated key that maps nothing (`surrogate`). */
  readonly surrogate?: boolean;
  /** A validity column of a dimension (`history from | to | current`). */
  readonly history?: HistoryRole;
  readonly caveats?: readonly string[];
}

/**
 * Declares `table <id> "<name>"` in the schema `schema` (spec 1.2), **carrying its columns**, so
 * a new table with its columns (an import's table, a form) is one operation (ADR-0022 update
 * 2026-11-29). It goes beside its id neighbour among the schema's tables, else after the
 * schema's statements; brace-less without statements and columns, else a block: `description`,
 * one `holds` per item, `kind`, `loadsFrom`, `dbt`, one `caveat` per item, then the columns in
 * the given order. Ids are unique per schema (tables) and per table (columns). Not idempotent.
 */
export interface AddTable {
  readonly op: "addTable";
  /** The schema (`schema:<schema>`). */
  readonly schema: SchemaKey;
  /** The physical table name (its display name, `"RECHNUNGSKOPF"`). */
  readonly name: string;
  readonly id?: string;
  readonly description?: string;
  readonly holds?: readonly TableHolding[];
  readonly kind?: TableKind;
  /** The tables it loads from (`schema:<schema>.<table>`). */
  readonly loadsFrom?: readonly SchemaKey[];
  /** The table's dbt model (`dbt "fct_sales"`). */
  readonly dbt?: string;
  readonly caveats?: readonly string[];
  /** Its columns, in physical order. */
  readonly columns?: readonly NewColumn[];
}

/**
 * Declares a `column` (a `NewColumn`) in the table `table` (`schema:<schema>.<table>`), after the
 * table's last column, else after the table's statements. Not idempotent.
 */
export interface AddColumn extends NewColumn {
  readonly op: "addColumn";
  readonly table: SchemaKey;
}

/**
 * The closed field list of `SetSchemaField` (ADR-0022 update 2026-11-29): one statement of a
 * schema each; `caveats` stands for the repeated `caveat` statements. Append only.
 */
export const SCHEMA_FIELDS = ["database", "landing", "dialect", "caveats"] as const;

export type SchemaField = (typeof SCHEMA_FIELDS)[number];

/**
 * The closed field list of `SetTableField` (ADR-0022 update 2026-11-29): `holds` and `caveats`
 * stand for their repeated statements, `loadsFrom` for the list in its first one. Append only.
 */
export const TABLE_FIELDS = ["holds", "loadsFrom", "dbt", "kind", "caveats"] as const;

export type TableField = (typeof TABLE_FIELDS)[number];

/**
 * The closed field list of `SetColumnField` (ADR-0022 update 2026-11-29): `key` and `surrogate`
 * are flags, `caveats` the repeated `caveat` statements. Append only.
 */
export const COLUMN_FIELDS = [
  "key",
  "datatype",
  "maps",
  "references",
  "surrogate",
  "history",
  "caveats",
] as const;

export type ColumnField = (typeof COLUMN_FIELDS)[number];

/**
 * Sets or clears one field of `SCHEMA_FIELDS` on an existing catalog schema, with
 * `SetMeasureField`'s rules: exactly one field is present; the first statement is replaced or one
 * is inserted in the example's order; a list replaces the list; `null` and the empty list remove
 * the field's statements. The key never changes (invariant 3). Idempotent.
 */
export interface SetSchemaField {
  readonly op: "setSchemaField";
  readonly schema: SchemaKey;
  readonly database?: string | null;
  readonly landing?: SchemaLanding | null;
  readonly dialect?: SqlDialect | null;
  /** Empty removes them. */
  readonly caveats?: readonly string[];
}

/**
 * Sets or clears one field of `TABLE_FIELDS` on an existing table, with `SetSchemaField`'s rules;
 * `holds` is one statement per item. Idempotent.
 */
export interface SetTableField {
  readonly op: "setTableField";
  readonly table: SchemaKey;
  /** Empty removes them. */
  readonly holds?: readonly TableHolding[];
  /** The tables it loads from; empty removes them. */
  readonly loadsFrom?: readonly SchemaKey[];
  readonly dbt?: string | null;
  readonly kind?: TableKind | null;
  /** Empty removes them. */
  readonly caveats?: readonly string[];
}

/**
 * Sets or clears one field of `COLUMN_FIELDS` on an existing column, with `SetSchemaField`'s
 * rules; a flag (`key`, `surrogate`) set to `false` removes every statement of it. Idempotent.
 */
export interface SetColumnField {
  readonly op: "setColumnField";
  readonly column: SchemaKey;
  readonly key?: boolean;
  readonly datatype?: string | null;
  readonly maps?: DataPath | null;
  readonly references?: SchemaKey | null;
  readonly surrogate?: boolean;
  readonly history?: HistoryRole | null;
  /** Empty removes them. */
  readonly caveats?: readonly string[];
}

/** One semantic edit operation, discriminated by `op` (ADR-0022). */
export type EditOperation =
  | SetDescription
  | EnsureDepartment
  | AddRole
  | UpdateRole
  | AddUsage
  | RemoveUsage
  | AddLocalSystem
  | AddLocalInterface
  | AddProcess
  | RemoveDeclaration
  | LinkStep
  | SetLanePerformer
  | RemoveStep
  | SetProcessBpmn
  | MapLocal
  | PromoteLocal
  | SetMaintainedBy
  | SetDepartmentPartOf
  | SetDepartmentSites
  | SetProcessCategory
  | SetProcessCapabilities
  | AddSystem
  | AddInterface
  | AddMasterData
  | AddMasterDataGroup
  | SetElementField
  | SetProperty
  | AddTransactionData
  | SetOrigin
  | AddSite
  | AddCapability
  | SupportCapability
  | RenameProcess
  | AddMeasure
  | AddReport
  | SetMeasureField
  | SetReportField
  | AddField
  | AttributesToFields
  | SetGrain
  | SetPartOf
  | SetSnapshot
  | AddSchema
  | AddTable
  | AddColumn
  | SetSchemaField
  | SetTableField
  | SetColumnField
  | AddValueStream
  | AddStage
  | SetProcessStage
  | AddFollowUp
  | RemoveFollowUp
  | DeclineHandOff
  | RemoveProcess
  | ArchiveProcess
  | RestoreProcess
  | SetProcessReviewStatus
  | AddDocument
  | RenameDocument
  | SetDocumentField
  | RemoveDocument;

/** A stage of a new value stream (`AddValueStream.stages`), in the stream's order. */
export interface NewStage {
  readonly name: string;
  /** The stage's id; default: suggested from `name`, unique in its stream. */
  readonly id?: string;
}

/**
 * Declares a catalog `valueStream` (spec §13, spec 1.3, ADR-0043) with its stages in order, in
 * the catalog file with the most value streams, else `catalog/value-streams.c4v` (created when
 * missing), beside its id neighbour. Catalog only: Experts and admins (planned-path). Not
 * idempotent (a second plan refuses the taken id).
 */
export interface AddValueStream {
  readonly op: "addValueStream";
  readonly name: string;
  /** The value stream's id; default: suggested from `name`. */
  readonly id?: string;
  readonly description?: string;
  /** Its stages in the order of the flow; ids unique in the stream. */
  readonly stages?: readonly NewStage[];
}

/**
 * Adds a `stage` to a value stream (spec 1.3): before `before` (a stage of the same stream), else
 * at its end. The written order is the stage order. Not idempotent.
 */
export interface AddStage {
  readonly op: "addStage";
  readonly valueStream: ValueStreamKey;
  readonly name: string;
  /** The stage's id; default: suggested from `name`, unique in the stream. */
  readonly id?: string;
  /** The stage the new one goes before; absent: at the end. */
  readonly before?: StageKey;
}

/**
 * Sets (a stage) or clears (`null`) a process's place on one value stream (spec 1.3): the process's
 * `stage` lines of that stream become the one given, or are removed. A department operation: the
 * process's own folder (planned-path), the catalog stage read-only. Idempotent.
 */
export interface SetProcessStage {
  readonly op: "setProcessStage";
  readonly process: ProcessKey;
  readonly valueStream: ValueStreamKey;
  /** A stage of `valueStream`, or `null` to take the process off the stream. */
  readonly stage: StageKey | null;
}

/**
 * Names `followUp` in the process's `triggers` (spec 1.3): appended to its first `triggers`
 * statement, else a new one; a `notTriggers` of the same process is removed (answering a hint
 * either way). Any department's process, read-only. Idempotent.
 */
export interface AddFollowUp {
  readonly op: "addFollowUp";
  readonly process: ProcessKey;
  readonly followUp: ProcessKey;
}

/** Removes `followUp` from every `triggers` of the process (spec 1.3). Idempotent. */
export interface RemoveFollowUp {
  readonly op: "removeFollowUp";
  readonly process: ProcessKey;
  readonly followUp: ProcessKey;
}

/**
 * Declines the hand-off hint for `followUp` for good (ADR-0043 §5): names it in the process's
 * `notTriggers` (appended to the first, else a new statement); a `triggers` of the same process
 * is removed. Idempotent.
 */
export interface DeclineHandOff {
  readonly op: "declineHandOff";
  readonly process: ProcessKey;
  readonly followUp: ProcessKey;
}

/**
 * Deletes a department's process (ADR-0022 update 2026-12-06): its declaration with its steps,
 * lanes, statements and comments, and the `.bpmn` file it links when the workspace has it and no
 * other process links it. References to it (other processes' `triggers` and `notTriggers`, the
 * `calls` of their steps) stay and break, so the "no new errors" gate refuses the delete, unless `removeReferences` takes the
 * own department's out in the same change; another department's are that department's to remove.
 * A department operation: the process's own folder (planned-path). Not idempotent.
 */
export interface RemoveProcess extends LastLineAnswer {
  readonly op: "removeProcess";
  readonly process: ProcessKey;
  /**
   * Also removes the process from the `triggers` and `notTriggers` of the other processes declared
   * in its department's folder, and the `calls` of their steps that name it (the step stays).
   * Absent or `false`: they stay.
   */
  readonly removeReferences?: boolean;
}

/**
 * Archives a department's process (ADR-0022 update 2026-12-06, #272; ADR-0009 update 2026-12-06):
 * sets its `properties` entry `lifecycle` to `end_of_life` (the first entry's value replaced,
 * else an entry added, else a `properties` block). Its files, steps and history stay; it leaves
 * the process list, the map and the hand-offs (`isArchivedProcess`). A department operation: the
 * process's own folder (planned-path). Idempotent.
 */
export interface ArchiveProcess {
  readonly op: "archiveProcess";
  readonly process: ProcessKey;
}

/**
 * Restores an archived process (ADR-0022 update 2026-12-06, #272): removes its `lifecycle`
 * entries, and a `properties` block left empty, when the first one says `end_of_life`; a process
 * that is not archived is left as it is. `lifecycle_until` stays. A department operation, as
 * `archiveProcess`. Idempotent.
 */
export interface RestoreProcess {
  readonly op: "restoreProcess";
  readonly process: ProcessKey;
}

/**
 * Sets (a status) or removes (`null`) a process's review status, its `review_status` property
 * (ADR-0022 update 2026-12-12, #402; ADR-0009 update 2026-12-12): the first entry's value replaced,
 * else an entry added, else a `properties` block; `null` removes every entry and a `properties`
 * block left empty. A department operation: the process's own folder (planned-path). Refused on
 * an archived process (`archived_process`). Experts, admins and the department's KeyUsers also
 * commit it directly over the server's route `setProcessReviewStatus`, which plans this one
 * operation itself and asks `authorizeChange` with the `reviewStatus` exception (ADR-0046); in a
 * batch it is a department operation like the others. Idempotent.
 */
export interface SetProcessReviewStatus {
  readonly op: "setProcessReviewStatus";
  readonly process: ProcessKey;
  readonly status: ReviewStatus | null;
}

/**
 * The person's answer for the documents that lose their last `describes` line with a step or a process
 * (ADR-0049 §3, #562): each goes with it or stays for the department. The lines themselves always go. A
 * document named by neither list is refused with `documents_unanswered`; one that keeps another line, or
 * never had one of these, needs no answer, and an answer for it changes nothing. In both lists: it stays.
 */
export interface LastLineAnswer {
  /** These documents stay and belong to the department as a whole. */
  readonly keepDocuments?: readonly DocumentKey[];
  /** These documents go, with their Markdown files that no other document names. */
  readonly removeDocuments?: readonly DocumentKey[];
}

/**
 * Declares `document <id> "<name>"` (spec §13, ADR-0049; ADR-0022 update 2026-12-27) with its `kind`, its
 * `file` or its `url`, and one `describes` line per target. In a department it goes directly after the
 * process its first target names, without a target before the first declaration of the block that declares the
 * department. In the catalog it goes after the system (a module's system) or the interface its first target
 * names, without a target before the first declaration of the first file, by path, that declares a system. Always
 * into an existing file.
 *
 * The text itself comes with the operation as an extra change at `file` (the edit routes' `extraChanges`), so
 * both are one commit or proposal; without it the gate reports the missing text (C4V-DOC-001). Not idempotent.
 */
export interface AddDocument {
  readonly op: "addDocument";
  /** The owning department; absent in the catalog (Experts, planned-path). */
  readonly department?: OrgKey;
  readonly name: string;
  /** The document's id; default: suggested from `name`, unique in its department or the catalog. */
  readonly id?: string;
  /** `work_instruction` or `test_case` in a department, `system_guide` in the catalog. */
  readonly kind: DocumentKind;
  /** Exactly one of `file` and `url`: the workspace path of the text, below the document's own folder. */
  readonly file?: string;
  /** The address of a text that stays in another system. */
  readonly url?: string;
  readonly describes?: readonly DocumentTarget[];
}

/** Sets a document's display name; its key and its file stay. Idempotent. */
export interface RenameDocument {
  readonly op: "renameDocument";
  readonly document: DocumentKey;
  readonly name: string;
}

/** The closed field list of `SetDocumentField` (ADR-0022 update 2026-12-27). Append only. */
export const DOCUMENT_FIELDS = ["kind", "file", "url", "describes"] as const;

export type DocumentField = (typeof DOCUMENT_FIELDS)[number];

/**
 * Sets one field of `DOCUMENT_FIELDS` on an existing document, with `SetMeasureField`'s rules: exactly one
 * field is present. `file` and `url` replace each other, since a document has exactly one of them; a Markdown
 * file that no document names afterwards is deleted. `describes` replaces the list: a line that stays keeps its place
 * and its comments. Idempotent.
 */
export interface SetDocumentField {
  readonly op: "setDocumentField";
  readonly document: DocumentKey;
  readonly kind?: DocumentKind;
  readonly file?: string;
  readonly url?: string;
  /** Empty: the document belongs to the department, or the systems, as a whole. */
  readonly describes?: readonly DocumentTarget[];
}

/**
 * Removes a document: its declaration with its comments, and its Markdown file unless another document names it.
 * Not idempotent.
 */
export interface RemoveDocument {
  readonly op: "removeDocument";
  readonly document: DocumentKey;
}

/** Maximum UTF-16 code units in one interview fallback (bounded before parsing). */
export const INTERVIEW_TEXT_MAX_LENGTH = 20_000;

/** The interview-only fallback; ordinary EditOperation intentionally excludes it. */
export interface WriteDepartmentText {
  readonly op: "writeDepartmentText";
  readonly path: string;
  readonly mode: "create" | "append";
  readonly text: string;
}

export type InterviewOperation = EditOperation | WriteDepartmentText;
export const INTERVIEW_OPERATION_KINDS = [...EDIT_OPERATION_KINDS, "writeDepartmentText"] as const;
export type InterviewOperationKind = (typeof INTERVIEW_OPERATION_KINDS)[number];

/** The variant of an operation name. */
export type EditOperationOf<K extends EditOperationKind> = Extract<EditOperation, { op: K }>;

/** A value of a summary or failure param: keys and plain values, no prose. */
export type EditParam = string | number | boolean | readonly string[];

/** Params named like `packages/i18n`'s placeholders; element keys, never display names. */
export type EditParams = Readonly<Record<string, EditParam>>;

/**
 * What an operation does, without text: rendered through `packages/i18n` (`edit.summary.<op>`)
 * in the reader's locale, in the preview, the review and the interview's confirmation.
 */
export interface OperationSummary {
  readonly op: InterviewOperationKind;
  readonly params: EditParams;
}

/**
 * Why a planner refuses an operation. Closed list; append only (`invalid_text` comes with
 * `writeDepartmentText`).
 */
export const EDIT_FAILURE_REASONS = [
  /** A named element, step, lane, usage or file does not exist. */
  "not_found",
  /** The element exists but is of a kind the operation does not accept. */
  "wrong_kind",
  /** The element is not declared in a department (catalog), or not as `local`. */
  "not_department_owned",
  /** The new id is declared already; `params.suggestion` holds a free one. */
  "id_taken",
  /** A file the plan would edit has a syntax error (`dsl`'s `isSyntaxError`). */
  "file_has_errors",
  /** A promote would leave a catalog element pointing at a department's local element. */
  "depends_on_local",
  /** A map would drop parts that are still referenced. */
  "part_references",
  /** No reference text resolves to the key from that position (shadowed by a local id). */
  "shadowed_reference",
  /** The variant has no planner (yet). */
  "unsupported_operation",
  /** The new id is malformed or a reserved DSL keyword. */
  "invalid_id",
  /** A new process step needs a nonblank display name. */
  "name_required",
  /** Interview text is empty, oversized, an invalid mode or does not parse. */
  "invalid_text",
  /** Create cannot replace a file present on the original draft base. */
  "file_exists",
  /**
   * A local that a map or promote would delete or move is declared more than once (C4V-ID-001):
   * the plan would leave or lose a copy; one copy goes first.
   */
  "duplicate_declaration",
  /** The process is archived (`lifecycle "end_of_life"`): its review status is not set (#402). */
  "archived_process",
  /**
   * The workspace declares its own `propertyScale review_status`: the built-in statuses would be
   * values outside it (C4V-VAL-003), so the status route refuses (#424).
   */
  "own_review_scale",
  /**
   * Removing a step or a process takes the last `describes` line of the documents `params.documents`, and the
   * operation does not say whether they stay or go (`LastLineAnswer`, #562).
   */
  "documents_unanswered",
] as const;

export type EditFailureReason = (typeof EDIT_FAILURE_REASONS)[number];

/**
 * A refused operation: a planner succeeds completely or returns this, never partial edits. Shown
 * through `packages/i18n` like a diagnostic (`params` hold keys and plain values).
 */
export interface EditFailure {
  readonly reason: EditFailureReason;
  readonly params: EditParams;
}
