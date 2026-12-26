/**
 * Builders for hand-made models in tests, without the DSL.
 *
 * - Builders take ids and dot paths, not keys: `system("erp")`, `module("erp.pps")`,
 *   `role("vertrieb.innendienst")`. Parts get their `parent` from the path.
 * - References are paths in the namespace the position expects (`owner: "it"` → `org:it`,
 *   `carries: ["material.dispo"]` → `data:material.dispo`) or full keys
 *   (`performer: "element:kunde"`).
 * - Options mirror the DSL keywords (`leading`, `kind`, step `role`/`actor`/`department`), except
 *   `businessKey` for the DSL `key` statement.
 * - Like in the DSL, bare relationship endpoints are parts of their system (`app` → `erp.app`)
 *   and bare step/lane roles are roles of the process's department (`einkaeufer` →
 *   `einkauf.einkaeufer`).
 * - `local: true` declares the element in the department named by the first path segment:
 *   `system("einkauf.lieferantenbewertung", { local: true })`. Its owner defaults to that
 *   department.
 * - Provenance defaults to line 0 of a file like the example workspace's (`catalog/systems.c4v`,
 *   `departments/<id>/<id>.c4v`); override with `file` and `line`.
 * - Defaults follow the DSL: system and asset levels by category/kind, name = id.
 *
 * `model(...)` assembles a `CompanyModel`, `partialModel(file, ...)` a per-file `PartialModel`.
 */

import {
  type Actor,
  type Asset,
  type AssetKind,
  type AttributeGroup,
  type Capability,
  type CommonAttributes,
  type Company,
  type CompanyModel,
  type Component,
  type Container,
  compareElementKeys,
  type DataField,
  type DataPath,
  type Department,
  type DepartmentContribution,
  type DocumentKind,
  type DocumentTarget,
  defaultAssetLevel,
  defaultSystemLevel,
  type ElementKey,
  type ElementKind,
  elementKey,
  type FilterOperator,
  type HistoryRole,
  type Interface,
  type IsaLevel,
  isElementKey,
  type LegalEntity,
  type MasterData,
  type Measure,
  type MeasureAggregation,
  type MeasureDirection,
  type MeasureFormula,
  type ModelDocument,
  type ModelElement,
  type Module,
  type Namespace,
  type OrgDimension,
  type OrgKey,
  type OverTimeAggregation,
  type PartialModel,
  type PerformerKey,
  type PhysicalColumn,
  type PhysicalSchema,
  type PhysicalTable,
  type Process,
  type ProcessCategory,
  type ProcessLane,
  type ProcessStep,
  type Provenance,
  type Relationship,
  type Report,
  type Role,
  type Site,
  type SourceRange,
  type SqlDialect,
  type Stage,
  type System,
  type TableKind,
  type TransactionData,
  type Trigger,
  type Usage,
  type ValueStream,
  type ValueStreamTarget,
  type Zone,
} from "@c4visual/model";

// ---------------------------------------------------------------------------------------------
// Options

/** Where the declaration is. */
export interface At {
  readonly file?: string;
  /** Zero-based line of the declaration. Default 0. */
  readonly line?: number;
}

/** Common attributes (spec §5) plus the display name and location. */
export interface CommonOptions extends At {
  /** Display name. Default: the id. */
  readonly name?: string;
  readonly description?: string;
  readonly tags?: readonly string[];
  readonly url?: string;
  readonly properties?: Readonly<Record<string, string>>;
}

export interface LocalOption {
  /** Declared with `local` in the department named by the first path segment. */
  readonly local?: boolean;
}

/** A `uses` target, optionally with the statement's purpose. */
export type UsageSpec = string | { readonly target: string; readonly purpose?: string };

/** Exactly one performer, as in a lane, or none, as allowed for a step. */
export interface PerformerOptions {
  readonly role?: string;
  readonly actor?: string;
  readonly department?: string;
}

export interface DepartmentOptions extends CommonOptions {
  readonly partOf?: string;
  readonly sites?: readonly string[];
  readonly uses?: readonly UsageSpec[];
}

export interface SystemOptions extends CommonOptions, LocalOption {
  readonly category?: string;
  readonly vendor?: string;
  readonly owner?: string;
  /** Default: `defaultSystemLevel(category)`. */
  readonly level?: IsaLevel;
  readonly sites?: readonly string[];
  readonly supports?: readonly string[];
  readonly external?: boolean;
  readonly relationships?: readonly RelationshipSpec[];
}

