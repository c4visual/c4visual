/**
 * What the element panel shows about one element: its details, who uses it (or what it uses),
 * and its findings. Pure functions of the compiled model, so the web app's element panel, element
 * page and live preview and the VS Code preview's language server share them (moved from apps/web
 * for the VS Code preview). Labels are `explore.element.fact.*` keys; values are text, enum
 * values or element keys (the web app renders the last as links).
 */
import {
  type CompanyModel,
  compareElementKeys,
  type DataField,
  type DataPath,
  type Diagnostic,
  type DocumentKey,
  departmentUsage,
  describedTarget,
  documentPerformers,
  documentsByElement,
  type ElementKey,
  elementsOfKind,
  formulaOperands,
  isArchivedProcess,
  type Measure,
  type ModelElement,
  type PhysicalElement,
  type PortfolioField,
  type ProcessStep,
  portfolioFields,
  type StepSequences,
  schemaDialect,
  systemOf,
  systemUsers,
  type Trigger,
  tableDirectLoadSources,
  tableRole,
} from "@c4visual/model";

/** The element of a key, if the model has it (own keys only). */
function findElement(model: CompanyModel, key: string): ModelElement | undefined {
  const elements = model.elements as Readonly<Record<string, ModelElement | undefined>>;
  return Object.hasOwn(elements, key) ? elements[key] : undefined;
}

export type FactValue =
  | { readonly kind: "text"; readonly text: string; readonly mono?: boolean }
  /** An enum value: `enums:<set>.<value>`. */
  | { readonly kind: "enum"; readonly set: string; readonly value: string | number }
  | {
      readonly kind: "element";
      readonly key: ElementKey;
      /** An archived process (`isArchivedProcess`): it still names the element, but no longer runs. */
      readonly archived?: true;
    };

/** Fact names: the label is `explore.element.fact.<name>`; `property` facts name their key. */
export type FactName =
  | "aggregation"
  | "aliases"
  | "assetKind"
  | "assets"
  | "attributes"
  | "bpmnFile"
  | "breakdowns"
  | "businessKey"
  | "capabilities"
  | "carries"
  | "category"
  | "caveats"
  | "children"
  | "city"
  | "codeList"
  | "columns"
  | "conduits"
  | "consumers"
  | "count"
  | "database"
  | "dataObject"
  | "datatype"
  | "dbt"
  | "department"
  | "describes"
  | "dialect"
  | "direction"
  | "documentKind"
  | "documents"
  | "fieldType"
  | "file"
  | "format"
  | "formula"
  | "from"
  | "group"
  | "groups"
  | "history"
  | "holds"
  | "interfaces"
  | "keyColumn"
  | "keyField"
  | "landing"
  | "leading"
  | "legalEntity"
  | "level"
  | "loadsFrom"
  | "loadsInto"
  | "maintainedBy"
  | "maps"
  | "measures"
  | "middleware"
  | "object"
  | "origin"
  | "overTime"
  | "owner"
  | "parent"
  | "partOf"
  | "parts"
  | "physicalName"
  | "processCategory"
  | "processes"
  | "protocol"
  | "readBy"
  | "recipients"
  | "referencedBy"
  | "references"
  | "reports"
  | "rhythm"
  | "roles"
  | "schema"
  | "site"
  | "sites"
  | "source"
  | "steps"
  | "supportedBy"
  | "supports"
  | "surrogate"
  | "system"
  | "systems"
  | "table"
  | "tableKind"
  | "tableRole"
  | "tables"
  | "tags"
  | "target"
  | "targetValue"
  | "technology"
  | "timeField"
  | "tool"
  | "trigger"
  | "unit"
  | "usedBy"
  | "uses"
  | "via"
  | "vendor"
  | "writtenBy"
  | "zone";

export interface Fact {
  readonly name: FactName | "property";
  /** The property key of a `property` fact (free text from the DSL). */
  readonly property?: string;
  readonly values: readonly FactValue[];
  /** Technical detail: Expert mode only (ids, levels, protocols, technology, files). */
  readonly technical?: boolean;
}

