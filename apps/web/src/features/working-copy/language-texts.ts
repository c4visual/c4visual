/**
 * The language server's texts in one locale (editor-language-client), read on the page from
 * `packages/i18n` and sent to the working-copy worker with the diagnostic texts
 * (`RenderSettings.language`), so the worker's bundle carries no resources.
 */
import { getResources, type Locale } from "@c4visual/i18n";
import type { LanguageTexts } from "./worker/protocol";

export function languageTexts(locale: Locale): LanguageTexts {
  const { blocks, codeAction, hover, rename } = getResources(locale, "ui").editor;
  return {
    hover: { ...hover, facts: { ...hover.facts } },
    kinds: { ...getResources(locale, "enums").elementKind },
    rename: { ...rename },
    codeAction: { ...codeAction },
    placeholders: { ...blocks.placeholders },
  };
}