export interface RelationshipSpec extends CommonOptions {
  /** A part of the system (`app`) or a dot path / key. */
  readonly source: string;
  readonly target: string;
  readonly label?: string;
  readonly technology?: string;
}

export interface GroupOptions extends CommonOptions, LocalOption {
  readonly leading?: string | readonly string[];
  readonly maintainedBy?: readonly string[];
  readonly consumers?: readonly string[];
  readonly attributes?: readonly string[];
}

export interface MasterDataOptions extends GroupOptions, DescribedOptions {
  /** The DSL `key` statement. */
  readonly businessKey?: string;
  readonly owner?: string;
}

/** `aliases` and `caveat` of objects and fields (spec 1.1). */
export interface DescribedOptions {
  readonly aliases?: readonly string[];
  readonly caveats?: readonly string[];
}

export interface FieldOptions
  extends CommonOptions,
    LocalOption,
    DescribedOptions,
    FieldAttributeOptions {
  /** The attribute group, by its id below the object (`dispo`); absent: object level. */
  readonly group?: string;
}

/** A field's attributes (spec 1.1): `type`, `key`, `unit`, `value`, `references`. */
export interface FieldAttributeOptions {
  readonly type?: DataField["type"];
  /** The `key` flag (`keyField`). */
  readonly key?: boolean;
  /** A literal unit (`unit "EUR"`). */
  readonly unit?: string;
  /**
   * The unit's field of the same record, by its id (`waehrung`), or of a header by its path
   * (`rechnung.waehrung`, spec 1.1).
   */
  readonly unitField?: string;
  readonly values?: DataField["values"];
  /** The referenced object, by its path (`kunde`). */
  readonly references?: string;
}

export interface InterfaceOptions extends CommonOptions, LocalOption {
  readonly bidirectional?: boolean;
  readonly protocol?: string;
  readonly format?: string;
  readonly trigger?: Exclude<Trigger["kind"], "schedule"> | { readonly schedule: string };
  readonly middleware?: string;
  readonly carries?: readonly string[];
  readonly owner?: string;
}

export interface StepSpec extends CommonOptions, PerformerOptions {
  readonly id: string;
  readonly system?: string;
  readonly reads?: readonly string[];
  readonly writes?: readonly string[];
  readonly via?: readonly string[];
  readonly manual?: boolean;
  /** `calls` (spec 1.5): a process id. */
  readonly calls?: string;
}

export interface LaneSpec extends At, PerformerOptions {
  readonly id: string;
}

export interface ProcessOptions extends CommonOptions {
  /** The declaring department. */
  readonly department: string;
  readonly category?: ProcessCategory;
  readonly bpmnFile?: string;
  readonly capabilities?: readonly string[];
  readonly lanes?: readonly LaneSpec[];
  readonly steps?: readonly StepSpec[];
  /** `stage` (spec 1.3): stage paths `<stream>.<stage>`. */
  readonly stages?: readonly string[];
  /** `triggers` (spec 1.3): process ids. */
  readonly triggers?: readonly string[];
  /** `notTriggers` (spec 1.3): process ids. */
  readonly notTriggers?: readonly string[];
}

export interface MeasureOptions extends CommonOptions {
  /** The declaring department. */
  readonly department: string;
  readonly unit?: string;
  readonly direction?: MeasureDirection;
  readonly targetValue?: string;
  readonly aliases?: readonly string[];
  readonly caveats?: readonly string[];
  readonly questions?: readonly string[];
  /**
   * `from`: a field key (`field:rechnung.nettowert`), a data key, or the path of a data object
   * (`kundenauftrag` → `data:kundenauftrag`).
   */
  readonly from?: string;
  readonly aggregation?: MeasureAggregation;
  /**
   * `time`: a field path (`PathOption`): a field's path (`rechnung.datum` →
   * `["field:rechnung.datum"]`) or key, or a list of them, one per segment.
   */
  readonly time?: PathOption;
  readonly overTime?: OverTimeAggregation;
  /** `by`: field paths (`PathOption`). */
  readonly by?: readonly PathOption[];
  /** `where`: filters over field paths; `operator` defaults to `in`. */
  readonly where?: readonly {
    readonly path: PathOption;
    readonly operator?: FilterOperator;
    readonly values: readonly string[];
  }[];
  /** `unit <path>`: a field path (`PathOption`). */
  readonly unitPath?: PathOption;
  /** `formula`, as the model holds it (`MeasureFormula`, operands by key). */
  readonly formula?: MeasureFormula;
}

