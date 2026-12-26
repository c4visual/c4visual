// Names the parser did not read as the author wrote them (spec §14 step 2). After a syntax error,
// error recovery still fills in a declaration's `name`, but with a fragment of the written word
// (`st` of `stück`, `a` of `a-b`) or with the word behind a skipped token (`fast` of `2fast`, the
// `material` of the next line after a lone `system`). The builder leaves such declarations out,
// like the ones without any identifier.

import type { ElementKey } from "@c4visual/model";
import { type AstNode, CstUtils, GrammarUtils } from "langium";
import { elementKeyOf, enclosingDeclaration } from "./names.js";

/** A letter, digit or `_` at the start of the text: a word goes on (`ck` behind the `ü` of `stück`). */
const WORD_CHARACTER = /^[\p{L}\p{N}_]/u;

/** Offsets `[start, end)` in the file's text. */
interface Span {
  readonly start: number;
  readonly end: number;
}

/**
 * True for a node whose identifier (`property`: `name`, for a `propertyScale` its `property`) is
 * not what the author wrote:
 *
 * - it touches unknown characters that cut a word: a lexer error directly before it, or directly
 *   after it when the unknown characters start with a letter or digit or a letter, digit or `_`
 *   follows them. `stück` lexes as `st`, the unknown `ü`, and `ck`; `menü` as `men` and the
 *   unknown `ü`; `a-b` as `a`, the unknown `-`, and `b`; `§mes` as the unknown `§` and `mes`.
 *   Unknown characters that are no letter or digit and end the word leave it the author's: `crm;`
 *   and `mes“` declare `crm` and `mes`, so references to them resolve to an element;
 * - the parser skipped a token to reach it (single-token deletion): `system 2fast "x"` skips the
 *   `2` and takes `fast`; a lone `system` skips the next line's keyword and takes that
 *   declaration's id. The skipped token is no leaf of the syntax tree, so its parser error lies
 *   between the identifier and the leaf before it.
 *
 * Reads the lexer and parser errors from the document of the node's file, so the node must come
 * from a Langium document (`linkWorkspace`, the workspace session, the language server); for a
 * tree without one (`parseSource`) the answer is `false`. Compute it once per file.
 */
export function recoveredNames(root: AstNode): (node: AstNode, property?: string) => boolean {
  const parseResult = root.$document?.parseResult;
  if (parseResult === undefined) return () => false;
  const unknown: Span[] = [
    ...parseResult.lexerErrors,
    ...(parseResult.lexerReport?.diagnostics ?? []),
  ].map((error) => ({ start: error.offset, end: error.offset + error.length }));
  const skipped = parseResult.parserErrors
    .map((error) => error.token.startOffset)
    .filter((offset) => Number.isFinite(offset));
  if (unknown.length === 0 && skipped.length === 0) return () => false;
  const text = root.$document?.textDocument.getText() ?? "";
  /**
   * Unknown characters after an identifier cut it when they are letters or digits themselves
   * (the `ü` of `menü`) or the word goes on behind them (the `ck` behind the `ü` of `stück`).
   */
  const cuts = (span: Span) =>
    WORD_CHARACTER.test(text.slice(span.start, span.start + 2)) ||
    WORD_CHARACTER.test(text.slice(span.end, span.end + 2));
  // Looked up once per file, so each identifier costs O(log errors), not a scan of every error.
  const unknownEnds = new Set(unknown.map((span) => span.end));
  const cuttingStarts = new Set(unknown.filter(cuts).map((span) => span.start));
  const skippedSorted = [...skipped].sort((a, b) => a - b);
  return (node, property = "name") => {
    const cst = node.$cstNode;
    const name = cst === undefined ? undefined : GrammarUtils.findNodeForProperty(cst, property);
    if (name === undefined) return false;
    if (unknownEnds.has(name.offset) || cuttingStarts.has(name.end)) return true;
    // The node before the identifier: the declaration's keyword (`system`, `step`, …).
    const previous = CstUtils.getPreviousNode(name, false);
    if (previous === undefined) return false;
    const first = skippedSorted[firstAtOrAfter(skippedSorted, previous.end)];
    return first !== undefined && first < name.offset;
  };
}

/** The index of the first value of the ascending `values` at or after `offset` (binary search). */
export function firstAtOrAfter(values: readonly number[], offset: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((values[middle] as number) < offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * The key of the element a finding at `node` is about: the nearest enclosing declaration.
 * `undefined` when that declaration, or one around it, has an id that error recovery made up
 * (`recovered`, the file's {@link recoveredNames}): the builder leaves it out with everything
 * inside it, so the key names no element, as for a declaration without an identifier.
 */
export function findingTarget(
  node: AstNode,
  recovered: (node: AstNode) => boolean,
): ElementKey | undefined {
  const declaration = enclosingDeclaration(node);
  const key = declaration === undefined ? undefined : elementKeyOf(declaration);
  if (key === undefined) return undefined;
  for (let current: AstNode | undefined = declaration; current; current = current.$container) {
    if (recovered(current)) return undefined;
  }
  return key;
}
