import { DSL_RESERVED_WORDS, SOFT_KEYWORDS, transliterate } from "@c4visual/model";
import {
  type AstNode,
  type CstNode,
  CstUtils,
  type Grammar,
  GrammarAST,
  isLeafCstNode,
  LangiumParserErrorMessageProvider,
  type Lexer,
  type LexingDiagnostic,
  type ParseResult,
} from "langium";
import {
  type Diagnostic,
  type DiagnosticSeverity,
  NESTED_TOO_DEEP,
  PARENTHESES_TOO_DEEP,
  RESERVED_WORD_AS_ID,
  type SourcePosition,
  type SourceRange,
  SYNTAX_ERROR,
  UNKNOWN_CHARACTER,
  UNREADABLE_FILE,
} from "./diagnostic.js";
import {
  collapseSoftKeywords,
  END_OF_FILE,
  ExpectedTokens,
  IDENTIFIER_LABEL,
  keywordLabel,
} from "./expected-tokens.js";
import { MAX_BLOCK_DEPTH, MAX_PARENTHESIS_DEPTH, UNCLOSED_COMMENT } from "./lexer.js";

/**
 * The syntax diagnostics one file reports at most (spec §15): the first ones by position. A
 * hostile file has one error per few bytes; nobody reads past the first hundred, and every one
 * costs time and memory in each compile, cache entry and answer.
 */
export const MAX_SYNTAX_DIAGNOSTICS = 100;

// Chevrotain types, derived from Langium's public API so that this package needs no direct
// dependency on Chevrotain.
type RecognitionException = ParseResult["parserErrors"][number];
type Token = RecognitionException["token"];
type MismatchOptions = Parameters<
  LangiumParserErrorMessageProvider["buildMismatchTokenMessage"]
>[0];
type NotAllInputOptions = Parameters<
  LangiumParserErrorMessageProvider["buildNotAllInputParsedMessage"]
>[0];
type NoViableAltOptions = Parameters<
  LangiumParserErrorMessageProvider["buildNoViableAltMessage"]
>[0];
type EarlyExitOptions = Parameters<LangiumParserErrorMessageProvider["buildEarlyExitMessage"]>[0];
type TokenType = MismatchOptions["expected"];

/**
 * Keeps Langium's English messages (for logs and Langium's own tooling) and remembers the
 * expected tokens of every error, so that {@link syntaxDiagnostics} can pass them as params.
 *
 * Chevrotain builds the message right before it creates the exception for the same token, so the
 * pair (token, message) identifies the error within one parse. Not beyond it: every error at the end
 * of a file has Chevrotain's one end-of-file token, whatever the file. So {@link collect} runs each
 * parse and hands the expected tokens over to that parse's own exceptions.
 */
export class C4visualParserErrorMessageProvider extends LangiumParserErrorMessageProvider {
  readonly #expected = new WeakMap<RecognitionException, readonly string[]>();
  /** By token and message, what the messages of the running parse expected. */
  readonly #building = new Map<Token, Map<string, readonly string[]>>();
  readonly #tokens: ExpectedTokens;

  constructor(grammar: Grammar) {
    super();
    this.#tokens = new ExpectedTokens(grammar);
  }

  override buildMismatchTokenMessage(options: MismatchOptions): string {
    const message = super.buildMismatchTokenMessage(options);
    const expected = this.#tokens.widen(ruleName(options.ruleName), tokenLabel(options.expected));
    return this.#remember(options.actual, message, expected);
  }

  override buildNotAllInputParsedMessage(options: NotAllInputOptions): string {
    const message = super.buildNotAllInputParsedMessage(options);
    const expected = this.#tokens.widen(ruleName(options.ruleName), END_OF_FILE);
    return this.#remember(options.firstRedundant, message, expected);
  }

  override buildNoViableAltMessage(options: NoViableAltOptions): string {
    const message = super.buildNoViableAltMessage(options);
    const paths = options.expectedPathsPerAlt.flat();
    return this.#remember(options.actual[0], message, firstTokenLabels(paths));
  }

