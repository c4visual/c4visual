/**
 * Element keys: `<namespace>:<path>`, the stable identity of every model element
 * ([spec §4](../../../docs/reference/language-specification.md#4-names-namespaces-and-references)). URLs, diffs,
 * comments, MCP and permissions depend on this format; changing it needs an ADR.
 */

/** The namespaces of spec §4. Identifiers are unique per namespace across the workspace. */
export const NAMESPACES = [
  "org",
  "element",
  "data",
  "interface",
  "capability",
  "process",
  "role",
  "measure",
  "report",
  "field",
  "schema",
  "valueStream",
  "stage",
  "document",
] as const;

export type Namespace = (typeof NAMESPACES)[number];

/**
 * `<namespace>:<path>`, e.g. `element:erp.pps`, `data:material.dispo`,
 * `role:vertrieb.innendienst`. A plain string at runtime. The path is a dot path of DSL
 * identifiers: parts (`erp.pps`) and department-scoped elements (`einkauf.lieferantenbewertung`)
 * have more than one segment.
 */
export type ElementKey<N extends Namespace = Namespace> = `${N}:${string}`;

/** Company, legal entities, sites and departments. */
export type OrgKey = ElementKey<"org">;
/** Systems, actors, zones, assets and the parts of systems (namespace `element`). */
export type LandscapeKey = ElementKey<"element">;
/** Master data, attribute groups and transaction data. */
export type DataKey = ElementKey<"data">;
export type InterfaceKey = ElementKey<"interface">;
export type CapabilityKey = ElementKey<"capability">;
export type ProcessKey = ElementKey<"process">;
export type RoleKey = ElementKey<"role">;
/** Measures (KPIs, spec 1.1), declared in department blocks; ids are global. */
export type MeasureKey = ElementKey<"measure">;
/** Reports (spec 1.1), declared in department blocks; ids are global. */
export type ReportKey = ElementKey<"report">;
/**
 * Fields of master data and transaction data (spec 1.1), keyed per object:
 * `field:<object>.<field>` (`field:kunde.nummer`), never by group (ADR-0040).
 */
export type FieldKey = ElementKey<"field">;
/**
 * Physical schemas, their tables and columns (spec 1.2, ADR-0042), keyed by id path:
 * `schema:<schema>`, `schema:<schema>.<table>`, `schema:<schema>.<table>.<column>`
 * (`schema:erp_dbo.rechnungskopf.nummer`), stable under physical renames.
 */
export type SchemaKey = ElementKey<"schema">;
/** Value streams (spec 1.3, ADR-0043), declared in catalog files: `valueStream:<id>`. */
export type ValueStreamKey = ElementKey<"valueStream">;
/** Stages of a value stream (spec 1.3), keyed by their stream: `stage:<stream>.<stage>`. */
export type StageKey = ElementKey<"stage">;
/**
 * Documents (spec 1.6, ADR-0049): `document:<department>.<id>` in a department block,
 * `document:<id>` in the catalog.
 */
export type DocumentKey = ElementKey<"document">;

/** A key split into its parts. */
export interface ParsedElementKey<N extends Namespace = Namespace> {
  readonly namespace: N;
  /** Dot path, e.g. `erp.pps`. */
  readonly path: string;
  /** Path segments, e.g. `["erp", "pps"]`. The last one is the declared identifier. */
  readonly segments: readonly string[];
}

/** DSL identifier (spec §2) segments joined by dots. ASCII only, case-sensitive. */
const PATH_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;

export function isNamespace(value: string): value is Namespace {
  return (NAMESPACES as readonly string[]).includes(value);
}

/**
 * Builds a key. Each path argument is an identifier or a dot path; they are joined with `.`:
 * `elementKey("element", "erp", "pps")` and `elementKey("element", "erp.pps")` both give
 * `element:erp.pps`.
 *
 * @throws RangeError if the namespace is unknown or the path is not a valid dot path.
 */
export function elementKey<N extends Namespace>(
  namespace: N,
  ...path: readonly [string, ...string[]]
): ElementKey<N> {
  if (!isNamespace(namespace)) {
    throw new RangeError(`Unknown namespace "${namespace}"`);
  }
  const joined = path.join(".");
  if (!PATH_PATTERN.test(joined)) {
    throw new RangeError(`Invalid element key path "${joined}" in namespace "${namespace}"`);
  }
  return `${namespace}:${joined}`;
}

/**
 * Splits a key into namespace and path. Returns `undefined` for anything that is not a valid key
 * (unknown namespace, empty or malformed path), so it is safe for untrusted input such as URLs.
 */
export function parseElementKey<N extends Namespace>(
  value: ElementKey<N>,
): ParsedElementKey<N> | undefined;
export function parseElementKey(value: string): ParsedElementKey | undefined;
export function parseElementKey(value: string): ParsedElementKey | undefined {
  const colon = value.indexOf(":");
  if (colon < 0) return undefined;
  const namespace = value.slice(0, colon);
  const path = value.slice(colon + 1);
  if (!isNamespace(namespace) || !PATH_PATTERN.test(path)) return undefined;
  return { namespace, path, segments: path.split(".") };
}

/** Type guard: `value` is a valid key, optionally of the given namespace. */
export function isElementKey(value: unknown): value is ElementKey;
export function isElementKey<N extends Namespace>(
  value: unknown,
  namespace: N,
): value is ElementKey<N>;
export function isElementKey(value: unknown, namespace?: Namespace): boolean {
  if (typeof value !== "string") return false;
  const parsed = parseElementKey(value);
  return parsed !== undefined && (namespace === undefined || parsed.namespace === namespace);
}

/**
 * Total, locale-independent order for keys, for `Array.prototype.sort`: plain UTF-16 code-unit
 * comparison. Because `.` sorts before every identifier character, this equals ordering by
 * namespace (alphabetically), then path segment by segment, so a system comes directly before its
 * parts (`element:erp` < `element:erp.pps` < `element:erp_mes`). Never use `localeCompare` for
 * keys: its result depends on the runtime's ICU data.
 */
export function compareElementKeys(a: ElementKey, b: ElementKey): number {
  return compareStrings(a, b);
}

/** Code-unit string comparison (deterministic across runtimes and locales). */
export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
