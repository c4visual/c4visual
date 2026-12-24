/**
 * The language server's words in the VS Code language (the quick fixes' titles, what it cannot read), from
 * `packages/i18n` as the web editor's worker gets them from its page
 * (`apps/web/src/features/working-copy/worker/language-texts.ts`, written again here: an app does
 * not import an app). Diagnostics are the CLI's: `@c4visual/diagnostic-text` with element keys as
 * DSL paths (ADR-0029).
 */
import { type DiagnosticTexts, diagnosticTexts, dslPath } from "@c4visual/diagnostic-text";
import type { HoverLabels, QuickFix } from "@c4visual/dsl/lsp";
import { getResources, type Locale } from "@c4visual/i18n";
import type { EditParam, EditParams } from "@c4visual/model";

const texts = new Map<Locale, DiagnosticTexts>();

/** The diagnostic texts of `locale`, read once. */
export function diagnosticTextsOf(locale: Locale): DiagnosticTexts {
  let found = texts.get(locale);
  if (found === undefined) {
    found = diagnosticTexts(locale);
    texts.set(locale, found);
  }
  return found;
}

/** The labels of `hoverMarkdown`: `ui:editor.hover`, keyword labels from `enums:elementKind`. */
export function hoverLabels(locale: Locale): HoverLabels {
  const { hover } = getResources(locale, "ui").editor;
  const kinds: Readonly<Record<string, string>> = getResources(locale, "enums").elementKind;
  return {
    ...hover,
    kind: (keyword) => (Object.hasOwn(kinds, keyword) && kinds[keyword]) || keyword,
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
 * Why a rename was refused, in `locale`: `ui:editor.rename.<reason>` with the failure's params
 * (keys as DSL paths), then `editor.rename.suggestion` when there is a `suggestion`. An unknown
 * reason gives the reason code.
 */
export function renameRefusalMessage(
  locale: Locale,
  failure: { readonly reason: string; readonly params: EditParams },
): string {
  const templates: Readonly<Record<string, string>> = getResources(locale, "ui").editor.rename;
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
 * The title of a quick fix in `locale` (`ui:editor.codeAction.<fix>`): element keys as DSL
 * paths (`einkauf.liste`), a reference and its suggestion as written. `undefined` for a fix
 * without a text, for the language server's default title.
 */
export function quickFixTitleText(locale: Locale, fix: QuickFix): string | undefined {
  const templates: Readonly<Record<string, string>> = getResources(locale, "ui").editor.codeAction;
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

/** How many files `unreadableFilesMessage` names. */
const NAMED_FILES = 3;

/** The error at a workspace file that is not UTF-8 (`ui:vscode.unreadable.file`). */
export function unreadableFileMessage(locale: Locale, path: string): string {
  return interpolate(getResources(locale, "ui").vscode.unreadable.file, { path });
}

/**
 * The notification about the workspace files `paths` that are not UTF-8: the one file's message, or
 * their number and the first names (`ui:vscode.unreadable.files`).
 */
export function unreadableFilesMessage(locale: Locale, paths: readonly string[]): string {
  const [first] = paths;
  if (first !== undefined && paths.length === 1) return unreadableFileMessage(locale, first);
  const names = paths.slice(0, NAMED_FILES).join(", ");
  return interpolate(getResources(locale, "ui").vscode.unreadable.files, {
    count: paths.length,
    paths: paths.length > NAMED_FILES ? `${names}, …` : names,
  });
}

/** The notification about a checkout folder that cannot be read (`ui:vscode.unreadable.checkout`). */
export function unreadableCheckoutMessage(locale: Locale, root: string, reason: string): string {
  return interpolate(getResources(locale, "ui").vscode.unreadable.checkout, { root, reason });
}
