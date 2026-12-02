// The text of a parsed `.c4v` file as the edit primitives see it: lines, offsets, the file's line
// break and indentation unit, and where its comments are. Edits follow what the author wrote;
// nothing here formats.

import { type AstNode, type CstNode, CstUtils, type RootCstNode } from "langium";
import type { SourcePosition, SourceRange } from "../diagnostic.js";
import * as ast from "../generated/ast.js";
import { lineStarts } from "./text-edit.js";

/** The indentation unit of a file without indented lines: two spaces, as in the example. */
export const DEFAULT_INDENT_UNIT = "  ";

/** A comment's offsets, end exclusive. */
export interface CommentSpan {
  readonly start: number;
  readonly end: number;
}

/** What follows an offset on its line. */
export type RestOfLine = "blank" | "comment" | "code";

/** The text of one parsed file, with the measures the edit primitives need. */
export class SourceText {
  readonly text: string;
  /** The file's line break: the first one written (`\r\n`, `\n` or `\r`), `\n` if it has none. */
  readonly eol: string;
  /**
   * The file's indentation unit: a tab if most indented lines start with one, else the most
   * frequent step by which a line is indented deeper than the line before (ties: the smaller),
   * `DEFAULT_INDENT_UNIT` if no line is indented.
   */
  readonly unit: string;
  private readonly starts: readonly number[];
  private readonly comments: readonly CommentSpan[];

  constructor(text: string, comments: readonly CommentSpan[] = []) {
    this.text = text;
    this.starts = lineStarts(text);
    this.eol = /\r\n|\n|\r/.exec(text)?.[0] ?? "\n";
    this.unit = indentUnitOf(text);
    this.comments = [...comments].sort((a, b) => a.start - b.start);
  }

  get lineCount(): number {
    return this.starts.length;
  }

  /** The zero-based line of an offset. */
  lineAt(offset: number): number {
    let low = 0;
    let high = this.starts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((this.starts[middle] ?? 0) <= offset) low = middle;
      else high = middle - 1;
    }
    return low;
  }

  /** The offset where a line starts. */
  lineStart(line: number): number {
    return this.starts[line] ?? this.text.length;
  }

  /** The offset where a line's content ends, before its line break. */
  lineEnd(line: number): number {
    const next = this.starts[line + 1];
    if (next === undefined) return this.text.length;
    return next - (this.text[next - 2] === "\r" && this.text[next - 1] === "\n" ? 2 : 1);
  }

  /** The offset after a line's line break; the text's end for the last line. */
  nextLineStart(line: number): number {
    return this.starts[line + 1] ?? this.text.length;
  }

  positionAt(offset: number): SourcePosition {
    const line = this.lineAt(offset);
    return { line, character: offset - this.lineStart(line) };
  }

  /** The offset of a position (the inverse of `positionAt`). */
  offsetAt(position: SourcePosition): number {
    return this.lineStart(position.line) + position.character;
  }

  rangeOf(start: number, end: number): SourceRange {
    return { start: this.positionAt(start), end: this.positionAt(end) };
  }

  /** The spaces and tabs that start the line of `offset`. */
  indentationAt(offset: number): string {
    const start = this.lineStart(this.lineAt(offset));
    return /^[ \t]*/.exec(this.text.slice(start, this.lineEnd(this.lineAt(offset))))?.[0] ?? "";
  }

  /** `true` if only spaces and tabs come before `offset` on its line. */
  startsLine(offset: number): boolean {
    return /^[ \t]*$/.test(this.text.slice(this.lineStart(this.lineAt(offset)), offset));
  }

  /**
   * What follows `offset` on its line: nothing but spaces and tabs (`blank`), comments that end
   * on the line (`comment`), or anything else (`code`).
   */
  restOfLine(offset: number): RestOfLine {
    const end = this.lineEnd(this.lineAt(offset));
    let position = this.skipSpaces(offset);
    let kind: RestOfLine = "blank";
    while (position < end) {
      const comment = this.commentAt(position);
      if (comment === undefined || comment.end > end) return "code";
      kind = "comment";
      position = this.skipSpaces(comment.end);
    }
    return kind;
  }

  /** The offset after the spaces and tabs at `offset`. */
  skipSpaces(offset: number): number {
    let position = offset;
    while (this.text[position] === " " || this.text[position] === "\t") position++;
    return position;
  }

  /** The offset of the spaces and tabs that end right at `offset`. */
  skipSpacesBack(offset: number): number {
    let position = offset;
    while (this.text[position - 1] === " " || this.text[position - 1] === "\t") position--;
    return position;
  }

  /** The offset after the whitespace (also line breaks) at `offset`. */
  skipWhitespace(offset: number): number {
    let position = offset;
    while (position < this.text.length && /\s/.test(this.text[position] ?? "")) position++;
    return position;
  }

  /** The offset of the whitespace (also line breaks) that ends right at `offset`. */
  skipWhitespaceBack(offset: number): number {
    let position = offset;
    while (position > 0 && /\s/.test(this.text[position - 1] ?? "")) position--;
    return position;
  }

  /** The comment that starts at `offset`, if any. */
  commentAt(offset: number): CommentSpan | undefined {
    return this.comments.find((comment) => comment.start === offset);
  }

  /** The comments that lie wholly between `start` and `end`, in source order. */
  commentsIn(start: number, end: number): CommentSpan[] {
    return this.comments.filter((comment) => comment.start >= start && comment.end <= end);
  }

  /** `true` for a line comment (`// …`), which only a line break ends. */
  isLineComment(comment: CommentSpan): boolean {
    return this.text.startsWith("//", comment.start);
  }

  /** The comment that ends right at `offset`, if any. */
  commentEndingAt(offset: number): CommentSpan | undefined {
    return this.comments.find((comment) => comment.end === offset);
  }

  /**
   * The start of the own-line comments directly above `offset` (a line that holds `offset` must
   * start with it): comment lines without a blank line in between, each comment alone on its
   * lines. `offset` itself if there are none.
   */
  leadingCommentsStart(offset: number): number {
    let start = offset;
    for (;;) {
      const before = this.skipWhitespaceBack(start);
      const comment = this.commentEndingAt(before);
      if (comment === undefined) return start;
      // Only line breaks and indentation between, and at most one line break: no blank line.
      const gap = this.text.slice(comment.end, start);
      if ((gap.match(/\r\n|\n|\r/g) ?? []).length !== 1) return start;
      if (!this.startsLine(comment.start)) return start;
      start = comment.start;
    }
  }
}

