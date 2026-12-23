/**
 * Builders for hand-made models in tests, without the DSL (a compact version of the builders in
 * packages/model/test, which are not exported).
 *
 * - Builders take ids and dot paths: `system("erp")`, `module("erp.pps")`,
 *   `role("vertrieb.innendienst")`. Parts get their `parent` from the path.
 * - References are paths in the namespace the position expects (`owner: "it"` → `org:it`).
 * - `local: true` declares the element in the department named by the first path segment.
 * - Defaults follow the DSL: system and asset levels by category and kind, name = id.
 */

import {
  type Actor,
  type Asset,
  type AssetKind,
  type AttributeGroup,
  type Capability,
  type Company,
  type CompanyModel,
  type Component,
  type Container,
  compareElementKeys,
  type DataField,
  type DataKey,
  type DataPath,
  type Department,
  type Diagnostic,
  type DiagnosticCode,
  type DiagnosticParams,
  defaultAssetLevel,
  defaultSystemLevel,
  type ElementKey,
  type ElementKind,
  elementKey,
  type FieldKey,
  type HistoryRole,
  type Interface,
  type IsaLevel,
  isElementKey,
  type MasterData,
  type Measure,
  type MeasureAggregation,
  type MeasureDirection,
  type MeasureFilter,
  type MeasureFormula,
  type ModelElement,
  type Module,
  type Namespace,
  type OrgDimension,
  type OverTimeAggregation,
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
  type Severity,
  type Site,
  type System,
  type TableKind,
  type TransactionData,
  type Trigger,
  type Usage,
  type Zone,
} from "@c4visual/model";

interface Common {
  readonly name?: string;
  readonly description?: string;
  readonly tags?: readonly string[];
  readonly local?: boolean;
  readonly properties?: Readonly<Record<string, string>>;
}

type UsageSpec = string | { readonly target: string; readonly purpose: string };

/** A `CompanyModel` from elements, stored in key order. */
export function model(...elements: readonly ModelElement[]): CompanyModel {
  const index: Record<string, ModelElement> = {};
  for (const element of [...elements].sort((a, b) => compareElementKeys(a.key, b.key))) {
    if (Object.hasOwn(index, element.key)) throw new Error(`Duplicate key ${element.key}`);
    index[element.key] = element;
  }
  return { elements: index as CompanyModel["elements"] };
}

/**
 * `built` with the declared value scales (`propertyScale`, spec §5): property → values, lowest
 * first, declared in `catalog/scales.c4v`, one line each in property order.
 */
export function withScales(
  built: CompanyModel,
  scales: Readonly<Record<string, readonly string[]>>,
): CompanyModel {
  const propertyScales: Record<string, NonNullable<CompanyModel["propertyScales"]>[string]> = {};
  Object.keys(scales)
    .sort()
    .forEach((property, line) => {
      const range = { start: { line, character: 0 }, end: { line, character: 1 } };
      propertyScales[property] = {
        property,
        values: scales[property] ?? [],
        provenance: { file: "catalog/scales.c4v", range, selectionRange: range },
      };
    });
  return { ...built, propertyScales };
}

export function company(id: string, options: Common = {}): Company {
  return base("company", "org", id, options);
}

export function site(id: string, options: Common = {}): Site {
  return base("site", "org", id, options);
}

export function department(
  id: string,
  options: Common & {
    readonly partOf?: string;
    readonly sites?: readonly string[];
    readonly uses?: readonly UsageSpec[];
  } = {},
): Department {
  return compact({
    ...base("department", "org", id, options, id),
    partOf: optionalRef("org", options.partOf),
    sites: refs("org", options.sites),
    uses: usages(options.uses),
  });
}

export function role(
  path: string,
  options: Common & { readonly count?: number; readonly uses?: readonly UsageSpec[] } = {},
): Role {
  const dept = departmentOf(path);
  return compact({
    ...base("role", "role", path, options, dept),
    department: elementKey("org", dept),
    count: options.count,
    uses: usages(options.uses),
  });
}

