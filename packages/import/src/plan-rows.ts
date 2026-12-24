import {
  EDIT_LIMITS,
  EditOperationSchema,
  type ImportFieldChange,
  type ImportInfo,
  type ImportIssue,
  type ImportIssueCode,
  type ImportRowPreview,
  type ImportSheetKind,
  type ImportSheetSummary,
} from "@c4visual/api-contract";
import { getResources, type Locale, locales } from "@c4visual/i18n";
import {
  allElements,
  ancestorsOf,
  type CapabilityKey,
  type CompanyModel,
  canonicalMapping,
  clearsCatalogValue,
  type DataField,
  type DataKey,
  type DataPath,
  defaultSystemLevel,
  departmentUsage,
  type EditFailure,
  type EditOperation,
  type EditParams,
  type ElementFieldTarget,
  type ElementKey,
  type ElementKind,
  type ElementOfKind,
  type FieldKey,
  type FieldType,
  type FieldValue,
  fieldPathText,
  foldIdentifier,
  type InterfaceKey,
  type LandscapeKey,
  type MeasureDirection,
  type MeasureKey,
  type ModelElement,
  type Namespace,
  type NewColumn,
  type OrgKey,
  type PhysicalColumn,
  type PropertyTarget,
  parseElementKey,
  propertyScaleOf,
  type RoleKey,
  type SchemaKey,
  type SqlDialect,
  schemaDialect,
  suggestId,
  type Trigger,
  wellKnownProperty,
} from "@c4visual/model";
import {
  columnOf,
  DISPLAY_ONLY_COLUMNS,
  detectKind,
  MAX_HEADER_LENGTH,
  namesAnyColumn,
  REQUIRED_COLUMNS,
} from "./columns";
import { invalidImport } from "./errors";
import { type ImportRow, type ImportSheet, type ImportWorkbook, requireRowLimit } from "./sheets";
import {
  booleanValue,
  cellValue,
  dataKindValue,
  directionValue,
  fieldTypeValue,
  fieldValueItem,
  fieldValueText,
  isImportId,
  levelValue,
  listItems,
  matrixMarker,
  normalizedName,
  openValue,
  sameWellKnownValue,
  triggerText,
  triggerValue,
  union,
  wellKnownCell,
} from "./values";

// Rows → edit operations (ADR-0032): which sheets are content, which element each row
// describes (by ID, then normalized name among catalog elements), what it changes (additively:
// an empty cell leaves a value, a list cell only adds, nothing is deleted or renamed) and why a row
// is skipped. Pure and deterministic: the same workbook on the same model gives the same rows and
// operations. Planning the operations (`applyOperations`) is the caller's (`write/imports.ts`).
// A department's import of local tools (ADR-0032 update 2026-11-14) reads the systems and
// interfaces sheets as that department's `local` elements instead (`LOCAL_SHEET_READERS`).
// The catalog import can start a workspace from zero (ADR-0032): the
// systems sheet creates the departments and sites it names and reads "Genutzt von", and a
// capabilities sheet declares the capability map with its supporting systems.
// The Kennzahlenhandbuch (`measures`, ADR-0032 update 2026-11-28) adds KPIs into the
// departments its rows name and fills their business fields; its data-link columns are never read.
// The fields sheet (`fields`, same update) adds fields to the catalog's Stammdaten
// objects and transaction data and fills what an existing field does not say yet.
// The tables sheet (`tables`, ADR-0032 update 2026-11-29) turns a filtered schema
// list into physical schemas, tables and columns (`TablesReader`): one `addTable` carries a new
// table's columns, and a row with neither "Bildet ab" nor a key is skipped and counted.

/** A row of a content sheet: `<sheet>\u0000<row>`, how `excludedRows` and planner failures name it. */
export function rowId(sheet: string, row: number): string {
  return `${sheet}\u0000${row}`;
}

/** A row a planner refused in an earlier pass, with the refusal. */
export interface FailedRow {
  readonly op: EditOperation["op"];
  readonly failure: EditFailure;
}

export interface ImportRowsInput {
  /** The head's model, the one the operations are planned on. */
  readonly model: CompanyModel;
  readonly workbook: ImportWorkbook;
  /** A CSV file's content kind, chosen by the Expert; default: from its headers. */
  readonly content?: ImportSheetKind | undefined;
  /** Rows the Expert unticked (`rowId`). */
  readonly excluded: ReadonlySet<string>;
  /** Rows a planner refused (`rowId`): skipped as `planner_failed`. */
  readonly failed: ReadonlyMap<string, FailedRow>;
  /**
   * A department's import of local tools: the department (`org:<id>`) whose `local`
   * elements the rows match and declare. Absent: the catalog import.
   */
  readonly department?: OrgKey | undefined;
  /**
   * The system or container of the tables sheet's rows whose System cell is empty (the
   * request's `system`, so a raw schema export needs no System column); no other sheet reads it.
   */
  readonly system?: LandscapeKey | undefined;
}

/** The rows of a file as operations. */
export interface ImportRows {
  readonly sheets: readonly ImportSheetSummary[];
  /** Notes on sheets and columns. */
  readonly infos: readonly ImportInfo[];
  /**
   * Every data row of the content sheets, in the order they are applied; not the tables sheet's
   * rows with neither "Bildet ab" nor a key, which its `unmapped_rows` note counts.
   */
  readonly rows: readonly ImportRowPreview[];
  /** The operations of the planned rows, in row order. */
  readonly operations: readonly EditOperation[];
  /** For each operation, the `rowId` of its row. */
  readonly rowOfOperation: readonly string[];
}

const KIND_ORDER: readonly ImportSheetKind[] = [
  "systems",
  "masterData",
  "interfaces",
  "capabilities",
  "measures",
  "fields",
  "tables",
];

/**
 * The sheets a department's import of local tools ignores, with the reason: the catalog's
 * Stammdaten and capability map (`catalog_only`), and the Kennzahlenhandbuch, which an Expert
 * imports (`experts_only`, ADR-0032 update 2026-11-28).
 */
const NOT_LOCAL: ReadonlyMap<ImportSheetKind, string> = new Map([
  ["masterData", "catalog_only"],
  ["capabilities", "catalog_only"],
  ["measures", "experts_only"],
  ["fields", "catalog_only"],
  // Schemas are catalog only (ADR-0042 §1): never a department's.
  ["tables", "catalog_only"],
]);

/** A content sheet with its kind. */
interface ContentSheet {
  readonly sheet: ImportSheet;
  readonly kind: ImportSheetKind;
}

/**
 * The content sheets of a workbook, in applied order, and the notes on the others: per kind the
 * first visible sheet in tab order whose header row describes it (`detectKind`); hidden sheets,
 * sheets without known headers and a second sheet of a kind are listed as ignored. A content
 * sheet over the row limit is refused (`requireRowLimit`, `too_many_rows`). A CSV file's one sheet
 * is of the chosen `content` kind, else of its headers' kind. A department's import of local tools
 * (`local`) reads no Stammdaten, no capabilities and no Kennzahlenhandbuch: such a sheet is
 * ignored (with `NOT_LOCAL`'s reason), a CSV file of them is `no_known_headers`.
 *
 * @throws ImportError `invalid_import` (`no_known_headers`, `too_many_rows`)
 */
export function contentSheets(
  workbook: ImportWorkbook,
  content: ImportSheetKind | undefined,
  local = false,
): { readonly sheets: readonly ContentSheet[]; readonly infos: readonly ImportInfo[] } {
  const infos: ImportInfo[] = [];
  const found = new Map<ImportSheetKind, ImportSheet>();
  if (workbook.format === "csv") {
    const [sheet] = workbook.sheets;
    const headers = sheet.rows[0]?.cells ?? [];
    const kind =
      content === undefined
        ? detectKind(headers)
        : namesAnyColumn(content, headers)
          ? content
          : undefined;
    if (kind === undefined || (local && NOT_LOCAL.has(kind))) {
      throw invalidImport("no_known_headers", `${sheet.name} names no known column`, {
        sheet: sheet.name,
      });
    }
    requireRowLimit(sheet);
    return { sheets: [{ sheet, kind }], infos };
  }
  for (const sheet of workbook.sheets) {
    const kind = detectKind(sheet.rows[0]?.cells ?? []);
    if (kind === undefined) {
      infos.push(ignored(sheet.name, "no_known_headers"));
    } else if (local && NOT_LOCAL.has(kind)) {
      infos.push(ignored(sheet.name, NOT_LOCAL.get(kind) as string));
    } else if (found.has(kind)) {
      infos.push({
        ...ignored(sheet.name, "duplicate_kind"),
        params: { reason: "duplicate_kind", kind },
      });
    } else {
      requireRowLimit(sheet);
      found.set(kind, sheet);
    }
  }
  for (const name of workbook.hiddenSheets) infos.push(ignored(name, "hidden"));
  if (found.size === 0) throw invalidImport("no_known_headers", "No sheet names known columns");
  const sheets = KIND_ORDER.flatMap((kind) => {
    const sheet = found.get(kind);
    return sheet === undefined ? [] : [{ sheet, kind }];
  });
  return { sheets, infos };
}

function ignored(sheet: string, reason: string): ImportInfo {
  return { code: "ignored_sheet", sheet, params: { reason } };
}

/** One element the rows can match or reference: from the model or from an earlier row. */
interface Entry {
  readonly key: ElementKey;
  readonly kind: ElementKind;
  readonly name: string;
  /** A group's or a field's parent object. */
  readonly parent?: DataKey;
  /** A field's attribute group; absent outside a group. */
  readonly group?: DataKey;
  /** A KPI's department: the Kennzahlenhandbuch matches names within it. */
  readonly department?: OrgKey;
}

/**
 * What the rows match and reference (ADR-0032): the model's catalog elements (no department's
 * `local` elements or their parts; departments and sites for `owner`, `sites` and "Pflege";
 * departments' roles for "Genutzt von"; the departments' KPIs for the Kennzahlenhandbuch) and the
 * elements the planned rows before declare. Rows claim the element they describe, so a second row
 * of it is `duplicate_row`. In a department's import of local tools (`department`) also that
 * department's `local` systems and interfaces (not their parts).
 */
class Registry {
  readonly #byKey = new Map<ElementKey, Entry>();
  readonly #byName = new Map<string, Entry[]>();
  readonly #locals = new Map<string, ElementKey[]>();
  readonly #claimed = new Map<ElementKey, number>();
  readonly #groups = new Map<DataKey, Entry[]>();
  readonly #fields = new Map<DataKey, Entry[]>();
  /** Per namespace and normalized name: the elements a planned rename took that name from. */
  readonly #former = new Map<string, ElementKey[]>();
  /** Per system: the departments and roles whose `uses` name it, sorted by key. */
  readonly #users = new Map<LandscapeKey, (OrgKey | RoleKey)[]>();
  /** Per capability: the catalog systems and modules that `support` it, sorted by key. */
  readonly #supporters = new Map<CapabilityKey, LandscapeKey[]>();
  /** The workspace declares exactly one company (C4V-ORG-002): a new site has a block to go to. */
  readonly hasCompany: boolean;
  /** The head's model the rows are matched against. */
  readonly source: CompanyModel;
  readonly #model: CompanyModel;
  /** The department of an import of local tools; `undefined` for the catalog import. */
  readonly department: OrgKey | undefined;

