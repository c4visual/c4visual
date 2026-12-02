import {
  IMPORT_TEMPLATE_CONTENT_TYPES,
  type ImportSheetKind,
  type ImportTemplateQuery,
} from "@c4visual/api-contract";
import { getResources, type Locale } from "@c4visual/i18n";
import {
  type AttributeGroup,
  allElements,
  type Capability,
  type CapabilityKey,
  type CompanyModel,
  currencyOf,
  type DataField,
  type DataKey,
  defaultSystemLevel,
  departmentUsage,
  type ElementKey,
  FIELD_TYPES,
  fieldPathText,
  formulaText,
  type Interface,
  KNOWN_DATA_FORMATS,
  KNOWN_INTERFACE_PROTOCOLS,
  KNOWN_SYSTEM_CATEGORIES,
  type LandscapeKey,
  type MasterData,
  MEASURE_DIRECTIONS,
  type Measure,
  type MeasureKey,
  type ModelElement,
  measureFilterText,
  type PhysicalColumn,
  type PhysicalSchema,
  type PhysicalTable,
  type Provenance,
  propertyScaleOf,
  type Report,
  type System,
  TRIGGER_KINDS,
  type TransactionData,
  WELL_KNOWN_PROPERTIES,
  wellKnownProperty,
} from "@c4visual/model";
import {
  columnOf,
  DISPLAY_ONLY_COLUMNS,
  LIST_FORM_COLUMNS,
  SHEET_COLUMNS,
  wellKnownHeader,
} from "./columns";
import { writeCsv } from "./csv-writer";
import { starterCapabilities } from "./starter";
import {
  directionTemplateCell,
  fieldTypeTemplateCell,
  fieldValueText,
  guardFormula,
  listCell,
  normalizedName,
  triggerText,
  wellKnownTemplateCell,
} from "./values";
import { writeXlsx } from "./xlsx-writer";

// The import template (filled with the open ref's catalog): the four content sheets
// of ADR-0032 written from the compiled model, IDs included, headers in the UI locale
// (`import.column.*`), so that importing the template again plans no operation (`importRows`):
// every cell holds the model's value as the import reads it, a default the model only derives
// (a system's level from its category, `false` of a yes/no field) stays empty, and an empty cell
// leaves a value. The `.xlsx` ends with the sheet "Anleitung" with the allowed values, which the
// import ignores (its header names no content kind's columns); a `.csv` holds one content kind.
// The systems sheet has "Genutzt von" (the departments and roles whose `uses` name the
// system) and the workbook a sheet "Fähigkeiten" (the capability map with its supporting systems);
// a model without a catalog (an empty install) gives the headers alone; `starter` gives the
// starter capability map instead of the model's content.
// The systems sheet has one column per well-known property of systems (spec §5), named by
// its label, after the field columns: a value key's cell holds the value's word in the locale,
// which the import reads back as the value, so the round trip still plans nothing.
// The workbook has the sheet "Kennzahlen" (ADR-0032 update 2026-11-28), the
// Kennzahlenhandbuch: every KPI of the departments with its business fields, which round-trip, and
// its data links and reports, which the import never reads; the sheet
// "Felder": every field of the catalog's Stammdaten objects and transaction data, every column of
// which round-trips; and the sheet "Tabellen" (ADR-0032 update 2026-11-29): every column
// of the catalog's physical tables with its schema, table, datatype, key and mapping, the BI
// partner's handover; a column with neither key nor mapping is written too (the import counts it).

/** A template file as the route answers it. */
export interface TemplateFile {
  readonly fileName: string;
  readonly contentType: string;
  readonly data: Uint8Array;
}

type Ui = ReturnType<typeof getResources<"ui">>;

/** `{{name}}` placeholders of an i18n text filled in. */
function fill(text: string, params: Readonly<Record<string, string>>): string {
  return text.replace(/\{\{(\w+)\}\}/gu, (match, name: string) => params[name] ?? match);
}