/** A measure (spec 1.1) of `department`: `measure("umsatz", "vertrieb", { aliases: […] })`. */
export function measure(
  id: string,
  department: string,
  options: Common & {
    readonly unit?: string;
    readonly direction?: MeasureDirection;
    readonly targetValue?: string;
    readonly aliases?: readonly string[];
    readonly caveats?: readonly string[];
    readonly questions?: readonly string[];
    /** `from`: a field or data key (`field:rechnung.nettowert`, `data:auftrag`). */
    readonly from?: FieldKey | DataKey;
    readonly aggregation?: MeasureAggregation;
    /** `time`: a field path, as the compiled model has it (the default too). */
    readonly time?: DataPath;
    readonly overTime?: OverTimeAggregation;
    /** `by`: field paths (spec 1.1). */
    readonly by?: readonly DataPath[];
    /** `where`: filters over field paths (spec 1.1). */
    readonly where?: readonly MeasureFilter[];
    /** `unit <path>`: a field path (spec 1.1). */
    readonly unitPath?: DataPath;
    /** `formula` (spec 1.1), as the model holds it. */
    readonly formula?: MeasureFormula;
  } = {},
): Measure {
  return compact({
    ...base("measure", "measure", id, options, department),
    department: elementKey("org", department),
    unit: options.unit,
    direction: options.direction,
    targetValue: options.targetValue,
    aliases: [...(options.aliases ?? [])],
    caveats: [...(options.caveats ?? [])],
    questions: [...(options.questions ?? [])],
    from: options.from,
    aggregation: options.aggregation,
    time: options.time,
    overTime: options.overTime,
    by: [...(options.by ?? [])],
    where: [...(options.where ?? [])],
    unitPath: options.unitPath,
    formula: options.formula,
  });
}