  constructor(model: CompanyModel, department?: OrgKey) {
    this.#model = model;
    this.source = model;
    this.department = department;
    let companies = 0;
    for (const { target, by } of departmentUsage(model)) {
      this.#users.set(target, [...(this.#users.get(target) ?? []), ...by].sort(compareStrings));
    }
    for (const element of allElements(model)) {
      if (element.kind === "company") companies += 1;
      if (
        (element.kind === "system" || element.kind === "module") &&
        element.provenance.department === undefined
      ) {
        for (const capability of element.supports) {
          this.#supporters.set(
            capability,
            [...(this.#supporters.get(capability) ?? []), element.key].sort(compareStrings),
          );
        }
      }
      if (element.provenance.local) {
        const name = `${namespaceOf(element.key)}\u0000${normalizedName(element.name)}`;
        this.#locals.set(name, [...(this.#locals.get(name) ?? []), element.key]);
      }
      const ownLocal =
        department !== undefined &&
        element.provenance.local &&
        element.provenance.department === department &&
        (element.kind === "system" || element.kind === "interface");
      // Departments themselves are referenced (`owner`, "Pflege"), and their roles ("Genutzt
      // von"); the Kennzahlenhandbuch matches their KPIs; what else they declare is not.
      if (
        !ownLocal &&
        element.provenance.department !== undefined &&
        element.kind !== "department" &&
        element.kind !== "role" &&
        element.kind !== "measure"
      ) {
        continue;
      }
      this.add({
        key: element.key,
        kind: element.kind,
        name: element.name,
        ...(element.kind === "attributeGroup" ? { parent: element.parent } : {}),
        ...(element.kind === "measure" ? { department: element.department } : {}),
        ...(element.kind === "field"
          ? {
              parent: element.parent,
              ...(element.group === undefined ? {} : { group: element.group }),
            }
          : {}),
      });
    }
    this.hasCompany = companies === 1;
  }

  /** The departments and roles that use the system (`uses`), sorted by key. */
  users(system: LandscapeKey): readonly (OrgKey | RoleKey)[] {
    return this.#users.get(system) ?? [];
  }

  /** `true` when `by` uses the system: a role itself, a department itself or one of its roles. */
  uses(by: OrgKey | RoleKey, system: LandscapeKey): boolean {
    const users = this.users(system);
    if (users.includes(by)) return true;
    if (!by.startsWith("org:")) return false;
    const roles = `role:${by.slice("org:".length)}.`;
    return users.some((user) => user.startsWith(roles));
  }

  /** The catalog systems and modules that support the capability, sorted by key. */
  supporters(capability: CapabilityKey): readonly LandscapeKey[] {
    return this.#supporters.get(capability) ?? [];
  }

  /**
   * The ids a new department or site cannot take: those of the `org` namespace (company, legal
   * entities, sites, departments) and, as a department's id must not be a top-level element's or
   * data object's (C4V-ID-003), the top-level element and data ids.
   */
  orgTaken(id: string): boolean {
    return (
      this.#byKey.has(`org:${id}`) ||
      this.#byKey.has(`element:${id}`) ||
      this.#byKey.has(`data:${id}`)
    );
  }

  model(key: ElementKey): ModelElement | undefined {
    return (this.#model.elements as Readonly<Record<string, ModelElement>>)[key];
  }

  /** Whether the workspace declares its own `propertyScale` of `property` (spec §5). */
  ownScale(property: string): boolean {
    return propertyScaleOf(this.#model, property) !== undefined;
  }

  get(key: ElementKey): Entry | undefined {
    return this.#byKey.get(key);
  }

  add(entry: Entry): void {
    this.#byKey.set(entry.key, entry);
    const name = `${namespaceOf(entry.key)}\u0000${normalizedName(entry.name)}`;
    this.#byName.set(name, [...(this.#byName.get(name) ?? []), entry]);
    if (entry.kind === "attributeGroup" && entry.parent !== undefined) {
      this.#groups.set(entry.parent, [...(this.#groups.get(entry.parent) ?? []), entry]);
    }
    if (entry.kind === "field" && entry.parent !== undefined) {
      this.#fields.set(entry.parent, [...(this.#fields.get(entry.parent) ?? []), entry]);
    }
  }

  /**
   * Gives a registered element the display name a planned row renames it to, so the later rows'
   * name lookups (`named`, `withName`) see the name the commit will declare: after two groups
   * swap their names, a field row naming one of them gets the group that has the name now. The
   * old name still finds the element while no element has it as its current name.
   */
  rename(key: ElementKey, name: string): void {
    const old = this.#byKey.get(key);
    if (old === undefined || old.name === name) return;
    const entry: Entry = { ...old, name };
    this.#byKey.set(key, entry);
    const oldName = `${namespaceOf(key)}\u0000${normalizedName(old.name)}`;
    const rest = (this.#byName.get(oldName) ?? []).filter((each) => each.key !== key);
    if (rest.length === 0) this.#byName.delete(oldName);
    else this.#byName.set(oldName, rest);
    const newName = `${namespaceOf(key)}\u0000${normalizedName(name)}`;
    this.#byName.set(newName, [...(this.#byName.get(newName) ?? []), entry]);
    const former = this.#former.get(oldName) ?? [];
    if (!former.includes(key)) this.#former.set(oldName, [...former, key]);
    if (old.parent === undefined) return;
    for (const lists of [this.#groups, this.#fields]) {
      const list = lists.get(old.parent);
      if (list !== undefined) {
        lists.set(
          old.parent,
          list.map((each) => (each.key === key ? entry : each)),
        );
      }
    }
  }

  /** The fields of a Stammdaten object or transaction data: the model's, then the planned rows'. */
  fieldsOf(object: DataKey): readonly Entry[] {
    return this.#fields.get(object) ?? [];
  }

  /** The attribute groups of a Stammdaten object: the model's, then the planned rows'. */
  groupsOf(object: DataKey): readonly Entry[] {
    return this.#groups.get(object) ?? [];
  }

  /**
   * The entries of a namespace with the normalized name: by their current names (a rename the
   * rows planned included), else by a name such a rename replaced.
   */
  named(namespace: Namespace, name: string): readonly Entry[] {
    const key = `${namespace}\u0000${normalizedName(name)}`;
    const current = this.#byName.get(key);
    if (current !== undefined && current.length > 0) return current;
    return (this.#former.get(key) ?? []).flatMap((each) => this.#byKey.get(each) ?? []);
  }

  /** The `entries` with the normalized name, as `named` finds them: current names first. */
  withName(entries: readonly Entry[], name: string): readonly Entry[] {
    const wanted = normalizedName(name);
    const current = entries.filter((entry) => normalizedName(entry.name) === wanted);
    if (current.length > 0) return current;
    return entries.filter((entry) =>
      this.#former.get(`${namespaceOf(entry.key)}\u0000${wanted}`)?.includes(entry.key),
    );
  }

  /** The `local` elements of a namespace with the normalized name (for the `local_name` note). */
  locals(namespace: Namespace, name: string): readonly ElementKey[] {
    return this.#locals.get(`${namespace}\u0000${normalizedName(name)}`) ?? [];
  }

  /** The row that claimed the element, if one did. */
  claimedBy(key: ElementKey): number | undefined {
    return this.#claimed.get(key);
  }

  claim(key: ElementKey, row: number): void {
    if (!this.#claimed.has(key)) this.#claimed.set(key, row);
  }

  /** The ids a new top-level declaration of the namespace cannot take (and departments'). */
  taken(namespace: Namespace): (id: string) => boolean {
    return (id) =>
      this.#byKey.has(`${namespace}:${id}`) ||
      ((namespace === "element" || namespace === "data") &&
        this.#byKey.get(`org:${id}`)?.kind === "department");
  }

  /**
   * The ids a new `local` declaration of the department cannot take, as the planners'
   * `localIdTaken` sees them: a system's id is taken by the department's local systems and roles,
   * the catalog's top-level elements, departments and sites; an interface's by the department's
   * and the catalog's interfaces.
   */
  localTaken(namespace: "element" | "interface", department: OrgKey): (id: string) => boolean {
    const scope = department.slice("org:".length);
    const top = this.taken(namespace);
    return (id) =>
      top(id) ||
      this.#byKey.has(`${namespace}:${scope}.${id}`) ||
      (namespace === "element" &&
        (this.model(`role:${scope}.${id}`) !== undefined || this.model(`org:${id}`) !== undefined));
  }

  /** The group ids of a Stammdaten object (model and rows). */
  groupIds(object: DataKey): (id: string) => boolean {
    return (id) => this.#byKey.has(`${object}.${id}`);
  }
}

function namespaceOf(key: ElementKey): Namespace {
  return parseElementKey(key)?.namespace ?? "element";
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The kinds each reference position accepts (spec §16). */
const REFERENCE_KINDS = {
  department: ["department"],
  site: ["site"],
  endpoint: ["system", "module", "container", "component", "asset", "actor"],
  middleware: ["system", "module"],
  consumer: ["system", "module", "container", "asset"],
  data: ["masterData", "attributeGroup", "transactionData"],
  record: ["masterData", "transactionData"],
  capability: ["capability"],
  supporter: ["system", "module"],
  schemaSystem: ["system", "container"],
} as const satisfies Readonly<Record<string, readonly ElementKind[]>>;

type ReferencePosition = keyof typeof REFERENCE_KINDS;

const POSITION_NAMESPACE: Readonly<Record<ReferencePosition, Namespace>> = {
  department: "org",
  site: "org",
  endpoint: "element",
  middleware: "element",
  consumer: "element",
  data: "data",
  record: "data",
  capability: "capability",
  supporter: "element",
  schemaSystem: "element",
};

/** A reference that resolved, or the issue it is. */
type Resolved<K extends ElementKey> =
  { readonly key: K } | { readonly code: ImportIssueCode; readonly params: EditParams };

/** The longest values per field (`EDIT_LIMITS`), checked as `too_long`. */
const MAX_LENGTH = {
  id: EDIT_LIMITS.identifier,
  name: EDIT_LIMITS.name,
  text: EDIT_LIMITS.text,
  url: EDIT_LIMITS.url,
  description: EDIT_LIMITS.description,
} as const;

/** Control characters a one-line value must not hold and halves of a surrogate pair (as the edit schemas). */
const CONTROL = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u;
const CONTROL_EXCEPT_LINES = /(?![\t\n])[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u;

/** One row being read: its cells by column and its issues, notes and changes. */
class RowReader {
  readonly issues: ImportIssue[] = [];
  readonly infos: ImportInfo[] = [];
  readonly changes: ImportFieldChange[] = [];
  readonly operations: EditOperation[] = [];
  readonly #sheet: ParsedSheet;
  readonly row: ImportRow;

  constructor(sheet: ParsedSheet, row: ImportRow) {
    this.#sheet = sheet;
    this.row = row;
  }

  get sheet(): string {
    return this.#sheet.sheet.name;
  }

  get kind(): ImportSheetKind {
    return this.#sheet.kind;
  }

  /** The header text of a column: as the file has it, else (a missing column) its label. */
  header(column: string): string {
    return this.#sheet.headers.get(column) ?? this.#sheet.label(column);
  }

  /** A field column's value (trimmed), `undefined` when empty or the sheet has no such column. */
  value(column: string): string | undefined {
    const index = this.#sheet.columns.get(column);
    return index === undefined ? undefined : cellValue(this.row.cells[index]);
  }

  issue(code: ImportIssueCode, column: string, params: EditParams = {}): void {
    this.issueAt(code, this.header(column), params);
  }

  /** An issue on the column with this header text; a row lists its first `MAX_ROW_ISSUES`. */
  issueAt(code: ImportIssueCode, header: string, params: EditParams = {}): void {
    if (this.full) return;
    this.issues.push({ code, sheet: this.sheet, row: this.row.number, column: header, params });
  }

  /**
   * The row lists `MAX_ROW_ISSUES` issues: it is skipped whatever its other cells hold, so a
   * reader's loop over the columns stops reading them.
   */
  get full(): boolean {
    return this.issues.length >= MAX_ROW_ISSUES;
  }

  info(code: ImportInfo["code"], column: string, params: EditParams): void {
    this.infos.push({
      code,
      sheet: this.sheet,
      row: this.row.number,
      column: this.header(column),
      params,
    });
  }

  /** A text field within its length, one line (or several for a description). */
  text(column: string, max: number, lines = false): string | undefined {
    const raw = this.value(column);
    if (raw === undefined) return undefined;
    // An .xlsx keeps an escaped carriage return (`_x000D_`, `&#13;`): a line break is `\n`
    // alone, as the CSV and .xls readers already hand it over.
    const value = lines ? raw.replace(/\r\n?/g, "\n") : raw;
    if (value.length > max) {
      this.issue("too_long", column, { max });
      return undefined;
    }
    if ((lines ? CONTROL_EXCEPT_LINES : CONTROL).test(value)) {
      this.issue("invalid_value", column, { value: clip(value) });
      return undefined;
    }
    return value;
  }

  /** The items of a list column, each within the text limit. */
  list(column: string): string[] | undefined {
    const value = this.value(column);
    if (value === undefined) return undefined;
    const items = listItems(value);
    if (items.length > EDIT_LIMITS.list) {
      this.issue("too_long", column, { max: EDIT_LIMITS.list });
      return undefined;
    }
    const long = items.find((item) => item.length > EDIT_LIMITS.text);
    if (long !== undefined) {
      this.issue("too_long", column, { max: EDIT_LIMITS.text });
      return undefined;
    }
    if (items.some((item) => CONTROL.test(item))) {
      this.issue("invalid_value", column, { value: clip(value) });
      return undefined;
    }
    return items;
  }

  change(
    field: string,
    column: string,
    value: ImportFieldChange["new"],
    old?: ImportFieldChange["new"],
  ): void {
    this.changes.push({
      field,
      column: this.header(column),
      ...(old === undefined ? {} : { old }),
      new: value,
    });
  }

  changeAt(
    field: string,
    header: string,
    value: ImportFieldChange["new"],
    old?: ImportFieldChange["new"],
  ): void {
    this.changes.push({ field, column: header, ...(old === undefined ? {} : { old }), new: value });
  }

  /**
   * The column that names the row: its ID column when filled, else its name column; on the tables
   * sheet the column's ("Spalten-ID", else "Spalte").
   */
  get identity(): string {
    if (this.kind === "tables") return this.value("columnId") !== undefined ? "columnId" : "column";
    return this.value("id") !== undefined ? "id" : "name";
  }

  /** The row's name for the preview: its name cell; on the tables sheet `<table>.<column>`. */
  get name(): string | undefined {
    if (this.kind !== "tables") return this.value("name");
    const table = this.value("table");
    const column = this.value("column");
    return table === undefined || column === undefined ? column : `${table}.${column}`;
  }
}

/** A value for messages: one line, at most 80 characters. */
function clip(value: string): string {
  const line = value.replaceAll(/\s+/gu, " ").trim();
  return line.length <= 80 ? line : `${line.slice(0, 79)}…`;
}

/**
 * A header longer than `MAX_HEADER_LENGTH` for messages: its start, clipped as a value and always
 * ending in `…`. Only the start is read, whatever the text's length.
 */
function clipHeader(header: string): string {
  const line = clip(header.slice(0, MAX_HEADER_LENGTH));
  return line.endsWith("…") ? line : `${line}…`;
}

/**
 * The notes one sheet gets per column code (`unknown_column`, `catalog_column`): a header row holds
 * up to 16384 cells, and a preview repeats none of them past this many. Far above a real export's
 * columns (an `INFORMATION_SCHEMA.COLUMNS` export has about 25).
 */
const MAX_COLUMN_NOTES = 200;

/**
 * The issues one row lists: a row holds up to 16384 cells, a sheet may name a property or system
 * column for each, and every such cell that does not fit is an issue with its header and value.
 * A row with one issue is skipped already, so the others only say what else to correct; past this
 * many a preview repeats none, and the next import of the corrected file names the rest. Above
 * the columns of any content sheet's own fields that can be wrong at once in a real file.
 */
const MAX_ROW_ISSUES = 20;

/** A content sheet's header: which column holds which field, property or system. */
class ParsedSheet {
  readonly sheet: ImportSheet;
  readonly kind: ImportSheetKind;
  /** Field column → cell index (the first header naming it). */
  readonly columns = new Map<string, number>();
  /** Field column → its header text. */
  readonly headers = new Map<string, string>();
  /** Property columns: key, header text, cell index. */
  readonly properties: { key: string; header: string; index: number }[] = [];
  /**
   * Other headers: text and cell index (a Stammdaten sheet's system columns among them). A header
   * longer than `MAX_HEADER_LENGTH` is `overlong`: its text is clipped for messages and names
   * nothing.
   */
  readonly others: { header: string; index: number; overlong?: true }[] = [];
  /** The workbook counts date serials from 1904-01-01 (`WorkbookSheets.date1904`). */
  readonly date1904: boolean;
  readonly #locale: Locale;

  constructor(sheet: ImportSheet, kind: ImportSheetKind, date1904 = false) {
    this.sheet = sheet;
    this.kind = kind;
    this.date1904 = date1904;
    const cells = sheet.rows[0]?.cells ?? [];
    const seenProperties = new Set<string>();
    for (const [index, raw] of cells.entries()) {
      // Before any pass over the text: a cell's text has no length limit, and a header's text
      // goes into the notes, issues and changes of every row.
      if (raw.length > MAX_HEADER_LENGTH) {
        this.others.push({ header: clipHeader(raw), index, overlong: true });
        continue;
      }
      const header = raw.trim();
      if (header === "") continue;
      const column = columnOf(kind, header);
      if (column.type === "field" && !this.columns.has(column.column)) {
        this.columns.set(column.column, index);
        this.headers.set(column.column, header);
      } else if (column.type === "property" && !seenProperties.has(column.key)) {
        seenProperties.add(column.key);
        this.properties.push({ key: column.key, header, index });
      } else {
        this.others.push({ header, index });
      }
    }
    this.#locale = headerLocale(kind, cells);
  }

  /** A column's label in the language of the sheet's headers. */
  label(column: string): string {
    const labels = getResources(this.#locale, "ui").import.column[this.kind] as Record<
      string,
      string
    >;
    return labels[column] ?? column;
  }

  /** The data rows (after the header). */
  get rows(): readonly ImportRow[] {
    return this.sheet.rows.slice(1);
  }
}

/** The language whose labels the header row uses most (German on a tie). */
function headerLocale(kind: ImportSheetKind, cells: readonly string[]): Locale {
  let best: { locale: Locale; count: number } = { locale: "de", count: -1 };
  for (const locale of locales) {
    const labels = Object.values(
      getResources(locale, "ui").import.column[kind] as Record<string, string>,
    );
    const count = cells.filter(
      (cell) => cell.length <= MAX_HEADER_LENGTH && labels.includes(cell.trim()),
    ).length;
    if (count > best.count) best = { locale, count };
  }
  return best.locale;
}

/**
 * The language of a file's headers: that of its first content sheet in applied order (German on a
 * tie). What the first import of an empty install takes as the workspace language.
 *
 * @throws ImportError `invalid_import` (`no_known_headers`, `too_many_rows`)
 */
export function workbookLocale(
  workbook: ImportWorkbook,
  content?: ImportSheetKind | undefined,
): Locale {
  const [first] = contentSheets(workbook, content).sheets;
  return first === undefined ? "de" : headerLocale(first.kind, first.sheet.rows[0]?.cells ?? []);
}

/**
 * Reads the content sheets of a workbook into rows and operations (ADR-0032). Per row: matching,
 * the cells' values and references, the operations of its changes, its issues and notes. Rows
 * with issues, unticked rows (`excluded`) and rows a planner refused (`failed`) are skipped and
 * plan nothing; rows that reference them see them as unknown.
 *
 * @throws ImportError `invalid_import` (`no_known_headers`, `too_many_rows`)
 */
export function importRows(input: ImportRowsInput): ImportRows {
  const { department } = input;
  const { sheets, infos } = contentSheets(input.workbook, input.content, department !== undefined);
  const registry = new Registry(input.model, department);
  const allInfos: ImportInfo[] = [...infos];
  const rows: ImportRowPreview[] = [];
  const operations: EditOperation[] = [];
  const rowOfOperation: string[] = [];
  const summaries: ImportSheetSummary[] = [];
  const context: ReaderContext = { failed: input.failed, system: input.system };
  const date1904 = input.workbook.format !== "csv" && input.workbook.date1904 === true;
  for (const { sheet, kind } of sheets) {
    const parsed = new ParsedSheet(sheet, kind, date1904);
    summaries.push({ name: sheet.name, kind, rows: parsed.rows.length });
    const reader =
      department === undefined
        ? SHEET_READERS[kind](parsed, registry, context)
        : LOCAL_SHEET_READERS[kind](parsed, registry, department);
    allInfos.push(...reader.infos);
    const sheetStart = operations.length;
    const previews = new Map<string, number>();
    for (const row of parsed.rows) {
      if (reader.omitted?.has(row.number) === true) continue;
      const id = rowId(sheet.name, row.number);
      const read = new RowReader(parsed, row);
      for (const required of REQUIRED_COLUMNS[kind]) {
        if (!parsed.columns.has(required)) read.issue("missing_required", required);
      }
      const excluded = input.excluded.has(id);
      const failed = input.failed.get(id);
      const outcome = read.issues.length > 0 ? undefined : reader.read(read);
      if (failed !== undefined) {
        read.issue("planner_failed", read.identity, {
          op: failed.op,
          reason: failed.failure.reason,
          ...failed.failure.params,
        });
      }
      if (outcome !== undefined && read.issues.length === 0) validateOperations(read);
      const planned = outcome !== undefined && read.issues.length === 0 && !excluded;
      if (planned) {
        outcome.commit();
        for (const operation of read.operations) {
          operations.push(operation);
          rowOfOperation.push(id);
          // The later rows look names up as the commit will declare them.
          if (operation.op === "setElementField" && typeof operation.name === "string") {
            registry.rename(operation.element, operation.name);
          }
        }
      }
      // Echoed as every other cell value: clipped, for a planned row and a skipped one alike.
      const name = read.name === undefined ? undefined : clip(read.name);
      previews.set(id, rows.length);
      rows.push({
        sheet: sheet.name,
        kind,
        row: row.number,
        ...(outcome?.element === undefined ? {} : { element: outcome.element }),
        ...(name === undefined ? {} : { name }),
        action: !planned
          ? "skipped"
          : outcome.isNew
            ? "new"
            : read.operations.length > 0
              ? "changed"
              : "unchanged",
        excluded,
        changes: planned ? read.changes : [],
        issues: read.issues,
        infos: read.infos,
        operations: planned ? read.operations.length : 0,
      });
    }
    if (reader.finish !== undefined) {
      // A reader that merges its rows' operations (the tables sheet's one `addTable` per new
      // table): the sheet's operations are replaced, and each row counts what it now carries.
      const merged = reader.finish(
        operations.slice(sheetStart).map((operation, index) => ({
          operation,
          row: rowOfOperation[sheetStart + index] as string,
        })),
      );
      operations.splice(sheetStart);
      rowOfOperation.splice(sheetStart);
      const counts = new Map<string, number>();
      for (const { operation, row } of merged) {
        operations.push(operation);
        rowOfOperation.push(row);
        counts.set(row, (counts.get(row) ?? 0) + 1);
      }
      for (const [id, index] of previews) {
        const preview = rows[index] as ImportRowPreview;
        if (preview.action !== "skipped")
          rows[index] = { ...preview, operations: counts.get(id) ?? 0 };
      }
    }
  }
  return { sheets: summaries, infos: allInfos, rows, operations, rowOfOperation };
}

/**
 * A safety net behind the cell checks: every operation must pass the edit schema and clear no
 * value (ADR-0032: an import never clears; ADR-0022's `null` and empty lists are the
 * editor's and the forms'); a refusal is `invalid_value` on the column of the field the schema
 * names (the row's identity column else).
 */
function validateOperations(read: RowReader): void {
  for (const operation of read.operations) {
    if (clearsCatalogValue(operation)) {
      read.issue("invalid_value", read.identity, { value: operation.op });
      return;
    }
    const parsed = EditOperationSchema.safeParse(operation);
    if (parsed.success) continue;
    const issue = parsed.error.issues[0];
    const field = typeof issue?.path[0] === "string" ? issue.path[0] : undefined;
    const column = field === undefined ? undefined : operationColumn(read.kind, operation, field);
    if (issue?.code === "too_big") {
      read.issue("too_long", column ?? read.identity, { max: Number(issue.maximum) });
    } else {
      read.issue("invalid_value", column ?? read.identity, { value: field ?? operation.op });
    }
    return;
  }
}

/** The column of an operation's field: per sheet, and for an attribute group its own columns. */
function operationColumn(
  kind: ImportSheetKind,
  operation: EditOperation,
  field: string,
): string | undefined {
  if (kind === "tables") return TABLE_FIELD_COLUMNS.get(field);
  const group =
    operation.op === "addMasterDataGroup" ||
    (operation.op === "setElementField" &&
      parseElementKey(operation.element)?.namespace === "data" &&
      operation.element.includes("."));
  return (group ? GROUP_FIELD_COLUMNS.get(field) : undefined) ?? FIELD_COLUMNS.get(field);
}

/** An attribute group's operation fields on the Stammdaten sheet: its "Gruppen-ID" and "Gruppe". */
const GROUP_FIELD_COLUMNS = new Map<string, string>([
  ["id", "groupId"],
  ["name", "group"],
]);

/** The column of an operation field, where they differ. */
const FIELD_COLUMNS = new Map<string, string>([
  ["name", "name"],
  ["id", "id"],
  ["category", "category"],
  ["vendor", "vendor"],
  ["owner", "owner"],
  ["level", "level"],
  ["sites", "sites"],
  ["external", "external"],
  ["url", "url"],
  ["tags", "tags"],
  ["description", "description"],
  ["source", "source"],
  ["target", "target"],
  ["protocol", "protocol"],
  ["format", "format"],
  ["trigger", "trigger"],
  ["middleware", "middleware"],
  ["carries", "carries"],
  ["key", "key"],
  ["maintainedBy", "maintainedBy"],
  ["by", "usedBy"],
  ["parent", "parent"],
  ["department", "department"],
  ["unit", "unit"],
  ["direction", "direction"],
  ["aliases", "aliases"],
  ["caveats", "caveats"],
  ["questions", "questions"],
  ["type", "type"],
  ["keyField", "key"],
  ["unitField", "unit"],
  ["values", "values"],
  ["references", "references"],
  ["attributes", "attributes"],
  ["leading", "leading"],
  ["consumers", "consumers"],
]);

/** The tables sheet's column of an operation field: a column's name is "Spalte". */
const TABLE_FIELD_COLUMNS = new Map<string, string>([
  ["name", "column"],
  ["id", "columnId"],
  ["system", "system"],
  ["database", "database"],
  ["datatype", "datatype"],
  ["key", "key"],
  ["maps", "maps"],
  ["description", "description"],
]);

/** What a sheet reader made of a row without issues. */
interface RowOutcome {
  /** The element the row describes. */
  readonly element: ElementKey;
  readonly isNew: boolean;
  /** Registers the row's elements and claims, once the row is planned. */
  readonly commit: () => void;
}

interface SheetReader {
  readonly infos: readonly ImportInfo[];
  /** Rows (their numbers) that are neither read nor listed: the tables sheet's unmapped rows. */
  readonly omitted?: ReadonlySet<number>;
  /** Reads a row; `undefined` when it has issues (recorded on `read`). */
  read(read: RowReader): RowOutcome | undefined;
  /**
   * The sheet's planned operations, each with its row (`rowId`), as the import writes them: the
   * tables sheet merges a new table's `addColumn`s into one `addTable`.
   */
  finish?(operations: readonly SheetOperation[]): readonly SheetOperation[];
}

/** An operation of a sheet and the row (`rowId`) it belongs to. */
interface SheetOperation {
  readonly operation: EditOperation;
  readonly row: string;
}

/** What readers know of the import besides the sheet and the registry. */
interface ReaderContext {
  /** Rows a planner refused (`rowId`). */
  readonly failed: ReadonlyMap<string, FailedRow>;
  /** The tables sheet's system for an empty System cell. */
  readonly system: LandscapeKey | undefined;
}

const SHEET_READERS: Readonly<
  Record<
    ImportSheetKind,
    (sheet: ParsedSheet, registry: Registry, context: ReaderContext) => SheetReader
  >
> = {
  systems: (sheet, registry) => new SystemsReader(sheet, registry),
  interfaces: (sheet, registry) => new InterfacesReader(sheet, registry),
  masterData: (sheet, registry) => new MasterDataReader(sheet, registry),
  capabilities: (sheet, registry) => new CapabilitiesReader(sheet, registry),
  measures: (sheet, registry) => new MeasuresReader(sheet, registry),
  fields: (sheet, registry) => new FieldsReader(sheet, registry),
  tables: (sheet, registry, context) => new TablesReader(sheet, registry, context),
};

/**
 * The readers of a department's import of local tools: systems and interfaces become the
 * department's `local` elements; a Stammdaten sheet never gets here (`contentSheets`).
 */
const LOCAL_SHEET_READERS: Readonly<
  Record<
    ImportSheetKind,
    (sheet: ParsedSheet, registry: Registry, department: OrgKey) => SheetReader
  >
> = {
  systems: (sheet, registry, department) => new LocalSystemsReader(sheet, registry, department),
  interfaces: (sheet, registry, department) =>
    new LocalInterfacesReader(sheet, registry, department),
  masterData: (sheet) => {
    throw new Error(`A department's import reads no Stammdaten sheet (${sheet.sheet.name})`);
  },
  capabilities: (sheet) => {
    throw new Error(`A department's import reads no capabilities sheet (${sheet.sheet.name})`);
  },
  measures: (sheet) => {
    throw new Error(`A department's import reads no Kennzahlenhandbuch (${sheet.sheet.name})`);
  },
  fields: (sheet) => {
    throw new Error(`A department's import reads no fields sheet (${sheet.sheet.name})`);
  },
  tables: (sheet) => {
    throw new Error(`A department's import reads no tables sheet (${sheet.sheet.name})`);
  },
};

/** The notes of a sheet's unknown columns: of its first `MAX_COLUMN_NOTES`, the others unnamed. */
function unknownColumns(sheet: ParsedSheet, headers: readonly { header: string }[]): ImportInfo[] {
  return headers.slice(0, MAX_COLUMN_NOTES).map(({ header }) => ({
    code: "unknown_column",
    sheet: sheet.sheet.name,
    column: header,
    params: {},
  }));
}

/** The reading every sheet kind shares: matching, references, simple fields, properties. */
abstract class BaseReader implements SheetReader {
  readonly infos: ImportInfo[] = [];
  protected readonly sheet: ParsedSheet;
  protected readonly registry: Registry;

  constructor(sheet: ParsedSheet, registry: Registry) {
    this.sheet = sheet;
    this.registry = registry;
  }

  abstract read(read: RowReader): RowOutcome | undefined;

  /**
   * The element a row describes (ADR-0032 "Matching"): by its ID cell (an element of another kind
   * with that key is `wrong_kind`; an unknown ID is a new element with that ID), else by its
   * normalized name among the namespace's catalog elements and the planned rows' (one of `kind`
   * matches, one of another kind is `wrong_kind`, more than one `ambiguous_name`, none is new with
   * a suggested ID). A second row of an element is `duplicate_row`, unless `shared` (the rows of
   * one Stammdaten object, which its reader checks per group).
   */
  protected match(
    read: RowReader,
    namespace: Namespace,
    kinds: readonly ElementKind[],
    keyOf: (id: string) => ElementKey,
    suggest: (name: string) => string,
    shared = false,
  ): { readonly key: ElementKey; readonly isNew: boolean } | undefined {
    const candidates = (name: string) => this.candidates(namespace, name);
    const id = read.value("id");
    const name = read.text("name", MAX_LENGTH.name);
    if (read.issues.length > 0) return undefined;
    let found: { key: ElementKey; isNew: boolean } | undefined;
    if (id !== undefined) {
      if (id.length > MAX_LENGTH.id) {
        read.issue("too_long", "id", { max: MAX_LENGTH.id });
        return undefined;
      }
      if (!isImportId(id)) {
        read.issue("invalid_id", "id", { value: clip(id) });
        return undefined;
      }
      const key = keyOf(id);
      const entry = this.registry.get(key);
      if (entry !== undefined && !kinds.includes(entry.kind)) {
        read.issue("wrong_kind", "id", { value: id, element: key });
        return undefined;
      }
      found = { key, isNew: entry === undefined };
      if (entry === undefined && name === undefined) {
        read.issue("missing_required", "name");
        return undefined;
      }
      if (entry === undefined && name !== undefined) {
        const same = candidates(name).filter((candidate) => candidate.key !== key);
        if (same[0] !== undefined) read.info("same_name", "name", { element: same[0].key });
      }
    } else {
      if (name === undefined) {
        read.issue("missing_required", "name");
        return undefined;
      }
      const matches = candidates(name);
      if (matches.length > 1) {
        read.issue("ambiguous_name", "name", {
          value: name,
          elements: matches.map((entry) => entry.key),
        });
        return undefined;
      }
      const [match] = matches;
      if (match !== undefined && !kinds.includes(match.kind)) {
        read.issue("wrong_kind", "name", { value: name, element: match.key });
        return undefined;
      }
      found =
        match === undefined
          ? { key: keyOf(suggest(name)), isNew: true }
          : { key: match.key, isNew: false };
    }
    const other = shared ? undefined : this.registry.claimedBy(found.key);
    if (other !== undefined) {
      read.issue("duplicate_row", read.identity, { other, element: found.key });
      return undefined;
    }
    if (name !== undefined && this.registry.department === undefined) {
      const [local] = this.registry.locals(namespace, name);
      if (local !== undefined) read.info("local_name", "name", { element: local });
    }
    return found;
  }

  /** The elements a row's name matches: the namespace's top-level catalog elements and rows. */
  protected candidates(namespace: Namespace, name: string): readonly Entry[] {
    return this.registry.named(namespace, name).filter((entry) => !entry.key.includes("."));
  }

  /**
   * A reference cell's element (ADR-0032 "References"): by ID (its full dot path) among the
   * position's kinds, then by normalized name; `unknown_reference`, `ambiguous_name` or
   * `wrong_kind` otherwise. In a department's import of local tools a bare ID names the
   * department's own local system first, as the DSL resolves it there (spec §4).
   */
  protected resolve<K extends ElementKey>(position: ReferencePosition, text: string): Resolved<K> {
    const namespace = POSITION_NAMESPACE[position];
    const kinds: readonly ElementKind[] = REFERENCE_KINDS[position];
    const scope = this.registry.department?.slice("org:".length);
    const own =
      scope !== undefined && namespace === "element" && /^[A-Za-z_][A-Za-z0-9_]*$/u.test(text)
        ? this.registry.get(`element:${scope}.${text}`)
        : undefined;
    const byId =
      own ??
      (/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/u.test(text)
        ? this.registry.get(`${namespace}:${text}`)
        : undefined);
    if (byId !== undefined) {
      return kinds.includes(byId.kind)
        ? { key: byId.key as K }
        : { code: "wrong_kind", params: { value: text, element: byId.key } };
    }
    const named = this.registry.named(namespace, text);
    const accepted = named.filter((entry) => kinds.includes(entry.kind));
    if (accepted.length === 1) return { key: (accepted[0] as Entry).key as K };
    if (accepted.length > 1) {
      return {
        code: "ambiguous_name",
        params: { value: clip(text), elements: accepted.map((entry) => entry.key) },
      };
    }
    if (named[0] !== undefined) {
      return { code: "wrong_kind", params: { value: clip(text), element: named[0].key } };
    }
    // A department or site that does not exist yet: the text says how it comes to be.
    const params: EditParams =
      position === "department" || position === "site"
        ? { value: clip(text), kind: position }
        : { value: clip(text) };
    return { code: "unknown_reference", params };
  }

  /** A reference column's key, or `undefined` (empty, or an issue recorded). */
  protected reference<K extends ElementKey>(
    read: RowReader,
    column: string,
    position: ReferencePosition,
  ): K | undefined {
    const value = read.value(column);
    if (value === undefined) return undefined;
    const resolved = this.resolve<K>(position, value);
    if ("key" in resolved) return resolved.key;
    read.issue(resolved.code, column, resolved.params);
    return undefined;
  }

  /** A list column's keys, or `undefined` (empty, or an issue recorded). */
  protected references<K extends ElementKey>(
    read: RowReader,
    column: string,
    position: ReferencePosition,
  ): K[] | undefined {
    const items = read.list(column);
    if (items === undefined) return undefined;
    const keys: K[] = [];
    for (const item of items) {
      const resolved = this.resolve<K>(position, item);
      if (!("key" in resolved)) {
        read.issue(resolved.code, column, resolved.params);
        return undefined;
      }
      if (!keys.includes(resolved.key)) keys.push(resolved.key);
    }
    return keys;
  }

  /** An open DSL value column (`category`, `protocol`, `format`). */
  protected open(
    read: RowReader,
    column: string,
    name: "systemCategory" | "protocol" | "format",
  ): string | undefined {
    const value = read.text(column, MAX_LENGTH.id);
    if (value === undefined) return undefined;
    const known = openValue(name, value);
    if (known === undefined) read.issue("invalid_value", column, { value: clip(value) });
    return known;
  }

  /** A yes/no column. */
  protected flag(read: RowReader, column: string): boolean | undefined {
    const value = read.value(column);
    if (value === undefined) return undefined;
    const flag = booleanValue(value);
    if (flag === undefined) read.issue("invalid_value", column, { value: clip(value) });
    return flag;
  }

  /**
   * The well-known property a property column of this sheet holds (spec §5): on the systems sheet
   * the keys that are well-known on systems, whether the column is named by the key's label
   * (`Lebenszyklus`) or as `Eigenschaft: lifecycle`. Other sheets' property columns are free.
   */
  protected wellKnown(key: string) {
    return this.sheet.kind === "systems" ? wellKnownProperty(key, "system") : undefined;
  }

  /**
   * The row's property cells: key → value, within the text limit. A well-known property's cell
   * is read as its value (`wellKnownCell`: the de or en word of a value, a German date, a
   * workbook's number cell as its value); one that does not fit is `invalid_value`, unless it is
   * what the element (`existing`) already says: the template writes such a value as it is, and it
   * re-imports unchanged.
   */
  protected properties(
    read: RowReader,
    existing?: Readonly<Record<string, string>>,
  ): { key: string; header: string; value: string }[] {
    const values: { key: string; header: string; value: string }[] = [];
    for (const { key, header, index } of this.sheet.properties) {
      if (read.full) break;
      const cell = cellValue(read.row.cells[index]);
      if (cell === undefined) continue;
      const property = this.wellKnown(key);
      const kept = existing !== undefined && Object.hasOwn(existing, key) && existing[key] === cell;
      const value =
        property === undefined || kept
          ? cell
          : wellKnownCell(
              property,
              cell,
              this.registry.ownScale(key),
              read.row.numeric?.includes(index) ?? false,
              this.sheet.date1904,
            );
      if (value === undefined) {
        read.issueAt("invalid_value", header, { value: clip(cell) });
        continue;
      }
      if (key.length > EDIT_LIMITS.text || value.length > EDIT_LIMITS.text) {
        read.issueAt("too_long", header, { max: EDIT_LIMITS.text });
        continue;
      }
      if (CONTROL.test(value) || CONTROL.test(key)) {
        read.issueAt("invalid_value", header, { value: clip(value) });
        continue;
      }
      values.push({ key, header, value });
    }
    return values;
  }

  /**
   * The property operations of a row: each filled property cell whose value differs from the
   * element's (all of them for a new element), as `setProperty`. A well-known property's value
   * that means what the element already says (`high` for `hoch`) is no difference.
   */
  protected planProperties(
    read: RowReader,
    element: PropertyTarget,
    values: readonly { key: string; header: string; value: string }[],
    existing: Readonly<Record<string, string>> | undefined,
  ): void {
    for (const { key, header, value } of values) {
      const old =
        existing !== undefined && Object.hasOwn(existing, key) ? existing[key] : undefined;
      if (old === value) continue;
      const property = this.wellKnown(key);
      if (
        property !== undefined &&
        old !== undefined &&
        sameWellKnownValue(property, old, value, this.registry.ownScale(key))
      ) {
        continue;
      }
      read.operations.push({ op: "setProperty", element, key, value });
      read.changeAt(`property:${key}`, header, value, old);
    }
  }
}

/**
 * Compares one scalar field of an existing element with the row's value and plans
 * `setElementField` when it differs (ADR-0032: a filled cell sets, an empty one leaves).
 */
function setField<F extends string, V extends string | number | boolean | Trigger>(
  read: RowReader,
  element: ElementFieldTarget,
  field: F,
  column: string,
  value: V | undefined,
  old: V | undefined,
  show: (value: V) => string = String,
): void {
  if (value === undefined) return;
  if (old !== undefined && sameValue(old, value)) return;
  read.operations.push({ op: "setElementField", element, [field]: value } as EditOperation);
  read.change(field, column, show(value), old === undefined ? undefined : show(old));
}

/**
 * Plans an existing system's level cell beside the row's category (ADR-0032: a filled cell sets
 * its field). The model keeps no declared flag: a level that differs from the old category's
 * default is declared and stays, but one equal to it may be declared (it stays) or the default
 * (it moves to the new category's). When the category change moves the default, such a level
 * is unknown after the commit, so a filled cell is always written: one import plans the final
 * level, and the same file re-imports unchanged.
 */
function planLevel(
  read: RowReader,
  key: LandscapeKey,
  system: ElementOfKind<"system">,
  category: string | undefined,
  level: ElementOfKind<"system">["level"] | undefined,
): void {
  const before = defaultSystemLevel(system.category);
  const after = category === undefined ? before : defaultSystemLevel(category);
  if (level === undefined || system.level !== before || before === after) {
    setField(read, key, "level", "level", level, system.level);
    return;
  }
  read.operations.push({ op: "setElementField", element: key, level });
  // The old level shown: the current one, or the new default it would otherwise move to.
  read.change(
    "level",
    "level",
    String(level),
    String(system.level !== level ? system.level : after),
  );
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Plans a list field of an existing element as the union (ADR-0032): the element's items in their
 * order, then the cell's items it lacks; nothing when it lacks none.
 */
function unionField<K extends string>(
  read: RowReader,
  element: ElementFieldTarget,
  field: string,
  column: string,
  items: readonly K[] | undefined,
  existing: readonly K[],
): void {
  if (items === undefined) return;
  const next = union(existing, items);
  if (next.length === existing.length) return;
  read.operations.push({ op: "setElementField", element, [field]: next } as EditOperation);
  read.change(field, column, next, existing.length === 0 ? undefined : [...existing]);
}

/** A department or site a row of the systems sheet creates. */
interface NewOrg {
  readonly key: OrgKey;
  readonly kind: "department" | "site";
  /** The cell's text: the display name. */
  readonly name: string;
  /** The column that named it first. */
  readonly column: string;
}

/** What one systems row creates of the organization, and the id of the system it creates. */
interface RowOrgs {
  readonly created: NewOrg[];
  /**
   * The id of the new system the row declares: a new department or site of the row does not
   * take it (C4V-ID-003) but gets the next free one, as across rows.
   */
  readonly system: string | undefined;
}

/** An ID path with a dot: a role (`vertrieb.innendienst`), never a new department's name. */
const DOTTED_ID = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)+$/u;

/**
 * A text in ID form (spec §2: ASCII `lower_snake_case`): a reference by ID, which must exist. Only
 * a display name ("Finanzen", "Werk A", "IT") creates a department or site, so a mistyped ID
 * stays `unknown_reference` instead of becoming a second department (ADR-0032 "ambiguity is
 * shown, not guessed").
 */
const ID_FORM = /^[a-z_][a-z0-9_]*$/u;

/**
 * The systems sheet (spec §7): `addSystem` for a new row, `setElementField` per changed cell.
 *
 * An inventory can start from zero (ADR-0032): a department that
 * "Verantwortlich" or "Genutzt von" names and a site that "Werke" names by its display name,
 * which neither the model nor an earlier planned row has, are created by the row
 * (`ensureDepartment`, `addSite` into the company block; `new_department`, `new_site` on the row,
 * so a typo shows in the preview). A text in ID form (`versand`) is a reference by ID and stays
 * `unknown_reference` (`ID_FORM`). "Genutzt
 * von" lists departments or roles (`<department>.<role>`, or a role's name): each one that does
 * not use the system yet gets `addUsage` (a department counts as using it when one of its roles
 * does); nothing is ever removed.
 */
class SystemsReader extends BaseReader {
  constructor(sheet: ParsedSheet, registry: Registry) {
    super(sheet, registry);
    this.infos.push(...unknownColumns(sheet, sheet.others));
  }

  /**
   * The department or site `text` names in `column`: the model's or an earlier row's, one this
   * row creates already (`pending`), else a new one with a suggested id. `undefined` with an
   * issue recorded: another kind, an ambiguous name, an unknown ID (a text in ID form or a dotted
   * path), or a site in a workspace without a company to hold it.
   */
  #org(
    read: RowReader,
    column: string,
    text: string,
    kind: "department" | "site",
    pending: RowOrgs,
  ): OrgKey | undefined {
    const resolved = this.resolve<OrgKey>(kind, text);
    if ("key" in resolved) return resolved.key;
    if (resolved.code !== "unknown_reference") {
      read.issue(resolved.code, column, resolved.params);
      return undefined;
    }
    return this.#newOrg(read, column, text, kind, pending);
  }

  #newOrg(
    read: RowReader,
    column: string,
    text: string,
    kind: "department" | "site",
    pending: RowOrgs,
  ): OrgKey | undefined {
    const earlier = pending.created.find(
      (org) => normalizedName(org.name) === normalizedName(text) || org.key === `org:${text}`,
    );
    if (earlier !== undefined) {
      if (earlier.kind === kind) return earlier.key;
      read.issue("wrong_kind", column, { value: clip(text), element: earlier.key });
      return undefined;
    }
    if (ID_FORM.test(text) || DOTTED_ID.test(text)) {
      read.issue("unknown_reference", column, { value: clip(text), kind });
      return undefined;
    }
    if (kind === "site" && !this.registry.hasCompany) {
      read.issue("unknown_reference", column, { value: clip(text), kind: "noCompany" });
      return undefined;
    }
    if (text.length > MAX_LENGTH.name) {
      read.issue("too_long", column, { max: MAX_LENGTH.name });
      return undefined;
    }
    const taken = (id: string) =>
      this.registry.orgTaken(id) ||
      id === pending.system ||
      pending.created.some((org) => org.key === `org:${id}`);
    const key: OrgKey = `org:${suggestId(text, taken, kind)}`;
    pending.created.push({ key, kind, name: text, column });
    return key;
  }

  /** A list column of departments or sites, each item once. */
  #orgs(
    read: RowReader,
    column: string,
    kind: "department" | "site",
    pending: RowOrgs,
  ): OrgKey[] | undefined {
    const items = read.list(column);
    if (items === undefined) return undefined;
    const keys: OrgKey[] = [];
    for (const item of items) {
      const key = this.#org(read, column, item, kind, pending);
      if (key === undefined) return undefined;
      if (!keys.includes(key)) keys.push(key);
    }
    return keys;
  }

  /**
   * "Genutzt von": each item a department (by ID or name), a role by its ID path
   * (`vertrieb.innendienst`) or by its name, else a new department.
   */
  #users(read: RowReader, pending: RowOrgs): (OrgKey | RoleKey)[] | undefined {
    const items = read.list("usedBy");
    if (items === undefined) return undefined;
    const keys: (OrgKey | RoleKey)[] = [];
    for (const item of items) {
      const key = this.#user(read, item, pending);
      if (key === undefined) return undefined;
      if (!keys.includes(key)) keys.push(key);
    }
    return keys;
  }

  #user(read: RowReader, item: string, pending: RowOrgs): OrgKey | RoleKey | undefined {
    if (DOTTED_ID.test(item)) {
      const role = this.registry.get(`role:${item}`);
      if (role?.kind === "role") return role.key as RoleKey;
      read.issue("unknown_reference", "usedBy", { value: clip(item) });
      return undefined;
    }
    const resolved = this.resolve<OrgKey>("department", item);
    if ("key" in resolved) return resolved.key;
    if (resolved.code !== "unknown_reference") {
      read.issue(resolved.code, "usedBy", resolved.params);
      return undefined;
    }
    const roles = this.registry.named("role", item).filter((entry) => entry.kind === "role");
    if (roles.length > 1) {
      read.issue("ambiguous_name", "usedBy", {
        value: clip(item),
        elements: roles.map((entry) => entry.key),
      });
      return undefined;
    }
    const [role] = roles;
    if (role !== undefined) return role.key as RoleKey;
    return this.#newOrg(read, "usedBy", item, "department", pending);
  }

  read(read: RowReader): RowOutcome | undefined {
    const matched = this.match(
      read,
      "element",
      ["system"],
      (id) => `element:${id}`,
      (name) => suggestId(name, this.registry.taken("element"), "system"),
    );
    if (matched === undefined) return undefined;
    const pending: RowOrgs = {
      created: [],
      system: matched.isNew ? matched.key.slice("element:".length) : undefined,
    };
    const name = read.text("name", MAX_LENGTH.name);
    const category = this.open(read, "category", "systemCategory");
    const vendor = read.text("vendor", MAX_LENGTH.text);
    const ownerText = read.text("owner", MAX_LENGTH.name);
    const owner =
      ownerText === undefined
        ? undefined
        : this.#org(read, "owner", ownerText, "department", pending);
    const usedBy = this.#users(read, pending);
    const levelText = read.value("level");
    const level = levelText === undefined ? undefined : levelValue(levelText);
    if (levelText !== undefined && level === undefined) {
      read.issue("invalid_value", "level", { value: clip(levelText) });
    }
    const sites = this.#orgs(read, "sites", "site", pending);
    const external = this.flag(read, "external");
    const url = read.text("url", MAX_LENGTH.url);
    const tags = read.list("tags");
    const description = read.text("description", MAX_LENGTH.description, true);
    const properties = this.properties(
      read,
      matched.isNew ? undefined : this.registry.model(matched.key)?.properties,
    );
    if (read.issues.length > 0) return undefined;
    const key = matched.key as LandscapeKey;
    const id = key.slice("element:".length);
    // The organization first: the system's statements reference it.
    for (const org of pending.created) {
      read.operations.push(
        org.kind === "department"
          ? { op: "ensureDepartment", department: org.key, name: org.name }
          : { op: "addSite", name: org.name, id: org.key.slice("org:".length) },
      );
      read.info(org.kind === "department" ? "new_department" : "new_site", org.column, {
        value: clip(org.name),
        element: org.key,
      });
    }
    if (matched.isNew) {
      read.operations.push({
        op: "addSystem",
        name: name as string,
        id,
        ...(category === undefined ? {} : { category }),
        ...(vendor === undefined ? {} : { vendor }),
        ...(owner === undefined ? {} : { owner }),
        ...(level === undefined ? {} : { level }),
        ...(sites === undefined || sites.length === 0 ? {} : { sites }),
        ...(external === undefined ? {} : { external }),
        ...(description === undefined ? {} : { description }),
        ...(url === undefined ? {} : { url }),
        ...(tags === undefined || tags.length === 0 ? {} : { tags }),
      });
      for (const [field, value] of Object.entries({
        id,
        name,
        category,
        vendor,
        owner,
        usedBy,
        level: level === undefined ? undefined : String(level),
        sites,
        external: external === undefined ? undefined : String(external),
        url,
        tags,
        description,
      })) {
        if (value !== undefined && (typeof value === "string" || value.length > 0)) {
          read.change(field, field, value);
        }
      }
      this.planProperties(read, key, properties, undefined);
      for (const by of usedBy ?? []) read.operations.push({ op: "addUsage", by, target: key });
    } else {
      const system = this.registry.model(key) as ElementOfKind<"system">;
      if (read.value("id") !== undefined) setField(read, key, "name", "name", name, system.name);
      setField(read, key, "category", "category", category, system.category);
      setField(read, key, "vendor", "vendor", vendor, system.vendor);
      setField(read, key, "owner", "owner", owner, system.owner);
      planLevel(read, key, system, category, level);
      unionField(read, key, "sites", "sites", sites, system.sites);
      setField(read, key, "external", "external", external, system.external);
      setField(read, key, "url", "url", url, system.url);
      unionField(read, key, "tags", "tags", tags, system.tags);
      setField(read, key, "description", "description", description, system.description);
      this.planProperties(read, key, properties, system.properties);
      // "Genutzt von" only adds: who does not use the system yet.
      const added = (usedBy ?? []).filter((by) => !this.registry.uses(by, key));
      for (const by of added) read.operations.push({ op: "addUsage", by, target: key });
      if (added.length > 0) {
        const users = this.registry.users(key);
        read.change(
          "usedBy",
          "usedBy",
          union(users, added),
          users.length === 0 ? undefined : users,
        );
      }
    }
    return {
      element: key,
      isNew: matched.isNew,
      commit: () => {
        if (matched.isNew) this.registry.add({ key, kind: "system", name: name as string });
        for (const org of pending.created) {
          this.registry.add({ key: org.key, kind: org.kind, name: org.name });
        }
        this.registry.claim(key, read.row.number);
      },
    };
  }
}

/**
 * The interfaces sheet (spec §9): `addInterface` for a new row; an existing interface's source,
 * target and direction are never changed (`endpoint_changed`), its other fields as for systems.
 */
class InterfacesReader extends BaseReader {
  constructor(sheet: ParsedSheet, registry: Registry) {
    super(sheet, registry);
    this.infos.push(...unknownColumns(sheet, sheet.others));
  }

  read(read: RowReader): RowOutcome | undefined {
    const matched = this.match(
      read,
      "interface",
      ["interface"],
      (id) => `interface:${id}`,
      (name) => suggestId(name, this.registry.taken("interface"), "interface"),
    );
    if (matched === undefined) return undefined;
    const name = read.text("name", MAX_LENGTH.name);
    const source = this.reference<LandscapeKey>(read, "source", "endpoint");
    const target = this.reference<LandscapeKey>(read, "target", "endpoint");
    const bidirectional = this.flag(read, "bidirectional");
    const protocol = this.open(read, "protocol", "protocol");
    const format = this.open(read, "format", "format");
    const triggerCell = read.text("trigger", MAX_LENGTH.text);
    const trigger = triggerCell === undefined ? undefined : triggerValue(triggerCell);
    if (triggerCell !== undefined && trigger === undefined) {
      read.issue("invalid_value", "trigger", { value: clip(triggerCell) });
    }
    const middleware = this.reference<LandscapeKey>(read, "middleware", "middleware");
    const carries = this.references<DataKey>(read, "carries", "data");
    const owner = this.reference<OrgKey>(read, "owner", "department");
    const description = read.text("description", MAX_LENGTH.description, true);
    const properties = this.properties(read);
    if (matched.isNew) {
      if (read.value("source") === undefined) read.issue("missing_required", "source");
      if (read.value("target") === undefined) read.issue("missing_required", "target");
    }
    if (read.issues.length > 0) return undefined;
    const key = matched.key as InterfaceKey;
    const id = key.slice("interface:".length);
    if (matched.isNew) {
      read.operations.push({
        op: "addInterface",
        name: name as string,
        id,
        source: source as LandscapeKey,
        target: target as LandscapeKey,
        ...(bidirectional === true ? { bidirectional } : {}),
        ...(protocol === undefined ? {} : { protocol }),
        ...(format === undefined ? {} : { format }),
        ...(trigger === undefined ? {} : { trigger }),
        ...(carries === undefined || carries.length === 0 ? {} : { carries }),
        ...(middleware === undefined ? {} : { middleware }),
        ...(owner === undefined ? {} : { owner }),
        ...(description === undefined ? {} : { description }),
      });
      for (const [field, value] of Object.entries({
        id,
        name,
        source,
        target,
        bidirectional: bidirectional === true ? "true" : undefined,
        protocol,
        format,
        trigger: trigger === undefined ? undefined : triggerText(trigger),
        middleware,
        carries,
        owner,
        description,
      })) {
        if (value !== undefined && (typeof value === "string" || value.length > 0)) {
          read.change(field, field, value);
        }
      }
      this.planProperties(read, key, properties, undefined);
    } else {
      const existing = this.registry.model(key) as ElementOfKind<"interface">;
      const endpoints: [string, string | boolean | undefined, string | boolean][] = [
        ["source", source, existing.source],
        ["target", target, existing.target],
        ["bidirectional", bidirectional, existing.bidirectional],
      ];
      for (const [column, value, current] of endpoints) {
        if (value !== undefined && value !== current) {
          read.issue("endpoint_changed", column, {
            element: key,
            current: String(current),
            value: String(value),
          });
        }
      }
      if (read.issues.length > 0) return undefined;
      if (read.value("id") !== undefined) setField(read, key, "name", "name", name, existing.name);
      setField(read, key, "protocol", "protocol", protocol, existing.protocol);
      setField(read, key, "format", "format", format, existing.format);
      setField(read, key, "trigger", "trigger", trigger, existing.trigger, triggerText);
      setField(read, key, "middleware", "middleware", middleware, existing.middleware);
      unionField(read, key, "carries", "carries", carries, existing.carries);
      setField(read, key, "owner", "owner", owner, existing.owner);
      setField(read, key, "description", "description", description, existing.description);
      this.planProperties(read, key, properties, existing.properties);
    }
    return {
      element: key,
      isNew: matched.isNew,
      commit: () => {
        if (matched.isNew) this.registry.add({ key, kind: "interface", name: name as string });
        this.registry.claim(key, read.row.number);
      },
    };
  }
}

/**
 * The notes of a department import's columns that only catalog elements have: their cells
 * are not read (`catalog_column`), and neither are property columns.
 */
function catalogColumns(sheet: ParsedSheet, columns: readonly string[]): ImportInfo[] {
  const headers = [
    ...columns.flatMap((column) => {
      const header = sheet.headers.get(column);
      return header === undefined ? [] : [header];
    }),
    ...sheet.properties.map(({ header }) => header),
  ];
  return headers.slice(0, MAX_COLUMN_NOTES).map((header) => ({
    code: "catalog_column",
    sheet: sheet.sheet.name,
    column: header,
    params: {},
  }));
}

/**
 * What a department's import of local tools shares (ADR-0032 update 2026-11-14): rows match
 * the department's own `local` elements (by ID `<id>` under the department, then by normalized
 * name), a new row declares one, and an existing one is never changed (`local_changed`): the
 * vocabulary has no operation that sets a field of a local element, and the import only adds.
 */
abstract class LocalReader extends BaseReader {
  protected readonly department: OrgKey;
  /** The department's id: the first segment of its local elements' keys. */
  protected readonly scope: string;

  constructor(sheet: ParsedSheet, registry: Registry, department: OrgKey) {
    super(sheet, registry);
    this.department = department;
    this.scope = department.slice("org:".length);
  }

  /** The key of the department's local element `id`: `element:einkauf.<id>`. */
  protected localKey<K extends ElementKey>(namespace: "element" | "interface", id: string): K {
    return `${namespace}:${this.scope}.${id}` as K;
  }

  /** The department's own local elements of the namespace with the name. */
  protected override candidates(namespace: Namespace, name: string): readonly Entry[] {
    const prefix = `${namespace}:${this.scope}.`;
    return this.registry
      .named(namespace, name)
      .filter(
        (entry) => entry.key.startsWith(prefix) && !entry.key.slice(prefix.length).includes("."),
      );
  }

  /** A new local tool named like a catalog element: `same_name`, which an Expert may map it to. */
  protected catalogName(read: RowReader, namespace: Namespace, name: string): void {
    const [catalog] = super.candidates(namespace, name);
    if (catalog !== undefined) read.info("same_name", "name", { element: catalog.key });
  }

  /** A filled cell of an existing local element that differs from it: `local_changed`. */
  protected unchanged(
    read: RowReader,
    element: ElementKey,
    column: string,
    value: unknown,
    old: unknown,
  ): void {
    if (value === undefined || sameValue(value, old)) return;
    read.issue("local_changed", column, { element, value: clip(String(value)) });
  }
}

/**
 * The systems sheet of a department's import: `addLocalSystem` (spec §12) for a new row,
 * with the name, ID, category, description and the external flag, used by the department
 * (`usedBy`, as the local tool form's "Wer nutzt es?" answered with the department); the catalog's
 * columns (Hersteller, Verantwortlich, Ebene, Werke, Genutzt von, URL, Tags, properties) are not
 * read: a local tool is used by the department itself, so "Genutzt von" adds no usage.
 */
class LocalSystemsReader extends LocalReader {
  constructor(sheet: ParsedSheet, registry: Registry, department: OrgKey) {
    super(sheet, registry, department);
    this.infos.push(...unknownColumns(sheet, sheet.others));
    this.infos.push(
      ...catalogColumns(sheet, ["vendor", "owner", "level", "sites", "usedBy", "url", "tags"]),
    );
  }

  read(read: RowReader): RowOutcome | undefined {
    const matched = this.match(
      read,
      "element",
      ["system"],
      (id) => this.localKey("element", id),
      (name) => suggestId(name, this.registry.localTaken("element", this.department), "system"),
    );
    if (matched === undefined) return undefined;
    const name = read.text("name", MAX_LENGTH.name);
    const category = this.open(read, "category", "systemCategory");
    const external = this.flag(read, "external");
    const description = read.text("description", MAX_LENGTH.description, true);
    if (read.issues.length > 0) return undefined;
    const key = matched.key as LandscapeKey;
    const id = key.slice(`element:${this.scope}.`.length);
    if (matched.isNew) {
      read.operations.push({
        op: "addLocalSystem",
        department: this.department,
        name: name as string,
        id,
        ...(category === undefined ? {} : { category }),
        ...(description === undefined ? {} : { description }),
        ...(external === true ? { external } : {}),
        usedBy: [this.department],
      });
      for (const [field, value] of Object.entries({
        id,
        name,
        category,
        external: external === true ? "true" : undefined,
        description,
      })) {
        if (value !== undefined) read.change(field, field, value);
      }
      this.catalogName(read, "element", name as string);
    } else {
      const system = this.registry.model(key) as ElementOfKind<"system">;
      if (read.value("id") !== undefined) this.unchanged(read, key, "name", name, system.name);
      this.unchanged(read, key, "category", category, system.category);
      this.unchanged(read, key, "external", external, system.external);
      this.unchanged(read, key, "description", description, system.description);
      if (read.issues.length > 0) return undefined;
    }
    return {
      element: key,
      isNew: matched.isNew,
      commit: () => {
        if (matched.isNew) this.registry.add({ key, kind: "system", name: name as string });
        this.registry.claim(key, read.row.number);
      },
    };
  }
}

/**
 * The interfaces sheet of a department's import: `addLocalInterface` (spec §9, §12) for a
 * new row; its source and target name a catalog element or a local system of the department (a
 * row of the same file among them). An existing local interface is never changed: another
 * endpoint is `endpoint_changed`, any other differing cell `local_changed`. Middleware, owner and
 * properties are the catalog's and not read.
 */
class LocalInterfacesReader extends LocalReader {
  constructor(sheet: ParsedSheet, registry: Registry, department: OrgKey) {
    super(sheet, registry, department);
    this.infos.push(...unknownColumns(sheet, sheet.others));
    this.infos.push(...catalogColumns(sheet, ["middleware", "owner"]));
  }

  read(read: RowReader): RowOutcome | undefined {
    const matched = this.match(
      read,
      "interface",
      ["interface"],
      (id) => this.localKey("interface", id),
      (name) =>
        suggestId(name, this.registry.localTaken("interface", this.department), "interface"),
    );
    if (matched === undefined) return undefined;
    const name = read.text("name", MAX_LENGTH.name);
    const source = this.reference<LandscapeKey>(read, "source", "endpoint");
    const target = this.reference<LandscapeKey>(read, "target", "endpoint");
    const bidirectional = this.flag(read, "bidirectional");
    const protocol = this.open(read, "protocol", "protocol");
    const format = this.open(read, "format", "format");
    const triggerCell = read.text("trigger", MAX_LENGTH.text);
    const trigger = triggerCell === undefined ? undefined : triggerValue(triggerCell);
    if (triggerCell !== undefined && trigger === undefined) {
      read.issue("invalid_value", "trigger", { value: clip(triggerCell) });
    }
    const carries = this.references<DataKey>(read, "carries", "data");
    const description = read.text("description", MAX_LENGTH.description, true);
    if (matched.isNew) {
      if (read.value("source") === undefined) read.issue("missing_required", "source");
      if (read.value("target") === undefined) read.issue("missing_required", "target");
    }
    if (read.issues.length > 0) return undefined;
    const key = matched.key as InterfaceKey;
    const id = key.slice(`interface:${this.scope}.`.length);
    if (matched.isNew) {
      read.operations.push({
        op: "addLocalInterface",
        department: this.department,
        name: name as string,
        id,
        source: source as LandscapeKey,
        target: target as LandscapeKey,
        ...(bidirectional === true ? { bidirectional } : {}),
        ...(protocol === undefined ? {} : { protocol }),
        ...(format === undefined ? {} : { format }),
        ...(trigger === undefined ? {} : { trigger }),
        ...(carries === undefined || carries.length === 0 ? {} : { carries }),
        ...(description === undefined ? {} : { description }),
      });
      for (const [field, value] of Object.entries({
        id,
        name,
        source,
        target,
        bidirectional: bidirectional === true ? "true" : undefined,
        protocol,
        format,
        trigger: trigger === undefined ? undefined : triggerText(trigger),
        carries,
        description,
      })) {
        if (value !== undefined && (typeof value === "string" || value.length > 0)) {
          read.change(field, field, value);
        }
      }
      this.catalogName(read, "interface", name as string);
    } else {
      const existing = this.registry.model(key) as ElementOfKind<"interface">;
      const endpoints: [string, string | boolean | undefined, string | boolean][] = [
        ["source", source, existing.source],
        ["target", target, existing.target],
        ["bidirectional", bidirectional, existing.bidirectional],
      ];
      for (const [column, value, current] of endpoints) {
        if (value !== undefined && value !== current) {
          read.issue("endpoint_changed", column, {
            element: key,
            current: String(current),
            value: String(value),
          });
        }
      }
      if (read.value("id") !== undefined) this.unchanged(read, key, "name", name, existing.name);
      this.unchanged(read, key, "protocol", protocol, existing.protocol);
      this.unchanged(read, key, "format", format, existing.format);
      if (trigger !== undefined && !sameValue(trigger, existing.trigger)) {
        this.unchanged(read, key, "trigger", triggerText(trigger), undefined);
      }
      const added = (carries ?? []).filter((data) => !existing.carries.includes(data));
      if (added.length > 0) this.unchanged(read, key, "carries", added.join(", "), undefined);
      this.unchanged(read, key, "description", description, existing.description);
      if (read.issues.length > 0) return undefined;
    }
    return {
      element: key,
      isNew: matched.isNew,
      commit: () => {
        if (matched.isNew) this.registry.add({ key, kind: "interface", name: name as string });
        this.registry.claim(key, read.row.number);
      },
    };
  }
}

/** A Stammdaten object as the planned rows leave it. */
interface ObjectState {
  readonly key: DataKey;
  /** The row that created it in this import, or `undefined` for a model object. */
  readonly createdBy: number | undefined;
  /** Its implicit group: has one (model or rows). */
  implicit: boolean;
  /** Its named groups: has some (model or rows). */
  named: boolean;
  /** The first planned row's values of the object fields, with that row. */
  readonly fields: Map<string, { value: string; row: number }>;
}

/** A Stammdaten sheet's system column: its header, cell index and system (or why it has none). */
interface SystemColumn {
  readonly header: string;
  readonly index: number;
  readonly resolved: Resolved<LandscapeKey>;
}

/** A system an L or C marks in a row: its column, its system and the text that named it. */
interface Marker extends SystemColumn {
  readonly key: LandscapeKey;
  /** The matrix column's header, or the list item as typed. */
  readonly label: string;
}

/**
 * The Stammdaten matrix (ADR-0032 "Formats"): one row per object or attribute group, one column
 * per system with L or C, a "Pflege" column; a row of transaction data ("Art" Bewegungsdaten, or
 * matched to one) with its origin as L (`#transactionData`). A new object is `addMasterData`; a new group
 * `addMasterDataGroup` with its one L, its Cs, "Pflege" and "Attribute"; an existing group gains
 * the Cs it lacks (`setElementField consumers`, the union), the departments it lacks
 * (`setMaintainedBy`) and the attributes it lacks (`setElementField attributes`, the union);
 * an L on another system than its leader is `leading_changed`. The list form names the same
 * systems in "Führendes System" (the L) and "Konsumenten" (the Cs) and plans the same operations.
 */
class MasterDataReader extends BaseReader {
  readonly #systems: SystemColumn[] = [];
  readonly #objects = new Map<DataKey, ObjectState>();

  constructor(sheet: ParsedSheet, registry: Registry) {
    super(sheet, registry);
    const unknown: { header: string }[] = [];
    for (const { header, index, overlong } of sheet.others) {
      // An overlong header names no system: its clipped text is not the header.
      if (overlong) {
        unknown.push({ header });
        continue;
      }
      const resolved = this.resolve<LandscapeKey>("consumer", header);
      const markers = sheet.rows
        .map((row) => cellValue(row.cells[index]))
        .filter((value) => value !== undefined);
      // A header that names no system is a system column only when its cells are all L or C.
      if (
        "key" in resolved ||
        (markers.length > 0 && markers.every((value) => matrixMarker(value) !== undefined))
      ) {
        this.#systems.push({ header, index, resolved });
      } else {
        unknown.push({ header });
      }
    }
    this.infos.push(...unknownColumns(sheet, unknown));
  }

  /** The object as the model and the planned rows leave it (a new one is not registered yet). */
  #object(key: DataKey): ObjectState | undefined {
    const state = this.#objects.get(key);
    if (state !== undefined) return state;
    const object = this.registry.model(key);
    if (object?.kind !== "masterData") return undefined;
    const model = {
      key,
      createdBy: undefined,
      implicit: object.leadingSystems.length > 0 || object.maintainedBy.length > 0,
      named: this.registry.groupsOf(key).length > 0,
      fields: new Map(),
    };
    this.#objects.set(key, model);
    return model;
  }

  read(read: RowReader): RowOutcome | undefined {
    const typeCell = read.value("type");
    const type = typeCell === undefined ? undefined : dataKindValue(typeCell);
    if (typeCell !== undefined && type === undefined) {
      read.issue("invalid_value", "type", { value: clip(typeCell) });
      return undefined;
    }
    const matched = this.match(
      read,
      "data",
      ["masterData", "transactionData"],
      (id) => `data:${id}`,
      (name) => suggestId(name, this.registry.taken("data"), "data"),
      true,
    );
    if (matched === undefined) return undefined;
    // The kind follows the element a row matches; a new row's is its "Art" cell (Stammdaten when
    // empty). A cell naming the other kind of a matched element is `wrong_kind`, which names the
    // element the row matched (its name or ID cell), not the kind word.
    const kind = matched.isNew
      ? (type ?? "masterData")
      : (this.registry.get(matched.key)?.kind ?? "masterData");
    if (type !== undefined && type !== kind) {
      const label = read.value("name") ?? read.value("id") ?? matched.key;
      read.issue("wrong_kind", "type", { value: clip(label), element: matched.key });
      return undefined;
    }
    if (kind === "transactionData") return this.#transactionData(read, matched);
    // A row of an object that an earlier row of this file declared: the same object, no duplicate.
    const object = matched.key as DataKey;
    const name = read.text("name", MAX_LENGTH.name) as string | undefined;
    const businessKey = read.text("key", MAX_LENGTH.text);
    const owner = this.reference<OrgKey>(read, "owner", "department");
    const maintainedBy = this.references<OrgKey>(read, "maintainedBy", "department");
    const attributes = read.list("attributes");
    const groupName = read.text("group", MAX_LENGTH.name);
    const groupIdCell = read.value("groupId");
    if (groupIdCell !== undefined && groupIdCell.length > MAX_LENGTH.id) {
      read.issue("too_long", "groupId", { max: MAX_LENGTH.id });
    } else if (groupIdCell !== undefined && !isImportId(groupIdCell)) {
      read.issue("invalid_id", "groupId", { value: clip(groupIdCell) });
    }
    const { leading, consumers } = this.#markers(read);
    const properties = this.properties(read);
    if (read.issues.length > 0) return undefined;

    const state = this.#object(object);
    const isNewObject = state === undefined;
    const named = groupName !== undefined || groupIdCell !== undefined;
    const hasGroupContent =
      leading.length + consumers.length > 0 ||
      maintainedBy !== undefined ||
      attributes !== undefined;
    const implicit = !named && hasGroupContent;
    const pending: (() => void)[] = [];

    // The object fields: from its first planned row; later rows repeat them or leave them empty.
    for (const [field, value] of [
      ["name", read.value("id") !== undefined || isNewObject ? name : undefined],
      ["key", businessKey],
      ["owner", owner],
    ] as const) {
      const first = state?.fields.get(field);
      if (value !== undefined && first !== undefined && first.value !== value) {
        read.issue("invalid_value", field, { value: clip(value), other: first.row });
      }
    }
    if (read.issues.length > 0) return undefined;

    let group: DataKey | undefined;
    let isNewGroup = false;
    let objectLevel = false;
    if (named) {
      if (state?.implicit === true) {
        read.issue("mixed_groups", "group", { element: object });
        return undefined;
      }
      const existing = isNewObject
        ? undefined
        : this.#namedGroup(read, object, groupIdCell, groupName);
      if (existing === null) return undefined;
      group = existing?.key as DataKey | undefined;
      if (group === undefined) {
        if (groupName === undefined) {
          read.issue("missing_required", "group");
          return undefined;
        }
        const id = groupIdCell ?? suggestId(groupName, this.registry.groupIds(object), "group");
        group = `${object}.${id}`;
        isNewGroup = true;
      }
    } else if (implicit && state?.named === true) {
      // Next to named groups, an object-level row holds only the object's own consumers (spec §8:
      // "consumes at least one group") and attributes; an L or "Pflege" there would be its
      // implicit group.
      if (leading.length > 0 || maintainedBy !== undefined) {
        read.issue("mixed_groups", read.identity, { element: object });
        return undefined;
      }
      objectLevel = true;
    } else if (implicit) {
      group = object;
      isNewGroup = state?.implicit !== true;
    }

    const claimed = this.registry.claimedBy(group ?? object);
    if (claimed !== undefined) {
      read.issue("duplicate_row", read.identity, { other: claimed, element: group ?? object });
      return undefined;
    }
    const markersGiven = leading.length + consumers.length > 0;
    if (!objectLevel && (markersGiven || isNewGroup) && leading.length !== 1) {
      read.issue("leading_count", this.#markerColumn(leading, consumers, read), {
        count: leading.length,
      });
      return undefined;
    }

    // The object: new (addMasterData, once) or its changed fields.
    if (isNewObject) {
      read.operations.push({
        op: "addMasterData",
        name: name as string,
        id: object.slice("data:".length),
        ...(businessKey === undefined ? {} : { key: businessKey }),
        ...(owner === undefined ? {} : { owner }),
      });
      read.change("id", "id", object.slice("data:".length));
      if (name !== undefined) read.change("name", "name", name);
      if (businessKey !== undefined) read.change("key", "key", businessKey);
      if (owner !== undefined) read.change("owner", "owner", owner);
    } else {
      const model = this.registry.model(object);
      if (model?.kind === "masterData") {
        // A field an earlier planned row of the object set is that row's (checked above).
        const unset = (field: string) => !state.fields.has(field);
        if (read.value("id") !== undefined && unset("name")) {
          setField(read, object, "name", "name", name, model.name);
        }
        if (unset("key")) setField(read, object, "key", "key", businessKey, model.businessKey);
        if (unset("owner")) setField(read, object, "owner", "owner", owner, model.owner);
      }
    }

    // The group: new with its L, Cs, "Pflege" and attributes, or the Cs, departments and
    // attributes it lacks.
    const leader = leading[0];
    if (group !== undefined && isNewGroup) {
      const groupId = group === object ? undefined : group.slice(object.length + 1);
      read.operations.push({
        op: "addMasterDataGroup",
        object,
        ...(groupId === undefined ? {} : { id: groupId, name: groupName ?? groupId }),
        leading: (leader as SystemColumn & { key: LandscapeKey }).key,
        ...(consumers.length === 0 ? {} : { consumers: consumers.map((column) => column.key) }),
        ...(maintainedBy === undefined || maintainedBy.length === 0 ? {} : { maintainedBy }),
        ...(attributes === undefined || attributes.length === 0 ? {} : { attributes }),
      });
      if (groupId !== undefined) read.change("group", "group", groupName ?? groupId);
      read.changeAt("leading", (leader as SystemColumn).header, (leader as { key: string }).key);
      for (const column of consumers) read.changeAt("consumers", column.header, column.key);
      if (maintainedBy !== undefined && maintainedBy.length > 0) {
        read.change("maintainedBy", "maintainedBy", maintainedBy);
      }
      if (attributes !== undefined && attributes.length > 0) {
        read.change("attributes", "attributes", attributes);
      }
    } else if (group !== undefined) {
      const fields = groupFields(this.registry, group);
      if (leader !== undefined && !fields.leadingSystems.includes(leader.key)) {
        read.issueAt("leading_changed", leader.header, {
          element: group,
          current: fields.leadingSystems.join(", "),
          value: leader.key,
        });
        return undefined;
      }
      // A row matched by its group ID with another group name renames the group (ADR-0032).
      const model = this.registry.model(group);
      if (
        groupIdCell !== undefined &&
        groupName !== undefined &&
        model?.kind === "attributeGroup" &&
        model.name !== groupName
      ) {
        read.operations.push({ op: "setElementField", element: group, name: groupName });
        read.change("group", "group", groupName, model.name);
      }
      const added = consumers.filter((column) => !fields.consumers.includes(column.key));
      if (added.length > 0) {
        const next = union(
          fields.consumers,
          added.map((column) => column.key),
        );
        read.operations.push({ op: "setElementField", element: group, consumers: next });
        for (const column of added) read.changeAt("consumers", column.header, column.key);
      }
      for (const department of maintainedBy ?? []) {
        if (fields.maintainedBy.includes(department)) continue;
        read.operations.push({ op: "setMaintainedBy", group, department, maintains: true });
        read.change("maintainedBy", "maintainedBy", department);
      }
      unionField(read, group, "attributes", "attributes", attributes, fields.attributes);
    } else if (objectLevel) {
      const fields = groupFields(this.registry, object);
      const existing = fields.consumers;
      const added = consumers.filter((column) => !existing.includes(column.key));
      if (added.length > 0) {
        const next = union(
          existing,
          added.map((column) => column.key),
        );
        read.operations.push({ op: "setElementField", element: object, consumers: next });
        for (const column of added) read.changeAt("consumers", column.header, column.key);
      }
      unionField(read, object, "attributes", "attributes", attributes, fields.attributes);
    }
    const propertyTarget = group ?? object;
    const existingProperties =
      isNewObject || isNewGroup ? undefined : this.registry.model(propertyTarget)?.properties;
    this.planProperties(read, propertyTarget, properties, existingProperties);

    pending.push(() => {
      let current = this.#objects.get(object);
      if (current === undefined) {
        current = {
          key: object,
          createdBy: read.row.number,
          implicit: false,
          named: false,
          fields: new Map(),
        };
        this.#objects.set(object, current);
        this.registry.add({ key: object, kind: "masterData", name: name as string });
      }
      for (const [field, value] of [
        ["name", name],
        ["key", businessKey],
        ["owner", owner],
      ] as const) {
        if (value !== undefined && !current.fields.has(field)) {
          current.fields.set(field, { value, row: read.row.number });
        }
      }
      if (group !== undefined && group !== object) {
        current.named = true;
        if (isNewGroup) {
          this.registry.add({
            key: group,
            kind: "attributeGroup",
            name: groupName ?? group,
            parent: object,
          });
        }
      }
      if (group === object) current.implicit = true;
      this.registry.claim(group ?? object, read.row.number);
    });
    return {
      element: group ?? object,
      isNew: isNewObject || isNewGroup,
      commit: () => {
        for (const step of pending) step();
      },
    };
  }

  /**
   * A transaction data row (ADR-0032 update 2026-11-14): its one L is the origin system (a system
   * or module), a C or a cell of a Stammdaten field (group, group ID, key, owner, "Pflege",
   * "Attribute") is `invalid_value`. A new object is `addTransactionData` with its origin; an existing one without
   * an origin gets `setOrigin`, one with another origin is `origin_changed` (the import never
   * replaces a decision, as for a leading system); an ID row with another name renames it.
   */
  #transactionData(
    read: RowReader,
    matched: { readonly key: ElementKey; readonly isNew: boolean },
  ): RowOutcome | undefined {
    const key = matched.key as DataKey;
    const name = read.text("name", MAX_LENGTH.name);
    for (const column of ["group", "groupId", "key", "owner", "maintainedBy", "attributes"]) {
      const value = read.value(column);
      if (value !== undefined) read.issue("invalid_value", column, { value: clip(value) });
    }
    const { leading, consumers } = this.#markers(read);
    // One issue per column: the items of a "Konsumenten" cell share it.
    const consumerColumns = consumers.filter(
      (column, at) => consumers.findIndex((other) => other.index === column.index) === at,
    );
    for (const column of consumerColumns) {
      read.issueAt("invalid_value", column.header, {
        value: clip(cellValue(read.row.cells[column.index]) ?? ""),
      });
    }
    const properties = this.properties(read);
    if (read.issues.length > 0) return undefined;
    if (leading.length > 1) {
      read.issueAt("leading_count", (leading[1] as SystemColumn).header, {
        count: leading.length,
      });
      return undefined;
    }
    const origin = leading[0];
    const originKind = origin === undefined ? undefined : this.registry.get(origin.key)?.kind;
    if (origin !== undefined && originKind !== "system" && originKind !== "module") {
      read.issueAt("wrong_kind", origin.header, {
        value: clip(origin.label),
        element: origin.key,
      });
      return undefined;
    }
    const claimed = this.registry.claimedBy(key);
    if (claimed !== undefined) {
      read.issue("duplicate_row", read.identity, { other: claimed, element: key });
      return undefined;
    }
    if (matched.isNew) {
      read.operations.push({
        op: "addTransactionData",
        name: name as string,
        id: key.slice("data:".length),
        ...(origin === undefined ? {} : { origin: origin.key }),
      });
      read.change("id", "id", key.slice("data:".length));
      if (name !== undefined) read.change("name", "name", name);
      if (origin !== undefined) read.changeAt("origin", origin.header, origin.key);
      this.planProperties(read, key, properties, undefined);
    } else {
      const model = this.registry.model(key) as ElementOfKind<"transactionData">;
      if (origin !== undefined && model.origin !== undefined && model.origin !== origin.key) {
        read.issueAt("origin_changed", origin.header, {
          element: key,
          current: model.origin,
          value: origin.key,
        });
        return undefined;
      }
      if (read.value("id") !== undefined) setField(read, key, "name", "name", name, model.name);
      if (origin !== undefined && model.origin === undefined) {
        read.operations.push({ op: "setOrigin", data: key, origin: origin.key });
        read.changeAt("origin", origin.header, origin.key);
      }
      this.planProperties(read, key, properties, model.properties);
    }
    return {
      element: key,
      isNew: matched.isNew,
      commit: () => {
        if (matched.isNew) {
          this.registry.add({ key, kind: "transactionData", name: name as string });
        }
        this.registry.claim(key, read.row.number);
      },
    };
  }

  /**
   * The existing named group a row names: by its group ID cell, else by its normalized group name
   * among the object's groups (`ambiguous_name` for more than one: `null`); `undefined` for none.
   */
  #namedGroup(
    read: RowReader,
    object: DataKey,
    id: string | undefined,
    name: string | undefined,
  ): Entry | undefined | null {
    if (id !== undefined) return this.registry.get(`${object}.${id}`);
    if (name === undefined) return undefined;
    const matches = this.registry.withName(this.registry.groupsOf(object), name);
    if (matches.length > 1) {
      read.issue("ambiguous_name", "group", {
        value: clip(name),
        elements: matches.map((entry) => entry.key),
      });
      return null;
    }
    return matches[0];
  }

  /**
   * The row's L and C cells, each with its system; issues for others and unknown systems, and
   * for a system marked both L and C (only the list form can, `invalid_value` at the later mark).
   */
  #markers(read: RowReader): { leading: Marker[]; consumers: Marker[] } {
    const leading: Marker[] = [];
    const consumers: Marker[] = [];
    for (const column of this.#systems) {
      if (read.full) break;
      const value = cellValue(read.row.cells[column.index]);
      if (value === undefined) continue;
      const marker = matrixMarker(value);
      if (marker === undefined) {
        read.issueAt("invalid_value", column.header, { value: clip(value) });
        continue;
      }
      if (!("key" in column.resolved)) {
        read.issueAt(column.resolved.code, column.header, column.resolved.params);
        continue;
      }
      const resolved = { ...column, key: column.resolved.key, label: column.header };
      if (marker === "leading") leading.push(resolved);
      else consumers.push(resolved);
    }
    // The list form: "Führendes System" and "Konsumenten" name the systems an L or a C
    // marks in the matrix, each item as one marked system column (a system the row's matrix
    // columns already mark the same way counts once). A system cannot be both the leading system
    // and a consumer of a row, as one matrix cell holds either L or C: the later mark is
    // `invalid_value`, the same as a matrix cell that is neither.
    for (const [column, markers, others] of [
      ["leading", leading, consumers],
      ["consumers", consumers, leading],
    ] as const) {
      const items = read.list(column);
      if (items === undefined) continue;
      const header = read.header(column);
      const index = this.sheet.columns.get(column) as number;
      for (const item of items) {
        const resolved = this.resolve<LandscapeKey>("consumer", item);
        if (!("key" in resolved)) {
          read.issueAt(resolved.code, header, resolved.params);
          continue;
        }
        if (markers.some((marked) => marked.key === resolved.key)) continue;
        if (others.some((marked) => marked.key === resolved.key)) {
          read.issueAt("invalid_value", header, { value: clip(item) });
          continue;
        }
        markers.push({ header, index, resolved, key: resolved.key, label: item });
      }
    }
    return { leading, consumers };
  }

  /** The column a `leading_count` issue names: the second L, else the first marker, else the name. */
  #markerColumn(
    leading: readonly SystemColumn[],
    consumers: readonly SystemColumn[],
    read: RowReader,
  ): string {
    const column = leading[1] ?? consumers[0];
    return column === undefined ? read.header("name") : column.header;
  }
}

