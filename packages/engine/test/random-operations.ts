// Lists of edit operations made up from the elements of a workspace, the same for the same seed. Every kind of operation
// (ADR-0022) has a maker below: a new kind does not compile without one. Most operations name something that exists, many of
// them what the operations before them made, and some name nothing.
import {
  CATALOG_DOCUMENT_KINDS,
  type CompanyModel,
  DEPARTMENT_DOCUMENT_KINDS,
  FIELD_TYPES,
  INTERVIEW_OPERATION_KINDS,
  type InterviewOperation,
  type InterviewOperationKind,
  MEASURE_AGGREGATIONS,
  REVIEW_STATUSES,
  SQL_DIALECTS,
  type Trigger,
} from "@c4visual/model";

/** What the makers draw from: the model as the operations before left it, and what those added. */
export interface World {
  readonly model: CompanyModel;
  readonly recent: readonly string[];
  /** The tasks of each drawing the workspace had at the start, also of one that is deleted by now. */
  readonly drawings: ReadonlyMap<string, readonly string[]>;
}

/** The operations that read or delete a drawing, and the ones that make a process for it. */
export const DRAWING_KINDS: readonly InterviewOperationKind[] = [
  "addProcess",
  "removeProcess",
  "setProcessBpmn",
  "linkStep",
  "linkStep",
  "linkStep",
  "removeStep",
  "addDocument",
];