export interface ElementFacts {
  readonly element: ModelElement;
  /** Kind details, tags and every property as written (the well-known ones included). */
  readonly details: readonly Fact[];
  /**
   * The element's well-known properties (spec §5, `portfolioFields`): the section "Betrieb und
   * Portfolio". A reader that shows it leaves the `property` facts of the same keys out of
   * `details` (`freeDetails`).
   */
  readonly portfolio: readonly PortfolioField[];
  /** Who uses the element, or where it is used (processes, interfaces). */
  readonly usage: readonly Fact[];
  /** Findings whose target is the element. */
  readonly diagnostics: readonly Diagnostic[];
}

const text = (value: string, mono = false): FactValue => ({ kind: "text", text: value, mono });
const enumValue = (set: string, value: string | number): FactValue => ({
  kind: "enum",
  set,
  value,
});
const elements = (keys: readonly ElementKey[]): FactValue[] =>
  [...new Set(keys)].sort(compareElementKeys).map((key) => ({ kind: "element", key }));

function fact(
  name: Fact["name"],
  values: readonly FactValue[],
  options: { readonly technical?: boolean; readonly property?: string } = {},
): Fact | undefined {
  if (values.length === 0) return undefined;
  return { name, values, ...options };
}

function present<T>(items: readonly (T | undefined)[]): T[] {
  return items.filter((item): item is T => item !== undefined);
}

function one(key: ElementKey | undefined): FactValue[] {
  return key === undefined ? [] : elements([key]);
}

function optionalText(value: string | undefined, mono = false): FactValue[] {
  return value === undefined ? [] : [text(value, mono)];
}

function optionalEnum(set: string, value: string | undefined): FactValue[] {
  return value === undefined ? [] : [enumValue(set, value)];
}

function texts(values: readonly string[]): FactValue[] {
  return values.map((value) => text(value));
}

/**
 * The physical name of a schema, table or column (spec 1.2): the names from the schema down,
 * after the schema's database when it states one (`ERPDB.dbo.RECHNUNGSKOPF.RECHNUNG_NR`).
 * `undefined` when a parent is missing from the model.
 */
function physicalName(model: CompanyModel, element: PhysicalElement): string | undefined {
  const names: string[] = [];
  let current: ModelElement | undefined = element;
  for (let steps = 0; steps < 3 && current !== undefined; steps++) {
    if (current.kind === "schema") {
      return [
        ...(current.database === undefined ? [] : [current.database]),
        current.name,
        ...names,
      ].join(".");
    }
    if (current.kind !== "table" && current.kind !== "column") return undefined;
    names.unshift(current.name);
    current = findElement(model, current.parent);
  }
  return undefined;
}

/** The details, usage and findings of `key`; `undefined` if the model has no such element. */
export function elementFacts(
  model: CompanyModel,
  diagnostics: readonly Diagnostic[],
  key: string,
  /** Who performs a step by its lane, for a role's documents. */
  stepSequences: StepSequences,
): ElementFacts | undefined {
  const element = findElement(model, key);
  if (element === undefined) return undefined;
  return {
    element,
    details: detailsOf(model, element),
    portfolio: portfolioFields(model, element),
    usage: present([
      ...usageOf(model, element),
      fact("documents", elements(documentsAbout(model, element, stepSequences))),
      // Keyboard access to the same direct interfaces that a pointer can select on the canvas.
      fact(
        "interfaces",
        elements(
          elementsOfKind(model, "interface")
            .filter((edge) => edge.source === element.key || edge.target === element.key)
            .map((edge) => edge.key),
        ),
      ),
    ]),
    diagnostics: diagnostics.filter((diagnostic) => diagnostic.target === element.key),
  };
}

/**
 * The documents about an element (spec 1.6): of a process also those of one of its steps, of a system also those of
 * its modules and of a module those of its system, since the one is not understood without the other; of a role
 * those of the steps it performs.
 */