/** The id path of a key: `element:erp.pps` → `erp.pps`, as a reference cell names it. */
function idOf(key: ElementKey): string {
  return key.slice(key.indexOf(":") + 1);
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Source order: by file, then position, so the sheets list the catalog as its files do. */
function bySource(a: { provenance: Provenance }, b: { provenance: Provenance }): number {
  const x = a.provenance;
  const y = b.provenance;
  return (
    compareStrings(x.file, y.file) ||
    x.range.start.line - y.range.start.line ||
    x.range.start.character - y.range.start.character
  );
}

/** The catalog elements of a kind (no department's declarations), in source order. */
function catalog<K extends ModelElement["kind"]>(
  model: CompanyModel,
  kind: K,
): Extract<ModelElement, { kind: K }>[] {
  return allElements(model)
    .filter(
      (element): element is Extract<ModelElement, { kind: K }> =>
        element.kind === kind && element.provenance.department === undefined,
    )
    .sort(bySource);
}

/** The keys of every property of the elements, sorted. */
function propertyKeys(elements: readonly { properties: Readonly<Record<string, string>> }[]) {
  const keys = new Set<string>();
  for (const element of elements) for (const key of Object.keys(element.properties)) keys.add(key);
  return [...keys].sort(compareStrings);
}

function propertyCells(
  keys: readonly string[],
  properties: Readonly<Record<string, string>>,
): string[] {
  return keys.map((key) => (Object.hasOwn(properties, key) ? (properties[key] as string) : ""));
}

/** The words the template writes for a yes/no field: the locale's "yes", empty for `false`. */
function yes(ui: Ui, value: boolean): string {
  return value ? ui.import.template.yes : "";
}

/** One sheet's rows, the header first. */
type Rows = string[][];

function headers(ui: Ui, kind: ImportSheetKind, properties: readonly string[]): string[] {
  const labels = ui.import.column[kind] as Readonly<Record<string, string>>;
  return [
    ...SHEET_COLUMNS[kind].map((column) => labels[column] ?? column),
    ...properties.map((key) => `${ui.import.column.property}: ${key}`),
  ];
}

/** The well-known properties with a column of their own on the systems sheet, in table order. */
const SYSTEM_PROPERTIES = WELL_KNOWN_PROPERTIES.filter((property) => {
  const kinds: readonly string[] = property.kinds;
  return kinds.includes("system");
});

function systemRows(model: CompanyModel, ui: Ui, locale: Locale): Rows {
  const systems = catalog(model, "system") as System[];
  const properties = propertyKeys(systems).filter(
    (key) => wellKnownProperty(key, "system") === undefined,
  );
  const fields = headers(ui, "systems", []);
  // "Genutzt von": the departments and roles whose `uses` name the system itself, by key.
  const users = new Map<LandscapeKey, string[]>();
  for (const { target, by } of departmentUsage(model)) {
    users.set(target, [...(users.get(target) ?? []), ...by].sort(compareStrings));
  }
  return [
    [
      ...fields,
      ...SYSTEM_PROPERTIES.map((property) => wellKnownHeader(property.key, locale)),
      ...properties.map((key) => `${ui.import.column.property}: ${key}`),
    ],
    ...systems.map((system) => [
      system.id,
      system.name,
      system.category ?? "",
      system.vendor ?? "",
      system.owner === undefined ? "" : idOf(system.owner),
      listCell((users.get(system.key) ?? []).map((key) => idOf(key as ElementKey))),
      system.level === defaultSystemLevel(system.category) ? "" : String(system.level),
      listCell(system.sites.map(idOf)),
      yes(ui, system.external),
      system.url ?? "",
      listCell(system.tags),
      system.description ?? "",
      ...SYSTEM_PROPERTIES.map((property) =>
        Object.hasOwn(system.properties, property.key)
          ? wellKnownTemplateCell(
              property,
              system.properties[property.key] as string,
              propertyScaleOf(model, property.key) !== undefined,
              locale,
            )
          : "",
      ),
      ...propertyCells(properties, system.properties),
    ]),
  ];
}

function interfaceRows(model: CompanyModel, ui: Ui): Rows {
  const interfaces = catalog(model, "interface") as Interface[];
  const properties = propertyKeys(interfaces);
  return [
    headers(ui, "interfaces", properties),
    ...interfaces.map((item) => [
      item.id,
      item.name,
      idOf(item.source),
      idOf(item.target),
      yes(ui, item.bidirectional),
      item.protocol ?? "",
      item.format ?? "",
      item.trigger === undefined ? "" : triggerText(item.trigger),
      item.middleware === undefined ? "" : idOf(item.middleware),
      listCell(item.carries.map(idOf)),
      item.owner === undefined ? "" : idOf(item.owner),
      item.description ?? "",
      ...propertyCells(properties, item.properties),
    ]),
  ];
}

/** The matrix markers the template writes (the import also reads `führend`, `K`, …). */
const LEADING = "L";
const CONSUMER = "C";

/**
 * The matrix's system columns: every catalog system, then any other element a catalog group leads
 * or consumes or transaction data comes from (a module, container or asset), each headed by its ID path, which the import
 * resolves first. An ID that would read as a field column (a system `pflege`) is headed by its name
 * instead when that names it alone; failing that the column is left out (its cells stay empty,
 * which removes nothing).
 */
function systemColumns(
  model: CompanyModel,
  groups: readonly (MasterData | AttributeGroup)[],
  transactions: readonly TransactionData[],
): { readonly key: LandscapeKey; readonly header: string }[] {
  const keys: LandscapeKey[] = (catalog(model, "system") as System[]).map((system) => system.key);
  const others = new Set<LandscapeKey>();
  for (const group of groups) {
    for (const key of [...group.leadingSystems, ...group.consumers]) {
      if (!keys.includes(key)) others.add(key);
    }
  }
  for (const { origin } of transactions) {
    if (origin !== undefined && !keys.includes(origin)) others.add(origin);
  }
  keys.push(...[...others].sort(compareStrings));
  const elements = model.elements as Readonly<Record<string, ModelElement | undefined>>;
  const names = new Map<string, number>();
  for (const element of allElements(model)) {
    if (element.provenance.department !== undefined || !element.key.startsWith("element:")) {
      continue;
    }
    const name = normalizedName(element.name);
    names.set(name, (names.get(name) ?? 0) + 1);
  }
  const isField = (header: string) => columnOf("masterData", header).type !== "unknown";
  const columns: { key: LandscapeKey; header: string }[] = [];
  for (const key of keys) {
    const id = idOf(key);
    if (!isField(id)) {
      columns.push({ key, header: id });
      continue;
    }
    const name = elements[key]?.name;
    if (
      name !== undefined &&
      !isField(name) &&
      names.get(normalizedName(name)) === 1 &&
      elements[`element:${name}`] === undefined
    ) {
      columns.push({ key, header: name });
    }
  }
  return columns;
}

/**
 * The Stammdaten matrix: per object without groups one row (its implicit group); per object with
 * named groups one row per group and, after them, one object row holding only the object's own
 * consumers, attributes and properties when it has any (spec §8: "consumes at least one
 * group"). After, because the import reads a groupless row of an object it has not seen named
 * groups of yet as its implicit group: an Expert who copies the pattern for a new object gets what
 * they meant. The object's
 * fields (ID, name, key, owner) repeat on every row of the object. Transaction data follows, one
 * row each with the "Art" Bewegungsdaten and its origin as L (ADR-0032 update 2026-11-14); the
 * "Art" of master data stays empty, its default.
 */
function masterDataRows(model: CompanyModel, ui: Ui): Rows {
  const objects = catalog(model, "masterData") as MasterData[];
  const groupsOf = new Map<string, AttributeGroup[]>();
  for (const group of catalog(model, "attributeGroup") as AttributeGroup[]) {
    groupsOf.set(group.parent, [...(groupsOf.get(group.parent) ?? []), group]);
  }
  const allGroups = [...objects, ...[...groupsOf.values()].flat()];
  const transactions = catalog(model, "transactionData") as TransactionData[];
  const columns = systemColumns(model, allGroups, transactions);
  const properties = propertyKeys([...allGroups, ...transactions]);
  const head = headers(ui, "masterData", []);
  const rows: Rows = [
    [
      ...head,
      ...columns.map((column) => column.header),
      ...properties.map((key) => `${ui.import.column.property}: ${key}`),
    ],
  ];
  const row = (
    object: MasterData,
    group: AttributeGroup | undefined,
    fields: MasterData | AttributeGroup,
  ): string[] => [
    object.id,
    object.name,
    group?.name ?? "",
    group?.id ?? "",
    object.businessKey ?? "",
    object.owner === undefined ? "" : idOf(object.owner),
    listCell(fields.maintainedBy.map(idOf)),
    "",
    listCell(fields.attributes),
    ...columns.map(({ key }) =>
      fields.leadingSystems.includes(key)
        ? LEADING
        : fields.consumers.includes(key)
          ? CONSUMER
          : "",
    ),
    ...propertyCells(properties, fields.properties),
  ];
  for (const object of objects) {
    const groups = groupsOf.get(object.key) ?? [];
    if (groups.length === 0) {
      rows.push(row(object, undefined, object));
      continue;
    }
    const objectLevel =
      object.consumers.length > 0 ||
      object.attributes.length > 0 ||
      Object.keys(object.properties).length > 0 ||
      object.leadingSystems.length > 0 ||
      object.maintainedBy.length > 0;
    // Object-level `leading` or `maintainedBy` next to groups is C4V-MD-005: written as the model
    // has it, so the import shows the row as `mixed_groups` rather than hiding it.
    for (const group of groups) rows.push(row(object, group, group));
    if (objectLevel) rows.push(row(object, undefined, object));
  }
  // Transaction data after the master data: "Art" Bewegungsdaten, its origin as L.
  for (const data of transactions) {
    rows.push([
      data.id,
      data.name,
      "",
      "",
      "",
      "",
      "",
      ui.import.template.dataKind.transactionData,
      "",
      ...columns.map(({ key }) => (data.origin === key ? LEADING : "")),
      ...propertyCells(properties, data.properties),
    ]);
  }
  return rows;
}

/**
 * The capability map: one row per capability in source order (a parent before its
 * children), with its parent's ID and the catalog systems and modules that support it.
 */
function capabilityRows(model: CompanyModel, ui: Ui): Rows {
  const capabilities = catalog(model, "capability") as Capability[];
  const properties = propertyKeys(capabilities);
  const supporters = new Map<CapabilityKey, LandscapeKey[]>();
  for (const element of allElements(model)) {
    if (element.kind !== "system" && element.kind !== "module") continue;
    if (element.provenance.department !== undefined) continue;
    for (const capability of element.supports) {
      supporters.set(capability, [...(supporters.get(capability) ?? []), element.key]);
    }
  }
  return [
    headers(ui, "capabilities", properties),
    ...capabilities.map((capability) => [
      capability.id,
      capability.name,
      capability.parent === undefined ? "" : idOf(capability.parent),
      listCell((supporters.get(capability.key) ?? []).sort(compareStrings).map(idOf)),
      capability.description ?? "",
      ...propertyCells(properties, capability.properties),
    ]),
  ];
}

/** Every element of a kind, also those departments declare, in source order. */
function everywhere<K extends ModelElement["kind"]>(
  model: CompanyModel,
  kind: K,
): Extract<ModelElement, { kind: K }>[] {
  return allElements(model)
    .filter((element): element is Extract<ModelElement, { kind: K }> => element.kind === kind)
    .sort(bySource);
}

/**
 * Whether a KPI is linked to data: its `from` or its `formula`,
 * as the KPI catalogue's `linkedToData` in `packages/views` (`measure-catalog.ts`): change them
 * together.
 */
function linkedToData(measure: Measure): boolean {
  return measure.from !== undefined || measure.formula !== undefined;
}

/**
 * The Kennzahlenhandbuch (ADR-0032 update 2026-11-28): one row per KPI of every
 * department in source order. The business columns as the import reads them back (the
 * department's ID, the direction's word in the locale, the lists as list cells); then the
 * display-only data links as the language writes them (`from` and `time` as the paths of their
 * keys, the compiled default `time` too; `aggregation` and `overTime` as their DSL values; `by`
 * and `where` as their paths and filters; `formula` as the DSL writes it), the IDs of the
 * reports whose `measures` name the KPI (in source order) and whether it is linked to data, in the
 * KPI catalogue's words.
 */
function measureRows(model: CompanyModel, ui: Ui, locale: Locale): Rows {
  const reports = new Map<MeasureKey, string[]>();
  for (const report of everywhere(model, "report") as Report[]) {
    for (const measure of new Set(report.measures)) {
      reports.set(measure, [...(reports.get(measure) ?? []), report.id]);
    }
  }
  const data = ui.views.table.measures.data;
  return [
    headers(ui, "measures", []),
    ...(everywhere(model, "measure") as Measure[]).map((measure) => [
      measure.id,
      measure.name,
      idOf(measure.department),
      measure.description ?? "",
      measure.unit ?? "",
      measure.direction === undefined ? "" : directionTemplateCell(measure.direction, locale),
      measure.targetValue ?? "",
      listCell(measure.aliases),
      listCell(measure.caveats),
      listCell(measure.questions),
      measure.from === undefined ? "" : idOf(measure.from),
      measure.aggregation ?? "",
      measure.time === undefined ? "" : fieldPathText(measure.time),
      measure.overTime ?? "",
      listCell(measure.by.map(fieldPathText)),
      listCell(measure.where.map(measureFilterText)),
      measure.formula === undefined ? "" : formulaText(measure.formula),
      listCell(reports.get(measure.key) ?? []),
      linkedToData(measure) ? data.linked : data.missing,
    ]),
  ];
}

/** An ID: what a unit cell names when it names a field of the record. */
const ID_SEGMENT = /^[A-Za-z_][A-Za-z0-9_]*$/u;

/**
 * The fields sheet (ADR-0032 update 2026-11-28): one row per field of a catalog
 * Stammdaten object or transaction data, in source order, as the import reads it back: the
 * object's ID, the group's ID within it, the type's word in the locale, the key flag as the
 * locale's "yes", the referenced object's ID, the code list as `<code> = <label>` items. A unit
 * field is written as its ID; a literal unit as it is, in double quotes when it would otherwise
 * read as a field's ID of the record (or its headers) or starts and ends with a quote.
 */
function fieldRows(model: CompanyModel, ui: Ui, locale: Locale): Rows {
  const fields = catalog(model, "field") as DataField[];
  const ids = new Map<DataKey, Set<string>>();
  for (const field of fields)
    ids.set(field.parent, (ids.get(field.parent) ?? new Set()).add(field.id));
  const elements = model.elements as Readonly<Record<string, ModelElement | undefined>>;
  /** Whether a text names a field of the record or of its `partOf` headers. */
  const namesField = (record: DataKey, text: string): boolean => {
    const seen = new Set<DataKey>();
    let current: DataKey | undefined = record;
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      if (ids.get(current)?.has(text) === true) return true;
      const element: ModelElement | undefined = elements[current];
      current = element?.kind === "transactionData" ? element.partOf : undefined;
    }
    return false;
  };
  const unit = (field: DataField): string => {
    if (field.unitField !== undefined)
      return field.unitField.slice(field.unitField.lastIndexOf(".") + 1);
    const text = field.unit;
    if (text === undefined) return "";
    const quoted =
      (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) ||
      (ID_SEGMENT.test(text) && namesField(field.parent, text));
    return quoted ? `"${text}"` : text;
  };
  return [
    headers(ui, "fields", []),
    ...fields.map((field) => [
      idOf(field.parent),
      field.group === undefined ? "" : field.group.slice(field.parent.length + 1),
      field.id,
      field.name,
      field.type === undefined ? "" : fieldTypeTemplateCell(field.type, locale),
      yes(ui, field.keyField),
      field.references === undefined ? "" : idOf(field.references),
      unit(field),
      listCell(field.values.map(fieldValueText)),
      field.description ?? "",
      listCell(field.aliases),
      listCell(field.caveats),
    ]),
  ];
}

