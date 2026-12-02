/**
 * The texts of a view's labels in one language, for the layout: `layoutView` sizes heatmap
 * tiles, edge labels, badges and summary cards by the text the canvas shows. The canvas translates
 * with react-i18next on the page; the worker has no page, so it keeps its own i18next instance on
 * the same `ui`/`enums` resources and options (`createI18n` in `src/i18n`), one per language. Pure per
 * language: the same label, the same text (root invariant 2).
 */
import { getResources, type Locale } from "@c4visual/i18n";
import type { LabelText } from "@c4visual/views";
import { createInstance } from "i18next";

/** German is the reference language and the fallback (ADR-0011), as on the page. */
const FALLBACK: Locale = "de";

type PlainT = (key: string, options?: Readonly<Record<string, unknown>>) => unknown;

const byLocale = new Map<Locale, LabelText>();

/** A label's text in `locale`: a name as it is, an i18n key as diagram-ui's `labelText` shows it. */
export function labelTextIn(locale: Locale): LabelText {
  let resolve = byLocale.get(locale);
  if (resolve === undefined) {
    const instance = createInstance();
    void instance.init({
      resources: {
        [locale]: { ui: getResources(locale, "ui"), enums: getResources(locale, "enums") },
        [FALLBACK]: { ui: getResources(FALLBACK, "ui"), enums: getResources(FALLBACK, "enums") },
      },
      lng: locale,
      fallbackLng: FALLBACK,
      ns: ["ui", "enums"],
      defaultNS: "ui",
      initAsync: false,
      interpolation: { escapeValue: false },
    });
    // apps/web types `t` with its keys (`CustomTypeOptions`); view labels carry computed keys.
    const t = instance.t.bind(instance) as unknown as PlainT;
    resolve = (label) => ("text" in label ? label.text : String(t(label.key, { ...label.params })));
    byLocale.set(locale, resolve);
  }
  return resolve;
}