  override buildEarlyExitMessage(options: EarlyExitOptions): string {
    const message = super.buildEarlyExitMessage(options);
    return this.#remember(
      options.actual[0],
      message,
      firstTokenLabels(options.expectedIterationPaths),
    );
  }

  /** Runs one parse and remembers the expected tokens of its errors. Parses do not nest. */
  collect<T extends ParseResult>(parse: () => T): T {
    // Also what a parse outside `collect` (the completion parser) or a throwing one left behind.
    this.#building.clear();
    try {
      const result = parse();
      for (const error of result.parserErrors) {
        const expected = this.#building.get(error.token)?.get(error.message);
        if (expected !== undefined) this.#expected.set(error, expected);
      }
      return result;
    } finally {
      this.#building.clear();
    }
  }

  /**
   * Expected token labels of a parser error, in grammar order; empty if unknown (an error of a
   * parse that {@link collect} did not run).
   */
  expectedTokens(error: RecognitionException): readonly string[] {
    return this.#expected.get(error) ?? [];
  }

  /** Expected token labels where the top level may end: the top-level declarations and `EOF`. */
  topLevelTokens(): readonly string[] {
    return this.#tokens.atEndOfFile();
  }

  #remember(token: Token | undefined, message: string, expected: readonly string[]): string {
    if (token !== undefined) {
      const byMessage = this.#building.get(token) ?? new Map<string, readonly string[]>();
      byMessage.set(message, collapseSoftKeywords(expected));
      this.#building.set(token, byMessage);
    }
    return message;
  }
}

/** The parser services {@link syntaxDiagnostics} uses (`services.parser`). */
export interface SyntaxServices {
  readonly Lexer: Lexer;
  readonly ParserErrorMessageProvider: C4visualParserErrorMessageProvider;
}

/**
 * Maps the lexer and parser errors of one file to diagnostics, sorted by position.
 *
 * `C4V-SYN-003` (unknown character): characters no token of the language starts with, outside
 * strings and comments (`ü` in `stückliste`, `§`, `;`). Params: `found`, the characters; when they
 * are letters inside a word, the optional `suggestion` holds the word transliterated to an
 * identifier (`stueckliste`, see {@link identifierSuggestion}). The parser errors at the rest of
 * such a word (`ckliste`) are left out: the word is reported once, at its unknown letters.
 *
 * `C4V-SYN-001` (syntax error): every other parser error, and a lexer error at an unclosed string
 * or comment (`"`, `/*`). Params: `found` is the offending source text (`EOF` at the end of the
 * file); `expected` lists the tokens the parser would have accepted, comma-separated: keywords
 * quoted (`'{'`), terminals by name (`ID`, `STRING`, `INT`, `TEXT_BLOCK`), and `EOF`. It is never
 * empty: for a lexer error it is what the parser expected at the next token (see
 * {@link skippedTextExpectations}). An unclosed block comment runs to the end of the file and is
 * one error at its `/*`.
 *
 * `C4V-SYN-004` (keyword as ID): a parser error at a reserved word where the parser expected an
 * identifier and no keyword (`masterData vendor "…"`, `uses asset`, `properties { owner "…" }`,
 * see {@link expectsIdentifier}), on the line of the token before it. A keyword that starts a new
 * line after an unfinished statement (a lone `owner` above `category core`) stays C4V-SYN-001
 * with `expected` `ID` (see {@link continuesLine}). Params: `found`, the keyword; `example`, an
 * id the message proposes instead, derived from it (see {@link identifierExample}).
 *
 * A soft keyword (spec §2) that an unfinished statement swallowed on the next line is C4V-SYN-001
 * too, but only after linking: see {@link swallowedSoftKeyword}.
 *
 * `C4V-SYN-005` (nested too deep): at the `{` of the first block nested deeper than
 * `MAX_BLOCK_DEPTH` (param `max`). The lexer ends the tokens there (`lexer.ts`), so the syntax
 * tree holds what stands before it; the parser's errors at that end of the tokens are left out.
 *
 * `C4V-SYN-007` (parentheses nested too deep): at the `(` of the first parenthesis of a `formula`
 * nested deeper than `MAX_PARENTHESIS_DEPTH` (param `max`), cut as C4V-SYN-005 cuts.
 *
 * `C4V-SYN-006` (unreadable file): the parse ran out of stack (`shared-parser.ts`); the file
 * counts as empty, the one diagnostic is at its start.
 *
 * At most `MAX_SYNTAX_DIAGNOSTICS` are returned: the first ones by position.
 */