export function documentsAbout(
  model: CompanyModel,
  element: ModelElement,
  stepSequences: StepSequences,
): DocumentKey[] {
  if (element.kind === "role") {
    return elementsOfKind(model, "document")
      .filter((document) => documentPerformers(model, stepSequences, document).has(element.key))
      .map(({ key }) => key);
  }
  const about: ElementKey[] = [element.key];
  if (element.kind === "system") about.push(...childrenOf(model, element.key, ["module"]));
  if (element.kind === "module") about.push(element.parent);
  const documents = documentsByElement(model);
  return about.flatMap((key) => (documents[key] ?? []).map((entry) => entry.document));
}

/**
 * `facts.details` without the `property` facts that `facts.portfolio` shows as labelled fields:
 * the kind details, the tags and the free properties.
 */
export function freeDetails(facts: Pick<ElementFacts, "details" | "portfolio">): readonly Fact[] {
  const shown = new Set<string>(facts.portfolio.map((field) => field.key));
  return facts.details.filter(
    (item) => item.name !== "property" || item.property === undefined || !shown.has(item.property),
  );
}

/**
 * The details of `key` only (`ElementFacts.details`), without the usage analyses: what a live
 * preview lists under its canvas. `undefined` if the model has no such element.
 */
export function elementDetails(model: CompanyModel, key: string): readonly Fact[] | undefined {
  const element = findElement(model, key);
  return element === undefined ? undefined : detailsOf(model, element);
}

function detailsOf(model: CompanyModel, element: ModelElement): Fact[] {
  return [...kindDetails(model, element), ...commonDetails(element)];
}

function commonDetails(element: ModelElement): Fact[] {
  const properties = Object.entries(element.properties).map(([property, value]) =>
    fact("property", [text(value, true)], { property }),
  );
  return present([
    fact(
      "tags",
      element.tags.map((tag) => text(tag)),
    ),
    ...properties,
  ]);
}

function childrenOf(model: CompanyModel, key: ElementKey, kinds: readonly ModelElement["kind"][]) {
  return Object.values(model.elements)
    .filter(
      (child): child is ModelElement =>
        child !== undefined &&
        kinds.includes(child.kind) &&
        "parent" in child &&
        child.parent === key,
    )
    .map((child) => child.key);
}

