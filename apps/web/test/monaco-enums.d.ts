// Monaco's runtime enums, untyped as a module of its ESM build
// (`monaco-editor/editor/common/standalone/standaloneEnums`): the enums `monaco.languages.*` of the
// editor API. The language client test checks the outline's and the highlights' kinds against them.
declare module "monaco-editor/editor/common/standalone/standaloneEnums" {
  type Languages = typeof import("monaco-editor/editor/editor.api").languages;
  export const SymbolKind: Languages["SymbolKind"];
  export const DocumentHighlightKind: Languages["DocumentHighlightKind"];
}
