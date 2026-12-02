import type { Locale } from "@c4visual/i18n";

/**
 * The UI language for a VS Code display language (`vscode.env.language`: `de`, `de-ch`, `en`,
 * `en-us`, `fr`, …): German for every `de` variant, English otherwise, as VS Code picks
 * `package.nls.de.json` or `package.nls.json` for the manifest's texts.
 */
export function uiLocale(language: string): Locale {
  return /^de(?:-|$)/i.test(language) ? "de" : "en";
}