export function syntaxDiagnostics(
  parser: SyntaxServices,
  parseResult: ParseResult,
  file: string,
  text: string,
): Diagnostic[] {
  const messages = parser.ParserErrorMessageProvider;
  const lexing: LexingDiagnostic[] = [
    ...parseResult.lexerErrors,
    ...(parseResult.lexerReport?.diagnostics ?? []),
  ];
  let expectations: ((offset: number) => readonly string[]) | undefined;
  const expectedAfter = (offset: number) => {
    expectations ??= skippedTextExpectations(parser, parseResult, text);
    return expectations(offset);
  };
  const words: Span[] = [];
  // The first lexer errors by position: a later one cannot be among the first diagnostics.
  const first = lexing
    .sort((a, b) => a.offset - b.offset || a.length - b.length)
    .slice(0, MAX_SYNTAX_DIAGNOSTICS);
  const diagnostics: Diagnostic[] = first.map((error) =>
    lexingDiagnostic(error, file, text, expectedAfter, words),
  );
  // The tokens end at a block or parenthesis nested too deep: the parser's errors at that end are
  // its echo.
  const cut = lexing.some(
    (error) => error.message === NESTED_TOO_DEEP || error.message === PARENTHESES_TOO_DEEP,
  );
  for (const error of parseResult.parserErrors) {
    if (cut && isEndOfFile(error.token.tokenType)) continue;
    if (!words.some((word) => contains(word, error.token.startOffset)))
      diagnostics.push(parserDiagnostic(error, file, messages));
  }
  return diagnostics
    .sort((a, b) => compareRanges(a.source.range, b.source.range))
    .slice(0, MAX_SYNTAX_DIAGNOSTICS);
}

const SOFT_KEYWORD_SET: ReadonlySet<string> = new Set(SOFT_KEYWORDS);

/**
 * The C4V-SYN-001 of a soft keyword (spec §2) that an unfinished statement swallowed, or
 * `undefined`: `node` is the CST node of a reference or a value, as the linking checks see it. A
 * soft keyword stays an identifier wherever one fits, so a statement whose identifier is missing
 * (a lone `owner`, `leading` or `category` above a statement of spec 1.1 or 1.2, as while typing) takes
 * the next line's soft keyword for it, where a reserved keyword would be C4V-SYN-001 (see
 * {@link continuesLine}). Swallowed means: the node is exactly a soft keyword, it starts a later
 * line than the statement's keyword ends, and that keyword comes right before it in the same
 * statement. The linking checks report this instead of the C4V-REF-001 of a reference that names
 * nothing, or the C4V-VAL-001 of a value outside its set: where the word resolves or is a valid
 * value, the file compiled under spec 1.0 and keeps compiling (ADR-0002), so nothing is reported.
 * Declaration ids are left alone for the same reason. Params as for every C4V-SYN-001: `found`
 * (the soft keyword) and `expected` (`ID`, what the statement misses).
 */
export function swallowedSoftKeyword(
  node: CstNode | undefined,
): Pick<Diagnostic, "code" | "severity" | "params"> | undefined {
  if (node === undefined || !SOFT_KEYWORD_SET.has(node.text)) return undefined;
  const previous = CstUtils.getPreviousNode(node, false);
  if (
    previous === undefined ||
    !isLeafCstNode(previous) ||
    previous.container !== node.container ||
    !GrammarAST.isKeyword(previous.grammarSource) ||
    !IDENTIFIER.test(previous.text) ||
    previous.range.end.line >= node.range.start.line
  ) {
    return undefined;
  }
  return {
    code: SYNTAX_ERROR,
    severity: "error",
    params: { found: node.text, expected: IDENTIFIER_LABEL },
  };
}