function kindDetails(model: CompanyModel, element: ModelElement): Fact[] {
  switch (element.kind) {
    case "system":
      return present([
        fact(
          "category",
          element.category === undefined ? [] : [enumValue("systemCategory", element.category)],
        ),
        fact("vendor", optionalText(element.vendor)),
        fact("owner", one(element.owner)),
        fact("level", [enumValue("level", element.level)], { technical: true }),
        fact("sites", elements(element.sites)),
        fact("parts", elements(childrenOf(model, element.key, ["module", "container"]))),
        fact("supports", elements(element.supports)),
      ]);
    case "module":
      return present([
        fact("system", one(element.parent)),
        fact("supports", elements(element.supports)),
      ]);
    case "container":
      return present([
        fact("system", one(element.parent)),
        fact("technology", optionalText(element.technology), { technical: true }),
        fact("parts", elements(childrenOf(model, element.key, ["component"]))),
      ]);
    case "component": {
      // A component's parent is its container; its system is the container's parent.
      const system = systemOf(model, element.key);
      return present([
        fact(
          "system",
          one(
            system !== element.key && findElement(model, system) !== undefined ? system : undefined,
          ),
        ),
        fact("parent", one(element.parent)),
        fact("technology", optionalText(element.technology), { technical: true }),
      ]);
    }
    case "zone":
      return present([
        fact("site", one(element.site)),
        fact("level", element.level === undefined ? [] : [enumValue("level", element.level)], {
          technical: true,
        }),
        // The landscape's zone card counts them ("3 Anlagen"); here they are named.
        fact("assets", elements(zoneAssets(model, element.key))),
      ]);
    case "asset":
      return present([
        fact(
          "assetKind",
          element.assetKind === undefined ? [] : [enumValue("assetKind", element.assetKind)],
        ),
        fact("zone", one(element.zone)),
        fact("vendor", optionalText(element.vendor)),
        fact("level", element.level === undefined ? [] : [enumValue("level", element.level)], {
          technical: true,
        }),
      ]);
    case "actor":
      return [];
    case "schema":
      return present([
        fact("system", one(element.system)),
        fact("physicalName", optionalText(physicalName(model, element), true), { technical: true }),
        fact("database", optionalText(element.database, true), { technical: true }),
        fact("dialect", optionalEnum("dialect", schemaDialect(model, element)), {
          technical: true,
        }),
        fact(
          "landing",
          element.landing === undefined
            ? []
            : [text(`${element.landing.database}.${element.landing.schema}`, true)],
          { technical: true },
        ),
        fact("tables", elements(childrenOf(model, element.key, ["table"]))),
        fact("caveats", texts(element.caveats)),
      ]);
    case "table":
      return present([
        fact("schema", one(element.parent)),
        fact("physicalName", optionalText(physicalName(model, element), true), { technical: true }),
        fact("tableRole", [enumValue("tableRole", tableRole(model, element))]),
        fact("tableKind", optionalEnum("tableKind", element.tableKind)),
        fact("holds", [
          ...elements(element.holds),
          ...element.holdsOrg.map((org) => enumValue("elementKind", org)),
        ]),
        fact("loadsFrom", elements(tableDirectLoadSources(model, element))),
        fact("dbt", optionalText(element.dbt, true), { technical: true }),
        fact("columns", elements(childrenOf(model, element.key, ["column"]))),
        fact("caveats", texts(element.caveats)),
      ]);
    case "column":
      return present([
        fact("table", one(element.parent)),
        fact("physicalName", optionalText(physicalName(model, element), true), { technical: true }),
        fact("keyColumn", element.keyColumn ? [enumValue("flag", "yes")] : []),
        fact("surrogate", element.surrogate ? [enumValue("flag", "yes")] : []),
        fact("datatype", optionalText(element.datatype, true), { technical: true }),
        fact("maps", element.maps === undefined ? [] : elements(pathEnd(element.maps))),
        fact("references", one(element.references)),
        fact("history", optionalEnum("history", element.history)),
        fact("caveats", texts(element.caveats)),
      ]);
    case "department":
      return present([
        fact("partOf", one(element.partOf)),
        fact("sites", elements(element.sites)),
        fact(
          "roles",
          elements(
            elementsOfKind(model, "role")
              .filter((role) => role.department === element.key)
              .map((role) => role.key),
          ),
        ),
        fact(
          "processes",
          elements(
            elementsOfKind(model, "process")
              .filter((process) => process.department === element.key)
              .map((process) => process.key),
          ),
        ),
      ]);
    case "site":
      return present([
        fact("city", optionalText(element.city)),
        fact("legalEntity", one(element.legalEntity)),
      ]);
    case "company":
    case "legalEntity":
      return [];
    case "role":
      return present([
        fact("department", one(element.department)),
        fact("count", element.count === undefined ? [] : [text(String(element.count))]),
      ]);
    case "masterData":
      return present([
        fact("businessKey", optionalText(element.businessKey)),
        fact("owner", one(element.owner)),
        fact("groups", elements(childrenOf(model, element.key, ["attributeGroup"]))),
        ...groupDetails(element),
      ]);
    case "attributeGroup":
      return present([fact("object", one(element.parent)), ...groupDetails(element)]);
    case "transactionData":
      return present([fact("origin", one(element.origin))]);
    case "interface":
      return present([
        fact("source", one(element.source)),
        fact("target", one(element.target)),
        fact("carries", elements(element.carries)),
        fact(
          "protocol",
          element.protocol === undefined ? [] : [enumValue("protocol", element.protocol)],
          {
            technical: true,
          },
        ),
        fact("format", element.format === undefined ? [] : [enumValue("format", element.format)], {
          technical: true,
        }),
        fact("trigger", triggerValues(element.trigger), { technical: true }),
        fact("middleware", one(element.middleware), { technical: true }),
        fact("owner", one(element.owner)),
      ]);
    case "capability":
      return present([
        fact("parent", one(element.parent)),
        fact(
          "children",
          elements(
            elementsOfKind(model, "capability")
              .filter((child) => child.parent === element.key)
              .map((child) => child.key),
          ),
        ),
      ]);
    case "process":
      return present([
        fact("department", one(element.department)),
        fact(
          "processCategory",
          element.category === undefined ? [] : [enumValue("processCategory", element.category)],
        ),
        fact("capabilities", elements(element.capabilities)),
        fact("steps", [text(String(element.steps.length))]),
        fact("systems", elements(present(element.steps.map((step) => step.system)))),
        fact("bpmnFile", optionalText(element.bpmnFile, true), { technical: true }),
      ]);
    // Spec 1.3 (ADR-0043): a value stream's stages in their order, a stage's stream and the
    // processes placed on it. The process map and „Vorher / Nachher“ are their own views (#231).
    case "valueStream":
      return present([
        fact(
          "children",
          elements(
            elementsOfKind(model, "stage")
              .filter((stage) => stage.parent === element.key)
              .sort((a, b) => a.order - b.order)
              .map((stage) => stage.key),
          ),
        ),
      ]);
    case "stage":
      return present([
        fact("parent", one(element.parent)),
        fact(
          "processes",
          elements(
            elementsOfKind(model, "process")
              .filter((process) => process.stages.includes(element.key))
              .map((process) => process.key),
          ),
        ),
      ]);
    case "measure":
      return measureDetails(element);
    case "report":
      return present([
        fact("department", one(element.department)),
        fact("tool", one(element.system)),
        fact("measures", elements(element.measures)),
        fact("recipients", elements(element.recipients)),
        fact("rhythm", triggerValues(element.trigger)),
        fact(
          "aliases",
          element.aliases.map((alias) => text(alias)),
        ),
      ]);
    case "field":
      return fieldDetails(model, element);
    // Spec 1.6 (ADR-0049): whose document it is, what it is and what it belongs to. The text has its
    // own page (#559); a target `describes` does not accept there relates nothing.
    case "document":
      return present([
        fact("department", one(element.department)),
        fact("documentKind", optionalEnum("documentKind", element.documentKind)),
        fact(
          "describes",
          elements(
            present(element.describes.map((line) => describedTarget(model, element, line)?.key)),
          ),
        ),
        fact("file", optionalText(element.file, true), { technical: true }),
      ]);
  }
}

