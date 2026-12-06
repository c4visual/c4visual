/**
 * The language server's words (editor-language-client): the hover labels, the message of a
 * refused rename and the titles of the quick fixes, from the texts the page sent (`LanguageTexts`), so the worker imports no
 * resources. Pure, no Langium: the language server passes them to `createC4visualLspServices`.
 */
import { dslPath } from "@c4visual/diagnostic-text";
import type { HoverLabels, QuickFix } from "@c4visual/dsl/lsp";
import type { EditParam, EditParams } from "@c4visual/model";
import type { LanguageTexts } from "./protocol";

/** The labels of `hoverMarkdown` in the page's language, or none before the page sent them. */
export function hoverLabels(texts: LanguageTexts | undefined): HoverLabels | undefined {
  if (texts === undefined) return undefined;
  return {
    ...texts.hover,
    kind: (keyword) => (Object.hasOwn(texts.kinds, keyword) && texts.kinds[keyword]) || keyword,
  };
}

/** Params holding an element key (`key`): shown as the DSL path the Expert writes (`erp.pps`). */
const KEY_PARAMS: ReadonlySet<string> = new Set(["key"]);

function paramText(name: string, value: EditParam): string {
  const text = (item: string) => (KEY_PARAMS.has(name) ? dslPath(item) : item);
  if (typeof value === "string") return text(value);
  if (Array.isArray(value)) return value.map(text).join(", ");
  return String(value);
}

function interpolate(template: string, params: EditParams): string {
  return template.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (placeholder, name: string) => {
    const value = Object.hasOwn(params, name) ? params[name] : undefined;
    return value === undefined ? placeholder : paramText(name, value);
  });
}

/**
 * Why a rename was refused, in the page's language: `editor.rename.<reason>` with the failure's
 * params (keys as DSL paths), then `editor.rename.suggestion` when there is a `suggestion`. An
 * unknown reason, or no texts yet, gives the reason code.
 */
export function renameRefusalMessage(
  texts: LanguageTexts | undefined,
  failure: { readonly reason: string; readonly params: EditParams },
): string {
  const templates = texts?.rename ?? {};
  const template = Object.hasOwn(templates, failure.reason) ? templates[failure.reason] : undefined;
  if (template === undefined) return failure.reason;
  const parts = [interpolate(template, failure.params)];
  const suggestion = Object.hasOwn(templates, "suggestion") ? templates.suggestion : undefined;
  if (typeof failure.params.suggestion === "string" && suggestion !== undefined) {
    parts.push(interpolate(suggestion, failure.params));
  }
  return parts.join(" ");
}

/**
 * The title of a quick fix in the page's language (`editor.codeAction.<fix>`): element
 * keys as DSL paths (`einkauf.liste`), a reference and its suggestion as written. `undefined`
 * without texts, for the language server's default title.
 */
export function quickFixTitleText(
  texts: LanguageTexts | undefined,
  fix: QuickFix,
): string | undefined {
  const templates = texts?.codeAction ?? {};
  const template = Object.hasOwn(templates, fix.fix) ? templates[fix.fix] : undefined;
  if (template === undefined) return undefined;
  const params: EditParams =
    fix.fix === "replaceReference"
      ? { reference: fix.reference, suggestion: fix.suggestion }
      : fix.fix === "mapLocal"
        ? { local: dslPath(fix.local), target: dslPath(fix.target) }
        : fix.fix === "removeProcess"
          ? { process: dslPath(fix.process) }
          : { local: dslPath(fix.local) };
  return interpolate(template, params);
}
