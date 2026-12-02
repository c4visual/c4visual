/**
 * Preview titles for the VS Code host, isolated from the root resource loader. Root-only
 * consumers such as the compiler worker must not evaluate this UI-resource projection.
 */
import type { Locale } from "./index";
import deUi from "./locales/de/ui.json" with { type: "json" };
import enUi from "./locales/en/ui.json" with { type: "json" };

export const editorPreviewTitles: Readonly<Record<Locale, string>> = {
  de: deUi.editor.preview.title,
  en: enUi.editor.preview.title,
};
