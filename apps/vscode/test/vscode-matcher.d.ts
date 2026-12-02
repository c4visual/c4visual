// VS Code's own matcher of document selectors, as Monaco ships it (`monaco-editor`, a test-only
// devDependency at apps/web's version): `languages.match` scores a document against a selector with
// it. Monaco has no types for this path; the shape below is the one `score` reads.
declare module "monaco-editor/editor/common/languageSelector" {
  interface MatcherFilter {
    readonly scheme?: string;
    readonly language?: string;
    readonly pattern?: string | { readonly base: string; readonly pattern: string };
  }
  export function score(
    selector: MatcherFilter | readonly MatcherFilter[],
    candidateUri: { readonly scheme: string; readonly fsPath: string },
    candidateLanguage: string,
    candidateIsSynchronized: boolean,
    candidateNotebookUri: undefined,
    candidateNotebookType: undefined,
  ): number;
}
