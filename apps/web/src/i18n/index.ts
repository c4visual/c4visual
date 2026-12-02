/**
 * react-i18next on the resources of `@c4visual/i18n` (ADR-0011). The app and the tests use the
 * same setup: `createI18n(locale)` returns a ready instance (resources are bundled, so `init` is
 * synchronous). Components call `useTranslation()` (default namespace `ui`, also what diagram-ui
 * uses with `useTranslation("ui")`) or name another namespace (`diagnostics`, `enums`, `glossary`).
 */
import { isLocale, type Locale, namespaces, resources } from "@c4visual/i18n";
import { createInstance, type i18n } from "i18next";
import { initReactI18next } from "react-i18next";
import { readPreference, writePreference } from "../preferences/storage";

/** German is the reference language and the fallback (ADR-0011). */
export const DEFAULT_LOCALE: Locale = "de";

const STORAGE_KEY = "locale";

/**
 * The UI language (ADR-0011): the user's choice, else the first supported browser language
 * (`de-AT` → `de`), else the workspace's `defaultLocale` (c4visual.json on `main`, which the
 * session carries), else German.
 */
export function resolveLocale(input: {
  readonly stored?: string | null;
  readonly browser?: readonly string[];
  readonly workspace?: string | null;
}): Locale {
  if (input.stored != null && isLocale(input.stored)) return input.stored;
  for (const tag of input.browser ?? []) {
    const language = tag.toLowerCase().split("-")[0] ?? "";
    if (isLocale(language)) return language;
  }
  if (input.workspace != null && isLocale(input.workspace)) return input.workspace;
  return DEFAULT_LOCALE;
}

/**
 * The language for this browser: stored choice, then `navigator.languages`, then `workspace`
 * (the session's `defaultLocale`, unknown before sign-in).
 */
export function detectLocale(workspace?: string | null): Locale {
  const browser = globalThis.navigator?.languages ?? [];
  return resolveLocale({ stored: readPreference(STORAGE_KEY), browser, workspace });
}

/** Remembers the user's language choice in this browser. */
export function saveLocale(locale: Locale): void {
  writePreference(STORAGE_KEY, locale);
}

/** A new, initialised i18next instance with every namespace of `@c4visual/i18n`. */
export function createI18n(locale: Locale = detectLocale()): i18n {
  const instance = createInstance();
  instance.use(initReactI18next);
  void instance.init({
    resources,
    lng: locale,
    fallbackLng: DEFAULT_LOCALE,
    supportedLngs: [...Object.keys(resources)],
    ns: [...namespaces],
    defaultNS: "ui",
    initAsync: false,
    // React escapes rendered text itself.
    interpolation: { escapeValue: false },
  });
  return instance;
}

/** The current language of an instance, narrowed to a supported locale. */
export function currentLocale(instance: i18n): Locale {
  const language = instance.resolvedLanguage ?? instance.language;
  return language !== undefined && isLocale(language) ? language : DEFAULT_LOCALE;
}
