// Monaco's own URI class, untyped as a module of its ESM build (`monaco-editor/base/common/uri`):
// the class `monaco.Uri` of the editor API. The language client test builds its fake Monaco's
// model URIs with it.
declare module "monaco-editor/base/common/uri" {
  export const URI: typeof import("monaco-editor/editor/editor.api").Uri;
}
