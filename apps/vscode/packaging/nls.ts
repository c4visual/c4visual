import { getResources, type Locale } from "@c4visual/i18n";

/**
 * The manifest's translation files: VS Code replaces each `%key%` in `package.json` with the
 * text from `package.nls.<language>.json` for the display language, else from
 * `package.nls.json`. English is the fallback, German the translation (root CLAUDE.md
 * invariant 9).
 */
export const NLS_FILES: Readonly<Record<Locale, string>> = {
  en: "package.nls.json",
  de: "package.nls.de.json",
};

function flatten(tree: object, prefix: string, into: Record<string, string>): void {
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix === "" ? key : `${prefix}.${key}`;
    if (typeof value === "string") into[path] = value;
    else flatten(value as object, path, into);
  }
}

/**
 * The manifest's texts in one language, from `ui:vscode.manifest` of `packages/i18n`: one
 * `%key%` per dotted path below it (`commands.openPreview`), sorted.
 */
export function manifestNls(locale: Locale): Record<string, string> {
  const texts: Record<string, string> = {};
  flatten(getResources(locale, "ui").vscode.manifest, "", texts);
  return Object.fromEntries(Object.entries(texts).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** The `%key%` placeholders in a manifest's string values, sorted and without repeats. */
export function nlsPlaceholders(manifest: unknown): string[] {
  const keys = new Set<string>();
  const visit = (value: unknown): void => {
    if (typeof value === "string") {
      const match = /^%([^%\s]+)%$/.exec(value);
      if (match?.[1]) keys.add(match[1]);
    } else if (Array.isArray(value)) {
      for (const item of value) visit(item);
    } else if (value !== null && typeof value === "object") {
      for (const item of Object.values(value)) visit(item);
    }
  };
  visit(manifest);
  return [...keys].sort();
}

/** `text` with a `%key%` placeholder replaced by its text in `nls`. */
export function resolveNls(text: string, nls: Readonly<Record<string, string>>): string {
  const match = /^%([^%\s]+)%$/.exec(text);
  return match?.[1] !== undefined ? (nls[match[1]] ?? text) : text;
}
