// Monaco modules the editor reads that its ESM build ships untyped: the registry of the
// default keybindings, after `features.ts` registered them, and the platform Monaco decoded them
// for (`OS`: 1 Windows, 2 Macintosh, 3 Linux). `keybindings.ts` removes the Ctrl+K chords from them.
declare module "monaco-editor/platform/keybinding/common/keybindingsRegistry" {
  /** One key: a `KeyCodeChord` has `keyCode`, a `ScanCodeChord` has none. */
  export interface DefaultKeybindingChord {
    readonly ctrlKey: boolean;
    readonly shiftKey: boolean;
    readonly altKey: boolean;
    readonly metaKey: boolean;
    readonly keyCode?: number;
  }
  export interface DefaultKeybinding {
    readonly keybinding: { readonly chords: readonly DefaultKeybindingChord[] } | null;
    readonly command: string | null;
  }
  export const KeybindingsRegistry: {
    getDefaultKeybindings(): DefaultKeybinding[];
  };
}

declare module "monaco-editor/base/common/platform" {
  export const OS: 1 | 2 | 3;
}

// The theme service behind `monaco.editor.setTheme` and the find matches' shared decoration
// options: `load-monaco.ts` forgets the overview ruler colour they keep when the theme
// changes (`forgetFindMarkColors`).
declare module "monaco-editor/editor/standalone/common/standaloneTheme" {
  export interface StandaloneThemeService {
    onDidColorThemeChange(listener: () => void): { dispose(): void };
  }
  export const IStandaloneThemeService: { readonly __service: StandaloneThemeService };
}

declare module "monaco-editor/editor/standalone/browser/standaloneServices" {
  export const StandaloneServices: {
    get<T>(id: { readonly __service: T }): T;
  };
}

declare module "monaco-editor/editor/contrib/find/browser/findDecorations" {
  /** A shared decoration option; `overviewRuler` keeps the colour it resolved from the theme. */
  export interface SharedDecorationOptions {
    readonly overviewRuler: {
      getColor(theme: { readonly type: string; getColor(id: string): unknown }): string;
      invalidateCachedColor(): void;
    } | null;
  }
  export const FindDecorations: {
    readonly _CURRENT_FIND_MATCH_DECORATION: SharedDecorationOptions;
    readonly _FIND_MATCH_DECORATION: SharedDecorationOptions;
    readonly _FIND_MATCH_ONLY_OVERVIEW_DECORATION: SharedDecorationOptions;
  };
}