/**
 * A field path (spec 1.1): one field (`rechnung.datum` or `field:rechnung.datum`) or the fields of
 * its segments in order (`["rechnung.kunde", "kunde.branche"]`).
 */
export type PathOption = string | readonly string[];

export interface ReportOptions extends CommonOptions {
  /** The declaring department. */
  readonly department: string;
  /** The tool: a path (`erp`, `einkauf.liste`) or a key. */
  readonly system?: string;
  /** Measure ids or keys. */
  readonly measures?: readonly string[];
  /** Keys of departments, roles and actors (`org:vertrieb`, `role:vertrieb.innendienst`). */
  readonly recipients?: readonly PerformerKey[];
  readonly trigger?: Exclude<Trigger["kind"], "schedule"> | { readonly schedule: string };
  readonly aliases?: readonly string[];
}

// ---------------------------------------------------------------------------------------------
// Models

type Item<T> = T | readonly T[];

/** A `CompanyModel` from elements (or arrays of them), stored in key order. */
export function model(...items: readonly Item<ModelElement>[]): CompanyModel {
  const elements = items.flat().sort((a, b) => compareElementKeys(a.key, b.key));
  const index: Record<string, ModelElement> = {};
  for (const element of elements) {
    if (Object.hasOwn(index, element.key)) {
      throw new Error(`Duplicate key ${element.key} in test model`);
    }
    index[element.key] = element;
  }
  return { elements: index as CompanyModel["elements"] };
}

/**
 * A `PartialModel` for `file`, in the given order. Moves every element and contribution (and their
 * steps, lanes and relationships) into `file`.
 */
export function partialModel(
  file: string,
  ...items: readonly Item<ModelElement | DepartmentContribution>[]
): PartialModel {
  const elements: ModelElement[] = [];
  const contributions: DepartmentContribution[] = [];
  for (const item of items.flat()) {
    if ("kind" in item) elements.push(moveToFile(item, file));
    else contributions.push({ ...item, provenance: { ...item.provenance, file } });
  }
  return { file, elements, contributions };
}

function moveToFile(element: ModelElement, file: string): ModelElement {
  const provenance = { ...element.provenance, file };
  switch (element.kind) {
    case "system":
      return {
        ...element,
        provenance,
        relationships: element.relationships.map((r) => ({
          ...r,
          provenance: { ...r.provenance, file },
        })),
      };
    case "process":
      return {
        ...element,
        provenance,
        lanes: element.lanes.map((l) => ({ ...l, provenance: { ...l.provenance, file } })),
        steps: element.steps.map((s) => ({ ...s, provenance: { ...s.provenance, file } })),
      };
    default:
      return { ...element, provenance };
  }
}

// ---------------------------------------------------------------------------------------------
// org

export function company(id: string, options: CommonOptions = {}): Company {
  return base("company", "org", id, options);
}

export function legalEntity(id: string, options: CommonOptions = {}): LegalEntity {
  return base("legalEntity", "org", id, options);
}

export function site(
  id: string,
  options: CommonOptions & { readonly city?: string; readonly legalEntity?: string } = {},
): Site {
  return compact({
    ...base("site", "org", id, options),
    city: options.city,
    legalEntity: optionalRef("org", options.legalEntity),
  });
}

export function department(id: string, options: DepartmentOptions = {}): Department {
  return {
    ...base("department", "org", id, options, { department: id }),
    ...departmentFields(options),
  };
}

/**
 * A nameless `department <id> { … }` block in another file of the department's folder (default
 * `departments/<id>/contribution.c4v`).
 */
export function contribution(
  departmentId: string,
  options: Omit<DepartmentOptions, "name"> = {},
): DepartmentContribution {
  const at = { ...options, file: options.file ?? `departments/${departmentId}/contribution.c4v` };
  return {
    department: elementKey("org", departmentId),
    ...departmentFields(options),
    ...common(options),
    provenance: provenance("department", at, { department: departmentId }),
  };
}

function departmentFields(options: DepartmentOptions) {
  return compact({
    partOf: optionalRef("org", options.partOf),
    sites: refs("org", options.sites),
    uses: usages(options.uses),
  });
}

// ---------------------------------------------------------------------------------------------
// element

export function actor(
  id: string,
  options: CommonOptions & { readonly uses?: readonly UsageSpec[] } = {},
): Actor {
  return { ...base("actor", "element", id, options), uses: usages(options.uses) };
}

