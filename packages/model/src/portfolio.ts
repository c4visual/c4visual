/**
 * The well-known property keys ([spec §5](../../../docs/reference/language-specification.md#5-common-attributes),
 * ADR-0009 update of 2026-11-14): lifecycle, owners, criticality, hosting, cost and key
 * dates of a system. They stay `properties` (no grammar change), typed by convention: this one
 * table says which key holds what on which element kinds. The validation (`dsl`, C4V-VAL-005 and
 * C4V-VAL-006), the i18n labels (`enums:wellKnownProperty`, `enums:<key>`), the spreadsheet
 * import, the element panel, the Architektur overview and the landscape filters all read it.
 *
 * Everything here is pure: the date-relative findings take the reference date as an argument
 * (`portfolioDateFindings(model, today)`), nothing reads a clock.
 */
import { compareDiagnostics, type Diagnostic } from "./diagnostic";
import type { LandscapeKey } from "./keys";
import {
  type CompanyModel,
  type ElementKind,
  elementsOfKind,
  type ModelElement,
  propertyScaleOf,
} from "./model";
import { selectionOf } from "./source";
import type { Process } from "./types/process";
import { systemUsers } from "./usage";

/** What a well-known property holds. */
export type WellKnownPropertyType =
  /** One of `values` (or an alias of one). */
  | "value"
  /** An ISO date, `YYYY-MM-DD`. */
  | "date"
  /** A whole number without sign: `12`. */
  | "integer"
  /** A number without sign, the decimal point a `.`: `48000`, `1250.50`. */
  | "number"
  /** Free text: a role or department name, never checked against people. */
  | "text";

export interface WellKnownProperty {
  /** The property key, ASCII `lower_snake_case`. */
  readonly key: string;
  readonly type: WellKnownPropertyType;
  /** The element kinds on which the key is well-known; on every other kind it is a free property. */
  readonly kinds: readonly ElementKind[];
  /** `value` keys: the built-in values, in order (lifecycle: from first to last phase). */
  readonly values?: readonly string[];
  /** `value` keys: other spellings that mean a built-in value (`hoch` → `high`). */
  readonly aliases?: Readonly<Record<string, string>>;
}

const EVERY_KIND = ["system", "module", "interface", "capability", "asset"] as const;
const OPERATED = ["system", "module", "interface", "asset"] as const;
const CONTRACTED = ["system", "asset"] as const;
const APPLICATIONS = ["system", "module"] as const;
/**
 * `lifecycle` and `lifecycle_until` are well-known on processes too (ADR-0009 update 2026-12-06,
 * spec 1.3): `end_of_life` there is an archived process (`isArchivedProcess`).
 */
const LIFECYCLED = [...EVERY_KIND, "process"] as const;

/** Who answers for a process is said on the process too (ADR-0009 update 2026-12-28). */
const OWNED = [...EVERY_KIND, "process"] as const;

/**
 * The well-known keys, in the order every reader shows them. `criticality` accepts the German
 * words as aliases, so workspaces written before the set stay valid.
 */
export const WELL_KNOWN_PROPERTIES = [
  {
    key: "lifecycle",
    type: "value",
    kinds: LIFECYCLED,
    values: ["planned", "active", "phase_out", "end_of_life"],
  },
  { key: "lifecycle_until", type: "date", kinds: LIFECYCLED },
  {
    key: "criticality",
    type: "value",
    kinds: EVERY_KIND,
    values: ["low", "medium", "high", "critical"],
    aliases: { niedrig: "low", mittel: "medium", hoch: "high", kritisch: "critical" },
  },
  {
    key: "hosting",
    type: "value",
    kinds: ["system"],
    values: ["on_premises", "private_cloud", "saas", "hybrid", "external_provider"],
  },
  { key: "business_owner", type: "text", kinds: OWNED },
  { key: "it_owner", type: "text", kinds: OPERATED },
  { key: "vendor_support_until", type: "date", kinds: CONTRACTED },
  { key: "contract_end", type: "date", kinds: CONTRACTED },
  { key: "notice_period_months", type: "integer", kinds: CONTRACTED },
  { key: "cost_per_year", type: "number", kinds: CONTRACTED },
  { key: "users", type: "integer", kinds: APPLICATIONS },
  {
    key: "disposition",
    type: "value",
    kinds: APPLICATIONS,
    values: ["keep", "invest", "migrate", "retire"],
  },
  // The code the source systems store the org element under (a plant number, a company code):
  // an org dimension table's key column holds it (ADR-0009 update 2026-11-29, ADR-0042 §5).
  { key: "code", type: "text", kinds: ["site", "legalEntity"] },
  // How far a process's modelling has got (ADR-0009 update 2026-12-12, #402, spec 1.3): never
  // whether the process runs (that is `lifecycle`). Without it a process is „ohne Status“.
  {
    key: "review_status",
    type: "value",
    kinds: ["process"],
    values: ["draft", "in_review", "approved", "rework"],
  },
] as const satisfies readonly WellKnownProperty[];

