/**
 * German and English resources for UI texts, diagnostics, enums and the glossary (ADR-0011).
 *
 * Plain data, no i18next dependency. `resources` has the shape i18next expects, so an app can call
 * `i18next.init({ resources, ns: namespaces, … })`. Strings use i18next interpolation
 * (`{{param}}`). Diagnostics are rendered by `renderDiagnostic` of `@c4visual/diagnostic-text`
 * (ADR-0029), the one renderer; this package stays data.
 */
import deDiagnostics from "./locales/de/diagnostics.json" with { type: "json" };
import deEnums from "./locales/de/enums.json" with { type: "json" };
import deGlossary from "./locales/de/glossary.json" with { type: "json" };
import deUi from "./locales/de/ui.json" with { type: "json" };
import enDiagnostics from "./locales/en/diagnostics.json" with { type: "json" };
import enEnums from "./locales/en/enums.json" with { type: "json" };
import enGlossary from "./locales/en/glossary.json" with { type: "json" };
import enUi from "./locales/en/ui.json" with { type: "json" };

export {
  type DiagnosticCode,
  type DiagnosticParams,
  type DiagnosticParamValue,
  diagnosticEnumParams,
  diagnosticKeyParams,
  diagnosticParams,
} from "./diagnostic-params";

/** Supported UI languages. German is the reference language for domain terms. */
export const locales = ["de", "en"] as const;
export type Locale = (typeof locales)[number];

/** Resource namespaces, one JSON file each per locale. */
export const namespaces = ["diagnostics", "enums", "glossary", "ui"] as const;
export type Namespace = (typeof namespaces)[number];

const de = { diagnostics: deDiagnostics, enums: deEnums, glossary: deGlossary, ui: deUi };

/** All namespaces of one locale. The German resources define the shape. */
export type LocaleResources = typeof de;

const en: LocaleResources = {
  diagnostics: enDiagnostics,
  enums: enEnums,
  glossary: enGlossary,
  ui: enUi,
};

/** Every resource, by locale and namespace. */
export const resources: Readonly<Record<Locale, LocaleResources>> = { de, en };

/** The resources of one namespace in one locale. */
export function getResources<N extends Namespace>(
  locale: Locale,
  namespace: N,
): LocaleResources[N] {
  return resources[locale][namespace];
}

/** Narrows a string (user preference, `Accept-Language`, `c4visual.json`) to a supported locale. */
export function isLocale(value: string): value is Locale {
  return (locales as readonly string[]).includes(value);
}

/** Dotted key paths to the strings of a resource tree, e.g. `"nav.landscape"`. */
export type KeyPath<T> = {
  [K in keyof T & string]: T[K] extends string ? K : `${K}.${KeyPath<T[K]>}`;
}[keyof T & string];

/** The keys of one namespace, e.g. `ResourceKey<"ui">` includes `"audience.expert.label"`. */
export type ResourceKey<N extends Namespace> = KeyPath<LocaleResources[N]>;