export function system(path: string, options: SystemOptions = {}): System {
  const scope = localScope(path, options);
  const element = base("system", "element", path, options, scope);
  return compact({
    ...element,
    category: options.category,
    vendor: options.vendor,
    owner: optionalRef("org", options.owner) ?? localOwner(scope),
    level: options.level ?? defaultSystemLevel(options.category),
    sites: refs("org", options.sites),
    supports: refs("capability", options.supports),
    external: options.external ?? false,
    relationships: (options.relationships ?? []).map((spec) =>
      relationship(path, spec, element.provenance),
    ),
  });
}

function relationship(
  systemPath: string,
  spec: RelationshipSpec,
  parent: Provenance,
): Relationship {
  const endpoint = (value: string) =>
    value.includes(".") || value.includes(":")
      ? ref("element", value)
      : elementKey("element", systemPath, value);
  return compact({
    source: endpoint(spec.source),
    target: endpoint(spec.target),
    label: spec.label,
    technology: spec.technology,
    ...common(spec),
    provenance: nested(parent, spec),
  });
}

export function module(
  path: string,
  options: CommonOptions & LocalOption & { readonly supports?: readonly string[] } = {},
): Module {
  return {
    ...part("module", "element", path, options),
    supports: refs("capability", options.supports),
  };
}

export function container(
  path: string,
  options: CommonOptions & LocalOption & { readonly technology?: string } = {},
): Container {
  return compact({
    ...part("container", "element", path, options),
    technology: options.technology,
  });
}

export function component(
  path: string,
  options: CommonOptions & LocalOption & { readonly technology?: string } = {},
): Component {
  return compact({
    ...part("component", "element", path, options),
    technology: options.technology,
  });
}

export function zone(
  id: string,
  options: CommonOptions & { readonly site?: string; readonly level?: IsaLevel } = {},
): Zone {
  return compact({
    ...base("zone", "element", id, options),
    site: optionalRef("org", options.site),
    level: options.level,
  });
}

export function asset(
  id: string,
  options: CommonOptions & {
    readonly kind?: AssetKind;
    readonly zone?: string;
    /** Default: `defaultAssetLevel(kind)`. */
    readonly level?: IsaLevel;
    readonly vendor?: string;
  } = {},
): Asset {
  return compact({
    ...base("asset", "element", id, options),
    assetKind: options.kind,
    zone: optionalRef("element", options.zone),
    level: options.level ?? defaultAssetLevel(options.kind),
    vendor: options.vendor,
  });
}

// ---------------------------------------------------------------------------------------------
// data

export function masterData(path: string, options: MasterDataOptions = {}): MasterData {
  const scope = localScope(path, options);
  return compact({
    ...base("masterData", "data", path, options, scope),
    businessKey: options.businessKey,
    owner: optionalRef("org", options.owner) ?? localOwner(scope),
    ...groupFields(options),
    ...described(options),
  });
}

/**
 * A field of an object, by `<object>.<field>` (`field("material.nummer", { group: "dispo" })`):
 * keyed per object, its `group` (an id below the object) is its containment only. A local object's
 * field is `field("einkauf.bewertung.note", { local: true })`.
 */
export function field(path: string, options: FieldOptions = {}): DataField {
  const element = part("field", "field", path, options);
  const object = path.slice(0, path.lastIndexOf("."));
  return compact({
    ...element,
    parent: elementKey("data", object),
    group: options.group === undefined ? undefined : elementKey("data", object, options.group),
    ...described(options),
    ...fieldAttributes(object, options),
  });
}

/** The attributes of a field of `object` (its path), defaults as the builder writes them. */
function fieldAttributes(object: string, options: FieldAttributeOptions) {
  return {
    type: options.type,
    keyField: options.key ?? false,
    unit: options.unit,
    unitField:
      options.unitField === undefined
        ? undefined
        : options.unitField.includes(".")
          ? elementKey("field", options.unitField)
          : elementKey("field", object, options.unitField),
    values: [...(options.values ?? [])],
    references: optionalRef("data", options.references),
  };
}

function described(options: DescribedOptions) {
  return { aliases: [...(options.aliases ?? [])], caveats: [...(options.caveats ?? [])] };
}

/**
 * A physical schema (spec 1.2): `schema("erp_dbo", { name: "dbo", system: "erp.db" })`. Its
 * `name` is the physical schema name.
 */