/**
 * The tables sheet (ADR-0032 update 2026-11-29): one row per column of a catalog table, in
 * source order, as the import reads it back: the schema's ID, its system's ID path, database and
 * physical name, the table's physical name and ID, the column's physical name and ID, its
 * datatype, the locale's "yes" for a key column, its mapping as a field path and its description.
 * A table without columns has no row.
 */
function tableRows(model: CompanyModel, ui: Ui): Rows {
  const elements = model.elements as Readonly<Record<string, ModelElement | undefined>>;
  return [
    headers(ui, "tables", []),
    ...(catalog(model, "column") as PhysicalColumn[]).flatMap((column) => {
      const table = elements[column.parent] as PhysicalTable | undefined;
      const schema = table === undefined ? undefined : (elements[table.parent] as PhysicalSchema);
      if (table === undefined || schema === undefined) return [];
      return [
        [
          idOf(schema.key),
          schema.system === undefined ? "" : idOf(schema.system),
          schema.database ?? "",
          schema.name,
          table.name,
          table.key.slice(table.key.lastIndexOf(".") + 1),
          column.name,
          column.key.slice(column.key.lastIndexOf(".") + 1),
          column.datatype ?? "",
          yes(ui, column.keyColumn),
          column.maps === undefined ? "" : fieldPathText(column.maps),
          column.description ?? "",
        ],
      ];
    }),
  ];
}