/** Numbers between 0 and 1 from a seed (mulberry32). */
export function randomOf(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

type Namespace =
  | "org"
  | "role"
  | "element"
  | "interface"
  | "data"
  | "capability"
  | "process"
  | "stage"
  | "valueStream"
  | "measure"
  | "report"
  | "field"
  | "schema"
  | "document";

const NAMES = [
  "Kundenportal",
  "Prüfplan",
  "Wareneingang Süd",
  "Größenliste",
  "ERP",
  "Angebot",
  "Muster",
  "Lager 2",
  "Übergabe",
  "Reklamation",
  "Stückliste",
  "Q-Meldung",
  "Schicht A/B",
  "system",
  'Preis "neu"',
  "Freigabe",
];
const IDS = [
  "neu",
  "erp",
  "vertrieb",
  "kunde",
  "liste_2",
  "portal",
  "pruefplan",
  "o2c",
  "material",
  "x1",
  "lager",
  "crm",
];

/** Draws values and keys for one operation. */
class Draw {
  readonly random: () => number;
  readonly world: World;

  constructor(random: () => number, world: World) {
    this.random = random;
    this.world = world;
  }

  chance(p: number): boolean {
    return this.random() < p;
  }
  pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.random() * list.length)] as T;
  }
  some<T>(list: readonly T[], most = 3): T[] {
    return Array.from({ length: Math.floor(this.random() * (most + 1)) }, () => this.pick(list));
  }
  /** `{ name: value() }` with probability `p`, else nothing, so an optional field is sometimes there. */
  maybe<K extends string, T>(name: K, value: () => T, p = 0.35): { [P in K]?: T } {
    return this.chance(p) ? ({ [name]: value() } as { [P in K]?: T }) : {};
  }
  name(): string {
    return this.chance(0.5)
      ? this.pick(NAMES)
      : `${this.pick(NAMES)} ${Math.floor(this.random() * 40)}`;
  }
  id(): string {
    return this.chance(0.5)
      ? this.pick(IDS)
      : `${this.pick(IDS)}_${Math.floor(this.random() * 40)}`;
  }
  text(): string {
    return this.pick([
      "Kurz",
      "Zwei Wörter",
      'Mit "Anführung" und \\ Strich',
      "Zeile eins\nZeile zwei",
      "// kein Kommentar",
    ]);
  }
  texts(): string[] {
    return this.some(["Auftrag", "Bestellung", "Nummer", "alt", "Wert"], 3);
  }
  /** An existing key of one of the namespaces, often one the operations before made, at times an unknown one. */
  key<K extends Namespace>(...namespaces: K[]): `${K}:${string}` {
    if (this.chance(0.04)) return `${this.pick(namespaces)}:gibt_es_nicht`;
    const fits = (key: string) => namespaces.some((namespace) => key.startsWith(`${namespace}:`));
    const recent = this.world.recent.filter(fits);
    const all =
      recent.length > 0 && this.chance(0.45)
        ? recent
        : Object.keys(this.world.model.elements).filter(fits);
    return (
      all.length === 0 ? `${this.pick(namespaces)}:leer` : this.pick(all)
    ) as `${K}:${string}`;
  }
  keys<K extends Namespace>(namespace: K, most = 3): `${K}:${string}`[] {
    return Array.from({ length: Math.floor(this.random() * (most + 1)) }, () =>
      this.key(namespace),
    );
  }
  /** An org key of `kind`, at times any. */
  org(kind: "department" | "site"): `org:${string}` {
    const all = Object.values(this.world.model.elements).filter(
      (element) => element?.kind === kind,
    );
    const found = all.length > 0 && this.chance(0.95) ? this.pick(all)?.key : undefined;
    return (found ?? this.key("org")) as `org:${string}`;
  }
  /** Something a department declared itself, else any key. */
  local(): `element:${string}` | `interface:${string}` | `data:${string}` {
    const all = Object.values(this.world.model.elements)
      .filter(
        (element) => element !== undefined && "provenance" in element && element.provenance.local,
      )
      .map((element) => (element as { key: string }).key)
      .filter((key) => /^(element|interface|data):/.test(key));
    return (
      all.length > 0 && this.chance(0.9) ? this.pick(all) : this.key("element", "interface", "data")
    ) as `element:${string}`;
  }
  /** A process with one of its steps (or an id of a drawing that has no step yet). */
  step(): { process: `process:${string}`; step: string } {
    const process = this.key("process");
    const element = this.world.model.elements[process];
    const steps = element?.kind === "process" ? element.steps.map(({ id }) => id) : [];
    const file = element?.kind === "process" ? element.bpmnFile : undefined;
    const drawn = this.world.drawings.get(file ?? "") ?? [];
    if (drawn.length > 0 && this.chance(0.5)) return { process, step: this.pick(drawn) };
    return {
      process,
      step: steps.length > 0 && this.chance(0.85) ? this.pick(steps) : `Task_${this.id()}`,
    };
  }
  trigger(): Trigger {
    return this.chance(0.3)
      ? { kind: "schedule", schedule: "täglich 6:00" }
      : { kind: this.pick(["event", "manual", "ondemand"]) };
  }
  path(): `field:${string}`[] {
    return Array.from({ length: this.chance(0.7) ? 1 : 2 }, () => this.key("field"));
  }
  /** The value, or `null`, which takes it away. */
  orNull<T>(value: () => T): T | null {
    return this.chance(0.25) ? null : value();
  }
}

type OperationOf<K extends InterviewOperationKind> = Extract<InterviewOperation, { op: K }>;
type Makers = { readonly [K in InterviewOperationKind]: (d: Draw) => Omit<OperationOf<K>, "op"> };

const landscape = (d: Draw) => d.key("element");
const performer = (d: Draw) => (d.chance(0.7) ? d.key("role") : d.org("department"));
const documentTarget = (d: Draw) =>
  d.chance(0.6)
    ? (({ process, step }) => (d.chance(0.6) ? { target: process, step } : { target: process }))(
        d.step(),
      )
    : { target: d.key("element", "interface") };
const usage = (d: Draw) => ({ target: landscape(d), ...d.maybe("purpose", () => d.text()) });