export function schema(
  id: string,
  options: CommonOptions & {
    readonly system?: string;
    readonly database?: string;
    readonly landing?: readonly [database: string, schema: string];
    readonly dialect?: SqlDialect;
    readonly caveats?: readonly string[];
  } = {},
): PhysicalSchema {
  return compact({
    ...base("schema", "schema", id, options),
    system: optionalRef("element", options.system),
    database: options.database,
    landing:
      options.landing === undefined
        ? undefined
        : { database: options.landing[0], schema: options.landing[1] },
    dialect: options.dialect,
    caveats: [...(options.caveats ?? [])],
  });
}

/**
 * A table of a schema: `table("erp_dbo.rechnungskopf", { name: "RECHNUNGSKOPF", holds:
 * ["rechnung"] })`. `holds` takes data paths or keys, `holdsOrg` the org dimensions, `kind` the
 * table's `kind` (`date`), `loadsFrom` table paths (`"erp_dbo.rechnungskopf"`) and `dbt` its dbt
 * model.
 */
export function table(
  path: string,
  options: CommonOptions & {
    readonly holds?: readonly string[];
    readonly holdsOrg?: readonly OrgDimension[];
    readonly kind?: TableKind;
    readonly loadsFrom?: readonly string[];
    readonly dbt?: string;
    readonly caveats?: readonly string[];
  } = {},
): PhysicalTable {
  return compact({
    ...part("table", "schema", path, options),
    holds: refs("data", options.holds),
    holdsOrg: [...(options.holdsOrg ?? [])],
    tableKind: options.kind,
    loadsFrom: refs("schema", options.loadsFrom),
    dbt: options.dbt,
    caveats: [...(options.caveats ?? [])],
  });
}

/**
 * A column of a table: `column("erp_dbo.rechnungskopf.nummer", { name: "RECHNUNG_NR", key: true,
 * maps: "rechnung.nummer" })`. `maps` is a field path (`PathOption`, the header segment left
 * out); `mapsLine` the line it is written from through its header; `references` the column a
 * physical foreign key points to (`"bi_mart.dim_kunde.kunde_key"`).
 */
export function column(
  path: string,
  options: CommonOptions & {
    readonly key?: boolean;
    readonly datatype?: string;
    readonly maps?: PathOption;
    readonly mapsLine?: string;
    readonly references?: string;
    readonly surrogate?: boolean;
    readonly history?: HistoryRole;
    readonly caveats?: readonly string[];
  } = {},
): PhysicalColumn {
  return compact({
    ...part("column", "schema", path, options),
    keyColumn: options.key ?? false,
    datatype: options.datatype,
    maps: optionalPath(options.maps),
    mapsLine: optionalRef("data", options.mapsLine),
    references: optionalRef("schema", options.references),
    surrogate: options.surrogate ?? false,
    history: options.history,
    caveats: [...(options.caveats ?? [])],
  });
}

/** An attribute group: `group("material.dispo", { leading: "erp" })`. */
export function group(path: string, options: GroupOptions = {}): AttributeGroup {
  return {
    ...part("attributeGroup", "data", path, options),
    ...groupFields(options),
  };
}

function groupFields(options: GroupOptions) {
  const leading = options.leading;
  return {
    leadingSystems: refs("element", typeof leading === "string" ? [leading] : leading),
    maintainedBy: refs("org", options.maintainedBy),
    consumers: refs("element", options.consumers),
    attributes: [...(options.attributes ?? [])],
  };
}

/** Transaction data's structure (spec 1.1): the `grain` label, its header and `snapshot`. */
export interface TransactionStructureOptions {
  readonly grain?: string;
  /** The header, by its path (`rechnung`). */
  readonly partOf?: string;
  readonly snapshot?: TransactionData["snapshot"];
}

export function transactionData(
  path: string,
  options: CommonOptions &
    LocalOption &
    DescribedOptions &
    TransactionStructureOptions & { readonly origin?: string } = {},
): TransactionData {
  return compact({
    ...base("transactionData", "data", path, options, localScope(path, options)),
    origin: optionalRef("element", options.origin),
    grain: options.grain,
    partOf: optionalRef("data", options.partOf),
    snapshot: options.snapshot,
    ...described(options),
  });
}

// ---------------------------------------------------------------------------------------------
// interface, capability, process, role

