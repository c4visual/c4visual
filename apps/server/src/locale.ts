import { isLocale, type Locale } from "@c4visual/i18n";

/** German is the reference language and the fallback (ADR-0011), as in the web app. */
export const DEFAULT_LOCALE: Locale = "de";

/**
 * The first supported language of an `Accept-Language` header by quality (ties keep their
 * order; `q=0` never matches), else `fallback`. Only the primary subtag counts: `de-AT` is `de`.
 * The MCP endpoint reads it from its clients, the git endpoint from git (which sends the
 * client's `LANGUAGE` or `LC_MESSAGES`).
 */
export function localeFromAcceptLanguage(
  acceptLanguage: string | undefined,
  fallback: Locale = DEFAULT_LOCALE,
): Locale {
  const ranges = (acceptLanguage ?? "")
    .split(",")
    .map((part, index) => {
      const [tag = "", ...params] = part.split(";").map((piece) => piece.trim());
      const q = params.find((param) => param.startsWith("q="));
      const quality = q === undefined ? 1 : Number(q.slice(2));
      return {
        language: tag.toLowerCase().split("-")[0] ?? "",
        quality: Number.isFinite(quality) ? quality : 0,
        index,
      };
    })
    .filter((range) => range.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index);
  for (const { language } of ranges) {
    if (isLocale(language)) return language;
  }
  return fallback;
}

/**
 * `defaultLocale` of a `c4visual.json` text (a byte order mark at the start is ignored), if it is
 * a supported language; else `undefined`: no file, malformed JSON, no such key, another value.
 * The CLI reads the file the same way (`apps/cli/src/locale.ts`).
 */
export function workspaceLocale(config: string | null | undefined): Locale | undefined {
  if (config == null) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(config.replace(/^﻿/, ""));
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const locale = (value as Record<string, unknown>).defaultLocale;
  return typeof locale === "string" && isLocale(locale) ? locale : undefined;
}