/**
 * The capabilities sheet (spec §10; ADR-0032 update 2026-11-14): one row per capability,
 * "Übergeordnet" naming its parent (a capability of the model or of a row further up) and
 * "Unterstützt durch" the systems and modules that support it. A new row is `addCapability`
 * (nested in its parent) with one `supportCapability` per supporter; an existing capability gains
 * the supporters it lacks (the `supports` of those systems, nothing is removed), its description
 * (`setDescription`) and its properties; a row with its ID and another name renames it
 * (`setElementField` `name`). The import never moves a capability (`parent_changed`).
 */
class CapabilitiesReader extends BaseReader {
  constructor(sheet: ParsedSheet, registry: Registry) {
    super(sheet, registry);
    this.infos.push(...unknownColumns(sheet, sheet.others));
  }

  read(read: RowReader): RowOutcome | undefined {
    const matched = this.match(
      read,
      "capability",
      ["capability"],
      (id) => `capability:${id}`,
      (name) => suggestId(name, this.registry.taken("capability"), "capability"),
    );
    if (matched === undefined) return undefined;
    const name = read.text("name", MAX_LENGTH.name);
    const parent = this.reference<CapabilityKey>(read, "parent", "capability");
    const supporters = this.references<LandscapeKey>(read, "supportedBy", "supporter");
    const description = read.text("description", MAX_LENGTH.description, true);
    const properties = this.properties(read);
    if (read.issues.length > 0) return undefined;
    const key = matched.key as CapabilityKey;
    const id = key.slice("capability:".length);
    if (parent === key) {
      read.issue("invalid_value", "parent", { value: clip(read.value("parent") ?? id) });
      return undefined;
    }
    if (matched.isNew) {
      read.operations.push({
        op: "addCapability",
        name: name as string,
        id,
        ...(parent === undefined ? {} : { parent }),
        ...(description === undefined ? {} : { description }),
      });
      for (const [field, value] of Object.entries({
        id,
        name,
        parent,
        supportedBy: supporters,
        description,
      })) {
        if (value !== undefined && (typeof value === "string" || value.length > 0)) {
          read.change(field, field, value);
        }
      }
      for (const element of supporters ?? []) {
        read.operations.push({ op: "supportCapability", element, capability: key });
      }
      this.planProperties(read, key, properties, undefined);
    } else {
      const capability = this.registry.model(key) as ElementOfKind<"capability">;
      if (parent !== undefined && parent !== capability.parent) {
        read.issue("parent_changed", "parent", {
          element: key,
          current: capability.parent ?? "",
          value: parent,
        });
        return undefined;
      }
      // A row with the ID renames the capability, as the systems sheet renames systems.
      if (read.value("id") !== undefined)
        setField(read, key, "name", "name", name, capability.name);
      if (description !== undefined && description !== capability.description) {
        read.operations.push({ op: "setDescription", element: key, description });
        read.change("description", "description", description, capability.description);
      }
      // "Unterstützt durch" only adds: the systems and modules that do not support it yet.
      const existing = this.registry.supporters(key);
      const added = (supporters ?? []).filter((element) => !existing.includes(element));
      for (const element of added) {
        read.operations.push({ op: "supportCapability", element, capability: key });
      }
      if (added.length > 0) {
        read.change(
          "supportedBy",
          "supportedBy",
          union(existing, added),
          existing.length === 0 ? undefined : [...existing],
        );
      }
      this.planProperties(read, key, properties, capability.properties);
    }
    return {
      element: key,
      isNew: matched.isNew,
      commit: () => {
        if (matched.isNew) this.registry.add({ key, kind: "capability", name: name as string });
        this.registry.claim(key, read.row.number);
      },
    };
  }
}