/** An interface (`interface` is a reserved word): `iface("erp_mes", "erp", "mes", { … })`. */
export function iface(
  path: string,
  source: string,
  target: string,
  options: InterfaceOptions = {},
): Interface {
  const scope = localScope(path, options);
  const trigger = options.trigger;
  return compact({
    ...base("interface", "interface", path, options, scope),
    source: ref("element", source),
    target: ref("element", target),
    bidirectional: options.bidirectional ?? false,
    protocol: options.protocol,
    format: options.format,
    trigger:
      trigger === undefined
        ? undefined
        : typeof trigger === "string"
          ? { kind: trigger }
          : { kind: "schedule" as const, schedule: trigger.schedule },
    middleware: optionalRef("element", options.middleware),
    carries: refs("data", options.carries),
    owner: optionalRef("org", options.owner) ?? localOwner(scope),
  });
}

export function capability(
  id: string,
  options: CommonOptions & { readonly parent?: string } = {},
): Capability {
  return compact({
    ...base("capability", "capability", id, options),
    parent: optionalRef("capability", options.parent),
  });
}

/**
 * The target of a value stream or a stage (spec 1.4): systems by id (`erp`), categories as
 * written. Every list defaults to empty.
 */
export interface TargetOptions {
  readonly expectsCategories?: readonly string[];
  readonly expectsSystems?: readonly string[];
  readonly avoidsCategories?: readonly string[];
  readonly avoidsSystems?: readonly string[];
  readonly guidelines?: readonly string[];
}

function targetOf(options: TargetOptions): ValueStreamTarget {
  return {
    expectsCategories: options.expectsCategories ?? [],
    expectsSystems: (options.expectsSystems ?? []).map((id) => elementKey("element", id)),
    avoidsCategories: options.avoidsCategories ?? [],
    avoidsSystems: (options.avoidsSystems ?? []).map((id) => elementKey("element", id)),
    guidelines: options.guidelines ?? [],
  };
}

/** `valueStream` (spec 1.3): a catalog value stream, with its target (spec 1.4). */
export function valueStream(id: string, options: CommonOptions & TargetOptions = {}): ValueStream {
  return { ...base("valueStream", "valueStream", id, options), ...targetOf(options) };
}

/** `stage` (spec 1.3): `path` is `<stream>.<stage>`; `order` its position in the stream. */
export function stage(
  path: string,
  order: number,
  options: CommonOptions & TargetOptions = {},
): Stage {
  const dot = path.lastIndexOf(".");
  if (dot < 0) throw new Error(`A stage needs a dot path (<stream>.<stage>): "${path}"`);
  return {
    ...base("stage", "stage", path, options),
    parent: elementKey("valueStream", path.slice(0, dot)),
    order,
    ...targetOf(options),
  };
}

export function process(id: string, options: ProcessOptions): Process {
  const dept = options.department;
  const element = base("process", "process", id, options, { department: dept });
  const performer = (spec: PerformerOptions) => performerKey(spec, dept);
  return compact({
    ...element,
    department: elementKey("org", dept),
    category: options.category,
    bpmnFile: options.bpmnFile,
    capabilities: refs("capability", options.capabilities),
    stages: refs("stage", options.stages),
    triggers: refs("process", options.triggers),
    notTriggers: refs("process", options.notTriggers),
    lanes: (options.lanes ?? []).map((lane): ProcessLane => {
      const key = performer(lane);
      if (key === undefined) throw new Error(`Lane ${lane.id} needs a role, actor or department`);
      return { id: lane.id, performer: key, provenance: nested(element.provenance, lane) };
    }),
    steps: (options.steps ?? []).map(
      (step): ProcessStep =>
        compact({
          id: step.id,
          name: step.name,
          system: optionalRef("element", step.system),
          reads: refs("data", step.reads),
          writes: refs("data", step.writes),
          via: refs("interface", step.via),
          performer: performer(step),
          manual: step.manual ?? false,
          calls: optionalRef("process", step.calls),
          ...common(step),
          provenance: nested(element.provenance, step),
        }),
    ),
  });
}

/** A measure: `measure("nettoumsatz", { department: "controlling", aliases: ["Umsatz"] })`. */
export function measure(id: string, options: MeasureOptions): Measure {
  const dept = options.department;
  return compact({
    ...base("measure", "measure", id, options, { department: dept }),
    department: elementKey("org", dept),
    unit: options.unit,
    direction: options.direction,
    targetValue: options.targetValue,
    aliases: [...(options.aliases ?? [])],
    caveats: [...(options.caveats ?? [])],
    questions: [...(options.questions ?? [])],
    from:
      options.from === undefined
        ? undefined
        : options.from.startsWith("field:")
          ? ref("field", options.from)
          : ref("data", options.from),
    aggregation: options.aggregation,
    time: optionalPath(options.time),
    overTime: options.overTime,
    by: (options.by ?? []).map(path),
    where: (options.where ?? []).map((filter) => ({
      path: path(filter.path),
      operator: filter.operator ?? "in",
      values: [...filter.values],
    })),
    unitPath: optionalPath(options.unitPath),
    formula: options.formula,
  });
}

