/**
 * i18next for every test of this package (canvas and BPMN): the real resources of
 * `@c4visual/i18n`, so the tests read expected texts through `i18n.t`, never as literals, and a
 * missing key shows up as a failure.
 */
import type { Translate } from "@c4visual/diagram-ui";
import { type Locale, namespaces, resources } from "@c4visual/i18n";
import { render } from "@testing-library/react";
import i18next, { type i18n, type Resource } from "i18next";
import type { ReactElement } from "react";
import { I18nextProvider } from "react-i18next";

/**
 * A fresh instance with every namespace, initialised synchronously. It reaches the components
 * through `I18nextProvider` and is never registered globally (no `initReactI18next`), so test
 * files that share a worker cannot see each other's instance.
 */
export function createI18n(lng: Locale = "de"): i18n {
  const instance = i18next.createInstance();
  void instance.init({
    lng,
    fallbackLng: false,
    ns: [...namespaces],
    defaultNS: "ui",
    resources: structuredClone(resources) as unknown as Resource,
    interpolation: { escapeValue: false },
    initAsync: false,
  });
  return instance;
}

/**
 * `i18n.t` with the components' plain signature: the expected texts use computed keys, which the
 * typed keys of `test/typed-keys.d.ts` reject.
 */
export function translator(i18n: i18n): Translate {
  const t = i18n.t.bind(i18n) as unknown as Translate;
  return (key, options) => String(t(key, options));
}

/** `ui` inside an i18next provider for `i18n`. */
export function withI18n(ui: ReactElement, i18n: i18n): ReactElement {
  return <I18nextProvider i18n={i18n}>{ui}</I18nextProvider>;
}

export function renderWithI18n(ui: ReactElement, i18n: i18n = createI18n()) {
  const result = render(withI18n(ui, i18n));
  return {
    ...result,
    rerender: (next: ReactElement) => result.rerender(withI18n(next, i18n)),
  };
}
