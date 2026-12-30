/**
 * UI texts by their `@c4visual/i18n` key, in the suite's locale: selectors follow the resources
 * instead of copying their wording. Keys are type-checked like the app's (`src/i18n/i18next.d.ts`).
 */
import { type Locale, namespaces, resources } from "@c4visual/i18n";
import { createInstance } from "i18next";

/** The browser language of the suite: German, the reference language and the default. */
export const LOCALE: Locale = "de";

function translator(locale: Locale) {
  const i18n = createInstance();
  void i18n.init({
    resources,
    lng: locale,
    ns: [...namespaces],
    defaultNS: "ui",
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return i18n.t.bind(i18n) as typeof i18n.t;
}

/** `t(key, options)` of the app, for the suite's locale. */
export const t = translator(LOCALE);

/** What the card of a prepared knowledge state says, as it reads on the page: in the resource each number stands in a mark of its own, for its button. */
export const knowledgeReport = (
  of: Readonly<Record<"pages" | "added" | "changed" | "gone", number>>,
) =>
  t("knowledge.state.report", {
    ...{ count: of.pages, pages: `${of.pages}`, added: `${of.added}` },
    ...{ changed: `${of.changed}`, gone: `${of.gone}` },
  })
    .split(/<\/?(?:added|changed|gone)>/)
    .join("");

/** `t` in English, for a spec that switches the UI language (DE/EN in the top bar). */
export const tEn = translator("en");