/** The keys of a field path option (`PathOption`). */
function path(option: PathOption): DataPath {
  return (typeof option === "string" ? [option] : option).map((field) => ref("field", field));
}

function optionalPath(option: PathOption | undefined): DataPath | undefined {
  return option === undefined ? undefined : path(option);
}

/** A report: `report("monatsbericht", { department: "controlling", system: "bi" })`. */
export function report(id: string, options: ReportOptions): Report {
  const dept = options.department;
  const trigger = options.trigger;
  return compact({
    ...base("report", "report", id, options, { department: dept }),
    department: elementKey("org", dept),
    system: optionalRef("element", options.system),
    measures: refs("measure", options.measures),
    recipients: [...(options.recipients ?? [])],
    trigger:
      trigger === undefined
        ? undefined
        : typeof trigger === "string"
          ? { kind: trigger }
          : { kind: "schedule" as const, schedule: trigger.schedule },
    aliases: [...(options.aliases ?? [])],
  });
}

export interface DocumentOptions extends CommonOptions {
  readonly kind?: DocumentKind;
  /** As the compile has it: relative to the workspace root. */
  readonly file?: string;
  readonly content?: string;
  readonly describes?: readonly DocumentTarget[];
}

/** `document` (spec 1.6): `einkauf.bestellen` of a department, a bare id of the catalog. */
export function document(path: string, options: DocumentOptions = {}): ModelDocument {
  const dot = path.indexOf(".");
  const dept = dot < 0 ? undefined : path.slice(0, dot);
  // `file` is the text here, not the `.c4v` file the document is declared in.
  const { file: _, ...common } = options;
  return compact({
    ...base("document", "document", path, common, dept === undefined ? {} : { department: dept }),
    department: dept === undefined ? undefined : elementKey("org", dept),
    documentKind: options.kind,
    file: options.file,
    content: options.content,
    describes: [...(options.describes ?? [])],
  });
}

/** A role: `role("vertrieb.innendienst", { count: 12, uses: ["crm"] })`. */
export function role(
  path: string,
  options: CommonOptions & { readonly count?: number; readonly uses?: readonly UsageSpec[] } = {},
): Role {
  const dept = departmentOf(path);
  return compact({
    ...base("role", "role", path, options, { department: dept }),
    department: elementKey("org", dept),
    count: options.count,
    uses: usages(options.uses),
  });
}

// ---------------------------------------------------------------------------------------------
// Locations

/** A zero-width range at the start of `line`, or from `start` to `end` character on that line. */
export function range(line: number, start = 0, end = start): SourceRange {
  return { start: { line, character: start }, end: { line, character: end } };
}

/**
 * Default file of catalog declarations, after the example workspace. Departments, roles,
 * processes, measures and reports always live in a department folder.
 */
const CATALOG_FILES: Readonly<
  Record<Exclude<ElementKind, "department" | "process" | "role" | "measure" | "report">, string>
> = {
  company: "catalog/organization.c4v",
  legalEntity: "catalog/organization.c4v",
  site: "catalog/organization.c4v",
  actor: "catalog/actors.c4v",
  system: "catalog/systems.c4v",
  module: "catalog/systems.c4v",
  container: "catalog/systems.c4v",
  component: "catalog/systems.c4v",
  zone: "catalog/ot.c4v",
  asset: "catalog/ot.c4v",
  masterData: "catalog/masterdata.c4v",
  attributeGroup: "catalog/masterdata.c4v",
  transactionData: "catalog/masterdata.c4v",
  field: "catalog/masterdata.c4v",
  interface: "catalog/interfaces.c4v",
  capability: "catalog/capabilities.c4v",
  schema: "catalog/schemas.c4v",
  table: "catalog/schemas.c4v",
  column: "catalog/schemas.c4v",
  valueStream: "catalog/value-streams.c4v",
  stage: "catalog/value-streams.c4v",
  document: "catalog/documents.c4v",
};

/** Department-owned declarations: their department and whether they are `local`. */
interface Scope {
  readonly department?: string;
  readonly local?: boolean;
}

