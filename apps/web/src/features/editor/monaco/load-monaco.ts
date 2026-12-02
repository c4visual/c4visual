/**
 * Loads Monaco once per page, in the language of the UI at that moment (spike 258, ADR-0028):
 * Monaco reads its UI strings while its modules evaluate, so the German texts go first, and a
 * later language switch needs a reload (`monacoLocale` tells the page which language it has).
 * Only `editor.api` plus the features the editor uses (`./features.ts`), never the bare
 * `monaco-editor` entry, which also loads every bundled language and service. Workers are files:
 * `getWorker` with Vite's `?worker`, never `getWorkerUrl` (Monaco would start a `blob:` script,
 * which the CSP forbids). The keys follow `./keybindings.ts`: no Ctrl+K chords. Every
 * theme change forgets the colours Monaco keeps for marks in the overview ruler: the find
 * matches' (`forgetFindMarkColors`) and those of every model's decorations, the findings' among
 * them (`forgetRulerMarkColors`).
 */
import type { Locale } from "@c4visual/i18n";
import { C4V_LANGUAGE } from "../editor-files";
import { C4V_LANGUAGE_CONFIGURATION, c4visualLanguage } from "./c4v-highlighting";

export type MonacoApi = typeof import("monaco-editor/editor/editor.api");

export interface LoadedMonaco {
  readonly monaco: MonacoApi;
  /** The language Monaco's own texts are in, for the rest of the page's life. */
  readonly locale: Locale;
}

let loading: Promise<LoadedMonaco> | undefined;

/**
 * Monaco with the `.c4v` language registered; the first call's `locale` decides its texts. A load
 * that failed (a chunk did not download) is not kept: the next call tries again.
 */
export function loadMonaco(locale: Locale): Promise<LoadedMonaco> {
  loading ??= load(locale).catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

/**
 * Monaco cancels promises that nobody waits for, e.g. when the file under an open reference peek
 * changes. Its `CancellationError` (name and message `Canceled`) then reaches the page as
 * an unhandled rejection; VS Code ignores those, and so does the page. Other rejections stay.
 */
export function isMonacoCancellation(reason: unknown): boolean {
  return reason instanceof Error && reason.name === "Canceled" && reason.message === "Canceled";
}

/**
 * Monaco's shared decoration options of the find matches that mark the overview ruler
 * (`FindDecorations`, 0.57).
 */
export const FIND_MARK_DECORATIONS = [
  "_CURRENT_FIND_MATCH_DECORATION",
  "_FIND_MATCH_DECORATION",
  "_FIND_MATCH_ONLY_OVERVIEW_DECORATION",
] as const;

/** One of them, as far as this module reads it. */
export interface FindMarkDecoration {
  readonly overviewRuler?: { invalidateCachedColor(): void } | null;
}

/**
 * Forgets the colour of the find matches' marks in the overview ruler. Monaco 0.57 resolves it
 * from the theme once and keeps it on those shared options; a theme change resets it only on the
 * decorations a model has at that moment. With no match shown then, the next matches' marks came
 * in the previous theme's `connector`. A Monaco without one of the options is left as
 * it is (`test/editor-monaco.test.ts` names them against the Monaco in use).
 */
export function forgetFindMarkColors(
  decorations: Partial<
    Readonly<Record<(typeof FIND_MARK_DECORATIONS)[number], FindMarkDecoration>>
  >,
): void {
  for (const name of FIND_MARK_DECORATIONS)
    decorations[name]?.overviewRuler?.invalidateCachedColor();
}

/** A model, as far as this module reads it: its decorations that mark the overview ruler. */
export interface RulerMarkModel {
  getOverviewRulerDecorations(): readonly {
    readonly options: { readonly overviewRuler?: object | null };
  }[];
}

/**
 * Forgets the colour of every decoration's mark in the overview ruler, for all models. Monaco
 * 0.57 keeps it on the decoration's options from the first draw, and a theme change resets it
 * only for the model an editor shows then. The session keeps one model per file, so a file with
 * findings that was not the open one at the change came back with their marks in the previous
 * theme's `error-line`, `warning-line` or `info-line`, until its findings were published again.
 * The method is not in Monaco's typings; an option without it is left as it is.
 */
export function forgetRulerMarkColors(models: readonly RulerMarkModel[]): void {
  for (const model of models)
    for (const { options } of model.getOverviewRulerDecorations()) {
      const mark: { invalidateCachedColor?: unknown } | null | undefined = options.overviewRuler;
      if (typeof mark?.invalidateCachedColor === "function") mark.invalidateCachedColor();
    }
}

/** Whether the page ignores Monaco's cancellations already (a failed load runs `load` again). */
let ignoring = false;

function ignoreCancellations(): void {
  if (ignoring) return;
  ignoring = true;
  globalThis.addEventListener?.("unhandledrejection", (event: PromiseRejectionEvent) => {
    if (isMonacoCancellation(event.reason)) event.preventDefault();
  });
}

async function load(locale: Locale): Promise<LoadedMonaco> {
  ignoreCancellations();
  // English needs no file.
  if (locale === "de") await import("monaco-editor/nls/lang/de");
  await import("./features");
  const [
    monaco,
    { default: EditorWorker },
    { KeybindingsRegistry },
    { OS },
    { editorKeybindingRules },
    { FindDecorations },
    { StandaloneServices },
    { IStandaloneThemeService },
  ] = await Promise.all([
    import("monaco-editor/editor/editor.api"),
    import("monaco-editor/editor/editor.worker?worker"),
    import("monaco-editor/platform/keybinding/common/keybindingsRegistry"),
    import("monaco-editor/base/common/platform"),
    import("./keybindings"),
    import("monaco-editor/editor/contrib/find/browser/findDecorations"),
    import("monaco-editor/editor/standalone/browser/standaloneServices"),
    import("monaco-editor/editor/standalone/common/standaloneTheme"),
  ]);
  (globalThis as { MonacoEnvironment?: object }).MonacoEnvironment = {
    getWorker: () => new EditorWorker(),
  };
  // No Ctrl+K chords (the palette's key), fold and unfold all without one.
  monaco.editor.addKeybindingRules(
    editorKeybindingRules(monaco, KeybindingsRegistry.getDefaultKeybindings(), OS === 2),
  );
  // Every theme this page shows: the editor's and the conflict dialog's, light, dark, branding.
  StandaloneServices.get(IStandaloneThemeService).onDidColorThemeChange(() => {
    forgetFindMarkColors(FindDecorations);
    forgetRulerMarkColors(monaco.editor.getModels());
  });
  monaco.languages.register({ id: C4V_LANGUAGE, extensions: [".c4v"], aliases: ["c4v"] });
  monaco.languages.setMonarchTokensProvider(C4V_LANGUAGE, c4visualLanguage());
  monaco.languages.setLanguageConfiguration(C4V_LANGUAGE, C4V_LANGUAGE_CONFIGURATION);
  return { monaco, locale };
}