/** A report (spec 1.1) of `department`: `report("monatsbericht", "controlling", { system: "bi" })`. */
export function report(
  id: string,
  department: string,
  options: Common & {
    readonly system?: string;
    readonly measures?: readonly string[];
    /** Keys of departments, roles and actors. */
    readonly recipients?: readonly PerformerKey[];
    readonly trigger?: Exclude<Trigger["kind"], "schedule"> | { readonly schedule: string };
    readonly aliases?: readonly string[];
  } = {},
): Report {
  const trigger = options.trigger;
  return compact({
    ...base("report", "report", id, options, department),
    department: elementKey("org", department),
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

export function actor(
  id: string,
  options: Common & { readonly uses?: readonly UsageSpec[] } = {},
): Actor {
  return { ...base("actor", "element", id, options), uses: usages(options.uses) };
}

export function system(
  path: string,
  options: Common & {
    readonly category?: string;
    readonly vendor?: string;
    readonly owner?: string;
    readonly level?: IsaLevel;
    readonly sites?: readonly string[];
    readonly supports?: readonly string[];
    readonly external?: boolean;
    readonly relationships?: readonly {
      readonly source: string;
      readonly target: string;
      readonly label?: string;
      readonly technology?: string;
    }[];
  } = {},
): System {
  const element = base("system", "element", path, options, localDepartment(path, options));
  return compact({
    ...element,
    category: options.category,
    vendor: options.vendor,
    owner:
      optionalRef("org", options.owner) ??
      (options.local ? elementKey("org", departmentOf(path)) : undefined),
    level: options.level ?? defaultSystemLevel(options.category),
    sites: refs("org", options.sites),
    supports: refs("capability", options.supports),
    external: options.external ?? false,
    relationships: (options.relationships ?? []).map(
      (spec): Relationship =>
        compact({
          source: elementKey("element", path, spec.source),
          target: elementKey("element", path, spec.target),
          label: spec.label,
          technology: spec.technology,
          tags: [],
          properties: {},
          provenance: element.provenance,
        }),
    ),
  });
}

export function module(
  path: string,
  options: Common & { readonly supports?: readonly string[] } = {},
): Module {
  return {
    ...part("module", "element", path, options),
    supports: refs("capability", options.supports),
  };
}

export function container(
  path: string,
  options: Common & { readonly technology?: string } = {},
): Container {
  return compact({
    ...part("container", "element", path, options),
    technology: options.technology,
  });
}

export function component(
  path: string,
  options: Common & { readonly technology?: string } = {},
): Component {
  return compact({
    ...part("component", "element", path, options),
    technology: options.technology,
  });
}

/** A physical schema (spec 1.2); `name` is its physical name. */
export function schema(
  id: string,
  options: Common & {
    readonly system?: string;
    readonly database?: string;
    readonly landing?: readonly [database: string, schema: string];
    readonly dialect?: PhysicalSchema["dialect"];
    readonly caveats?: readonly string[];
  } = {},
): PhysicalSchema {
  return compact({
    ...base("schema", "schema", id, options),
    system: options.system === undefined ? undefined : elementKey("element", options.system),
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
 * A table of a schema (spec 1.2): `holds` takes data keys, `holdsOrg` the org dimensions, `kind`
 * the table's `kind` (`date`), `loadsFrom` the keys of the tables it loads from, `dbt` its dbt
 * model.
 */
export function table(
  path: string,
  options: Common & {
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
 * A column of a table (spec 1.2): `maps` is a field path of field keys, as the model holds it;
 * `references` the key of the column a physical foreign key points to.
 */
export function column(
  path: string,
  options: Common & {
    readonly key?: boolean;
    readonly datatype?: string;
    readonly maps?: DataPath;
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
    maps: options.maps,
    references: optionalRef("schema", options.references),
    surrogate: options.surrogate ?? false,
    history: options.history,
    caveats: [...(options.caveats ?? [])],
  });
}

export function zone(
  id: string,
  options: Common & { readonly site?: string; readonly level?: IsaLevel } = {},
): Zone {
  return compact({
    ...base("zone", "element", id, options),
    site: optionalRef("org", options.site),
    level: options.level,
  });
}

export function asset(
  id: string,
  options: Common & {
    readonly kind?: AssetKind;
    readonly zone?: string;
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

interface GroupSpec extends Common {
  readonly leading?: string | readonly string[];
  readonly maintainedBy?: readonly string[];
  readonly consumers?: readonly string[];
}

/** `aliases` and `caveat` of objects and fields (spec 1.1). */
interface Described {
  readonly aliases?: readonly string[];
  readonly caveats?: readonly string[];
}

function described(options: Described) {
  return { aliases: [...(options.aliases ?? [])], caveats: [...(options.caveats ?? [])] };
}

export function masterData(
  path: string,
  options: GroupSpec & Described & { readonly owner?: string } = {},
): MasterData {
  return compact({
    ...base("masterData", "data", path, options, localDepartment(path, options)),
    owner: optionalRef("org", options.owner),
    ...groupFields(options),
    ...described(options),
  });
}

/**
 * A field (spec 1.1) by `<object>.<field>`, keyed per object: `field("kunde.nummer", { group:
 * "kontakt" })`; `group` is an id below the object, absent at object level and in transaction data.
 */
export function field(
  path: string,
  options: Common & Described & FieldAttributes & { readonly group?: string } = {},
): DataField {
  const element = part("field", "field", path, options);
  const object = path.slice(0, path.lastIndexOf("."));
  return compact({
    ...element,
    parent: elementKey("data", object),
    group: options.group === undefined ? undefined : elementKey("data", object, options.group),
    ...described(options),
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
    references:
      options.references === undefined ? undefined : elementKey("data", options.references),
  });
}

/**
 * A field's attributes (spec 1.1): `type`, the `key` flag, a literal `unit` or the `unitField` of
 * the same record (by its id) or of a header (by its path, `rechnung.waehrung`), the code list `values` and what it `references` (an object path).
 */
interface FieldAttributes {
  readonly type?: DataField["type"];
  readonly key?: boolean;
  readonly unit?: string;
  readonly unitField?: string;
  readonly values?: DataField["values"];
  readonly references?: string;
}

export function group(path: string, options: GroupSpec = {}): AttributeGroup {
  return { ...part("attributeGroup", "data", path, options), ...groupFields(options) };
}

function groupFields(options: GroupSpec) {
  const leading = options.leading;
  return {
    leadingSystems: refs("element", typeof leading === "string" ? [leading] : leading),
    maintainedBy: refs("org", options.maintainedBy),
    consumers: refs("element", options.consumers),
    attributes: [],
  };
}

/**
 * Transaction data with its structure (spec 1.1): the `grain` label, its header (`partOf`, a
 * path) and `snapshot`.
 */
export function transactionData(
  path: string,
  options: Common &
    Described & {
      readonly origin?: string;
      readonly grain?: string;
      readonly partOf?: string;
      readonly snapshot?: TransactionData["snapshot"];
    } = {},
): TransactionData {
  return compact({
    ...base("transactionData", "data", path, options),
    origin: optionalRef("element", options.origin),
    grain: options.grain,
    partOf: optionalRef("data", options.partOf),
    snapshot: options.snapshot,
    ...described(options),
  });
}

export function iface(
  path: string,
  source: string,
  target: string,
  options: Common & {
    readonly bidirectional?: boolean;
    readonly protocol?: string;
    readonly format?: string;
    readonly trigger?: Exclude<Trigger["kind"], "schedule"> | { readonly schedule: string };
    readonly middleware?: string;
    readonly carries?: readonly string[];
    readonly owner?: string;
  } = {},
): Interface {
  const trigger = options.trigger;
  return compact({
    ...base("interface", "interface", path, options, localDepartment(path, options)),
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
    owner:
      optionalRef("org", options.owner) ??
      (options.local ? elementKey("org", departmentOf(path)) : undefined),
  });
}

export function capability(
  id: string,
  options: Common & { readonly parent?: string } = {},
): Capability {
  return compact({
    ...base("capability", "capability", id, options),
    parent: optionalRef("capability", options.parent),
  });
}

/**
 * A process. `bpmn` is the workspace path of its BPMN file. Performers (`role`, lane `role`) are
 * role paths (`vertrieb.innendienst`) or full keys (`element:kunde`, `org:it`).
 */
export function process(
  id: string,
  options: Common & {
    readonly department: string;
    readonly category?: ProcessCategory;
    readonly bpmn?: string;
    readonly capabilities?: readonly string[];
    readonly lanes?: readonly { readonly id: string; readonly role: string }[];
    readonly steps?: readonly {
      readonly id: string;
      readonly name?: string;
      readonly system?: string;
      readonly reads?: readonly string[];
      readonly writes?: readonly string[];
      readonly via?: readonly string[];
      readonly role?: string;
      readonly manual?: boolean;
      readonly calls?: string;
    }[];
  },
): Process {
  const element = base("process", "process", id, options, options.department);
  return compact({
    ...element,
    department: elementKey("org", options.department),
    category: options.category,
    bpmnFile: options.bpmn,
    capabilities: refs("capability", options.capabilities),
    stages: [],
    triggers: [],
    notTriggers: [],
    lanes: (options.lanes ?? []).map(
      (lane): ProcessLane => ({
        id: lane.id,
        performer: performer(lane.role),
        provenance: element.provenance,
      }),
    ),
    steps: (options.steps ?? []).map(
      (step): ProcessStep =>
        compact({
          id: step.id,
          name: step.name,
          system: optionalRef("element", step.system),
          reads: refs("data", step.reads),
          writes: refs("data", step.writes),
          via: refs("interface", step.via),
          performer: step.role === undefined ? undefined : performer(step.role),
          manual: step.manual ?? false,
          calls: optionalRef("process", step.calls),
          tags: [],
          properties: {},
          provenance: element.provenance,
        }),
    ),
  });
}

function performer(value: string): PerformerKey {
  if (isElementKey(value, "element") || isElementKey(value, "org")) return value;
  return ref("role", value);
}

/** A finding about `target` (a key), as the rules of packages/model will produce it. */
export function finding(
  code: DiagnosticCode,
  severity: Severity,
  target: ElementKey,
  params: DiagnosticParams = {},
): Diagnostic {
  return { code, severity, params, target };
}

// ---------------------------------------------------------------------------------------------

function base<K extends ElementKind, N extends Namespace>(
  kind: K,
  namespace: N,
  path: string,
  options: Common,
  department?: string,
) {
  const id = path.slice(path.lastIndexOf(".") + 1);
  return compact({
    kind,
    key: elementKey(namespace, path),
    id,
    name: options.name ?? id,
    description: options.description,
    tags: [...(options.tags ?? [])],
    properties: { ...options.properties },
    provenance: provenance(department, options.local ?? false),
  });
}

function part<K extends ElementKind, N extends Namespace>(
  kind: K,
  namespace: N,
  path: string,
  options: Common,
) {
  const dot = path.lastIndexOf(".");
  if (dot < 0) throw new Error(`A ${kind} needs a dot path: "${path}"`);
  return {
    ...base(kind, namespace, path, options, localDepartment(path, options)),
    parent: elementKey(namespace, path.slice(0, dot)),
  };
}

function provenance(department: string | undefined, local: boolean): Provenance {
  const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
  return compact({
    file: department === undefined ? "catalog/test.c4v" : `departments/${department}/test.c4v`,
    range,
    selectionRange: range,
    department: department === undefined ? undefined : elementKey("org", department),
    local,
  });
}

function localDepartment(path: string, options: Common): string | undefined {
  return options.local ? departmentOf(path) : undefined;
}

function departmentOf(path: string): string {
  const [dept, ...rest] = path.split(".");
  if (dept === undefined || rest.length === 0)
    throw new Error(`"${path}" is not department-scoped`);
  return dept;
}

function usages(specs: readonly UsageSpec[] = []): readonly Usage[] {
  return specs.map((spec) =>
    typeof spec === "string"
      ? { target: ref("element", spec) }
      : { target: ref("element", spec.target), purpose: spec.purpose },
  );
}

function ref<N extends Namespace>(namespace: N, value: string): ElementKey<N> {
  if (!value.includes(":")) return elementKey(namespace, value);
  if (!isElementKey(value, namespace)) throw new RangeError(`Not a ${namespace} key: ${value}`);
  return value;
}

function optionalRef<N extends Namespace>(namespace: N, value: string | undefined) {
  return value === undefined ? undefined : ref(namespace, value);
}

function refs<N extends Namespace>(namespace: N, values: readonly string[] = []) {
  return values.map((value) => ref(namespace, value));
}

function compact<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}