function provenance(kind: ElementKind, at: At, scope: Scope = {}): Provenance {
  const where = range(at.line ?? 0);
  const dept = scope.department;
  return compact({
    file: at.file ?? (dept === undefined ? catalogFile(kind) : `departments/${dept}/${dept}.c4v`),
    range: where,
    selectionRange: where,
    department: dept === undefined ? undefined : elementKey("org", dept),
    local: scope.local ?? false,
  });
}

function catalogFile(kind: ElementKind): string {
  if (
    kind === "department" ||
    kind === "process" ||
    kind === "role" ||
    kind === "measure" ||
    kind === "report"
  ) {
    throw new Error(`A ${kind} is always declared in a department`);
  }
  return CATALOG_FILES[kind];
}

/** Provenance of a step, lane or relationship: the enclosing declaration's file and scope. */
function nested(parent: Provenance, at: At): Provenance {
  const where = range(at.line ?? parent.range.start.line);
  return { ...parent, file: at.file ?? parent.file, range: where, selectionRange: where };
}

function localScope(path: string, options: LocalOption): Scope {
  return options.local ? { department: departmentOf(path), local: true } : {};
}

function localOwner(scope: Scope): OrgKey | undefined {
  return scope.local && scope.department !== undefined
    ? elementKey("org", scope.department)
    : undefined;
}

function departmentOf(path: string): string {
  const [dept, ...rest] = path.split(".");
  if (dept === undefined || rest.length === 0) {
    throw new Error(`"${path}" is not department-scoped (<department>.<id>)`);
  }
  return dept;
}

// ---------------------------------------------------------------------------------------------
// Shared pieces

function base<K extends ElementKind, N extends Namespace>(
  kind: K,
  namespace: N,
  path: string,
  options: CommonOptions,
  scope: Scope = {},
) {
  const id = path.slice(path.lastIndexOf(".") + 1);
  return compact({
    kind,
    key: elementKey(namespace, path),
    id,
    name: options.name ?? id,
    ...common(options),
    provenance: provenance(kind, options, scope),
  });
}

/** A part (module, container, component, attribute group): its parent is the path's prefix. */
function part<K extends ElementKind, N extends Namespace>(
  kind: K,
  namespace: N,
  path: string,
  options: CommonOptions & LocalOption,
) {
  const dot = path.lastIndexOf(".");
  if (dot < 0) throw new Error(`A ${kind} needs a dot path (<parent>.<id>): "${path}"`);
  const parentPath = path.slice(0, dot);
  return {
    ...base(kind, namespace, path, options, localScope(path, options)),
    parent: elementKey(namespace, parentPath),
  };
}

function common(options: CommonOptions): CommonAttributes {
  return compact({
    description: options.description,
    tags: [...(options.tags ?? [])],
    url: options.url,
    properties: { ...options.properties },
  });
}

function usages(specs: readonly UsageSpec[] = []): readonly Usage[] {
  return specs.map((spec) =>
    typeof spec === "string"
      ? { target: ref("element", spec) }
      : compact({ target: ref("element", spec.target), purpose: spec.purpose }),
  );
}

function performerKey(spec: PerformerOptions, processDepartment: string): PerformerKey | undefined {
  const given = [spec.role, spec.actor, spec.department].filter((v) => v !== undefined);
  if (given.length > 1) throw new Error("Give at most one of role, actor, department");
  if (spec.role !== undefined) {
    return spec.role.includes(".") || spec.role.includes(":")
      ? ref("role", spec.role)
      : elementKey("role", processDepartment, spec.role);
  }
  if (spec.actor !== undefined) return ref("element", spec.actor);
  if (spec.department !== undefined) return ref("org", spec.department);
  return undefined;
}

/** A path in `namespace` or a full key of that namespace. */
function ref<N extends Namespace>(namespace: N, value: string): ElementKey<N> {
  if (!value.includes(":")) return elementKey(namespace, value);
  if (!isElementKey(value, namespace)) {
    throw new RangeError(`Expected a key in namespace "${namespace}", got "${value}"`);
  }
  return value;
}

function optionalRef<N extends Namespace>(
  namespace: N,
  value: string | undefined,
): ElementKey<N> | undefined {
  return value === undefined ? undefined : ref(namespace, value);
}

function refs<N extends Namespace>(
  namespace: N,
  values: readonly string[] = [],
): readonly ElementKey<N>[] {
  return values.map((value) => ref(namespace, value));
}

/** Drops `undefined` properties, so built objects equal their JSON round trip. */
function compact<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}
