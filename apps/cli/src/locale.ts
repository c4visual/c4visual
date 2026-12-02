import { isLocale, type Locale } from "@c4visual/i18n";
import type { CliIo } from "./io";

/** POSIX locale variables, strongest first. The first non-empty one decides. */
const LOCALE_VARIABLES = ["LC_ALL", "LC_MESSAGES", "LANG"] as const;

const GERMAN = /^de(?:[-_.@]|$)/i;

/**
 * The language when neither `--lang` nor the workspace (`defaultLocale`) sets one: the first
 * non-empty of `LC_ALL`, `LC_MESSAGES`, `LANG` (`de_DE.UTF-8` → `de`, anything else such as
 * `C.UTF-8` → `en`), else the system locale (Windows usually sets no variable), else English.
 */
export function environmentLocale(io: Pick<CliIo, "env" | "systemLocale">): Locale {
  for (const name of LOCALE_VARIABLES) {
    const value = io.env[name];
    if (value !== undefined && value !== "") return GERMAN.test(value) ? "de" : "en";
  }
  return io.systemLocale !== undefined && GERMAN.test(io.systemLocale) ? "de" : "en";
}

/** `defaultLocale` of a `c4visual.json` text, if it is a supported language. */
export function workspaceLocale(config: string | undefined): Locale | undefined {
  if (config === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(config.replace(/^﻿/, ""));
    if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
    const locale = (value as Record<string, unknown>).defaultLocale;
    return typeof locale === "string" && isLocale(locale) ? locale : undefined;
  } catch {
    return undefined;
  }
}