/** The starter capability map as the rows of a capabilities sheet: no supporting systems. */
function starterCapabilityRows(locale: Locale, ui: Ui): Rows {
  return [
    headers(ui, "capabilities", []),
    ...starterCapabilities(locale).map(({ id, name, parent }) => [id, name, parent ?? "", "", ""]),
  ];
}

const SHEET_ROWS: Readonly<
  Record<ImportSheetKind, (model: CompanyModel, ui: Ui, locale: Locale) => Rows>
> = {
  systems: systemRows,
  interfaces: interfaceRows,
  masterData: masterDataRows,
  capabilities: capabilityRows,
  measures: measureRows,
  fields: fieldRows,
  tables: tableRows,
};

/**
 * The template's sheet order: the order an inventory is usually filled in, then the
 * Kennzahlenhandbuch, the fields and the physical tables (each appended as it came).
 */
export const TEMPLATE_SHEETS: readonly ImportSheetKind[] = [
  "systems",
  "interfaces",
  "masterData",
  "capabilities",
  "measures",
  "fields",
  "tables",
];

/** The sheets without property columns (`Eigenschaft: <key>`): the guide lists none for them. */
const WITHOUT_PROPERTIES: ReadonlySet<ImportSheetKind> = new Set(["measures", "fields", "tables"]);

