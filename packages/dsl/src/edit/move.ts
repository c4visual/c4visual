// Moving a declaration to another place (`promoteLocal`: from a department block to the top level
// of a catalog file): its text with its comments, as it will read there. The text is the author's;
// only its indentation follows the new place, and nothing is formatted (ADR-0007).

import { type AstNode, CstUtils } from "langium";
import type { SnippetLine } from "./snippet.js";
import { type SourceText, type Span, sourceTextOf, spanOf } from "./source-text.js";
import { applyTextEdits, lineStarts, type TextEdit } from "./text-edit.js";

/** The indentation unit of the place a moved declaration goes to. */
export interface MoveLayout {
  readonly unit: string;
}

/**
 * What a move takes along: the node, the own-line comments directly above it (its doc comment)
 * and a trailing comment on its last line, when the node has its lines to itself. This is the
 * text that `removeNode(node, { leadingComments: true })` removes.
 */
export function movedSpan(node: AstNode): Span {
  const source = sourceTextOf(node);
  const span = spanOf(node);
  if (!source.startsLine(span.start)) return span;
  const start = source.leadingCommentsStart(span.start);
  if (source.restOfLine(span.end) !== "comment") return { start, end: span.end };
  return { start, end: source.skipSpacesBack(source.lineEnd(source.lineAt(span.end))) };
}

/**
 * The text of `node` (with `movedSpan`'s comments) for the top level of another file, as lines
 * of a snippet at depth 0, after `edits` (edits of the node's file inside the span: rewritten
 * references, an inserted statement; a `local` declaration also loses its `local` keyword).
 *
 * Indentation: every line loses the declaration's own indentation, and an indentation of whole
 * units of the node's file becomes as many units of `layout.unit`. Lines inside a multi-line
 * token (a `"""` text block or a `/* … *\/` comment) move with the line the token starts on when
 * they all start with its indentation, so a text block keeps its value (its common indentation is
 * stripped); otherwise they stay as written. Blank lines become empty; line breaks are the new
 * place's (the caller renders the snippet).
 */
export function movedDeclaration(
  node: AstNode,
  edits: readonly TextEdit[],
  layout: MoveLayout,
): SnippetLine[] {
  const source = sourceTextOf(node);
  const region = movedSpan(node);
  const all = [...edits, ...dropLocalKeyword(source, node)];
  const located = all.map((edit) => ({
    start: source.offsetAt(edit.range.start),
    end: source.offsetAt(edit.range.end),
    newText: edit.newText,
  }));
  for (const edit of located) {
    if (edit.start < region.start || edit.end > region.end) {
      throw new Error("an edit of a moved declaration is outside it");
    }
  }
  const lead = source.startsLine(region.start) ? source.indentationAt(region.start) : "";
  const delta = (offset: number, inclusive: boolean): number =>
    located
      .filter(
        (edit) => edit.end < offset || (edit.end === offset && (inclusive || edit.start < offset)),
      )
      .reduce((sum, edit) => sum + edit.newText.length - (edit.end - edit.start), 0);
  const shift = (offset: number, inclusive: boolean) =>
    lead.length + offset - region.start + delta(offset, inclusive);
  const edited = applyTextEdits(source.text, all);
  const text = lead + edited.slice(region.start, region.end + delta(region.end, true));
  const tokens = multilineTokens(node, region).map((token) => ({
    start: shift(token.start, true),
    end: shift(token.end, false),
  }));
  return reindented(text, tokens, lead, source.unit, layout.unit).map((line) => ({
    depth: 0,
    text: line,
  }));
}

/** The edit that drops the `local` keyword (and the spaces after it) of a `local` declaration. */
function dropLocalKeyword(source: SourceText, node: AstNode): TextEdit[] {
  const span = spanOf(node);
  const start = node.$cstNode?.offset ?? span.start;
  if (start === span.start) return [];
  const end = source.skipSpaces(span.start + "local".length);
  return [{ range: source.rangeOf(span.start, Math.min(end, start)), newText: "" }];
}

/** The tokens inside `region` whose text spans lines: text blocks and block comments. */
function multilineTokens(node: AstNode, region: Span): Span[] {
  const root = node.$cstNode?.root;
  if (root === undefined) return [];
  return CstUtils.flattenCst(root)
    .filter(
      (leaf) =>
        leaf.offset >= region.start && leaf.end <= region.end && /\r\n|\n|\r/.test(leaf.text),
    )
    .map((leaf) => ({ start: leaf.offset, end: leaf.end }))
    .toArray();
}

/** See `movedDeclaration`: the lines of `text` re-indented for the top level. */
function reindented(
  text: string,
  tokens: readonly Span[],
  lead: string,
  from: string,
  to: string,
): string[] {
  const starts = lineStarts(text);
  const lines = text.split(/\r\n|\n|\r/);
  const tokenOf = (line: number): Span | undefined => {
    const start = starts[line] ?? 0;
    return tokens.find((token) => token.start < start && start < token.end);
  };
  const indentation = (line: string) => /^[ \t]*/.exec(line)?.[0] ?? "";
  // The declaration's own indentation: its line's, else (it does not start its line) the
  // smallest of its other lines.
  const base =
    lead !== ""
      ? lead
      : (lines
          .slice(1)
          .filter((line, index) => line.trim() !== "" && tokenOf(index + 1) === undefined)
          .map(indentation)
          .reduce<string | undefined>(
            (smallest, indent) =>
              smallest === undefined || indent.length < smallest.length ? indent : smallest,
            undefined,
          ) ?? "");
  const convert = (indent: string): string => {
    const rest = indent.startsWith(base) ? indent.slice(base.length) : "";
    if (from === to || rest === "" || rest !== from.repeat(rest.length / from.length)) return rest;
    return to.repeat(rest.length / from.length);
  };
  const result: string[] = [];
  for (const [index, line] of lines.entries()) {
    const token = tokenOf(index);
    if (token === undefined) {
      const indent = indentation(line);
      result.push(line.trim() === "" ? "" : convert(indent) + line.slice(indent.length));
      continue;
    }
    // A continuation line of a text block or comment: moves with the token's first line.
    const first = lines[lineAt(starts, token.start)] ?? "";
    const old = indentation(first);
    const indent = convert(old);
    const continuation = lines.filter((_, other) => tokenOf(other) === token);
    if (continuation.every((other) => other.trim() === "" || other.startsWith(old))) {
      result.push(line.trim() === "" ? "" : indent + line.slice(old.length));
    } else {
      result.push(line);
    }
  }
  return result;
}

/** The line of an offset in a text with these line starts. */
function lineAt(starts: readonly number[], offset: number): number {
  let line = 0;
  while (line + 1 < starts.length && (starts[line + 1] ?? 0) <= offset) line++;
  return line;
}