const sourceTexts = new WeakMap<RootCstNode, SourceText>();

/** The `SourceText` of the file that holds `node` (cached per syntax tree). */
export function sourceTextOf(node: AstNode): SourceText {
  const root = rootOf(node);
  let source = sourceTexts.get(root);
  if (source === undefined) {
    const comments = CstUtils.flattenCst(root)
      .filter((leaf) => leaf.hidden && /^\/[/*]/.test(leaf.text))
      .map((leaf) => ({ start: leaf.offset, end: leaf.end }))
      .toArray();
    source = new SourceText(root.fullText, comments);
    sourceTexts.set(root, source);
  }
  return source;
}

/** Start and end offset of a node; a `local` declaration starts at its `local` keyword. */
export interface Span {
  readonly start: number;
  readonly end: number;
}

/** The node's span: its CST offsets, from the `local` keyword for a `local` declaration. */
export function spanOf(node: AstNode): Span {
  const cst = cstOf(node);
  if (ast.isDepartment(node.$container) && node.$containerProperty === "locals") {
    const keyword = CstUtils.getPreviousNode(cst, false);
    if (keyword?.text === "local") return { start: keyword.offset, end: cst.end };
  }
  return { start: cst.offset, end: cst.end };
}

/** The node's concrete syntax; throws for nodes without one (a plan bug). */
export function cstOf(node: AstNode): CstNode {
  const cst = node.$cstNode;
  if (cst === undefined) throw new Error(`${node.$type} has no syntax node`);
  return cst;
}

function rootOf(node: AstNode): RootCstNode {
  return cstOf(node).root;
}

/** See `SourceText.unit`. */
function indentUnitOf(text: string): string {
  const indents = text
    .split(/\r\n|\n|\r/)
    .filter((line) => line.trim() !== "")
    .map((line) => /^[ \t]*/.exec(line)?.[0] ?? "");
  const indented = indents.filter((indent) => indent !== "");
  if (indented.length === 0) return DEFAULT_INDENT_UNIT;
  const tabs = indented.filter((indent) => indent.startsWith("\t")).length;
  if (tabs * 2 > indented.length) return "\t";
  const steps = new Map<number, number>();
  let previous = 0;
  for (const indent of indents) {
    if (indent.includes("\t")) {
      previous = -1;
      continue;
    }
    if (previous >= 0 && indent.length > previous) {
      const step = indent.length - previous;
      steps.set(step, (steps.get(step) ?? 0) + 1);
    }
    previous = indent.length;
  }
  let best = 0;
  let count = 0;
  for (const [step, seen] of steps) {
    if (seen > count || (seen === count && step < best)) [best, count] = [step, seen];
  }
  return best === 0 ? DEFAULT_INDENT_UNIT : " ".repeat(best);
}