export type WellKnownPropertyKey = (typeof WELL_KNOWN_PROPERTIES)[number]["key"];

/** The keys in table order. */
export const WELL_KNOWN_PROPERTY_KEYS: readonly WellKnownPropertyKey[] = WELL_KNOWN_PROPERTIES.map(
  (property) => property.key,
);

const BY_KEY: ReadonlyMap<string, WellKnownProperty & { readonly key: WellKnownPropertyKey }> =
  new Map(WELL_KNOWN_PROPERTIES.map((property) => [property.key, property]));

/**
 * The table row of `key`, if the key is well-known on elements of `kind` (on any kind when
 * `kind` is left out). Keys are compared exactly: `Lifecycle` is a free property.
 */
export function wellKnownProperty(
  key: string,
  kind?: ElementKind,
): (WellKnownProperty & { readonly key: WellKnownPropertyKey }) | undefined {
  const property = BY_KEY.get(key);
  if (property === undefined) return undefined;
  return kind === undefined || property.kinds.includes(kind) ? property : undefined;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;
const INTEGER = /^\d+$/u;
const NUMBER = /^\d+(?:\.\d+)?$/u;

function daysInMonth(year: number, month: number): number {
  if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

/** `true` for a calendar date written `YYYY-MM-DD` (`2027-02-30` is none). */
export function isIsoDate(text: string): boolean {
  const match = ISO_DATE.exec(text);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

/**
 * The ISO date `months` calendar months before `date` (a valid ISO date): the same day of the
 * month, or that month's last day when it is shorter (`2027-03-31` minus 1 → `2027-02-28`).
 */
export function monthsBefore(date: string, months: number): string {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const index = year * 12 + (month - 1) - months;
  const targetYear = Math.floor(index / 12);
  const targetMonth = index - targetYear * 12 + 1;
  const targetDay = Math.min(day, daysInMonth(targetYear, targetMonth));
  const pad = (value: number, length: number) => String(value).padStart(length, "0");
  return `${pad(Math.max(targetYear, 0), 4)}-${pad(targetMonth, 2)}-${pad(targetDay, 2)}`;
}

/**
 * The value a well-known property's text means, without looking at declared scales: for a
 * `value` key the built-in value (an alias resolved), for a date, an integer or a number the text
 * itself when it is well-formed, for text the text. `undefined` when it is malformed or outside
 * the built-in values.
 */
export function wellKnownValue(property: WellKnownProperty, text: string): string | undefined {
  switch (property.type) {
    case "value": {
      if (property.values?.includes(text) === true) return text;
      const aliases = property.aliases;
      return aliases !== undefined && Object.hasOwn(aliases, text) ? aliases[text] : undefined;
    }
    case "date":
      return isIsoDate(text) ? text : undefined;
    case "integer":
      return INTEGER.test(text) ? text : undefined;
    case "number":
      return NUMBER.test(text) ? text : undefined;
    case "text":
      return text;
  }
}

/** What a reader shows for one well-known property of an element. */
export interface PortfolioField {
  readonly key: WellKnownPropertyKey;
  readonly type: WellKnownPropertyType;
  /** The value as written. */
  readonly raw: string;
  /**
   * What the text means (`wellKnownValue`): a built-in value to label with `enums:<key>.<value>`,
   * an ISO date, or a number as decimal text. Absent when the text is malformed or outside the
   * built-in values, and when the workspace declares its own `propertyScale` for the key (the
   * company's own words): readers then show `raw`.
   */
  readonly value?: string;
}

/**
 * The well-known properties of `element`, in table order: the keys that are well-known on its
 * kind and that it sets. Every other property stays a free property.
 */
export function portfolioFields(
  model: Pick<CompanyModel, "propertyScales">,
  element: Pick<ModelElement, "kind" | "properties">,
): readonly PortfolioField[] {
  const fields: PortfolioField[] = [];
  for (const property of WELL_KNOWN_PROPERTIES) {
    const kinds: readonly ElementKind[] = property.kinds;
    if (!kinds.includes(element.kind) || !Object.hasOwn(element.properties, property.key)) {
      continue;
    }
    const raw = element.properties[property.key] as string;
    const value =
      propertyScaleOf(model, property.key) === undefined
        ? wellKnownValue(property, raw)
        : undefined;
    fields.push({
      key: property.key,
      type: property.type,
      raw,
      ...(value === undefined ? {} : { value }),
    });
  }
  return fields;
}

/**
 * One well-known property of `element` as the text to group, filter and compare by: the built-in
 * value (aliases resolved) when the text means one and the workspace declares no scale of its own
 * for the key, else the text as written. `undefined` when the key is not well-known on the
 * element's kind or the element does not set it.
 */
export function portfolioValue(
  model: Pick<CompanyModel, "propertyScales">,
  element: Pick<ModelElement, "kind" | "properties">,
  key: WellKnownPropertyKey,
): string | undefined {
  const property = wellKnownProperty(key, element.kind);
  if (property === undefined || !Object.hasOwn(element.properties, key)) return undefined;
  const raw = element.properties[key] as string;
  if (propertyScaleOf(model, key) !== undefined) return raw;
  return wellKnownValue(property, raw) ?? raw;
}

/**
 * The values of a `value` key in the order to list them: the workspace's own scale when it
 * declares one (lowest first, each value once), else the built-in values.
 */
export function portfolioValueOrder(
  model: Pick<CompanyModel, "propertyScales">,
  key: WellKnownPropertyKey,
): readonly string[] {
  const scale = propertyScaleOf(model, key);
  if (scale !== undefined) return [...new Set(scale.values)];
  return wellKnownProperty(key)?.values ?? [];
}

/**
 * `true` for an archived process: its `lifecycle` is `end_of_life` (spec §5 and §13, ADR-0009
 * update 2026-12-06), an alias or a declared scale's value meaning nothing else. An archived
 * process stays in the files, search, the editor and the diff, but leaves the process list, the
 * process map, the hand-offs and the value-stream findings, Medienbrüche (C4V-PR-003) and the
 * step × system matrix; a `triggers` naming it from an active process is C4V-VS-009.
 */
export function isArchivedProcess(
  model: Pick<CompanyModel, "propertyScales">,
  process: Pick<ModelElement, "kind" | "properties">,
): boolean {
  return (
    process.kind === "process" && portfolioValue(model, process, "lifecycle") === "end_of_life"
  );
}

/** The processes that are not archived (`isArchivedProcess`), in `elementsOfKind` order. */
export function activeProcesses(model: CompanyModel): readonly Process[] {
  return elementsOfKind(model, "process").filter((process) => !isArchivedProcess(model, process));
}

/**
 * The review statuses of a process (`review_status`, ADR-0009 update 2026-12-12, #402), in the
 * order of a review: Entwurf, In Abstimmung, Abgestimmt, Überarbeitung nötig.
 */
export const REVIEW_STATUSES = ["draft", "in_review", "approved", "rework"] as const;

export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** `true` for one of `REVIEW_STATUSES`. */
export function isReviewStatus(value: unknown): value is ReviewStatus {
  return typeof value === "string" && (REVIEW_STATUSES as readonly string[]).includes(value);
}

/**
 * A process's review status (`review_status`, ADR-0009 update 2026-12-12, #402): the built-in
 * value, or the text as written when the workspace declares its own `propertyScale review_status`
 * or writes a value outside the list (C4V-VAL-006). `undefined` for a process without the key,
 * „ohne Status“: never treated as approved.
 */
export function processReviewStatus(
  model: Pick<CompanyModel, "propertyScales">,
  process: Pick<ModelElement, "kind" | "properties">,
): string | undefined {
  return portfolioValue(model, process, "review_status");
}

/** Who answers for the process (`business_owner`), a role or function; `undefined` when nobody is named. */
export function processOwner(process: Pick<Process, "properties">): string | undefined {
  const { properties } = process;
  const named = Object.hasOwn(properties, "business_owner") ? properties.business_owner : undefined;
  return named?.trim() || undefined;
}

/** `true` when the process's review status is `approved` (Abgestimmt). */
export function isApprovedProcess(
  model: Pick<CompanyModel, "propertyScales">,
  process: Pick<ModelElement, "kind" | "properties">,
): boolean {
  return process.kind === "process" && processReviewStatus(model, process) === "approved";
}

/** The currency of `cost_per_year` when `c4visual.json` names none (spec §3). */
export const DEFAULT_CURRENCY = "EUR";

/**
 * A `currency` setting as its ISO 4217 code: three ASCII letters, upper-cased (`eur` → `EUR`).
 * `undefined` for anything else.
 */
export function currencyCode(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Za-z]{3}$/u.test(value)
    ? value.toUpperCase()
    : undefined;
}

/** The workspace's currency: `currency` of `c4visual.json`, else EUR. */
export function currencyOf(model: Pick<CompanyModel, "currency">): string {
  return model.currency ?? DEFAULT_CURRENCY;
}

/** Diagnostic codes of the well-known properties (spec §15). */
export const PORTFOLIO_CODES = {
  /** A malformed date, whole number or number (`dsl`). */
  format: "C4V-VAL-005",
  /** A value outside the built-in values, without a declared scale (`dsl`). */
  value: "C4V-VAL-006",
  /** `lifecycle end_of_life` on a system that processes still use (rule `val007`). */
  endOfLifeInUse: "C4V-VAL-007",
  /** `vendor_support_until` before the reference date on a system that processes still use. */
  supportEnded: "C4V-VAL-008",
  /** `contract_end` within `notice_period_months` of the reference date. */
  noticePeriod: "C4V-VAL-009",
} as const;

/** The keys of the systems that at least one process step runs on (a part counts for its system). */
export function systemsUsedByProcesses(model: CompanyModel): ReadonlySet<LandscapeKey> {
  return new Set(
    systemUsers(model)
      .filter(({ users }) => users.some((user) => user.startsWith("process:")))
      .map(({ system }) => system),
  );
}

/**
 * The date-relative findings of the well-known properties (info, spec §5), for the reference
 * date `today` (`YYYY-MM-DD`): the pipeline never reads a clock, so `compile` does not report
 * them. The caller passes the date in (the CLI's `--today`, the web app's current day) and shows
 * them beside the compile's findings.
 *
 * - C4V-VAL-008 (`system`, `date`): `vendor_support_until` lies before `today` on a system that
 *   processes still use.
 * - C4V-VAL-009 (`element`, `date`, `months`): `contract_end` is `today` or later and at most
 *   `notice_period_months` months away. Off without both keys, and once the contract has ended.
 *
 * Malformed values, and keys whose scale the workspace declares itself, give no finding. Each
 * targets its element at its identifier; sorted with `compareDiagnostics`. Throws a `RangeError`
 * when `today` is no ISO date.
 */
export function portfolioDateFindings(model: CompanyModel, today: string): readonly Diagnostic[] {
  if (!isIsoDate(today)) throw new RangeError(`Not an ISO date (YYYY-MM-DD): ${today}`);
  const findings: Diagnostic[] = [];
  const inUse = systemsUsedByProcesses(model);
  const field = (element: ModelElement, key: WellKnownPropertyKey) =>
    portfolioFields(model, element).find((item) => item.key === key)?.value;
  for (const element of elementsOfKind(model, "system", "asset")) {
    const support = field(element, "vendor_support_until");
    if (support !== undefined && support < today && inUse.has(element.key)) {
      findings.push({
        code: PORTFOLIO_CODES.supportEnded,
        severity: "info",
        params: { system: element.key, date: support },
        target: element.key,
        source: selectionOf(element.provenance),
      });
    }
    const end = field(element, "contract_end");
    const months = field(element, "notice_period_months");
    if (end !== undefined && months !== undefined && end >= today) {
      const count = Number(months);
      if (Number.isSafeInteger(count) && count < 12_000 && monthsBefore(end, count) <= today) {
        findings.push({
          code: PORTFOLIO_CODES.noticePeriod,
          severity: "info",
          params: { element: element.key, date: end, months: count },
          target: element.key,
          source: selectionOf(element.provenance),
        });
      }
    }
  }
  return findings.sort(compareDiagnostics);
}