/**
 * The notes of a sheet's display-only columns (the Kennzahlenhandbuch's data links and reports):
 * one per such column the sheet has, when it has data rows (a handbook of headers alone reads
 * nothing anyway).
 */
function displayOnlyColumns(sheet: ParsedSheet): ImportInfo[] {
  if (sheet.rows.length === 0) return [];
  return DISPLAY_ONLY_COLUMNS[sheet.kind].flatMap((column): ImportInfo[] => {
    const header = sheet.headers.get(column);
    return header === undefined
      ? []
      : [{ code: "display_only_column", sheet: sheet.sheet.name, column: header, params: {} }];
  });
}

/** The scalar business fields of a KPI the handbook sets, with the model's field they compare to. */
const MEASURE_SCALARS = [
  ["description", "description"],
  ["unit", "unit"],
  ["direction", "direction"],
  ["target", "targetValue"],
] as const;

/** The list business fields of a KPI the handbook adds to (the union). */
const MEASURE_LISTS = ["aliases", "caveats", "questions"] as const;

/**
 * The Kennzahlenhandbuch (`measures`, ADR-0032 update 2026-11-28): one row per KPI. A row
 * names its department ("Abteilung", by ID or display name; this sheet creates none: a KPI's
 * owner is a decision; one an earlier systems row of the file creates is known) and matches its
 * KPI by ID among every department's KPIs (their keys are global), else by normalized name among
 * that department's KPIs only (the same name in another department is C4V-KPI-008's duplicate, not
 * a match). A new row is `addMeasure` in that department; an existing KPI gets `setMeasureField`
 * per changed scalar cell and the union of each list cell. The import never moves a KPI
 * (`department_changed`) and never renames one: a row with the ID and another name keeps the name
 * (`name_kept`) and plans its other cells. The data-link columns and the reports are
 * display-only: never read (`display_only_column` once per column).
 */