const MAKERS: Makers = {
  setDescription: (d) => ({
    element: d.key(
      "org",
      "role",
      "element",
      "interface",
      "data",
      "capability",
      "process",
      "measure",
      "report",
      "field",
      "schema",
    ),
    description: d.orNull(() => d.text()),
  }),
  ensureDepartment: (d) => ({
    department: d.chance(0.5) ? d.org("department") : d.chance(0.3) ? "org:unit" : `org:${d.id()}`,
    name: d.name(),
  }),
  addRole: (d) => ({
    department: d.org("department"),
    name: d.name(),
    ...d.maybe("id", () => d.id()),
    ...d.maybe("count", () => 3),
    ...d.maybe("uses", () => [usage(d)]),
  }),
  updateRole: (d) => ({
    role: d.key("role"),
    ...d.maybe("name", () => d.name(), 0.6),
    ...d.maybe("count", () => d.orNull(() => 7), 0.6),
  }),
  addUsage: (d) => ({ by: performer(d), ...usage(d) }),
  removeUsage: (d) => {
    const by = performer(d);
    const element = d.world.model.elements[by];
    const used =
      element !== undefined && "uses" in element ? element.uses.map(({ target }) => target) : [];
    return { by, target: used.length > 0 ? d.pick(used) : landscape(d) };
  },
  addLocalSystem: (d) => ({
    department: d.org("department"),
    name: d.name(),
    ...d.maybe("id", () => d.id()),
    ...d.maybe("category", () => "spreadsheet"),
    ...d.maybe("usedBy", () => [performer(d)]),
  }),
  addLocalInterface: (d) => ({
    department: d.org("department"),
    name: d.name(),
    source: landscape(d),
    target: landscape(d),
    ...d.maybe("trigger", () => d.trigger()),
    ...d.maybe("carries", () => d.keys("data")),
  }),
  addProcess: (d) => ({
    department: d.org("department"),
    name: d.name(),
    ...d.maybe("id", () => d.id()),
    ...d.maybe("reviewStatus", () => d.pick(REVIEW_STATUSES)),
    ...d.maybe(
      "steps",
      () =>
        d.some(["Prüfen", "Buchen", "Senden", "Ablegen"], 4).map((name) => ({
          name,
          ...d.maybe("system", () => landscape(d), 0.6),
          ...d.maybe("reads", () => d.keys("data", 2)),
        })),
      0.8,
    ),
  }),
  removeDeclaration: (d) => ({
    element: d.chance(0.5) ? d.local() : d.key("role", "element", "interface", "data"),
  }),
  linkStep: (d) => ({
    ...d.step(),
    ...d.maybe("name", () => d.orNull(() => d.name()), 0.2),
    ...d.maybe("system", () => d.orNull(() => landscape(d)), 0.6),
    ...d.maybe("reads", () => d.keys("data")),
    ...d.maybe("writes", () => d.keys("data")),
    ...d.maybe("via", () => d.keys("interface", 2), 0.2),
    ...d.maybe("performer", () => d.orNull(() => performer(d))),
    ...d.maybe("manual", () => d.chance(0.5), 0.2),
    ...d.maybe("calls", () => d.orNull(() => d.key("process")), 0.15),
  }),
  setLanePerformer: (d) => ({
    process: d.key("process"),
    lane: d.pick(["Lane_Vertrieb", "Lane_1", "Lane_Lager"]),
    performer: d.orNull(() => performer(d)),
  }),
  removeStep: (d) => ({
    ...d.step(),
    ...d.maybe("keepDocuments", () => d.keys("document", 4), 0.3),
    ...d.maybe("removeDocuments", () => d.keys("document", 2), 0.2),
  }),
  setProcessBpmn: (d) => ({
    process: d.key("process"),
    bpmn: d.orNull(() => {
      const drawings = [...d.world.drawings.keys()];
      return drawings.length > 0 && d.chance(0.8)
        ? d.pick(drawings)
        : `departments/x/processes/${d.id()}.bpmn`;
    }),
  }),
  mapLocal: (d) => ({ local: d.local(), target: d.key("element", "interface", "data") }),
  promoteLocal: (d) => ({ local: d.local(), ...d.maybe("id", () => d.id()) }),
  setMaintainedBy: (d) => ({
    group: d.key("data"),
    department: d.org("department"),
    maintains: d.chance(0.6),
  }),
  setDepartmentPartOf: (d) => ({
    department: d.org("department"),
    partOf: d.orNull(() => d.org("department")),
  }),
  setDepartmentSites: (d) => ({
    department: d.org("department"),
    sites: d.chance(0.8) ? [d.org("site")] : [],
  }),
  setProcessCategory: (d) => ({
    process: d.key("process"),
    category: d.orNull(() => d.pick(["core", "support", "management"])),
  }),
  setProcessCapabilities: (d) => ({
    process: d.key("process"),
    capabilities: d.keys("capability"),
  }),
  addSystem: (d) => ({
    name: d.name(),
    ...d.maybe("id", () => d.id()),
    ...d.maybe("category", () => d.pick(["erp", "mes", "unbekannt"])),
    ...d.maybe("owner", () => d.org("department")),
    ...d.maybe("sites", () => [d.org("site")]),
    ...d.maybe("tags", () => d.texts()),
    ...d.maybe("file", () => d.pick(["catalog/neu.c4v", "catalog/systems.c4v"]), 0.15),
  }),
  addInterface: (d) => ({
    name: d.name(),
    ...d.maybe("id", () => d.id()),
    source: landscape(d),
    target: landscape(d),
    ...d.maybe("middleware", () => landscape(d), 0.2),
    ...d.maybe("carries", () => d.keys("data")),
    ...d.maybe("trigger", () => d.trigger()),
    ...d.maybe("owner", () => d.org("department")),
  }),
  addMasterData: (d) => ({
    name: d.name(),
    ...d.maybe("id", () => d.id()),
    ...d.maybe("key", () => "nummer"),
    ...d.maybe("owner", () => d.org("department")),
  }),
  addMasterDataGroup: (d) => ({
    object: d.key("data"),
    leading: landscape(d),
    ...d.maybe("name", () => d.name(), 0.7),
    ...d.maybe("id", () => d.id()),
    ...d.maybe("maintainedBy", () => [d.org("department")]),
    ...d.maybe("consumers", () => d.keys("element")),
    ...d.maybe("attributes", () => d.texts()),
  }),
  setElementField: (d) => {
    const element = d.key("element", "interface", "data", "capability", "field");
    const name = d.maybe("name", () => d.name());
    if (element.startsWith("element:"))
      return {
        element,
        ...name,
        ...d.maybe("category", () => d.orNull(() => "mes")),
        ...d.maybe("owner", () => d.orNull(() => d.org("department"))),
        ...d.maybe("tags", () => d.texts()),
      };
    if (element.startsWith("interface:"))
      return {
        element,
        ...name,
        ...d.maybe("middleware", () => d.orNull(() => landscape(d))),
        ...d.maybe("carries", () => d.keys("data")),
        ...d.maybe("trigger", () => d.orNull(() => d.trigger())),
      };
    if (element.startsWith("data:"))
      return {
        element,
        ...name,
        ...d.maybe("consumers", () => d.keys("element"), 0.5),
        ...d.maybe("attributes", () => d.texts()),
      };
    if (element.startsWith("field:"))
      return {
        element,
        ...name,
        ...d.maybe("type", () => d.orNull(() => d.pick(FIELD_TYPES))),
        ...d.maybe("unitField", () => d.orNull(() => d.key("field"))),
        ...d.maybe("references", () => d.orNull(() => d.key("data"))),
        ...d.maybe("values", () => [{ code: "A", label: "Eins" }]),
      };
    return { element, name: d.name() };
  },
  setProperty: (d) => ({
    element: d.key("element", "interface", "data", "capability", "org", "process", "field"),
    key: d.pick(["criticality", "business_owner", "lifecycle", "owner", "kosten"]),
    value: d.orNull(() => d.text()),
  }),
  addTransactionData: (d) => ({
    name: d.name(),
    ...d.maybe("id", () => d.id()),
    ...d.maybe("origin", () => landscape(d)),
  }),
  setOrigin: (d) => ({ data: d.key("data"), origin: landscape(d) }),
  addSite: (d) => ({
    name: d.name(),
    ...d.maybe("id", () => d.id()),
    ...d.maybe("city", () => "Ulm"),
  }),
  addCapability: (d) => ({
    name: d.name(),
    ...d.maybe("id", () => d.id()),
    ...d.maybe("parent", () => d.key("capability"), 0.6),
  }),
  supportCapability: (d) => ({ element: landscape(d), capability: d.key("capability") }),
  renameProcess: (d) => ({ process: d.key("process"), name: d.name() }),
  addMeasure: (d) => ({
    department: d.org("department"),
    name: d.name(),
    ...d.maybe("id", () => d.id()),
    ...d.maybe("unit", () => "%"),
    ...d.maybe("direction", () => "up" as const),
    ...d.maybe("aliases", () => d.texts()),
  }),
  addReport: (d) => ({
    department: d.org("department"),
    name: d.name(),
    ...d.maybe("system", () => landscape(d)),
    ...d.maybe("measures", () => d.keys("measure")),
    ...d.maybe("recipients", () => [performer(d)]),
  }),
  setMeasureField: (d) => ({
    measure: d.key("measure"),
    ...d.maybe("from", () => d.orNull(() => d.key("field", "data")), 0.5),
    ...d.maybe("aggregation", () => d.orNull(() => d.pick(MEASURE_AGGREGATIONS))),
    ...d.maybe("time", () => d.orNull(() => d.path())),
    ...d.maybe("by", () => [d.path()]),
    ...d.maybe("where", () => [{ path: d.path(), operator: "in" as const, values: ["A"] }], 0.2),
    ...d.maybe(
      "formula",
      () =>
        d.orNull(() => ({
          operands: [{ measure: d.key("measure") }, { number: "100" }],
          operators: ["*" as const],
        })),
      0.2,
    ),
    ...d.maybe("target", () => d.orNull(() => "95 %")),
  }),
  setReportField: (d) => ({
    report: d.key("report"),
    ...d.maybe("system", () => d.orNull(() => landscape(d)), 0.5),
    ...d.maybe("measures", () => d.keys("measure"), 0.5),
    ...d.maybe("recipients", () => [performer(d)]),
  }),
  addField: (d) => ({
    data: d.key("data"),
    name: d.name(),
    ...d.maybe("id", () => d.id()),
    ...d.maybe("type", () => d.pick(FIELD_TYPES)),
    ...d.maybe("unitField", () => d.key("field")),
    ...d.maybe("references", () => d.key("data")),
    ...d.maybe("keyField", () => d.chance(0.5)),
  }),
  attributesToFields: (d) => ({ data: d.key("data") }),
  setGrain: (d) => ({ data: d.key("data"), grain: d.orNull(() => "je Position") }),
  setPartOf: (d) => ({ data: d.key("data"), partOf: d.orNull(() => d.key("data")) }),
  setSnapshot: (d) => ({ data: d.key("data"), snapshot: d.orNull(() => "periodic" as const) }),
  addSchema: (d) => ({
    name: d.name(),
    system: landscape(d),
    ...d.maybe("id", () => d.id()),
    ...d.maybe("dialect", () => d.pick(SQL_DIALECTS)),
  }),
  addTable: (d) => ({
    schema: d.key("schema"),
    name: `T_${d.id().toUpperCase()}`,
    ...d.maybe("holds", () => [d.key("data")]),
    ...d.maybe("loadsFrom", () => [d.key("schema")]),
    ...d.maybe(
      "columns",
      () => [{ name: "NR", key: true, ...d.maybe("maps", () => d.path()) }],
      0.5,
    ),
  }),
  addColumn: (d) => ({
    table: d.key("schema"),
    name: `C_${d.id().toUpperCase()}`,
    ...d.maybe("maps", () => d.path(), 0.5),
    ...d.maybe("references", () => d.key("schema")),
  }),
  setSchemaField: (d) => ({
    schema: d.key("schema"),
    ...d.maybe("database", () => d.orNull(() => "DWH")),
    ...d.maybe("dialect", () => d.orNull(() => d.pick(SQL_DIALECTS)), 0.6),
  }),
  setTableField: (d) => ({
    table: d.key("schema"),
    ...d.maybe("holds", () => d.keys("data", 2), 0.6),
    ...d.maybe("loadsFrom", () => [d.key("schema")]),
    ...d.maybe("dbt", () => d.orNull(() => "stg_x")),
  }),
  setColumnField: (d) => ({
    column: d.key("schema"),
    ...d.maybe("maps", () => d.orNull(() => d.path()), 0.6),
    ...d.maybe("references", () => d.orNull(() => d.key("schema"))),
    ...d.maybe("key", () => d.chance(0.5)),
  }),
  addValueStream: (d) => ({
    name: d.name(),
    ...d.maybe("id", () => d.id()),
    ...d.maybe("stages", () => [{ name: "Anfang" }, { name: "Ende" }], 0.6),
  }),
  addStage: (d) => ({
    valueStream: d.key("valueStream"),
    name: d.name(),
    ...d.maybe("before", () => d.key("stage")),
  }),
  setProcessStage: (d) => ({
    process: d.key("process"),
    valueStream: d.key("valueStream"),
    stage: d.orNull(() => d.key("stage")),
  }),
  addFollowUp: (d) => ({ process: d.key("process"), followUp: d.key("process") }),
  removeFollowUp: (d) => {
    const process = d.key("process");
    const element = d.world.model.elements[process];
    const followUps = element?.kind === "process" ? element.triggers : [];
    return { process, followUp: followUps.length > 0 ? d.pick(followUps) : d.key("process") };
  },
  declineHandOff: (d) => ({ process: d.key("process"), followUp: d.key("process") }),
  removeProcess: (d) => ({
    process: d.key("process"),
    ...d.maybe("removeReferences", () => d.chance(0.8), 0.7),
    ...d.maybe("keepDocuments", () => d.keys("document", 4), 0.3),
  }),
  archiveProcess: (d) => ({ process: d.key("process") }),
  restoreProcess: (d) => ({ process: d.key("process") }),
  setProcessReviewStatus: (d) => ({
    process: d.key("process"),
    status: d.orNull(() => d.pick(REVIEW_STATUSES)),
  }),
  addDocument: (d) => {
    const inDepartment = d.chance(0.7);
    return {
      name: d.name(),
      ...(inDepartment ? { department: d.org("department") } : {}),
      kind: d.pick(inDepartment ? DEPARTMENT_DOCUMENT_KINDS : CATALOG_DOCUMENT_KINDS),
      ...(d.chance(0.5)
        ? { url: "https://intranet.example.com/a" }
        : { file: `documents/${d.id()}.md` }),
      ...d.maybe("describes", () => [documentTarget(d)], 0.7),
    };
  },
  renameDocument: (d) => ({ document: d.key("document"), name: d.name() }),
  setDocumentField: (d) => ({
    document: d.key("document"),
    ...d.maybe("describes", () => [documentTarget(d)], 0.6),
    ...d.maybe("url", () => "https://intranet.example.com/b"),
  }),
  removeDocument: (d) => ({ document: d.key("document") }),
  writeDepartmentText: (d) => {
    const department = d.org("department").slice("org:".length);
    return d.chance(0.6)
      ? {
          path: `departments/${department}/${department}.c4v`,
          mode: "append",
          text: `\n  // Notiz ${d.id()}\n`,
        }
      : {
          path: `departments/${department}/${d.id()}.c4v`,
          mode: "create",
          text: `department ${department} {\n  role ${d.id()} "${d.pick(IDS)}"\n}\n`,
        };
  },
};

/** One operation of a random kind, or of `kind`. It may well be refused. */
export function randomOperation(
  random: () => number,
  world: World,
  kinds = INTERVIEW_OPERATION_KINDS as readonly InterviewOperationKind[],
): InterviewOperation {
  const draw = new Draw(random, world);
  const op = draw.pick(kinds);
  return { op, ...MAKERS[op](draw) } as InterviewOperation;
}
