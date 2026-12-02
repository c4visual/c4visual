// The lexer's guards against hostile files. A `.c4v` file reaches the compile from an
// upload, a push or an editor: it may be built to make the lexer or the parser slow or to
// overflow the stack, and the same file must give the same result in every runtime (the server's
// workers, the CLI, a browser worker, VS Code; invariant 2). Three guards, all on the tokens:
//
// - A block comment that is never closed runs to the end of the file as one token and is one
//   syntax error at its `/*`. Langium's regular expression for the terminal fails at such a `/*`
//   only after it has read to the end of the file, and the lexer then tried again at the next
//   `/*`: quadratic time (240 KB of `/* ` took 7 s).
// - A string literal (`"…"`) is matched by a scan of its characters, never by the grammar's
//   regular expression: that keeps one backtracking entry per character, and the engine ran out
//   of stack on a long literal at a length that depends on the runtime (V8: about 5 million
//   characters, C4V-SYN-006 for the whole file).
// - Blocks nest at most `MAX_BLOCK_DEPTH` deep. The parser descends one rule per nested block
//   (`capability` in `capability`), so a few kilobytes of nested blocks overflowed its stack, at a
//   depth that depends on the runtime's stack size. The tokens end before the block that is one
//   too deep, and the file has one error there.
// - The parentheses of a `formula` (spec 1.1) nest at most `MAX_PARENTHESIS_DEPTH` deep, for the
//   same reason: the parser descends three rules per `(`. The tokens end before the `(` that is
//   one too deep, with one error there (C4V-SYN-007).
//
// One more pass keeps spec 1.0's view of the operators `+ - * / ( )` (spec 1.1 adds them for
// `formula` only): outside a formula they are unknown characters as before (C4V-SYN-003), so a
// hyphen still cuts an id (`it-ops`, `recovered-names.ts`) and a 1.0 file keeps its findings.
// - `MAX_SYNTAX_DIAGNOSTICS` (in `syntax-errors.ts`) bounds what one file reports.

import {
  DefaultLexer,
  DefaultTokenBuilder,
  type GrammarAST,
  type LexerResult,
  type LexingDiagnostic,
  type TokenizeOptions,
} from "langium";
import { NESTED_TOO_DEEP, PARENTHESES_TOO_DEEP } from "./diagnostic.js";

/**
 * How deep blocks (`{` … `}`) may nest in one file. Only capabilities nest in themselves, and
 * the capability trees of real companies have 3 to 5 levels; every other block nests a handful of
 * levels by the grammar. One block more is C4V-SYN-005 (spec §2).
 */
export const MAX_BLOCK_DEPTH = 32;

/**
 * How deep the parentheses of a `formula` (spec 1.1) may nest in one file: the block limit (a
 * formula of real KPIs nests two or three levels). One `(` more is C4V-SYN-007 (spec §2).
 */
export const MAX_PARENTHESIS_DEPTH = MAX_BLOCK_DEPTH;

/** The message of the lexer error at an unclosed block comment's `/*`: C4V-SYN-001. */
export const UNCLOSED_COMMENT = "unclosed block comment";

const BLOCK_COMMENT = "ML_COMMENT";
const STRING = "STRING";
const COMMENT_START = "/*";
const COMMENT_END = "*/";

// Chevrotain's types, derived from Langium's public API: this package does not depend on Chevrotain.
type Token = LexerResult["tokens"][number];
type TokenType = Token["tokenType"];

/**
 * A block comment at `offset`, or `null`: from `/*` to the next `*\/`, or without one to the end
 * of the text. One search for the end, so a text of unclosed comments is read once.
 */
function blockComment(text: string, offset: number): [string] | null {
  if (!text.startsWith(COMMENT_START, offset)) return null;
  const end = text.indexOf(COMMENT_END, offset + COMMENT_START.length);
  return [end < 0 ? text.slice(offset) : text.slice(offset, end + COMMENT_END.length)];
}

const QUOTE = 0x22; // "
const BACKSLASH = 0x5c;
const LINE_FEED = 0x0a;
const CARRIAGE_RETURN = 0x0d;

/** The line terminators of a regular expression's `.`, which never matches one. */
function isLineTerminator(code: number): boolean {
  return code === LINE_FEED || code === CARRIAGE_RETURN || code === 0x2028 || code === 0x2029;
}