class MeasuresReader extends BaseReader {
  constructor(sheet: ParsedSheet, registry: Registry) {
    super(sheet, registry);
    this.infos.push(...unknownColumns(sheet, sheet.others));
    this.infos.push(...displayOnlyColumns(sheet));
  }

  /** The direction cell: `up`, `down` or their de or en word. */
  #direction(read: RowReader): MeasureDirection | undefined {
    const value = read.value("direction");
    if (value === undefined) return undefined;
    const direction = directionValue(value);
    if (direction === undefined) read.issue("invalid_value", "direction", { value: clip(value) });
    return direction;
  }

  /**
   * The KPI a row describes: by ID (`measure:<id>`; one of another department is
   * `department_changed`), else by normalized name among the department's KPIs (more than one is
   * `ambiguous_name`, none is new with a suggested id). A second row of a KPI is `duplicate_row`.
   */
  #match(
    read: RowReader,
    name: string | undefined,
    department: OrgKey | undefined,
  ):
    | { readonly key: MeasureKey; readonly isNew: boolean; readonly department: OrgKey }
    | undefined {
    const id = read.value("id");
    let found: { key: MeasureKey; isNew: boolean; department: OrgKey };
    const entry = id === undefined ? undefined : this.registry.get(`measure:${id}`);
    if (id !== undefined && entry !== undefined) {
      const owner = entry.department as OrgKey;
      if (department !== undefined && department !== owner) {
        read.issue("department_changed", "department", {
          element: entry.key,
          current: owner,
          value: department,
        });
        return undefined;
      }
      found = { key: entry.key as MeasureKey, isNew: false, department: owner };
    } else {
      if (id !== undefined && id.length > MAX_LENGTH.id) {
        read.issue("too_long", "id", { max: MAX_LENGTH.id });
        return undefined;
      }
      if (id !== undefined && !isImportId(id)) {
        read.issue("invalid_id", "id", { value: clip(id) });
        return undefined;
      }
      if (name === undefined) read.issue("missing_required", "name");
      if (department === undefined) read.issue("missing_required", "department");
      if (name === undefined || department === undefined) return undefined;
      const matches =
        id === undefined
          ? this.registry
              .named("measure", name)
              .filter((other) => other.kind === "measure" && other.department === department)
          : [];
      if (matches.length > 1) {
        read.issue("ambiguous_name", "name", {
          value: clip(name),
          elements: matches.map((other) => other.key),
        });
        return undefined;
      }
      const [match] = matches;
      if (id !== undefined) {
        const same = this.registry
          .named("measure", name)
          .find((other) => other.kind === "measure" && other.department === department);
        if (same !== undefined) read.info("same_name", "name", { element: same.key });
      }
      const newId = id ?? suggestId(name, this.registry.taken("measure"), "measure");
      found =
        match === undefined
          ? { key: `measure:${newId}`, isNew: true, department }
          : { key: match.key as MeasureKey, isNew: false, department };
    }
    const other = this.registry.claimedBy(found.key);
    if (other !== undefined) {
      read.issue("duplicate_row", read.identity, { other, element: found.key });
      return undefined;
    }
    return found;
  }

  read(read: RowReader): RowOutcome | undefined {
    const name = read.text("name", MAX_LENGTH.name);
    const department = this.reference<OrgKey>(read, "department", "department");
    const values = {
      description: read.text("description", MAX_LENGTH.description, true),
      unit: read.text("unit", MAX_LENGTH.text),
      direction: this.#direction(read),
      target: read.text("target", MAX_LENGTH.text),
    };
    const lists = {
      aliases: read.list("aliases"),
      caveats: read.list("caveats"),
      questions: read.list("questions"),
    };
    if (read.issues.length > 0) return undefined;
    const matched = this.#match(read, name, department);
    if (matched === undefined) return undefined;
    const { key } = matched;
    if (matched.isNew) {
      const id = key.slice("measure:".length);
      const filled: Record<string, string | readonly string[]> = Object.fromEntries([
        ...Object.entries(values).filter(([, value]) => value !== undefined),
        ...Object.entries(lists).filter(([, items]) => items !== undefined && items.length > 0),
      ]);
      read.operations.push({
        op: "addMeasure",
        department: matched.department,
        name: name as string,
        id,
        ...filled,
      } as EditOperation);
      read.change("id", "id", id);
      read.change("name", "name", name as string);
      read.change("department", "department", matched.department);
      for (const [field, value] of Object.entries(filled)) read.change(field, field, value);
    } else {
      const measure = this.registry.model(key) as ElementOfKind<"measure">;
      if (name !== undefined && read.value("id") !== undefined && name !== measure.name) {
        read.info("name_kept", "name", { element: key, current: measure.name });
      }
      for (const [field, own] of MEASURE_SCALARS) {
        const value = values[field];
        const old = measure[own];
        if (value === undefined || value === old) continue;
        read.operations.push({
          op: "setMeasureField",
          measure: key,
          [field]: value,
        } as EditOperation);
        read.change(field, field, value, old);
      }
      for (const field of MEASURE_LISTS) {
        const items = lists[field];
        if (items === undefined) continue;
        const existing = measure[field];
        const next = union(existing, items);
        if (next.length === existing.length) continue;
        read.operations.push({
          op: "setMeasureField",
          measure: key,
          [field]: next,
        } as EditOperation);
        read.change(field, field, next, existing.length === 0 ? undefined : [...existing]);
      }
    }
    return {
      element: key,
      isNew: matched.isNew,
      commit: () => {
        if (matched.isNew) {
          this.registry.add({
            key,
            kind: "measure",
            name: name as string,
            department: matched.department,
          });
        }
        this.registry.claim(key, read.row.number);
      },
    };
  }
}