/** The field a path ends at (the field that holds the time, breakdown or unit). */
function pathEnd(path: DataPath): ElementKey[] {
  const last = path[path.length - 1];
  return last === undefined ? [] : [last];
}

/**
 * A measure (spec 1.1): its owner, what it means in numbers (unit, direction, target), the
 * data it is computed from (`from`, `aggregation`, the time field, `overTime`, the breakdowns by
 * the field each path ends at, a formula's KPIs) and its other names. Filters and the path's hops
 * are the KPI page's.
 */
function measureDetails(element: Measure): Fact[] {
  return present([
    fact("department", one(element.department)),
    fact(
      "unit",
      element.unitPath === undefined
        ? optionalText(element.unit)
        : elements(pathEnd(element.unitPath)),
    ),
    fact(
      "direction",
      element.direction === undefined ? [] : [enumValue("measureDirection", element.direction)],
    ),
    fact("targetValue", optionalText(element.targetValue)),
    fact("from", one(element.from)),
    fact(
      "aggregation",
      element.aggregation === undefined
        ? []
        : [enumValue("measureAggregation", element.aggregation)],
    ),
    fact("timeField", element.time === undefined ? [] : elements(pathEnd(element.time))),
    fact(
      "overTime",
      element.overTime === undefined ? [] : [enumValue("overTimeAggregation", element.overTime)],
    ),
    fact("breakdowns", elements(element.by.flatMap(pathEnd))),
    fact(
      "formula",
      element.formula === undefined ? [] : elements(formulaOperands(element.formula)),
    ),
    fact(
      "aliases",
      element.aliases.map((alias) => text(alias)),
    ),
  ]);
}