/** `id (label)` for each value, in the given order. */
function labelled(values: readonly string[], labels: Readonly<Record<string, string>>): string {
  return values
    .map((value) => (labels[value] === undefined ? value : `${value} (${labels[value]})`))
    .join(", ");
}

/** `id (name)` of each catalog element of the kind (departments: every one). */
function named(model: CompanyModel, kind: "department" | "site"): string {
  const elements = allElements(model)
    .filter((element) => element.kind === kind)
    .sort((a, b) => compareStrings(a.key, b.key));
  return elements.map((element) => `${idOf(element.key)} (${element.name})`).join(", ");
}

/**
 * The "Anleitung" sheet: per content sheet and column what it holds and which values it allows
 * (the model's departments and sites, the known categories, protocols, formats and triggers with
 * their labels), then the rules every sheet shares. Its header names no content column, so the
 * import ignores it (`no_known_headers`).
 */
function guideRows(model: CompanyModel, locale: Locale): Rows {
  const ui = getResources(locale, "ui");
  const enums = getResources(locale, "enums");
  const guide = ui.import.template.guide;
  const values: Readonly<Record<string, string>> = {
    departments: named(model, "department"),
    sites: named(model, "site"),
    categories: labelled(KNOWN_SYSTEM_CATEGORIES, enums.systemCategory),
    protocols: labelled(KNOWN_INTERFACE_PROTOCOLS, enums.protocol),
    formats: labelled(KNOWN_DATA_FORMATS, enums.format),
    triggers: TRIGGER_KINDS.map(
      (kind) => `${kind === "schedule" ? "schedule: …" : kind} (${enums.trigger[kind]})`,
    ).join(", "),
    yes: ui.import.template.yes,
    no: ui.import.template.no,
    masterData: ui.import.template.dataKind.masterData,
    transactionData: ui.import.template.dataKind.transactionData,
    directions: labelled(MEASURE_DIRECTIONS, enums.measureDirection),
    linked: ui.views.table.measures.data.linked,
    missing: ui.views.table.measures.data.missing,
    types: labelled(FIELD_TYPES, enums.fieldType),
  };
  const rows: Rows = [[guide.header.sheet, guide.header.column, guide.header.values]];
  for (const rule of GUIDE_RULES) rows.push([guide.allSheets, "", guide.rules[rule]]);
  for (const kind of TEMPLATE_SHEETS) {
    const sheet = ui.import.sheet[kind];
    const labels = ui.import.column[kind] as Readonly<Record<string, string>>;
    const texts = guide[kind] as Readonly<Record<string, string>>;
    const displayOnly: readonly string[] = DISPLAY_ONLY_COLUMNS[kind];
    for (const column of SHEET_COLUMNS[kind]) {
      const text = fill(texts[column] ?? "", values);
      rows.push([
        sheet,
        labels[column] ?? column,
        displayOnly.includes(column) ? `${text} ${guide.displayOnly}` : text,
      ]);
    }
    if (kind === "systems") {
      for (const property of SYSTEM_PROPERTIES) {
        const own = propertyScaleOf(model, property.key);
        const text = fill(guide.wellKnown[property.type], {
          values:
            own === undefined
              ? labelled(
                  property.type === "value" ? property.values : [],
                  (enums as Readonly<Record<string, Readonly<Record<string, string>>>>)[
                    property.key
                  ] ?? {},
                )
              : [...new Set(own.values)].join(", "),
          currency: currencyOf(model),
        });
        rows.push([sheet, wellKnownHeader(property.key, locale), text]);
      }
    }
    if (kind === "masterData") {
      rows.push([sheet, guide.systemColumn, guide.matrix]);
      // The list form: read by the import, not written by the template.
      const list = LIST_FORM_COLUMNS.masterData.map((column) => labels[column] ?? column);
      rows.push([sheet, list.join(", "), guide.listForm]);
    }
    // The Kennzahlenhandbuch, the fields and the tables sheet have no property columns.
    if (!WITHOUT_PROPERTIES.has(kind))
      rows.push([sheet, `${ui.import.column.property}: …`, guide.property]);
  }
  return rows;
}

