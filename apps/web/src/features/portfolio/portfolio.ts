/**
 * The well-known properties in plain words (spec §5): how one field reads in the UI
 * language (value words from `enums:<key>`, dates and numbers in the locale's format, the cost
 * with the workspace's currency), and what the Architektur overview sums up (systems by
 * lifecycle, the yearly cost). No React, so the rules are tested on their own.
 */
import {
  type CompanyModel,
  elementsOfKind,
  type PortfolioField,
  portfolioFields,
  portfolioValue,
  portfolioValueOrder,
  propertyScaleOf,
  type WellKnownPropertyKey,
  wellKnownProperty,
} from "@c4visual/model";
import { enumLabel, type Translate } from "../views/text";

/** The Intl locale of a UI language, as the app's dates use it. */
function intlLocale(locale: string): string {
  return locale === "en" ? "en-GB" : "de-DE";
}

/** `2028-12-31` in the locale's medium date format: "31.12.2028", "31 Dec 2028". */
export function formatIsoDate(iso: string, locale: string): string {
  const [year, month, day] = iso.split("-").map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(intlLocale(locale), {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

/** An amount in `currency`: whole units unless `decimals`, then two decimals. */
export function formatCost(
  amount: number,
  currency: string,
  locale: string,
  decimals: boolean,
): string {
  const digits = decimals ? 2 : 0;
  try {
    return new Intl.NumberFormat(intlLocale(locale), {
      style: "currency",
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(amount);
  } catch {
    // A code Intl does not take: the number, then the code as written.
    const number = new Intl.NumberFormat(intlLocale(locale), {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(amount);
    return `${number} ${currency}`;
  }
}

/** The label of a well-known property: "Lebenszyklus", "Contract end". */
export function portfolioLabel(t: Translate, key: WellKnownPropertyKey): string {
  return enumLabel(t, "wellKnownProperty", key);
}

/** One value of a `value` key as its word: the built-in label, else the text as written. */
export function portfolioWord(
  t: Translate,
  model: Pick<CompanyModel, "propertyScales">,
  key: WellKnownPropertyKey,
  value: string,
): string {
  const builtIn =
    propertyScaleOf(model, key) === undefined &&
    wellKnownProperty(key)?.values?.includes(value) === true;
  return builtIn ? enumLabel(t, key, value) : value;
}

/**
 * How a field reads: a built-in value as its word, a date and a number in the locale's format,
 * `cost_per_year` with the currency; a malformed value, an unknown one and the company's own
 * scale words as written.
 */
export function portfolioText(
  field: PortfolioField,
  options: { readonly t: Translate; readonly locale: string; readonly currency: string },
): string {
  const { value } = field;
  if (value === undefined) return field.raw;
  switch (field.type) {
    case "value":
      return enumLabel(options.t, field.key, value);
    case "date":
      return formatIsoDate(value, options.locale);
    case "integer":
      return new Intl.NumberFormat(intlLocale(options.locale)).format(Number(value));
    case "number":
      return field.key === "cost_per_year"
        ? formatCost(Number(value), options.currency, options.locale, value.includes("."))
        : new Intl.NumberFormat(intlLocale(options.locale)).format(Number(value));
    case "text":
      return value;
  }
}

/** What the Architektur overview shows about the well-known properties of the cataloged systems. */
export interface PortfolioOverview {
  /** The cataloged systems (no `local` ones): the "m" of "n von m Systemen mit Angabe". */
  readonly systems: number;
  /**
   * "Systeme nach Lebenszyklus": one row per value that at least one system has, in the values'
   * order (the built-in phases or the workspace's own scale, then other texts in code-unit
   * order), then the systems without the property (`value` absent) when there are any.
   */
  readonly lifecycle: readonly { readonly value?: string; readonly count: number }[];
  /** The sum of the well-formed `cost_per_year` values and how many systems state one. */
  readonly cost?: { readonly total: number; readonly set: number; readonly decimals: boolean };
}

/**
 * The overview of the cataloged systems; `undefined` when none of them sets `lifecycle` or a
 * well-formed `cost_per_year`: the section is off for workspaces without the keys.
 */
export function portfolioOverview(model: CompanyModel): PortfolioOverview | undefined {
  const systems = elementsOfKind(model, "system").filter((system) => !system.provenance.local);
  const counts = new Map<string, number>();
  let unset = 0;
  let total = 0;
  let stated = 0;
  let decimals = false;
  for (const system of systems) {
    const lifecycle = portfolioValue(model, system, "lifecycle");
    if (lifecycle === undefined) unset++;
    else counts.set(lifecycle, (counts.get(lifecycle) ?? 0) + 1);
    const cost = portfolioFields(model, system).find((field) => field.key === "cost_per_year");
    if (cost?.value !== undefined) {
      total += Number(cost.value);
      stated++;
      decimals ||= cost.value.includes(".");
    }
  }
  if (counts.size === 0 && stated === 0) return undefined;
  const order = portfolioValueOrder(model, "lifecycle");
  const known = order.filter((value) => counts.has(value));
  const others = [...counts.keys()]
    .filter((value) => !order.includes(value))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return {
    systems: systems.length,
    lifecycle: [
      ...[...known, ...others].map((value) => ({ value, count: counts.get(value) ?? 0 })),
      ...(unset > 0 && counts.size > 0 ? [{ count: unset }] : []),
    ],
    ...(stated === 0 ? {} : { cost: { total, set: stated, decimals } }),
  };
}

/** The values of a `value` key that the model's systems have, in the values' order. */
export function portfolioOptions(
  model: CompanyModel,
  key: WellKnownPropertyKey,
): readonly string[] {
  const present = new Set<string>();
  for (const system of elementsOfKind(model, "system")) {
    const value = portfolioValue(model, system, key);
    if (value !== undefined) present.add(value);
  }
  const order = portfolioValueOrder(model, key);
  return [
    ...order.filter((value) => present.has(value)),
    ...[...present]
      .filter((value) => !order.includes(value))
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
  ];
}