/**
 * A string literal at `offset`, or `null`: what the grammar's `STRING` matches there, found by
 * one scan. A backslash takes the next character with it unless that is a line terminator; a raw
 * line feed or carriage return ends the scan without a literal (C4V-SYN-001 at the quote).
 */
export function stringLiteral(text: string, offset: number): [string] | null {
  if (text.charCodeAt(offset) !== QUOTE) return null;
  for (let index = offset + 1; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code === QUOTE) return [text.slice(offset, index + 1)];
    if (code === LINE_FEED || code === CARRIAGE_RETURN) return null;
    if (code === BACKSLASH) {
      if (index + 1 >= text.length || isLineTerminator(text.charCodeAt(index + 1))) return null;
      index++;
    }
  }
  return null;
}

function isUnclosed(comment: Token): boolean {
  const { image } = comment;
  return image.length < COMMENT_START.length + COMMENT_END.length || !image.endsWith(COMMENT_END);
}

/**
 * Langium's tokens, with the block comment matched by {@link blockComment} and the string literal
 * by {@link stringLiteral}.
 */
export class C4visualTokenBuilder extends DefaultTokenBuilder {
  protected override buildTerminalToken(terminal: GrammarAST.TerminalRule): TokenType {
    const token = super.buildTerminalToken(terminal);
    if (terminal.name === STRING) {
      // A string holds no raw line break; its first character is always `"`.
      return { ...token, PATTERN: stringLiteral, LINE_BREAKS: false, START_CHARS_HINT: ['"'] };
    }
    if (terminal.name !== BLOCK_COMMENT) return token;
    return {
      ...token,
      PATTERN: blockComment,
      LINE_BREAKS: true,
      // Keeps the lexer's first-character index: a function pattern has no pattern to read.
      START_CHARS_HINT: ["/"],
    };
  }
}

/**
 * Langium's lexer with the guards of this file: an unclosed block comment is one error, and the
 * tokens end before a block nested deeper than {@link MAX_BLOCK_DEPTH} or a parenthesis nested
 * deeper than {@link MAX_PARENTHESIS_DEPTH}.
 */
export class C4visualLexer extends DefaultLexer {
  override tokenize(text: string, options?: TokenizeOptions): LexerResult {
    const result = super.tokenize(text, options);
    const operatorErrors = unknownOperators(result.tokens);
    const lexerErrors = mergeUnknownRuns(result.errors, operatorErrors);
    const diagnostics: LexingDiagnostic[] = [];
    const tooDeep = firstNestedTooDeep(result.tokens);
    if (tooDeep !== undefined) {
      const token = result.tokens[tooDeep.index] as Token;
      // The parser never sees the block: what it has read so far stays, as after a syntax error.
      result.tokens.length = tooDeep.index;
      // The error's message is its diagnostic code: `syntaxDiagnostics` tells it by that.
      diagnostics.push(errorAt(token, 1, tooDeep.code));
    }
    // Only the last hidden token can be unclosed: it ends the text.
    const last = result.hidden.at(-1);
    if (last !== undefined && last.tokenType.name === BLOCK_COMMENT && isUnclosed(last)) {
      diagnostics.push(errorAt(last, COMMENT_START.length, UNCLOSED_COMMENT));
    }
    if (diagnostics.length === 0 && operatorErrors.length === 0) return result;
    return { ...result, errors: [...lexerErrors, ...diagnostics] };
  }
}

/** The operators of a `formula` (spec 1.1): tokens only there. */
const OPERATORS: ReadonlySet<string> = new Set(["+", "-", "*", "/", "(", ")"]);

const WORD = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A token that can be a formula's operand: a name (an id or a keyword word), a number, a text. */
function isOperand(name: string): boolean {
  return name === "INT" || name === "DECIMAL" || name === "STRING" || WORD.test(name);
}

/**
 * Takes the operators that stand outside a formula out of `tokens` and returns an unknown
 * character error for each run of them, as spec 1.0's lexer reported them. A formula runs from
 * its `formula` keyword over alternating operands (a name, a dot path, a number) and operators,
 * parentheses anywhere; it ends at the first token that cannot continue it (the next statement,
 * `}`). Operators inside a formula stay tokens even where the formula is malformed (`a * / b`), so
 * the parser reports those (C4V-SYN-001). One pass, no recursion.
 */
