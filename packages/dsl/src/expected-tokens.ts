import { SOFT_KEYWORDS } from "@c4visual/model";
import { AstUtils, type Grammar, GrammarAST, GrammarUtils } from "langium";

/** Label of the end of the file in syntax-error params. */
export const END_OF_FILE = "EOF";

/** The tokens that can start a grammar element, and whether it can also match nothing. */
interface First {
  readonly labels: readonly string[];
  readonly nullable: boolean;
}

/**
 * Widens the expected token of a syntax error with the tokens that could have continued a
 * preceding repetition. When the parser leaves a `( … )*` loop on an unknown token, Chevrotain only
 * reports the token after the loop: `'}'` inside a block, `EOF` at the top level. Users need the
 * statements or declarations that are allowed there.
 */
export class ExpectedTokens {
  readonly #grammar: Grammar;
  readonly #cache = new Map<string, readonly string[]>();

  constructor(grammar: Grammar) {
    this.#grammar = grammar;
  }

  /**
   * Labels accepted where parser rule `ruleName` expected `label`, in grammar order, `label`
   * last. Keywords are quoted (`'{'`), terminals keep their rule name (`STRING`).
   */
  widen(ruleName: string, label: string): readonly string[] {
    const key = `${ruleName}\n${label}`;
    let labels = this.#cache.get(key);
    if (labels === undefined) {
      labels = this.#compute(ruleName, label);
      this.#cache.set(key, labels);
    }
    return labels;
  }

  /** Labels accepted where the top level may end: the top-level declarations, then `EOF`. */
  atEndOfFile(): readonly string[] {
    return this.widen(GrammarUtils.getEntryRule(this.#grammar)?.name ?? "", END_OF_FILE);
  }

  #compute(ruleName: string, label: string): readonly string[] {
    if (label === END_OF_FILE) {
      const entry = GrammarUtils.getEntryRule(this.#grammar);
      return collapseSoftKeywords(
        unique([...(entry === undefined ? [] : first(entry.definition).labels), label]),
      );
    }
    const rule = this.#grammar.rules.find(
      (candidate) => GrammarAST.isParserRule(candidate) && candidate.name === ruleName,
    );
    if (!GrammarAST.isParserRule(rule)) return [label];
    const before = AstUtils.streamAst(rule.definition)
      .filter(GrammarAST.isKeyword)
      .filter((keyword) => keywordLabel(keyword.value) === label)
      .flatMap((keyword) => optionalPredecessors(keyword))
      .toArray();
    return collapseSoftKeywords(unique([...before, label]));
  }
}

export function keywordLabel(keyword: string): string {
  return `'${keyword}'`;
}

/** The label of the identifier terminal. */
export const IDENTIFIER_LABEL = "ID";

const SOFT_KEYWORD_LABELS: readonly string[] = SOFT_KEYWORDS.map(keywordLabel);
const SOFT_KEYWORD_LABEL_SET: ReadonlySet<string> = new Set(SOFT_KEYWORD_LABELS);

/**
 * `labels` with the soft keywords (spec §2) collapsed into `ID`: where every soft keyword is
 * expected, the parser expects an identifier (the `Id` rule), and the list names `ID` once, where
 * the first of them stood. A list that holds only some soft keywords (their statements) keeps them.
 */
export function collapseSoftKeywords(labels: readonly string[]): readonly string[] {
  if (!SOFT_KEYWORD_LABELS.every((label) => labels.includes(label))) return labels;
  return unique(
    labels.map((label) => (SOFT_KEYWORD_LABEL_SET.has(label) ? IDENTIFIER_LABEL : label)),
  );
}

/** First tokens of the optional elements right before `element` in its group. */
function optionalPredecessors(element: GrammarAST.AbstractElement): readonly string[] {
  const group = element.$container;
  if (!GrammarAST.isGroup(group)) return [];
  const index = group.elements.indexOf(element);
  let start = index;
  while (start > 0 && first(group.elements[start - 1]).nullable) start--;
  return group.elements.slice(start, index).flatMap((predecessor) => first(predecessor).labels);
}

function first(
  element: GrammarAST.AbstractElement | undefined,
  visiting = new Set<GrammarAST.AbstractRule>(),
): First {
  if (element === undefined) return { labels: [], nullable: true };
  const inner = firstOfContent(element, visiting);
  return GrammarUtils.isOptionalCardinality(element.cardinality, element)
    ? { labels: inner.labels, nullable: true }
    : inner;
}

function firstOfContent(
  element: GrammarAST.AbstractElement,
  visiting: Set<GrammarAST.AbstractRule>,
): First {
  if (GrammarAST.isKeyword(element))
    return { labels: [keywordLabel(element.value)], nullable: false };
  if (GrammarAST.isAssignment(element)) return first(element.terminal, visiting);
  if (GrammarAST.isCrossReference(element)) {
    return first(GrammarUtils.getCrossReferenceTerminal(element), visiting);
  }
  if (GrammarAST.isRuleCall(element)) {
    const rule = element.rule.ref;
    if (GrammarAST.isTerminalRule(rule)) return { labels: [rule.name], nullable: false };
    if (!GrammarAST.isParserRule(rule) || visiting.has(rule))
      return { labels: [], nullable: false };
    visiting.add(rule);
    const result = first(rule.definition, visiting);
    visiting.delete(rule);
    return result;
  }
  if (GrammarAST.isAlternatives(element)) {
    const parts = element.elements.map((part) => first(part, visiting));
    return {
      labels: parts.flatMap((part) => part.labels),
      nullable: parts.some((part) => part.nullable),
    };
  }
  if (GrammarAST.isUnorderedGroup(element)) {
    const parts = element.elements.map((part) => first(part, visiting));
    return {
      labels: parts.flatMap((part) => part.labels),
      nullable: parts.every((part) => part.nullable),
    };
  }
  if (GrammarAST.isGroup(element)) {
    const labels: string[] = [];
    for (const part of element.elements) {
      const result = first(part, visiting);
      labels.push(...result.labels);
      if (!result.nullable) return { labels, nullable: false };
    }
    return { labels, nullable: true };
  }
  // Actions consume nothing; other elements (end of file, infix rules) are not used here.
  return { labels: [], nullable: GrammarAST.isAction(element) };
}

function unique(labels: readonly string[]): readonly string[] {
  return [...new Set(labels)];
}
