// Monaco's snippet parser, untyped as a module of its ESM build
// (`monaco-editor/editor/contrib/snippet/browser/snippetParser`): the parser the suggest
// controller's snippet session inserts an `InsertAsSnippet` item with. The language client test
// parses the snippets of the language server with it.
declare module "monaco-editor/editor/contrib/snippet/browser/snippetParser" {
  export interface Marker {
    toString(): string;
  }
  export interface Placeholder extends Marker {
    readonly index: number;
    readonly isFinalTabstop: boolean;
  }
  export interface TextmateSnippet extends Marker {
    readonly placeholders: readonly Placeholder[];
    offset(marker: Marker): number;
  }
  export class SnippetParser {
    /** `$`, `}` and `\` escaped: the text inserted as it is. */
    static escape(value: string): string;
    parse(
      value: string,
      insertFinalTabstop?: boolean,
      enforceFinalTabstop?: boolean,
    ): TextmateSnippet;
  }
}