/** Whether {@link swallowedSoftKeyword} finds one anywhere in a syntax tree: at a leaf, or at a node around just that leaf. */
export function hasSwallowedSoftKeyword(root: AstNode): boolean {
  if (root.$cstNode === undefined) return false;
  return CstUtils.flattenCst(root.$cstNode).some((leaf) => {
    if (!SOFT_KEYWORD_SET.has(leaf.text)) return false;
    for (
      let node: CstNode | undefined = leaf;
      node !== undefined && node.offset === leaf.offset && node.end === leaf.end;
      node = node.container
    ) {
      if (swallowedSoftKeyword(node) !== undefined) return true;
    }
    return false;
  });
}

/** Offsets `[start, end)` in a file's text. */
interface Span {
  readonly start: number;
  readonly end: number;
}

function contains(span: Span, offset: number): boolean {
  return offset >= span.start && offset < span.end;
}

/**
 * The diagnostic of one lexer error: C4V-SYN-001 at an unclosed string or comment, otherwise
 * C4V-SYN-003. A word that gets a suggestion is added to `words`.
 */
function lexingDiagnostic(
  error: LexingDiagnostic,
  file: string,
  text: string,
  expectedAfter: (offset: number) => readonly string[],
  words: Span[],
): Diagnostic {
  const start = { line: (error.line ?? 1) - 1, character: (error.column ?? 1) - 1 };
  const end = error.offset + error.length;
  const found = text.slice(error.offset, end);
  const severity = lexingSeverity(error.severity);
  const source = {
    file,
    range: { start, end: { ...start, character: start.character + error.length } },
  };
  if (error.message === NESTED_TOO_DEEP) {
    const params = { max: String(MAX_BLOCK_DEPTH) };
    return { code: NESTED_TOO_DEEP, severity, params, source };
  }
  if (error.message === PARENTHESES_TOO_DEEP) {
    const params = { max: String(MAX_PARENTHESIS_DEPTH) };
    return { code: PARENTHESES_TOO_DEEP, severity, params, source };
  }
  if (error.message === UNREADABLE_FILE) {
    return { code: UNREADABLE_FILE, severity, params: {}, source };
  }
  if (error.message === UNCLOSED_COMMENT || found.includes('"') || found.includes("/*")) {
    // An unclosed string or comment: its characters are known, the parser's view helps.
    const params = { found, expected: expectedAfter(end).join(", ") };
    return { code: SYNTAX_ERROR, severity, params, source };
  }
  const suggested = identifierSuggestion(text, error.offset, end);
  if (suggested === undefined)
    return { code: UNKNOWN_CHARACTER, severity, params: { found }, source };
  words.push(suggested.word);
  const params = { found, suggestion: suggested.id };
  return { code: UNKNOWN_CHARACTER, severity, params, source };
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const LETTERS = /^[\p{L}\p{M}]+$/u;
const WORD_CHARACTER = /^[\p{L}\p{M}\p{N}_]$/u;
const RESERVED_WORDS: ReadonlySet<string> = new Set(DSL_RESERVED_WORDS);

/**
 * For unknown characters `[start, end)` that are letters (`ü`, `ß`, `é`): the word around them
 * (letters, digits and `_`, so `stückliste`, not the `.` of a reference path) and that word
 * transliterated (`stueckliste`, `@c4visual/model`'s `transliterate`) if it is an identifier and
 * no keyword (spec §2). Case is kept (`Bär` → `Baer`); C4V-ID-002 reports the convention.
 * `undefined` for other characters and letters without an ASCII form (`日本`).
 */
function identifierSuggestion(
  text: string,
  start: number,
  end: number,
): { readonly word: Span; readonly id: string } | undefined {
  if (!LETTERS.test(text.slice(start, end))) return undefined;
  const word = { start: wordStart(text, start), end: wordEnd(text, end) };
  const id = transliterate(text.slice(word.start, word.end));
  return IDENTIFIER.test(id) && !RESERVED_WORDS.has(id) ? { word, id } : undefined;
}

/** The offset where the word ending at `offset` starts, by code point. */
function wordStart(text: string, offset: number): number {
  let start = offset;
  while (start > 0) {
    const size = isSurrogatePairBefore(text, start) ? 2 : 1;
    if (!WORD_CHARACTER.test(text.slice(start - size, start))) break;
    start -= size;
  }
  return start;
}

/** The offset where the word starting at `offset` ends, by code point. */
function wordEnd(text: string, offset: number): number {
  let end = offset;
  while (end < text.length) {
    const character = String.fromCodePoint(text.codePointAt(end) as number);
    if (!WORD_CHARACTER.test(character)) break;
    end += character.length;
  }
  return end;
}

function isSurrogatePairBefore(text: string, offset: number): boolean {
  if (offset < 2) return false;
  const low = text.charCodeAt(offset - 1);
  const high = text.charCodeAt(offset - 2);
  return low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff;
}

/**
 * The `expected` of a lexer error, by the offset where its unknown characters end. The parser
 * never sees these characters, so it expected there what it expected at the next token: the
 * `expected` of its error at that token, or, if it accepted the token, the token itself (removing
 * the characters fixes the file; at the end of the file, what the top level accepts). Lexes the
 * file once more for the token offsets; parser errors carry only their own token.
 */
function skippedTextExpectations(
  parser: SyntaxServices,
  parseResult: ParseResult,
  text: string,
): (offset: number) => readonly string[] {
  const messages = parser.ParserErrorMessageProvider;
  const tokens = parser.Lexer.tokenize(text).tokens;
  const errorAt = new Map<number, RecognitionException>();
  let errorAtEnd: RecognitionException | undefined;
  for (const error of parseResult.parserErrors) {
    if (isEndOfFile(error.token.tokenType)) errorAtEnd ??= error;
    else if (!errorAt.has(error.token.startOffset)) errorAt.set(error.token.startOffset, error);
  }
  return (offset) => {
    const next = tokens[firstTokenFrom(tokens, offset)];
    const error = next === undefined ? errorAtEnd : errorAt.get(next.startOffset);
    if (error !== undefined) return messages.expectedTokens(error);
    return next === undefined ? messages.topLevelTokens() : [tokenLabel(next.tokenType)];
  };
}

/**
 * The id C4V-SYN-004 proposes for the keyword `found`: the keyword in `lower_snake_case` with
 * `_id` (`vendor` → `vendor_id`, `masterData` → `master_data_id`). No keyword holds a `_`,
 * so it is never one.
 */
export function identifierExample(found: string): string {
  return `${found.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase()}_id`;
}

/** Index of the first token starting at or after `offset` (`tokens.length` if there is none). */
function firstTokenFrom(tokens: readonly Token[], offset: number): number {
  let low = 0;
  let high = tokens.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((tokens[middle] as Token).startOffset < offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

function parserDiagnostic(
  error: RecognitionException,
  file: string,
  messages: C4visualParserErrorMessageProvider,
): Diagnostic {
  const source = { file, range: parserErrorRange(error) };
  const expected = messages.expectedTokens(error);
  if (isEndOfFile(error.token.tokenType)) {
    const params = { found: END_OF_FILE, expected: expected.join(", ") };
    return { code: SYNTAX_ERROR, severity: "error", params, source };
  }
  const found = error.token.image;
  if (RESERVED_WORDS.has(found) && expectsIdentifier(expected) && continuesLine(error))
    return {
      code: RESERVED_WORD_AS_ID,
      severity: "error",
      params: { found, example: identifierExample(found) },
      source,
    };
  return {
    code: SYNTAX_ERROR,
    severity: "error",
    params: { found, expected: expected.join(", ") },
    source,
  };
}

/**
 * Keywords beside which a place still takes an identifier: a block's end and the keywords `Value`
 * accepts as values (`manual`, `count`, `site`, `legalEntity`).
 */
const BESIDE_AN_IDENTIFIER: ReadonlySet<string> = new Set(
  ["}", "manual", "count", "site", "legalEntity"].map(keywordLabel),
);

/**
 * True where the parser accepts an identifier and no statement keyword: the id of a declaration,
 * a reference, a `properties` key (or the `'}'` that ends the block), a value of an open set
 * (`ID | 'manual'`). A reserved word there is a keyword used as an ID (C4V-SYN-004). Where
 * keywords are accepted too (the statements of a system block, whose relationships start with an
 * ID), a misplaced keyword stays C4V-SYN-001 with the list of what is allowed.
 */
function expectsIdentifier(expected: readonly string[]): boolean {
  return (
    expected.includes(IDENTIFIER_LABEL) &&
    expected.every((label) => BESIDE_AN_IDENTIFIER.has(label) || !label.startsWith("'"))
  );
}

/**
 * True if the offending token stands on the line where the token before it ends: the author wrote
 * it where the identifier goes (`masterData vendor`, `uses erp, asset`). A keyword that starts a
 * new line follows an unfinished statement instead (a lone `owner`, `uses` or `system` above an
 * existing line, as while typing): the identifier is missing, the keyword is not meant as one.
 */
function continuesLine(error: RecognitionException): boolean {
  const previous =
    "previousToken" in error ? (error.previousToken as Token | undefined) : undefined;
  return isPosition(previous?.endLine) && previous.endLine === error.token.startLine;
}

/**
 * The offending token's range. Tokens inserted by error recovery and the end of the file have no
 * position: then the error sits right after the previous token, or at the start of the file.
 */
function parserErrorRange(error: RecognitionException): SourceRange {
  const range = tokenRange(error.token);
  if (range !== undefined) return range;
  const previous = "previousToken" in error ? (error.previousToken as Token) : undefined;
  const end = previous === undefined ? undefined : tokenRange(previous)?.end;
  const position = end ?? { line: 0, character: 0 };
  return { start: position, end: position };
}

function tokenRange(token: Token): SourceRange | undefined {
  const { startLine, startColumn, endLine, endColumn } = token;
  if (!(isPosition(startLine) && isPosition(startColumn))) return undefined;
  if (!(isPosition(endLine) && isPosition(endColumn))) return undefined;
  // Chevrotain counts from 1 and its end column is inclusive.
  return {
    start: { line: startLine - 1, character: startColumn - 1 },
    end: { line: endLine - 1, character: endColumn },
  };
}

function isPosition(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value >= 1;
}

/** Chevrotain's end-of-file token type (a keyword `EOF` would have a string pattern). */
function isEndOfFile(type: TokenType): boolean {
  return type.name === END_OF_FILE && typeof type.PATTERN !== "string";
}

/** Keywords are quoted (`'{'`), terminals keep their rule name (`STRING`). */
function tokenLabel(type: TokenType): string {
  if (isEndOfFile(type)) return END_OF_FILE;
  // Langium names keyword tokens after the keyword and gives them a string pattern.
  return typeof type.PATTERN === "string" ? keywordLabel(type.name) : type.name;
}

/** Langium appends a zero-width space to the parser rule names it registers with Chevrotain. */
const RULE_SUFFIX = String.fromCharCode(0x200b);

function ruleName(chevrotainRuleName: string): string {
  return chevrotainRuleName.endsWith(RULE_SUFFIX)
    ? chevrotainRuleName.slice(0, -RULE_SUFFIX.length)
    : chevrotainRuleName;
}

function firstTokenLabels(paths: readonly (readonly TokenType[])[]): string[] {
  const labels = paths.flatMap((path) => (path[0] === undefined ? [] : [tokenLabel(path[0])]));
  return [...new Set(labels)];
}

function lexingSeverity(severity: LexingDiagnostic["severity"]): DiagnosticSeverity {
  switch (severity) {
    case "warning":
      return "warning";
    case "info":
    case "hint":
      return "info";
    default:
      return "error";
  }
}

function compareRanges(a: SourceRange, b: SourceRange): number {
  return comparePositions(a.start, b.start) || comparePositions(a.end, b.end);
}

function comparePositions(a: SourcePosition, b: SourcePosition): number {
  return a.line - b.line || a.character - b.character;
}
