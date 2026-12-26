import type { ElementKey } from "@c4visual/model";
import { type AstNode, AstUtils, GrammarUtils, type LangiumDocument } from "langium";
import * as ast from "./generated/ast.js";
import { elementKeyOf } from "./names.js";
import type { ParsedFile } from "./parse.js";
import { firstAtOrAfter } from "./recovered-names.js";

type ParseResult = LangiumDocument["parseResult"];

/**
 * Whether the parser or the lexer reported an error in a document of the file, so error recovery may
 * have lost one of its statements: what then seems missing is not, and that error is the finding.
 *
 * The token before an error counts too. At the end of the file the error has no offset of its own,
 * and a document whose name is no string (`document d Bestellen {`) ends for the parser before the
 * error. A document closed by its `}` lost nothing to an error behind it.
 */
export function lostStatements({
  parserErrors,
  lexerErrors,
}: Pick<ParseResult, "parserErrors" | "lexerErrors">): (node: ast.Document) => boolean {
  const ascending = (offsets: readonly (number | undefined)[]) =>
    offsets
      .filter((offset): offset is number => offset !== undefined && Number.isFinite(offset))
      .sort((a, b) => a - b);
  const errors = ascending([
    ...parserErrors.map((error) => error.token.startOffset),
    ...lexerErrors.map((error) => error.offset),
  ]);
  const before = ascending(
    parserErrors.map(
      (error) =>
        (error as { readonly previousToken?: { readonly startOffset: number } }).previousToken
          ?.startOffset,
    ),
  );
  const someIn = (offsets: readonly number[], start: number, end: number) => {
    const first = offsets[firstAtOrAfter(offsets, start)];
    return first !== undefined && first < end;
  };
  return (node) => {
    const cst = node.$cstNode;
    if (cst === undefined) return true;
    const brace = GrammarUtils.findNodeForKeyword(cst, "}");
    return (
      someIn(errors, cst.offset, cst.end) || someIn(before, cst.offset, brace?.offset ?? cst.end)
    );
  };
}

/** The documents of linked files that may have lost a statement to a syntax error, by key. */
export function documentsWithLostStatements(files: readonly ParsedFile[]): ReadonlySet<ElementKey> {
  const keys = new Set<ElementKey>();
  for (const { ast: root } of files) {
    const result = (root as AstNode).$document?.parseResult;
    if (result === undefined || result.parserErrors.length + result.lexerErrors.length === 0)
      continue;
    const lost = lostStatements(result);
    for (const node of AstUtils.streamAst(root)) {
      if (!ast.isDocument(node) || !lost(node)) continue;
      const key = elementKeyOf(node);
      if (key !== undefined) keys.add(key);
    }
  }
  return keys;
}