/** The order of the guide's general rules. */
const GUIDE_RULES = [
  "ids",
  "emptyCell",
  "lists",
  "references",
  "organization",
  "properties",
  "csv",
] as const;

/** A ref as a file name part: `scenario/erp-2027` → `scenario-erp-2027`. */
function refPart(ref: string): string {
  return ref.replaceAll(/[^A-Za-z0-9._-]+/gu, "-");
}

/**
 * The import template of the model (ADR-0032): an `.xlsx` with the sheets "Systeme",
 * "Schnittstellen", "Stammdaten", "Fähigkeiten", "Kennzahlen" (the Kennzahlenhandbuch),
 * "Felder", "Tabellen" and "Anleitung" (names, headers and the guide in
 * `locale`), or the `.csv` of one content kind (`;`, UTF-8 with a BOM). Both carry the formula
 * guard (`guardFormula`) that the import's `cellValue` drops again. With `starter` the
 * `.xlsx` is the starter capability map alone: one sheet "Fähigkeiten", the same for every model.
 * Pure and deterministic: the same model gives the same bytes.
 */
export function importTemplate(
  model: CompanyModel,
  ref: string,
  query: ImportTemplateQuery,
): TemplateFile {
  const ui = getResources(query.locale, "ui");
  if (query.format === "csv") {
    const kind = query.content;
    return {
      fileName: `${ui.import.template.filePrefix}-${ui.import.template.fileKind[kind]}-${refPart(ref)}.csv`,
      contentType: IMPORT_TEMPLATE_CONTENT_TYPES.csv,
      data: writeCsv(SHEET_ROWS[kind](model, ui, query.locale)),
    };
  }
  const guarded = (rows: Rows) =>
    rows.map((cells, index) =>
      index === 0 ? cells : cells.map((cell) => guardFormula(cell, "xlsx")),
    );
  if (query.starter === "capabilities") {
    return {
      fileName: `${ui.import.template.starter.fileName}.xlsx`,
      contentType: IMPORT_TEMPLATE_CONTENT_TYPES.xlsx,
      data: writeXlsx([
        {
          name: ui.import.sheet.capabilities,
          rows: guarded(starterCapabilityRows(query.locale, ui)),
          header: true,
        },
      ]),
    };
  }
  return {
    fileName: `${ui.import.template.filePrefix}-${refPart(ref)}.xlsx`,
    contentType: IMPORT_TEMPLATE_CONTENT_TYPES.xlsx,
    data: writeXlsx([
      ...TEMPLATE_SHEETS.map((kind) => ({
        name: ui.import.sheet[kind],
        rows: guarded(SHEET_ROWS[kind](model, ui, query.locale)),
        header: true,
      })),
      { name: ui.import.template.guideSheet, rows: guideRows(model, query.locale), header: true },
    ]),
  };
}
