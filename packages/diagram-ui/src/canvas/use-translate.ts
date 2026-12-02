import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import type { Translate } from "./vocabulary";

/**
 * `t` of the `ui` namespace with a plain signature, for keys computed from the view graph
 * (`views.legend.<facet>.<value>`, label keys). Changes identity when the language changes, so
 * memoized components that receive it re-render.
 */
export function useTranslate(): Translate {
  const { t } = useTranslation("ui");
  // Consumers (apps/web) compile this source package with typed keys (i18next
  // `CustomTypeOptions`), which reject computed keys: call `t` through the plain signature.
  const plain = t as unknown as Translate;
  return useCallback<Translate>((key, options) => String(plain(key, { ...options })), [plain]);
}