/**
 * A field (spec 1.1): its record and group, what it holds (type, the key flag, unit, the
 * object it references, its code list), the leading systems of its group (of a masterData without
 * groups: the object's) or the origin of its transaction data, and its other names.
 */
function fieldDetails(model: CompanyModel, element: DataField): Fact[] {
  const record = findElement(model, element.parent);
  const group = element.group === undefined ? undefined : findElement(model, element.group);
  const leading =
    group?.kind === "attributeGroup"
      ? group.leadingSystems
      : record?.kind === "masterData"
        ? record.leadingSystems
        : [];
  return present([
    fact("dataObject", one(element.parent)),
    fact("group", one(element.group)),
    fact("fieldType", element.type === undefined ? [] : [enumValue("fieldType", element.type)]),
    fact("keyField", element.keyField ? [enumValue("flag", "yes")] : []),
    fact(
      "unit",
      element.unitField === undefined ? optionalText(element.unit) : elements([element.unitField]),
    ),
    fact("references", one(element.references)),
    fact(
      "codeList",
      element.values.map((value) =>
        text(value.label === undefined ? value.code : `${value.code} · ${value.label}`),
      ),
    ),
    fact("leading", elements(leading)),
    fact("origin", one(record?.kind === "transactionData" ? record.origin : undefined)),
    fact(
      "aliases",
      element.aliases.map((alias) => text(alias)),
    ),
  ]);
}

/** Whether `measure` reads `field`: its `from`, or a hop of its time, breakdown, filter or unit. */
function measureReads(measure: Measure, field: ElementKey): boolean {
  const paths = [
    ...(measure.time === undefined ? [] : [measure.time]),
    ...measure.by,
    ...measure.where.map((filter) => filter.path),
    ...(measure.unitPath === undefined ? [] : [measure.unitPath]),
  ];
  return (
    measure.from === field || paths.some((path) => (path as readonly string[]).includes(field))
  );
}

/** The assets of a zone. */
function zoneAssets(model: CompanyModel, zone: ElementKey): ElementKey[] {
  return elementsOfKind(model, "asset")
    .filter((asset) => asset.zone === zone)
    .map((asset) => asset.key);
}

/** `schedule` triggers carry their text: "Zeitgesteuert: alle 15 Minuten". */
function triggerValues(trigger: Trigger | undefined): FactValue[] {
  if (trigger === undefined) return [];
  return trigger.kind === "schedule"
    ? [enumValue("trigger", trigger.kind), text(trigger.schedule)]
    : [enumValue("trigger", trigger.kind)];
}

function groupDetails(element: {
  readonly leadingSystems: readonly ElementKey[];
  readonly maintainedBy: readonly ElementKey[];
  readonly consumers: readonly ElementKey[];
  readonly attributes: readonly string[];
}): (Fact | undefined)[] {
  return [
    fact("leading", elements(element.leadingSystems)),
    fact("maintainedBy", elements(element.maintainedBy)),
    fact("consumers", elements(element.consumers)),
    fact(
      "attributes",
      element.attributes.map((attribute) => text(attribute)),
    ),
  ];
}

/** Steps of every process that match, as their processes, the archived ones last. */
function processesWhere(model: CompanyModel, match: (step: ProcessStep) => boolean): FactValue[] {
  const matching = elementsOfKind(model, "process").filter((process) => process.steps.some(match));
  const [active, archived] = [false, true].map((state) =>
    matching.filter((process) => isArchivedProcess(model, process) === state).map(({ key }) => key),
  );
  return processes(active ?? [], archived ?? []);
}

function processes(active: readonly ElementKey[], archived: readonly ElementKey[]): FactValue[] {
  return [
    ...elements(active),
    ...elements(archived).map((value) => ({ ...value, archived: true }) as FactValue),
  ];
}