/** An ID path segment: what a unit cell names when it names a field (spec §2). */
const ID_SEGMENT = /^[A-Za-z_][A-Za-z0-9_]*$/u;

/** What a unit cell says: a literal unit, or the field of the record that holds it. */
type UnitCell = { readonly unit: string } | { readonly unitField: FieldKey };

/** A unit as the preview shows it: the literal, or the field's key. */
function unitText(cell: UnitCell): string {
  return "unit" in cell ? cell.unit : cell.unitField;
}

/**
 * The fields sheet (`fields`, ADR-0032 update 2026-11-28): one row per field of a catalog
 * Stammdaten object or transaction data ("Datenobjekt", by ID or display name; one an earlier
 * Stammdaten row of the file declares is known). The field is matched by its object and ID (fields
 * are keyed per object, ADR-0040), else by normalized name among that object's fields; none is new.
 * A new row is `addField` in its holder: the group the row names (required where the object has
 * named groups), else the object. An existing field gets `setElementField` per filled cell that
 * differs: its name (an ID-matched row renames it, as on the capability sheet), meaning and unit,
 * and the union of its code list (by code), aliases and caveats. Its group, type, key flag and
 * references are IT's structure: a cell fills what the field does not say yet, and one that
 * contradicts it is `field_changed` (the import never moves what was decided, the precedent of
 * `leading_changed`). Nothing is removed.
 */
class FieldsReader extends BaseReader {
  constructor(sheet: ParsedSheet, registry: Registry) {
    super(sheet, registry);
    this.infos.push(...unknownColumns(sheet, sheet.others));
  }

