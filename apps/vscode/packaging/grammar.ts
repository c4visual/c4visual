/**
 * The TextMate grammar the extension ships: the one Langium generates from
 * `packages/dsl/src/c4visual.langium` (`@c4visual/dsl/textmate`) with two patterns it
 * lacks. The generated file stays as Langium writes it (root CLAUDE.md: nothing under
 * `src/generated/` is edited by hand); `writeVsix` ships the result of {@link extensionGrammar}.
 *
 * - `TEXT_BLOCK` (`"""…"""`, spec §2): Langium's grammar knows only `"…"`, so a text block came
 *   out as an empty string, a string and another empty string. The text block pattern comes right
 *   before the double-quoted one: at the same position TextMate takes the first pattern that
 *   matches, as the lexer takes `TEXT_BLOCK` before `STRING`. Like the terminal it has no escapes
 *   and ends at the first `"""`, also on a later line.
 * - `INT` (`level`, `count`): no scope in Langium's grammar; here `constant.numeric.integer`.
 *   `\b` keeps the digits of an id (`werk2`) out.
 */

/** One rule of a TextMate grammar, as far as {@link extensionGrammar} reads it. */
export interface TextMateRule {
  readonly name?: string;
  readonly match?: string;
  readonly begin?: string;
  readonly end?: string;
  readonly include?: string;
  readonly [field: string]: unknown;
}

/** A TextMate grammar, as far as {@link extensionGrammar} reads it. */
export interface TextMateGrammar {
  readonly scopeName: string;
  readonly patterns: readonly TextMateRule[];
  readonly [field: string]: unknown;
}

/** The scope of the generated grammar's `"…"` rule, before which the text block goes. */
export const DOUBLE_QUOTED_SCOPE = "string.quoted.double.c4visual";

/** `"""…"""`, the `TEXT_BLOCK` terminal: one string, also across lines and with `"` inside. */
export const TEXT_BLOCK_RULE: TextMateRule = {
  name: "string.quoted.triple.c4visual",
  begin: '"""',
  end: '"""',
};

/** `INT`, the digits of `level` and `count`. */
export const INTEGER_RULE: TextMateRule = {
  name: "constant.numeric.integer.c4visual",
  match: "\\b[0-9]+\\b",
};

/**
 * The generated grammar with {@link TEXT_BLOCK_RULE} right before its `"…"` rule and
 * {@link INTEGER_RULE} after it. Throws when the generated grammar has no single `"…"` rule or
 * already carries one of the two scopes: a Langium change that the step has to follow.
 */
export function extensionGrammar(generated: TextMateGrammar): TextMateGrammar {
  const added = [TEXT_BLOCK_RULE.name, INTEGER_RULE.name];
  const clash = generated.patterns.find((rule) => added.includes(rule.name));
  if (clash) throw new Error(`the generated TextMate grammar already has ${clash.name}`);
  const quoted = generated.patterns.flatMap((rule, index) =>
    rule.name === DOUBLE_QUOTED_SCOPE ? [index] : [],
  );
  const [at] = quoted;
  if (quoted.length !== 1 || at === undefined) {
    throw new Error(`the generated TextMate grammar has ${quoted.length} ${DOUBLE_QUOTED_SCOPE}`);
  }
  return {
    ...generated,
    patterns: [
      ...generated.patterns.slice(0, at),
      TEXT_BLOCK_RULE,
      ...generated.patterns.slice(at, at + 1),
      INTEGER_RULE,
      ...generated.patterns.slice(at + 1),
    ],
  };
}