function usageOf(model: CompanyModel, element: ModelElement): Fact[] {
  switch (element.kind) {
    case "system": {
      const { users = [], archived = [] } =
        systemUsers(model).find((entry) => entry.system === element.key) ?? {};
      const departments = departmentUsage(model)
        .filter((usage) => usage.system === element.key || usage.target === element.key)
        .map((usage) => usage.department);
      return present([
        fact(
          "usedBy",
          elements([...departments, ...users.filter((user) => !user.startsWith("process:"))]),
        ),
        fact(
          "processes",
          processes(
            users.filter((user) => user.startsWith("process:")),
            archived,
          ),
        ),
      ]);
    }
    case "module":
    case "container":
    case "component":
    case "asset": {
      const departments = departmentUsage(model)
        .filter((usage) => usage.target === element.key)
        .map((usage) => usage.department);
      const actors = elementsOfKind(model, "actor")
        .filter((actor) => actor.uses.some((usage) => usage.target === element.key))
        .map((actor) => actor.key);
      return present([
        fact("usedBy", elements([...departments, ...actors])),
        fact(
          "processes",
          processesWhere(model, (step) => step.system === element.key),
        ),
      ]);
    }
    case "zone": {
      // The zone's conduits: the interfaces across its boundary, i.e. with exactly one end among
      // its assets. Those between two of its assets stay on the assets' pages.
      const assets = new Set<ElementKey>(zoneAssets(model, element.key));
      return present([
        fact(
          "conduits",
          elements(
            elementsOfKind(model, "interface")
              .filter((item) => assets.has(item.source) !== assets.has(item.target))
              .map((item) => item.key),
          ),
        ),
      ]);
    }
    case "department":
    case "role":
    case "actor":
      return present([fact("uses", elements(element.uses.map((usage) => usage.target)))]);
    case "masterData":
    case "attributeGroup":
    case "transactionData":
      return present([
        fact(
          "readBy",
          processesWhere(model, (step) => step.reads.includes(element.key)),
        ),
        fact(
          "writtenBy",
          processesWhere(model, (step) => step.writes.includes(element.key)),
        ),
        fact(
          "via",
          elements(
            elementsOfKind(model, "interface")
              .filter((item) => item.carries.includes(element.key))
              .map((item) => item.key),
          ),
        ),
      ]);
    case "interface":
      return present([
        fact(
          "processes",
          processesWhere(model, (step) => step.via.includes(element.key)),
        ),
      ]);
    case "measure":
      return present([
        fact(
          "reports",
          elements(
            elementsOfKind(model, "report")
              .filter((report) => report.measures.includes(element.key))
              .map((report) => report.key),
          ),
        ),
        // The KPIs computed from this one (their formula names it).
        fact(
          "measures",
          elements(
            elementsOfKind(model, "measure")
              .filter(
                (measure) =>
                  measure.formula !== undefined &&
                  formulaOperands(measure.formula).includes(element.key),
              )
              .map((measure) => measure.key),
          ),
        ),
      ]);
    case "field":
      return present([
        fact(
          "measures",
          elements(
            elementsOfKind(model, "measure")
              .filter((measure) => measureReads(measure, element.key))
              .map((measure) => measure.key),
          ),
        ),
      ]);
    case "table":
      // The tables that load from it (`loadsFrom`), without itself (an incremental load).
      return present([
        fact(
          "loadsInto",
          elements(
            elementsOfKind(model, "table")
              .filter((table) => table.key !== element.key && table.loadsFrom.includes(element.key))
              .map((table) => table.key),
          ),
        ),
      ]);
    case "column":
      // The physical foreign keys that point to it (`references`).
      return present([
        fact(
          "referencedBy",
          elements(
            elementsOfKind(model, "column")
              .filter((column) => column.references === element.key)
              .map((column) => column.key),
          ),
        ),
      ]);
    case "capability":
      return present([
        fact(
          "supportedBy",
          elements(
            elementsOfKind(model, "system", "module")
              .filter((item) => item.supports.includes(element.key))
              .map((item) => item.key),
          ),
        ),
        fact(
          "processes",
          elements(
            elementsOfKind(model, "process")
              .filter((process) => process.capabilities.includes(element.key))
              .map((process) => process.key),
          ),
        ),
      ]);
    default:
      return [];
  }
}