  /** The type cell: a value of `FIELD_TYPES` or its de or en word. */
  #type(read: RowReader): FieldType | undefined {
    const value = read.value("type");
    if (value === undefined) return undefined;
    const type = fieldTypeValue(value);
    if (type === undefined) read.issue("invalid_value", "type", { value: clip(value) });
    return type;
  }

  /** The code list cell: `<code> = <label>` or `<code>` per item, each code once. */
  #values(read: RowReader): FieldValue[] | undefined {
    const items = read.list("values");
    if (items === undefined) return undefined;
    const values: FieldValue[] = [];
    for (const item of items) {
      const value = fieldValueItem(item);
      if (value === undefined || values.some((other) => other.code === value.code)) {
        read.issue("invalid_value", "values", { value: clip(item) });
        return undefined;
      }
      values.push(value);
    }
    return values;
  }

  /**
   * The attribute group of the object a group cell names: by ID, then by normalized name among the
   * object's groups (the model's and the planned rows'). `null` when the cell names none (an
   * issue is recorded), `undefined` for an empty cell.
   */
  #group(read: RowReader, object: DataKey): DataKey | null | undefined {
    const cell = read.value("group");
    if (cell === undefined) return undefined;
    const groups = this.registry.groupsOf(object);
    const byId = groups.find((group) => group.key === `${object}.${cell}`);
    if (byId !== undefined) return byId.key as DataKey;
    const named = this.registry.withName(groups, cell);
    if (named.length === 1) return (named[0] as Entry).key as DataKey;
    if (named.length > 1) {
      read.issue("ambiguous_name", "group", {
        value: clip(cell),
        elements: named.map((group) => group.key),
      });
    } else {
      read.issue("unknown_reference", "group", { value: clip(cell) });
    }
    return null;
  }

  /**
   * The field of the object's record that holds the unit, by its ID: the object's own fields first,
   * then those of its `partOf` headers, innermost first (as `unit <field>` resolves, spec §8).
   */
  #unitField(object: DataKey, id: string): FieldKey | undefined {
    const seen = new Set<DataKey>();
    let record: DataKey | undefined = object;
    while (record !== undefined && !seen.has(record)) {
      seen.add(record);
      const key: FieldKey = `field:${record.slice("data:".length)}.${id}`;
      if (this.registry.fieldsOf(record).some((entry) => entry.key === key)) return key;
      record = this.#header(record);
    }
    return undefined;
  }

  /** The `partOf` header of transaction data in the model. */
  #header(record: DataKey): DataKey | undefined {
    const element = this.registry.model(record);
    return element?.kind === "transactionData" ? element.partOf : undefined;
  }

  /**
   * The unit cell: the ID of a field of the record or its headers (catalog or an earlier row) is
   * that field (`unit waehrung`); a text in straight double quotes, and any other text, is a
   * literal unit (`unit "kg"`). The quotes let a literal unit that is also a field's ID be written.
   */
  #unit(read: RowReader, object: DataKey): UnitCell | undefined {
    const value = read.text("unit", MAX_LENGTH.text);
    if (value === undefined) return undefined;
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      const unit = value.slice(1, -1).trim();
      if (unit === "") read.issue("invalid_value", "unit", { value: clip(value) });
      return unit === "" ? undefined : { unit };
    }
    const field = ID_SEGMENT.test(value) ? this.#unitField(object, value) : undefined;
    return field === undefined ? { unit: value } : { unitField: field };
  }

  /**
   * The field a row describes: by ID (`field:<object>.<id>`), else by normalized name among the
   * object's fields (more than one is `ambiguous_name`, none is new with a suggested ID unique in
   * the object). A second row of a field is `duplicate_row`.
   */
  #match(
    read: RowReader,
    object: DataKey,
    name: string | undefined,
  ): { readonly key: FieldKey; readonly isNew: boolean } | undefined {
    const prefix: `field:${string}` = `field:${object.slice("data:".length)}`;
    const id = read.value("id");
    let found: { key: FieldKey; isNew: boolean };
    if (id !== undefined) {
      if (id.length > MAX_LENGTH.id) {
        read.issue("too_long", "id", { max: MAX_LENGTH.id });
        return undefined;
      }
      if (!isImportId(id)) {
        read.issue("invalid_id", "id", { value: clip(id) });
        return undefined;
      }
      const key: FieldKey = `${prefix}.${id}`;
      const isNew = this.registry.get(key) === undefined;
      if (isNew && name === undefined) {
        read.issue("missing_required", "name");
        return undefined;
      }
      found = { key, isNew };
    } else {
      if (name === undefined) {
        read.issue("missing_required", "name");
        return undefined;
      }
      const matches = this.registry.withName(this.registry.fieldsOf(object), name);
      if (matches.length > 1) {
        read.issue("ambiguous_name", "name", {
          value: clip(name),
          elements: matches.map((entry) => entry.key),
        });
        return undefined;
      }
      const [match] = matches;
      const taken = (other: string) => this.registry.get(`${prefix}.${other}`) !== undefined;
      found =
        match === undefined
          ? { key: `${prefix}.${suggestId(name, taken, "field")}`, isNew: true }
          : { key: match.key as FieldKey, isNew: false };
    }
    const other = this.registry.claimedBy(found.key);
    if (other !== undefined) {
      read.issue("duplicate_row", read.identity, { other, element: found.key });
      return undefined;
    }
    return found;
  }

  read(read: RowReader): RowOutcome | undefined {
    const object = this.reference<DataKey>(read, "object", "record");
    if (object === undefined && read.issues.length === 0) read.issue("missing_required", "object");
    const name = read.text("name", MAX_LENGTH.name);
    const cells = {
      description: read.text("description", MAX_LENGTH.description, true),
      type: this.#type(read),
      keyField: this.flag(read, "key"),
      references: this.reference<DataKey>(read, "references", "record"),
      values: this.#values(read),
      aliases: read.list("aliases"),
      caveats: read.list("caveats"),
    };
    if (read.issues.length > 0 || object === undefined) return undefined;
    const group = this.#group(read, object);
    const unit = this.#unit(read, object);
    if (read.issues.length > 0 || group === null) return undefined;
    const matched = this.#match(read, object, name);
    if (matched === undefined) return undefined;
    const { key, isNew } = matched;
    if (isNew) {
      if (group === undefined && this.registry.groupsOf(object).length > 0) {
        read.issue("missing_required", "group");
        return undefined;
      }
      this.#add(read, key, group ?? object, name as string, cells, unit);
      read.change("data", "object", object);
      if (group !== undefined) read.change("group", "group", group);
    } else {
      const field = this.registry.model(key) as DataField;
      this.#structure(read, field, group, cells);
      if (read.issues.length > 0) return undefined;
      this.#update(read, field, name, cells, unit);
    }
    return {
      element: key,
      isNew,
      commit: () => {
        if (isNew) {
          this.registry.add({
            key,
            kind: "field",
            name: name as string,
            parent: object,
            ...(group === undefined ? {} : { group }),
          });
        }
        this.registry.claim(key, read.row.number);
      },
    };
  }

  /** A new field: one `addField` with the filled cells (empty lists and `false` left out). */
  #add(
    read: RowReader,
    key: FieldKey,
    holder: DataKey,
    name: string,
    cells: FieldCells,
    unit: UnitCell | undefined,
  ): void {
    const id = key.slice(key.lastIndexOf(".") + 1);
    const { description, type, keyField, references, values, aliases, caveats } = cells;
    read.operations.push({
      op: "addField",
      data: holder,
      name,
      id,
      ...(description === undefined ? {} : { description }),
      ...(type === undefined ? {} : { type }),
      ...(keyField === true ? { keyField } : {}),
      ...(unit ?? {}),
      ...(values === undefined ? {} : { values }),
      ...(references === undefined ? {} : { references }),
      ...(aliases === undefined || aliases.length === 0 ? {} : { aliases }),
      ...(caveats === undefined || caveats.length === 0 ? {} : { caveats }),
    });
    read.change("id", "id", id);
    read.change("name", "name", name);
    if (description !== undefined) read.change("description", "description", description);
    if (type !== undefined) read.change("type", "type", type);
    if (keyField === true) read.change("keyField", "key", "true");
    if (unit !== undefined)
      read.change("unit" in unit ? "unit" : "unitField", "unit", unitText(unit));
    if (values !== undefined) read.change("values", "values", values.map(fieldValueText));
    if (references !== undefined) read.change("references", "references", references);
    if (aliases !== undefined && aliases.length > 0) read.change("aliases", "aliases", aliases);
    if (caveats !== undefined && caveats.length > 0) read.change("caveats", "caveats", caveats);
  }

  /**
   * An existing field: its name (an ID-matched row with another name renames it), meaning and
   * unit where they differ; the type, key flag and reference only where the field has none; the
   * union of its code list (by code), aliases and caveats.
   */
  #update(
    read: RowReader,
    field: DataField,
    name: string | undefined,
    cells: FieldCells,
    unit: UnitCell | undefined,
  ): void {
    const key = field.key;
    if (name !== undefined && read.value("id") !== undefined && name !== field.name) {
      read.operations.push({ op: "setElementField", element: key, name });
      read.change("name", "name", name, field.name);
    }
    setField(read, key, "description", "description", cells.description, field.description);
    if (field.type === undefined) setField(read, key, "type", "type", cells.type, undefined);
    if (cells.keyField === true && !field.keyField) {
      setField(read, key, "keyField", "key", true, undefined);
    }
    if (field.references === undefined) {
      setField(read, key, "references", "references", cells.references, undefined);
    }
    this.#planUnit(read, field, unit);
    if (cells.values !== undefined) {
      const next = [...field.values];
      for (const value of cells.values) {
        if (!next.some((other) => other.code === value.code)) next.push(value);
      }
      if (next.length > field.values.length) {
        read.operations.push({ op: "setElementField", element: key, values: next });
        read.change(
          "values",
          "values",
          next.map(fieldValueText),
          field.values.length === 0 ? undefined : field.values.map(fieldValueText),
        );
      }
    }
    unionField(read, key, "aliases", "aliases", cells.aliases, field.aliases);
    unionField(read, key, "caveats", "caveats", cells.caveats, field.caveats);
  }

  /**
   * The structure cells of an existing field (ADR-0032 update 2026-11-28): a group, type, key
   * flag or reference that contradicts what the field says is `field_changed`; one the field
   * does not say yet is planned (`#update`). `current` is the field's value (`—` outside any
   * group), `value` the file's.
   */
  #structure(
    read: RowReader,
    field: DataField,
    group: DataKey | undefined,
    cells: FieldCells,
  ): void {
    const changed = (column: string, current: string, value: string) =>
      read.issue("field_changed", column, { element: field.key, current, value });
    if (group !== undefined && group !== field.group) changed("group", field.group ?? "—", group);
    if (cells.type !== undefined && field.type !== undefined && cells.type !== field.type) {
      changed("type", field.type, cells.type);
    }
    if (cells.keyField === false && field.keyField) changed("key", "key", read.value("key") ?? "");
    if (
      cells.references !== undefined &&
      field.references !== undefined &&
      cells.references !== field.references
    ) {
      changed("references", field.references, cells.references);
    }
  }

  /** A unit cell that differs from the field's unit, in either form, as `setElementField`. */
  #planUnit(read: RowReader, field: DataField, unit: UnitCell | undefined): void {
    if (unit === undefined) return;
    const current: UnitCell | undefined =
      field.unitField !== undefined
        ? { unitField: field.unitField }
        : field.unit !== undefined
          ? { unit: field.unit }
          : undefined;
    if (current !== undefined && sameValue(current, unit)) return;
    read.operations.push({ op: "setElementField", element: field.key, ...unit });
    read.change(
      "unit" in unit ? "unit" : "unitField",
      "unit",
      unitText(unit),
      current === undefined ? undefined : unitText(current),
    );
  }
}

/** The cells of a fields row, read before the field is matched. */
interface FieldCells {
  readonly description: string | undefined;
  readonly type: FieldType | undefined;
  readonly keyField: boolean | undefined;
  readonly references: DataKey | undefined;
  readonly values: FieldValue[] | undefined;
  readonly aliases: string[] | undefined;
  readonly caveats: string[] | undefined;
}

/** A group's leading systems, consumers, maintaining departments and attributes in the model. */
function groupFields(
  registry: Registry,
  group: DataKey,
): {
  readonly leadingSystems: readonly LandscapeKey[];
  readonly consumers: readonly LandscapeKey[];
  readonly maintainedBy: readonly OrgKey[];
  readonly attributes: readonly string[];
} {
  const element = registry.model(group);
  if (element?.kind === "masterData" || element?.kind === "attributeGroup") return element;
  return { leadingSystems: [], consumers: [], maintainedBy: [], attributes: [] };
}

/** A schema the tables sheet names: one of the catalog's, or a new one its rows add. */
interface SchemaSlot {
  readonly key: SchemaKey;
  readonly isNew: boolean;
  readonly system: LandscapeKey | undefined;
  readonly database: string | undefined;
  /** The physical schema name. */
  readonly name: string;
  /** The dialect its names are compared in (ADR-0042 §1, §9). */
  readonly dialect: SqlDialect | undefined;
}

/** A table or column the tables sheet names: the catalog's, or a new one. */
interface PhysicalSlot {
  readonly key: SchemaKey;
  readonly isNew: boolean;
  /** The physical name. */
  readonly name: string;
}

/** What a row of the tables sheet names, before the ids of new elements are given. */
interface RowNames {
  /** The ID cell: the schema's ID. */
  readonly schemaId: string | undefined;
  /** `true` when the ID cell names a schema of the catalog. */
  readonly known: boolean;
  /** The System cell, else the request's system. */
  readonly system: LandscapeKey | undefined;
  readonly database: string | undefined;
  readonly schema: string | undefined;
  readonly tableId: string | undefined;
  readonly table: string;
  readonly columnId: string | undefined;
  readonly column: string;
}

/** The schema, table and column a row describes. */
interface RowSlots {
  readonly schema: SchemaSlot;
  readonly table: PhysicalSlot;
  readonly column: PhysicalSlot;
}

/** A name that answers to more than one catalog schema, table or column. */
interface Ambiguity {
  readonly column: "schema" | "table" | "column";
  readonly value: string;
  readonly elements: readonly SchemaKey[];
}

/** A row of the tables sheet that names a table or a column within its parent. */
interface ChildRow {
  readonly row: number;
  readonly parent: SchemaKey;
  readonly id: string | undefined;
  readonly name: string;
}

/** Rows whose new element is one: the rows and the spellings of its physical name. */
interface NewGroup {
  readonly names: RowNames;
  readonly rows: number[];
  readonly spellings: string[];
  readonly databases: string[];
}

/** The last segment of a key's path: a table's or column's id within its parent. */
function lastSegment(key: string): string {
  return key.slice(key.lastIndexOf(".") + 1);
}

/** The first by `compareStrings`: the spelling a group of folded-equal names is written in. */
function firstOf(values: readonly string[]): string | undefined {
  return [...values].sort(compareStrings)[0];
}

/** SQL type names are case-insensitive and spacing is free: `nvarchar(10)` is `NVARCHAR(10)`. */
function sameDatatype(a: string, b: string | undefined): boolean {
  if (b === undefined) return false;
  const normal = (text: string) => text.replace(/\s+/g, "").toUpperCase();
  return normal(a) === normal(b);
}

/**
 * The tables sheet (`tables`, ADR-0032 update 2026-11-29): a filtered schema list, one
 * row per physical column. A row names its schema by the ID cell, else by its system (the System
 * cell, else the request's `system`), database and schema name (one block per system, database and
 * schema, ADR-0042 §1); its table by "Tabellen-ID", else by physical name within the schema; its
 * column by "Spalten-ID", else by physical name within the table. Physical names compare in the
 * schema's dialect (`foldIdentifier`: case-sensitive on PostgreSQL only). A row with neither
 * "Bildet ab" nor a key is skipped and counted (`omitted`, the sheet's `unmapped_rows`), never
 * read: the import takes the filtered list of what KPIs, reports and the DWH need.
 *
 * New schemas, tables and columns get their ids from `suggestId` before any row is read, per
 * schema and per table, in the order of their physical names (an ID cell's id is taken first), so
 * the same list gives the same ids whatever its row order (ADR-0042 §1). A new schema is
 * `addSchema` on its first planned row (in `catalog/schemas/<system>.c4v`); a new column of a
 * catalog table is `addColumn`; the new columns of a new table become **one `addTable`** that
 * carries them (`finish`, on the row of its first planned column; more than `EDIT_LIMITS.list`
 * columns continue as `addColumn`). A catalog column gets `setColumnField` for a datatype that
 * differs, a key flag or a mapping it does not have yet, and `setDescription` for another
 * description; a cell that takes it out of the key or re-points its mapping is `column_changed`,
 * a System or Datenbank cell that contradicts its schema is `schema_changed` (a missing database
 * is filled). The import renames no physical name (`physical_name_kept`) and never deletes. A
 * refused `addSchema` or `addTable` skips every row of its schema or table.
 */
class TablesReader extends BaseReader {
  readonly omitted: ReadonlySet<number>;
  readonly #context: ReaderContext;
  /** The catalog's schemas, tables by schema and columns by table. */
  readonly #schemas: SchemaSlot[] = [];
  readonly #tables = new Map<SchemaKey, PhysicalSlot[]>();
  readonly #columns = new Map<SchemaKey, PhysicalSlot[]>();
  /** Per row (its number) what it describes; absent for a row whose names do not resolve. */
  readonly #slots = new Map<number, RowSlots>();
  readonly #ambiguous = new Map<number, Ambiguity>();
  /** New schemas and tables whose `addSchema` or `addTable` a planner refused. */
  readonly #refused = new Map<SchemaKey, FailedRow>();
  /** New schemas a planned row adds. */
  readonly #added = new Set<SchemaKey>();
  /** The database a planned row fills into a schema that names none. */
  readonly #databases = new Map<SchemaKey, string>();
  /** New tables with a planned column: their schema and physical name. */
  readonly #newTables = new Map<SchemaKey, { readonly schema: SchemaKey; readonly name: string }>();

