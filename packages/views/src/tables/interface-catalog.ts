import {
  type CompanyModel,
  compareElementKeys,
  type DataKey,
  type Diagnostic,
  type DiagnosticCode,
  type ElementKey,
  elementsOfKind,
  type Interface,
  type InterfaceKey,
  type LandscapeKey,
  type OrgKey,
  parseElementKey,
  type Severity,
  type SourceLocation,
  systemOf,
  type Trigger,
} from "@c4visual/model";
import { compareStrings, sortedUnique } from "../compare";
import { compact, maxSeverity } from "../graph-builder";
import { elementRefs } from "../nodes";
import type { ViewElementRefs } from "../types";
import { searchWords } from "./search";

/**
 * The interface catalogue (docs/product/views.md, "Schnittstellen"): every interface of the model
 * as one row, "which interfaces do we have, between what, carrying what, by which means". A table,
 * not a graph: no layout, no audience (the page decides which columns a mode shows).
 */
export interface InterfaceCatalog {
  /** By name, then key (`compareNames` of `deriveInterfaceCatalog`). */
  readonly rows: readonly InterfaceCatalogRow[];
  /**
   * Every key the rows reference that resolves: endpoints with their systems, the carried data
   * with the master-data object of each attribute group, owners, departments and middleware.
   */
  readonly refs: ViewElementRefs;
  /**
   * The master-data object of every carried attribute group (group → object), in key order: the
   * Daten column shows a group with its object ("Kundenstamm · Kontaktdaten"), so the text filter
   * finds it by the object's name too.
   */
  readonly objects: Readonly<Record<string, DataKey>>;
}

/** Findings about one interface (diagnostics whose target it is), per severity. */
export interface InterfaceFindingCounts {
  readonly error: number;
  readonly warning: number;
  readonly info: number;
}

export interface InterfaceCatalogRow {
  readonly interface: InterfaceKey;
  readonly name: string;
  /** The endpoints as declared: a system, module, container, component, asset or actor. */
  readonly from: LandscapeKey;
  readonly to: LandscapeKey;
  /** The endpoints collapsed to their systems (`systemOf`): what the from/to filters compare. */
  readonly fromSystem: LandscapeKey;
  readonly toSystem: LandscapeKey;
  /** Declared with `<->`: data flows both ways. */
  readonly bidirectional: boolean;
  /** Master data, attribute groups and transaction data, in declared order. */
  readonly carries: readonly DataKey[];
  /** The declared `protocol` (an open set; label `enums:protocol.<value>`). */
  readonly protocol?: string;
  /** `protocol manual`: a person moves the data (C4V-IF-002). */
  readonly manual: boolean;
  /** The declared `format` (an open set; label `enums:format.<value>`). */
  readonly format?: string;
  readonly trigger?: Trigger;
  readonly middleware?: LandscapeKey;
  /** The accountable department: the declared `owner`, for a local interface its department. */
  readonly owner?: OrgKey;
  /** Declared `local` in a department's folder (shadow IT, C4V-LOC-001). */
  readonly local: boolean;
  /** The department whose folder declares it; absent for catalog interfaces. */
  readonly department?: OrgKey;
  readonly findings: InterfaceFindingCounts;
  /** Highest severity of the findings; absent without one. */
  readonly severity?: Severity;
  /** Their codes, sorted; absent without one. */
  readonly codes?: readonly DiagnosticCode[];
  /** The declaration block, for the Expert source link. */
  readonly declaredAt: SourceLocation;
}

/** What `filterInterfaceCatalog` narrows by; every part is optional and they combine with "and". */
export interface InterfaceCatalogFilter {
  /**
   * Free text: every word (case-insensitive) must occur in the interface's name or DSL path, in
   * an endpoint's name ("ERP · Vertrieb") or path, or in a carried data's name or path; for a
   * carried attribute group also in its master-data object's name or path ("Kundenstamm ·
   * Kontaktdaten"), as the Daten column shows it.
   */
  readonly text?: string;
  /** A system the data comes from: `fromSystem`, for a `<->` interface either end. */
  readonly from?: LandscapeKey;
  /** A system the data goes to: `toSystem`, for a `<->` interface either end. */
  readonly to?: LandscapeKey;
  /** The row's department: its `owner`, else the declaring `department`. */
  readonly department?: OrgKey;
  /** Only `protocol manual`. */
  readonly manual?: boolean;
  /** Only interfaces with at least one finding. */
  readonly findings?: boolean;
  /** Only `local` interfaces. */
  readonly local?: boolean;
}

/**
 * The catalogue of every interface of `model`, with the findings of `diagnostics` whose target
 * the interface is. Rows are sorted by name with `compareNames` (default: code units, so the
 * result is the same in every runtime; a page passes its locale's collator), then by key.
 */
