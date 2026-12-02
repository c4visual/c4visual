import type { Locale } from "@c4visual/i18n";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { sessionQuery } from "../lib/api";
import { currentLocale, detectLocale, saveLocale } from "./index";

/** The UI language and a setter that also remembers the choice in this browser. */
export function useLocale(): {
  readonly locale: Locale;
  readonly setLocale: (next: Locale) => void;
} {
  const { i18n } = useTranslation();
  const locale = currentLocale(i18n);
  const setLocale = useCallback(
    (next: Locale) => {
      saveLocale(next);
      void i18n.changeLanguage(next);
    },
    [i18n],
  );
  return { locale, setLocale };
}

/**
 * The language of workspace content (names, descriptions, owners): the workspace's
 * `defaultLocale` (c4visual.json on `main`, ADR-0011, from the session), else the UI language.
 * The workspace declares it; content has no language of its own per field. For the `lang` of
 * workspace text inside UI of the other language, so it hyphenates by its own rules. It
 * observes the session without asking for it, as `WorkspaceLanguage`.
 */
export function useContentLocale(): Locale {
  const { locale } = useLocale();
  const { data: session } = useQuery({ ...sessionQuery, enabled: false });
  return session?.defaultLocale ?? locale;
}

/** Keeps `<html lang>` in sync with the UI language (screen readers, hyphenation). */
export function DocumentLanguage(): null {
  const { locale } = useLocale();
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  return null;
}

/**
 * Applies the workspace language (the session's `defaultLocale`, ADR-0011) once the session is
 * known: it decides only when neither a stored choice nor a browser language does. It observes the
 * session without asking for it (the sign-in page has none) and does not remember the language, so
 * the person's own choice still wins later.
 */
export function WorkspaceLanguage(): null {
  const { i18n } = useTranslation();
  const { data: session } = useQuery({ ...sessionQuery, enabled: false });
  const workspace = session?.defaultLocale;
  useEffect(() => {
    if (workspace === undefined) return;
    const next = detectLocale(workspace);
    if (next !== currentLocale(i18n)) void i18n.changeLanguage(next);
  }, [workspace, i18n]);
  return null;
}
