import { getResources, type Locale, type ResourceKey } from "@c4visual/i18n";
import type { Severity } from "@c4visual/model";

/** The CLI's texts: the `cli` section of the `ui` namespace (`packages/i18n`). */
export type CliMessageKey = Extract<ResourceKey<"ui">, `cli.${string}`>;

/** Keys with `_one` / `_other` variants (i18next plural suffixes), without the suffix. */
export type CliCountKey = CliMessageKey extends infer K
  ? K extends `${infer Base}_one`
    ? Base
    : never
  : never;

export type MessageParams = Readonly<Record<string, string | number>>;

/** A text to show later, in the language the command ends up with. */
export interface Message {
  readonly key: CliMessageKey;
  readonly params?: MessageParams;
}

/** The CLI texts of one language. */
export interface Messages {
  readonly locale: Locale;
  text(key: CliMessageKey, params?: MessageParams): string;
  /** `<key>_one` for 1, `<key>_other` otherwise (enough for German and English), with `count`. */
  count(key: CliCountKey, count: number): string;
  /**
   * Any text of the `ui` namespace, for the texts the CLI shares with the web app (the import's
   * row actions, issues and notes, `import.*`; a planner's refusal, `edit.errors.invalid.*`).
   */
  ui(key: ResourceKey<"ui">, params?: MessageParams): string;
  /** The severity label (`ui:diagnostics.severity.*`): Fehler / Warnung / Hinweis. */
  severity(severity: Severity): string;
}

export function messagesFor(locale: Locale): Messages {
  const ui = getResources(locale, "ui");
  return {
    locale,
    text: (key, params = {}) => interpolate(lookup(ui, key), params),
    ui: (key, params = {}) => interpolate(lookup(ui, key), params),
    count: (key, count) =>
      interpolate(lookup(ui, `${key}_${count === 1 ? "one" : "other"}`), { count }),
    severity: (severity) => ui.diagnostics.severity[severity],
  };
}

/** Replaces `{{name}}` placeholders; unknown ones stay as they are. */
export function interpolate(template: string, params: MessageParams): string {
  return template.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (placeholder, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : placeholder,
  );
}

function lookup(tree: unknown, key: string): string {
  let node = tree;
  for (const segment of key.split(".")) {
    node =
      typeof node === "object" && node !== null && Object.hasOwn(node, segment)
        ? (node as Record<string, unknown>)[segment]
        : undefined;
  }
  return typeof node === "string" ? node : key;
}