function unknownOperators(tokens: Token[]): LexingDiagnostic[] {
  const errors: LexingDiagnostic[] = [];
  let state: "outside" | "operand" | "after" | "dot" = "outside";
  let kept = 0;
  for (const token of tokens) {
    const name = token.tokenType.name;
    if (state === "operand") {
      if (OPERATORS.has(name)) state = "operand";
      else state = isOperand(name) ? "after" : "outside";
    } else if (state === "after") {
      if (name === ".") state = "dot";
      else if (name === ")") state = "after";
      else state = OPERATORS.has(name) ? "operand" : "outside";
    } else if (state === "dot") {
      state = WORD.test(name) ? "after" : "outside";
    }
    if (state === "outside") {
      if (name === "formula") {
        state = "operand";
      } else if (OPERATORS.has(name)) {
        const previous = errors.at(-1);
        const length = token.endOffset === undefined ? 1 : token.endOffset - token.startOffset + 1;
        if (previous !== undefined && previous.offset + previous.length === token.startOffset) {
          previous.length += length;
        } else {
          errors.push(errorAt(token, length, UNKNOWN_OPERATOR));
        }
        continue;
      }
    }
    tokens[kept++] = token;
  }
  tokens.length = kept;
  return errors;
}

/**
 * Joins each operator error with the lexer's own unknown character errors that touch it, so a run
 * such as `+%` stays one error with its full text, as in spec 1.0. The lexer's message wins.
 */
function mergeUnknownRuns(
  errors: readonly LexingDiagnostic[],
  operators: readonly LexingDiagnostic[],
): LexingDiagnostic[] {
  if (operators.length === 0) return [...errors];
  const sorted = [...errors, ...operators].sort((a, b) => a.offset - b.offset);
  const merged: LexingDiagnostic[] = [];
  for (const error of sorted) {
    const previous = merged.at(-1);
    if (
      previous !== undefined &&
      previous.offset + previous.length === error.offset &&
      (previous.message === UNKNOWN_OPERATOR || error.message === UNKNOWN_OPERATOR)
    ) {
      merged[merged.length - 1] = {
        ...previous,
        length: previous.length + error.length,
        message: previous.message === UNKNOWN_OPERATOR ? error.message : previous.message,
      };
    } else merged.push(error);
  }
  return merged;
}

/**
 * The message of the lexer error at an operator outside a formula: an unknown character
 * (C4V-SYN-003), as in spec 1.0.
 */
const UNKNOWN_OPERATOR = "unexpected character outside a formula";

/**
 * The index of the first `{` that opens a block deeper than {@link MAX_BLOCK_DEPTH}, or of the
 * first `(` deeper than {@link MAX_PARENTHESIS_DEPTH}, with its code (C4V-SYN-005, C4V-SYN-007).
 * Blocks and parentheses are counted apart: each limit bounds the parser's descent on its own.
 */
function firstNestedTooDeep(
  tokens: readonly Token[],
): { readonly index: number; readonly code: string } | undefined {
  let blocks = 0;
  let parentheses = 0;
  for (let index = 0; index < tokens.length; index++) {
    const name = (tokens[index] as Token).tokenType.name;
    // The parser's descent starts again at every formula, and a formula never spans a block.
    if (name === "formula" || name === "{" || name === "}") parentheses = 0;
    if (name === "{") {
      blocks++;
      if (blocks > MAX_BLOCK_DEPTH) return { index, code: NESTED_TOO_DEEP };
    } else if (name === "}" && blocks > 0) blocks--;
    else if (name === "(") {
      parentheses++;
      if (parentheses > MAX_PARENTHESIS_DEPTH) return { index, code: PARENTHESES_TOO_DEEP };
    } else if (name === ")" && parentheses > 0) parentheses--;
  }
  return undefined;
}

function errorAt(token: Token, length: number, message: string): LexingDiagnostic {
  return {
    offset: token.startOffset,
    line: token.startLine ?? 1,
    column: token.startColumn ?? 1,
    length,
    message,
    severity: "error",
  };
}