export function deriveInterfaceCatalog(
  model: CompanyModel,
  diagnostics: readonly Diagnostic[] = [],
  compareNames: (a: string, b: string) => number = compareStrings,
): InterfaceCatalog {
  const findings = new Map<ElementKey, Diagnostic[]>();
  for (const diagnostic of diagnostics) {
    if (diagnostic.target === undefined) continue;
    const list = findings.get(diagnostic.target);
    if (list === undefined) findings.set(diagnostic.target, [diagnostic]);
    else list.push(diagnostic);
  }
  const rows = elementsOfKind(model, "interface")
    .map((iface) => catalogRow(model, iface, findings.get(iface.key) ?? []))
    .sort((a, b) => compareNames(a.name, b.name) || compareElementKeys(a.interface, b.interface));
  const referenced: ElementKey[] = rows.flatMap((row) => [
    row.from,
    row.to,
    row.fromSystem,
    row.toSystem,
    ...row.carries,
    ...row.carries.flatMap((data) => objectOf(model, data)),
    ...(row.middleware === undefined ? [] : [row.middleware]),
    ...(row.owner === undefined ? [] : [row.owner]),
    ...(row.department === undefined ? [] : [row.department]),
  ]);
  const objects: Record<string, DataKey> = {};
  const carried = [...new Set(rows.flatMap((row) => row.carries))].sort(compareElementKeys);
  for (const data of carried) {
    const [object] = objectOf(model, data);
    if (object !== undefined) objects[data] = object;
  }
  return { rows, refs: elementRefs(model, referenced), objects };
}

function catalogRow(
  model: CompanyModel,
  iface: Interface,
  findings: readonly Diagnostic[],
): InterfaceCatalogRow {
  const count = (severity: Severity) => findings.filter((d) => d.severity === severity).length;
  return compact({
    interface: iface.key,
    name: iface.name,
    from: iface.source,
    to: iface.target,
    fromSystem: systemOf(model, iface.source),
    toSystem: systemOf(model, iface.target),
    bidirectional: iface.bidirectional,
    carries: iface.carries,
    protocol: iface.protocol,
    manual: iface.protocol === "manual",
    format: iface.format,
    trigger: iface.trigger,
    middleware: iface.middleware,
    owner: iface.owner ?? (iface.provenance.local ? iface.provenance.department : undefined),
    local: iface.provenance.local,
    department: iface.provenance.department,
    findings: { error: count("error"), warning: count("warning"), info: count("info") },
    severity: findings.length === 0 ? undefined : maxSeverity(findings.map((d) => d.severity)),
    codes: findings.length === 0 ? undefined : sortedUnique(findings.map((d) => d.code)),
    declaredAt: { file: iface.provenance.file, range: iface.provenance.range },
  });
}

/** The master-data object of an attribute group (for "Materialstamm · Konstruktion"). */
function objectOf(model: CompanyModel, data: DataKey): DataKey[] {
  const element = model.elements[data];
  return element?.kind === "attributeGroup" ? [element.parent] : [];
}

/** The department a row is filed under: its owner, else the department that declares it. */
export function interfaceDepartment(row: InterfaceCatalogRow): OrgKey | undefined {
  return row.owner ?? row.department;
}

/**
 * The rows of `catalog` that pass `filter`, in the catalogue's order. An empty filter keeps every
 * row.
 */
export function filterInterfaceCatalog(
  catalog: InterfaceCatalog,
  filter: InterfaceCatalogFilter,
): InterfaceCatalogRow[] {
  const words = searchWords(filter.text);
  return catalog.rows.filter((row) => {
    if (filter.manual === true && !row.manual) return false;
    if (filter.local === true && !row.local) return false;
    if (filter.findings === true && row.severity === undefined) return false;
    if (filter.department !== undefined && interfaceDepartment(row) !== filter.department) {
      return false;
    }
    if (filter.from !== undefined && !endsAt(row, "from", filter.from)) return false;
    if (filter.to !== undefined && !endsAt(row, "to", filter.to)) return false;
    if (words.length === 0) return true;
    const text = searchText(catalog, row);
    return words.every((word) => text.includes(word));
  });
}

/** Whether the data leaves (`from`) or reaches (`to`) `system`; a `<->` interface does both. */
function endsAt(row: InterfaceCatalogRow, end: "from" | "to", system: LandscapeKey): boolean {
  const own = end === "from" ? row.fromSystem : row.toSystem;
  const other = end === "from" ? row.toSystem : row.fromSystem;
  return own === system || (row.bidirectional && other === system);
}

/**
 * Name and DSL path of the interface, its endpoints and its data, lower-cased: what the table
 * shows, so an endpoint with its system and an attribute group with its master-data object.
 */
function searchText(catalog: InterfaceCatalog, row: InterfaceCatalogRow): string {
  const { refs, objects } = catalog;
  const named = (key: ElementKey): string[] => {
    const ref = refs[key];
    const system = ref?.system === undefined ? undefined : refs[ref.system];
    return [
      ...(system === undefined ? [] : [system.name]),
      ...(ref === undefined ? [] : [ref.name]),
      parseElementKey(key)?.path ?? key,
    ];
  };
  const data = row.carries.flatMap((key) => {
    const object = objects[key];
    return object === undefined ? [key] : [object, key];
  });
  return [row.name, ...[row.interface, row.from, row.to, ...data].flatMap(named)]
    .join("\n")
    .toLowerCase();
}