  constructor(sheet: ParsedSheet, registry: Registry, context: ReaderContext) {
    super(sheet, registry);
    this.#context = context;
    this.infos.push(...unknownColumns(sheet, sheet.others));
    const model = registry.source;
    for (const element of allElements(model)) {
      if (element.provenance.department !== undefined) continue;
      if (element.kind === "schema") {
        this.#schemas.push({
          key: element.key,
          isNew: false,
          system: element.system,
          database: element.database,
          name: element.name,
          dialect: schemaDialect(model, element),
        });
      } else if (element.kind === "table" || element.kind === "column") {
        const index = element.kind === "table" ? this.#tables : this.#columns;
        const slot: PhysicalSlot = { key: element.key, isNew: false, name: element.name };
        index.set(element.parent, [...(index.get(element.parent) ?? []), slot]);
      }
    }
    const omitted = new Set<number>();
    for (const row of sheet.rows) {
      const read = new RowReader(sheet, row);
      const key = read.value("key");
      if (read.value("maps") === undefined && (key === undefined || booleanValue(key) === false)) {
        omitted.add(row.number);
      }
    }
    this.omitted = omitted;
    if (omitted.size > 0) {
      this.infos.push({
        code: "unmapped_rows",
        sheet: sheet.sheet.name,
        params: { count: omitted.size },
      });
    }
    this.#assign();
    for (const [row, slots] of this.#slots) {
      const failed = context.failed.get(rowId(sheet.sheet.name, row));
      if (failed?.op === "addSchema") this.#refused.set(slots.schema.key, failed);
      if (failed?.op === "addTable") this.#refused.set(slots.table.key, failed);
    }
  }

  /** An ID cell: an identifier within its length, else an issue. */
  #id(read: RowReader, column: string): string | undefined {
    const id = read.value(column);
    if (id === undefined) return undefined;
    if (id.length > MAX_LENGTH.id) {
      read.issue("too_long", column, { max: MAX_LENGTH.id });
      return undefined;
    }
    if (!isImportId(id)) {
      read.issue("invalid_id", column, { value: clip(id) });
      return undefined;
    }
    return id;
  }

  /** The System cell (a system or container by ID or name), else the request's system. */
  #system(read: RowReader): LandscapeKey | undefined {
    if (read.value("system") !== undefined) {
      return this.reference<LandscapeKey>(read, "system", "schemaSystem");
    }
    const key = this.#context.system;
    if (key === undefined) return undefined;
    const entry = this.registry.get(key);
    const value = key.slice("element:".length);
    if (entry === undefined) read.issue("unknown_reference", "system", { value });
    else if (entry.kind !== "system" && entry.kind !== "container") {
      read.issue("wrong_kind", "system", { value, element: key });
    }
    return key;
  }

  /** What a row names; `undefined` with its issues recorded on `read`. */
  #names(read: RowReader): RowNames | undefined {
    const schemaId = this.#id(read, "id");
    const tableId = this.#id(read, "tableId");
    const columnId = this.#id(read, "columnId");
    const system = this.#system(read);
    const database = read.text("database", MAX_LENGTH.text);
    const schema = read.text("schema", MAX_LENGTH.name);
    const table = read.text("table", MAX_LENGTH.name);
    const column = read.text("column", MAX_LENGTH.name);
    if (read.value("table") === undefined) read.issue("missing_required", "table");
    if (read.value("column") === undefined) read.issue("missing_required", "column");
    if (read.issues.length > 0 || table === undefined || column === undefined) return undefined;
    const known = schemaId !== undefined && this.registry.get(`schema:${schemaId}`) !== undefined;
    if (!known) {
      if (system === undefined) read.issue("missing_required", "system");
      if (schema === undefined) read.issue("missing_required", "schema");
      if (read.issues.length > 0) return undefined;
    }
    return { schemaId, known, system, database, schema, tableId, table, columnId, column };
  }

  /** The schemas among `candidates` a row's system, database and schema name answer to. */
  #schemaMatches(names: RowNames, candidates: readonly SchemaSlot[]): SchemaSlot[] {
    const name = names.schema ?? "";
    return candidates.filter(
      (slot) =>
        slot.system === names.system &&
        foldIdentifier(slot.name, slot.dialect) === foldIdentifier(name, slot.dialect) &&
        (names.database === undefined ||
          slot.database === undefined ||
          foldIdentifier(slot.database, slot.dialect) ===
            foldIdentifier(names.database, slot.dialect)),
    );
  }

  /** A new schema of a system with its physical name and database. */
  #newSchema(
    key: SchemaKey,
    system: LandscapeKey | undefined,
    name: string,
    database: string | undefined,
  ): SchemaSlot {
    const dialect = schemaDialect(this.registry.source, { system });
    return { key, isNew: true, system, database, name, dialect };
  }

  /**
   * Gives every row its schema, table and column (`#slots`) before any row is read: the catalog's
   * by ID, then by physical name; new ones with ids by `suggestId` in the order of their physical
   * names, an ID cell's id taken first. Rows whose names do not resolve get no slots (`read` then
   * records their issues), rows whose name answers to several catalog elements an ambiguity.
   */
  #assign(): void {
    const named: { readonly row: number; readonly names: RowNames }[] = [];
    for (const row of this.sheet.rows) {
      if (this.omitted.has(row.number)) continue;
      const names = this.#names(new RowReader(this.sheet, row));
      if (names !== undefined) named.push({ row: row.number, names });
    }
    const schemaOf = this.#assignSchemas(named);
    const dialects = new Map<SchemaKey, SqlDialect | undefined>(
      [...schemaOf.values()].map((schema) => [schema.key, schema.dialect]),
    );
    const tableOf = this.#children(
      named.flatMap(({ row, names }): ChildRow[] => {
        const schema = schemaOf.get(row);
        return schema === undefined
          ? []
          : [{ row, parent: schema.key, id: names.tableId, name: names.table }];
      }),
      (parent) => this.#tables.get(parent) ?? [],
      (parent) => dialects.get(parent),
      "table",
    );
    const tableDialects = new Map<SchemaKey, SqlDialect | undefined>();
    for (const [row, table] of tableOf) {
      tableDialects.set(table.key, schemaOf.get(row)?.dialect);
    }
    const columnOf = this.#children(
      named.flatMap(({ row, names }): ChildRow[] => {
        const table = tableOf.get(row);
        return table === undefined
          ? []
          : [{ row, parent: table.key, id: names.columnId, name: names.column }];
      }),
      (parent) => this.#columns.get(parent) ?? [],
      (parent) => tableDialects.get(parent),
      "column",
    );
    for (const { row } of named) {
      const schema = schemaOf.get(row);
      const table = tableOf.get(row);
      const column = columnOf.get(row);
      if (schema !== undefined && table !== undefined && column !== undefined) {
        this.#slots.set(row, { schema, table, column });
      }
    }
  }

  /**
   * The schema of each row: the catalog's by its ID; a new one of an ID cell (system, database and
   * name from its first row); else the catalog's or that new one by system, database and schema
   * name; else a new one per system, database and name, a row without a database joining the one
   * new schema of its system and name that has one. New ids are `suggestId("<system> <name>")`
   * (as `addSchema` suggests them) in the order of the groups.
   */
  #assignSchemas(
    named: readonly { readonly row: number; readonly names: RowNames }[],
  ): Map<number, SchemaSlot> {
    const schemaOf = new Map<number, SchemaSlot>();
    const byId = new Map<SchemaKey, SchemaSlot>();
    for (const { row, names } of named) {
      if (names.schemaId === undefined) continue;
      const key: SchemaKey = `schema:${names.schemaId}`;
      let slot = names.known ? this.#schemas.find((schema) => schema.key === key) : byId.get(key);
      if (slot === undefined) {
        slot = this.#newSchema(key, names.system, names.schema ?? "", names.database);
        byId.set(key, slot);
      }
      schemaOf.set(row, slot);
    }
    const groups = new Map<string, NewGroup>();
    const join = (group: string, row: number, names: RowNames) => {
      const entry = groups.get(group) ?? { names, rows: [], spellings: [], databases: [] };
      entry.rows.push(row);
      entry.spellings.push(names.schema ?? "");
      if (names.database !== undefined) entry.databases.push(names.database);
      groups.set(group, entry);
    };
    const groupKey = (names: RowNames, database: string) => {
      const dialect = schemaDialect(this.registry.source, { system: names.system });
      return [names.system, database, foldIdentifier(names.schema ?? "", dialect)].join("\u0000");
    };
    const withoutDatabase: { readonly row: number; readonly names: RowNames }[] = [];
    for (const { row, names } of named) {
      if (names.schemaId !== undefined) continue;
      const catalog = this.#schemaMatches(names, this.#schemas);
      const matches = catalog.length > 0 ? catalog : this.#schemaMatches(names, [...byId.values()]);
      const [match] = matches;
      if (matches.length > 1) {
        this.#ambiguous.set(row, {
          column: "schema",
          value: clip(names.schema ?? ""),
          elements: matches.map((slot) => slot.key),
        });
      } else if (match !== undefined) {
        schemaOf.set(row, match);
      } else if (names.database === undefined) {
        withoutDatabase.push({ row, names });
      } else {
        const dialect = schemaDialect(this.registry.source, { system: names.system });
        join(groupKey(names, foldIdentifier(names.database, dialect)), row, names);
      }
    }
    for (const { row, names } of withoutDatabase) {
      const prefix = groupKey(names, "").split("\u0000");
      const same = [...groups.keys()].filter((group) => {
        const parts = group.split("\u0000");
        return parts[0] === prefix[0] && parts[2] === prefix[2] && parts[1] !== "";
      });
      join(same.length === 1 ? (same[0] as string) : groupKey(names, ""), row, names);
    }
    const assigned = new Set<string>();
    const taken = (id: string) =>
      this.registry.get(`schema:${id}`) !== undefined ||
      byId.has(`schema:${id}`) ||
      assigned.has(id);
    for (const group of [...groups.keys()].sort(compareStrings)) {
      const { names, rows, spellings, databases } = groups.get(group) as NewGroup;
      const name = firstOf(spellings) ?? "";
      const top = parseElementKey(names.system as LandscapeKey)?.segments[0] ?? "";
      const id = suggestId(`${top} ${name}`, taken, "schema");
      assigned.add(id);
      const slot = this.#newSchema(`schema:${id}`, names.system, name, firstOf(databases));
      for (const row of rows) schemaOf.set(row, slot);
    }
    return schemaOf;
  }

  /**
   * The tables of schemas, or the columns of tables, the rows name (`parent` and the ID or
   * physical name within it): the catalog's by ID, then by name in the parent's dialect; new ones
   * of an ID cell; then new ones by name, with ids by `suggestId` among the parent's in the order
   * of their physical names. A name that answers to several catalog children is an ambiguity.
   */
  #children(
    rows: readonly ChildRow[],
    catalog: (parent: SchemaKey) => readonly PhysicalSlot[],
    dialectOf: (parent: SchemaKey) => SqlDialect | undefined,
    prefix: "table" | "column",
  ): Map<number, PhysicalSlot> {
    const result = new Map<number, PhysicalSlot>();
    const explicit = new Map<SchemaKey, PhysicalSlot>();
    for (const { row, parent, id, name } of rows) {
      if (id === undefined) continue;
      const key: SchemaKey = `${parent}.${id}`;
      const slot = catalog(parent).find((child) => child.key === key) ??
        explicit.get(key) ?? { key, isNew: true, name };
      if (slot.isNew) explicit.set(key, slot);
      result.set(row, slot);
    }
    const groups = new Map<string, { parent: SchemaKey; rows: number[]; spellings: string[] }>();
    for (const { row, parent, id, name } of rows) {
      if (id !== undefined) continue;
      const dialect = dialectOf(parent);
      const folded = foldIdentifier(name, dialect);
      const same = (child: PhysicalSlot) =>
        child.key.slice(0, child.key.lastIndexOf(".")) === parent &&
        foldIdentifier(child.name, dialect) === folded;
      const inCatalog = catalog(parent).filter(same);
      const matches = inCatalog.length > 0 ? inCatalog : [...explicit.values()].filter(same);
      const [match] = matches;
      if (matches.length > 1) {
        this.#ambiguous.set(row, {
          column: prefix,
          value: clip(name),
          elements: matches.map((child) => child.key),
        });
      } else if (match !== undefined) {
        result.set(row, match);
      } else {
        const group = `${parent}\u0000${folded}`;
        const entry = groups.get(group) ?? { parent, rows: [], spellings: [] };
        entry.rows.push(row);
        entry.spellings.push(name);
        groups.set(group, entry);
      }
    }
    const assigned = new Set<SchemaKey>();
    for (const group of [...groups.keys()].sort(compareStrings)) {
      const {
        parent,
        rows: members,
        spellings,
      } = groups.get(group) as {
        parent: SchemaKey;
        rows: number[];
        spellings: string[];
      };
      const taken = (id: string) => {
        const key: SchemaKey = `${parent}.${id}`;
        return (
          catalog(parent).some((child) => child.key === key) ||
          explicit.has(key) ||
          assigned.has(key)
        );
      };
      const name = firstOf(spellings) ?? "";
      const key: SchemaKey = `${parent}.${suggestId(name, taken, prefix)}`;
      assigned.add(key);
      const slot: PhysicalSlot = { key, isNew: true, name };
      for (const row of members) result.set(row, slot);
    }
    return result;
  }

  /**
   * The "Bildet ab" cell as a field path (ADR-0040 §4): `<object>.<field>`, then `-> <field>` per
   * hop through the previous field's reference (a field of the referenced object or of its
   * `partOf` headers); `<line>.<header> -> <field>` starts at the line's header (the header hop
   * is left out, as in every `DataPath`). `unknown_reference` when a segment names no field.
   */
  #maps(read: RowReader): DataPath | undefined {
    const text = read.text("maps", MAX_LENGTH.text);
    if (text === undefined) return undefined;
    const path = this.#path(text);
    if (path === undefined) read.issue("unknown_reference", "maps", { value: clip(text) });
    return path;
  }

  #path(text: string): DataPath | undefined {
    const model = this.registry.source;
    const [first, ...hops] = text.split("->").map((part) => part.trim());
    const start = /^([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)$/u.exec(first ?? "");
    if (start === null) return undefined;
    const [, objectId, fieldId] = start;
    const object: DataKey = `data:${objectId}`;
    const header: DataKey = `data:${fieldId}`;
    const path: FieldKey[] = [];
    let target: DataKey | undefined;
    const startField: FieldKey = `field:${objectId}.${fieldId}`;
    if (this.registry.get(startField)?.kind === "field") {
      path.push(startField);
    } else if (
      hops.length > 0 &&
      header !== object &&
      ancestorsOf(model, object).includes(header)
    ) {
      target = header;
    } else {
      return undefined;
    }
    for (const hop of hops) {
      if (!ID_SEGMENT.test(hop)) return undefined;
      const last = path.at(-1);
      const referenced =
        last === undefined
          ? undefined
          : this.registry.model(last)?.kind === "field"
            ? (this.registry.model(last) as DataField).references
            : undefined;
      const from = target ?? referenced;
      if (from === undefined) return undefined;
      const field = ancestorsOf(model, from)
        .map((record): FieldKey => `field:${record.slice("data:".length)}.${hop}`)
        .find((key) => this.registry.get(key)?.kind === "field");
      if (field === undefined) return undefined;
      path.push(field);
      target = undefined;
    }
    return path.length === 0 ? undefined : path;
  }

  read(read: RowReader): RowOutcome | undefined {
    const names = this.#names(read);
    const datatype = read.text("datatype", MAX_LENGTH.text);
    const key = this.flag(read, "key");
    const description = read.text("description", MAX_LENGTH.description, true);
    if (names === undefined || read.issues.length > 0) return undefined;
    const maps = this.#maps(read);
    if (read.issues.length > 0) return undefined;
    const ambiguity = this.#ambiguous.get(read.row.number);
    if (ambiguity !== undefined) {
      const { column, value, elements } = ambiguity;
      read.issue("ambiguous_name", column, { value, elements: [...elements] });
      return undefined;
    }
    const slots = this.#slots.get(read.row.number);
    if (slots === undefined) return undefined;
    const { schema, table, column } = slots;
    const refused = this.#refused.get(schema.key) ?? this.#refused.get(table.key);
    if (refused !== undefined && !this.#context.failed.has(rowId(read.sheet, read.row.number))) {
      read.issue("planner_failed", read.identity, {
        op: refused.op,
        reason: refused.failure.reason,
        ...refused.failure.params,
      });
      return undefined;
    }
    const other = this.registry.claimedBy(column.key);
    if (other !== undefined) {
      read.issue("duplicate_row", read.identity, { other, element: column.key });
      return undefined;
    }
    const filled = this.#schema(read, names, schema);
    if (read.issues.length > 0) return undefined;
    const fold = (name: string) => foldIdentifier(name, schema.dialect);
    if (!table.isNew && names.tableId !== undefined && fold(names.table) !== fold(table.name)) {
      read.info("physical_name_kept", "table", { element: table.key, current: table.name });
    }
    if (table.isNew) read.change("table", "table", table.key);
    if (column.isNew) {
      const id = lastSegment(column.key);
      read.operations.push({
        op: "addColumn",
        table: table.key,
        name: column.name,
        id,
        ...(key === true ? { key } : {}),
        ...(datatype === undefined ? {} : { datatype }),
        ...(maps === undefined ? {} : { maps }),
        ...(description === undefined ? {} : { description }),
      });
      read.change("id", "columnId", id);
      read.change("name", "column", column.name);
      if (datatype !== undefined) read.change("datatype", "datatype", datatype);
      if (key === true) read.change("key", "key", "true");
      if (maps !== undefined) read.change("maps", "maps", fieldPathText(maps));
      if (description !== undefined) read.change("description", "description", description);
    } else {
      const existing = this.registry.model(column.key) as PhysicalColumn;
      if (names.columnId !== undefined && fold(names.column) !== fold(existing.name)) {
        read.info("physical_name_kept", "column", { element: column.key, current: existing.name });
      }
      this.#update(read, existing, { datatype, key, maps, description });
      if (read.issues.length > 0) return undefined;
    }
    return {
      element: column.key,
      isNew: column.isNew,
      commit: () => {
        if (schema.isNew) this.#added.add(schema.key);
        if (filled !== undefined) this.#databases.set(schema.key, filled);
        if (table.isNew) this.#newTables.set(table.key, { schema: schema.key, name: table.name });
        this.registry.claim(column.key, read.row.number);
      },
    };
  }

  /**
   * The row's schema: a new one is `addSchema` on its first planned row; a System or Datenbank
   * cell that contradicts the schema is `schema_changed`; a database the schema does not name yet
   * is `setSchemaField` (returned, so the row's commit records it). An ID-matched catalog schema
   * with another physical name keeps it (`physical_name_kept`).
   */
  #schema(read: RowReader, names: RowNames, schema: SchemaSlot): string | undefined {
    const fold = (name: string) => foldIdentifier(name, schema.dialect);
    if (
      names.system !== undefined &&
      schema.system !== undefined &&
      names.system !== schema.system
    ) {
      read.issue("schema_changed", "system", {
        element: schema.key,
        current: schema.system,
        value: names.system,
      });
      return undefined;
    }
    if (!schema.isNew && names.schema !== undefined && fold(names.schema) !== fold(schema.name)) {
      read.info("physical_name_kept", "schema", { element: schema.key, current: schema.name });
    }
    const database = schema.database ?? this.#databases.get(schema.key);
    if (
      names.database !== undefined &&
      database !== undefined &&
      fold(names.database) !== fold(database)
    ) {
      read.issue("schema_changed", "database", {
        element: schema.key,
        current: database,
        value: names.database,
      });
      return undefined;
    }
    if (schema.isNew && !this.#added.has(schema.key)) {
      read.operations.push({
        op: "addSchema",
        name: schema.name,
        system: schema.system as LandscapeKey,
        id: schema.key.slice("schema:".length),
        ...(schema.database === undefined ? {} : { database: schema.database }),
      });
      read.change("schema", "schema", schema.key);
    }
    if (names.database === undefined || database !== undefined) return undefined;
    read.operations.push({ op: "setSchemaField", schema: schema.key, database: names.database });
    read.change("database", "database", names.database);
    return names.database;
  }

  /**
   * A catalog column (ADR-0032 update 2026-11-29): a datatype and a description that differ are
   * set; a key flag and a mapping the column does not have yet are added; "no" for a key column
   * and a mapping of another identity (`canonicalMapping`) are `column_changed`.
   */
  #update(
    read: RowReader,
    column: PhysicalColumn,
    cells: {
      readonly datatype: string | undefined;
      readonly key: boolean | undefined;
      readonly maps: DataPath | undefined;
      readonly description: string | undefined;
    },
  ): void {
    const model = this.registry.source;
    const changed = (name: string, current: string, value: string) =>
      read.issue("column_changed", name, { element: column.key, current, value });
    if (cells.key === false && column.keyColumn) changed("key", "key", read.value("key") ?? "");
    if (
      cells.maps !== undefined &&
      column.maps !== undefined &&
      !sameValue(canonicalMapping(model, column.maps), canonicalMapping(model, cells.maps))
    ) {
      changed("maps", fieldPathText(column.maps), fieldPathText(cells.maps));
    }
    if (read.issues.length > 0) return;
    const target = column.key;
    if (cells.datatype !== undefined && !sameDatatype(cells.datatype, column.datatype)) {
      read.operations.push({ op: "setColumnField", column: target, datatype: cells.datatype });
      read.change("datatype", "datatype", cells.datatype, column.datatype);
    }
    if (cells.key === true && !column.keyColumn) {
      read.operations.push({ op: "setColumnField", column: target, key: true });
      read.change("key", "key", "true");
    }
    if (cells.maps !== undefined && column.maps === undefined) {
      read.operations.push({ op: "setColumnField", column: target, maps: cells.maps });
      read.change("maps", "maps", fieldPathText(cells.maps));
    }
    if (cells.description !== undefined && cells.description !== column.description) {
      read.operations.push({
        op: "setDescription",
        element: target,
        description: cells.description,
      });
      read.change("description", "description", cells.description, column.description);
    }
  }

  /**
   * One `addTable` per new table, carrying the `addColumn`s of its planned rows in row order (up
   * to `EDIT_LIMITS.list`; the rest stay `addColumn`s), in the place and on the row of its first
   * column. Every other operation stays as it is.
   */
  finish(operations: readonly SheetOperation[]): readonly SheetOperation[] {
    const result: (SheetOperation | { readonly table: SchemaKey; readonly row: string })[] = [];
    const columns = new Map<SchemaKey, NewColumn[]>();
    for (const entry of operations) {
      const { operation } = entry;
      if (operation.op !== "addColumn" || !this.#newTables.has(operation.table)) {
        result.push(entry);
        continue;
      }
      const { op: _op, table, ...column } = operation;
      const carried = columns.get(table);
      if (carried === undefined) {
        columns.set(table, [column]);
        result.push({ table, row: entry.row });
      } else if (carried.length < EDIT_LIMITS.list) {
        carried.push(column);
      } else {
        result.push(entry);
      }
    }
    return result.map((entry): SheetOperation => {
      if ("operation" in entry) return entry;
      const table = this.#newTables.get(entry.table) as { schema: SchemaKey; name: string };
      return {
        operation: {
          op: "addTable",
          schema: table.schema,
          name: table.name,
          id: lastSegment(entry.table),
          columns: columns.get(entry.table) ?? [],
        },
        row: entry.row,
      };
    });
  }
}
