/**
 * Monaco's highlighting of `.c4v`: Langium's generated Monarch grammar (`@c4visual/dsl/monarch`,
 * plain data) with two deterministic changes, as the Editor designs draw it
 * (docs/design/README.md):
 *
 * - Only declaration keywords (`system`, `interface`, `process`, `step`, …) get the `keyword`
 *   token; attribute keywords (`protocol`, `carries`, `owner`, …) get `attribute`, which the
 *   theme leaves in the text colour. Langium marks every keyword alike. Some keywords start a
 *   declaration and a statement (`system erp "ERP" {` and `system erp` in a step): they are a
 *   declaration where a name and then `"` or `{` follow on the same line.
 * - `"""…"""` text blocks get a state of their own, so they span lines (the generated rule matches
 *   within one line), with the `string` token.
 * - The soft keywords (spec §2), which the generated grammar colours only at a statement start, and
 *   `properties` follow the same split: a declaration keyword gets `keyword`, the rest
 *   `attribute`.
 * - Every symbol is an `operator` (`{ }`, `( )`, `.`, `,` and the arrows alike), where the
 *   generated grammar leaves braces and parentheses without a token.
 *
 * This is the first pass: the language server's semantic tokens then colour the words by role
 * (references by family, declared ids, fixed values; `theme.ts`, `language-features.ts`).
 *
 * test/editor-monaco.test.ts (".c4v highlighting") keeps the keyword lists in sync with the
 * grammar. Only types come from monaco-editor.
 */
import { c4visualMonarch } from "@c4visual/dsl/monarch";
import type { languages } from "monaco-editor/editor/editor.api";

/** Keywords that start a declaration: `'<keyword>' name=` in the grammar, plus `local`. */
export const DECLARATION_KEYWORDS = [
  "actor",
  "asset",
  "capability",
  "column",
  "company",
  "component",
  "container",
  "department",
  "document",
  "field",
  "group",
  "interface",
  "lane",
  "legalEntity",
  "local",
  "masterData",
  "measure",
  "module",
  "process",
  "propertyScale",
  "report",
  "role",
  "schema",
  "site",
  "stage",
  "step",
  "system",
  "table",
  "transactionData",
  "valueStream",
  "zone",
] as const;

/** Declaration keywords that also start a statement (`'<keyword>' target=` in the grammar). */
export const STATEMENT_DECLARATION_KEYWORDS = [
  "actor",
  "department",
  "interface",
  "legalEntity",
  "role",
  "site",
  "stage",
  "system",
  "zone",
] as const;

type Rule = languages.IMonarchLanguageRule;

interface GeneratedAction {
  readonly token?: string;
  readonly next?: string;
  readonly cases?: Readonly<Record<string, unknown>>;
}

interface GeneratedRule {
  readonly regex?: RegExp | string;
  readonly action?: GeneratedAction | readonly GeneratedAction[];
}

/**
 * A keyword the generated grammar colours in a group: a declaration's or an attribute's. The soft
 * keywords are such groups (at a statement start), so a soft declaration keyword (`measure`,
 * `field`) is a declaration here and nowhere else.
 */
const KEYWORD_IN_A_GROUP = {
  cases: {
    "@declarationKeywords": { token: "keyword" },
    "@softDeclarationKeywords": { token: "keyword" },
    "@default": { token: "attribute" },
  },
};

function isGroup(action: GeneratedRule["action"]): action is readonly GeneratedAction[] {
  return Array.isArray(action);
}

const generated = c4visualMonarch as unknown as {
  readonly keywords: readonly string[];
  readonly softKeywords: readonly string[];
  readonly tokenizer: Readonly<Record<string, readonly Rule[]>>;
} & Omit<languages.IMonarchLanguage, "tokenizer">;

const statementKeywords = new Set<string>(STATEMENT_DECLARATION_KEYWORDS);
const softKeywords = new Set<string>(generated.softKeywords);

/**
 * A declaration keyword in its declaration form: a name, then `"` or `{` on the same line; an
 * interface's name comes before its source (`interface crm_erp crm -> erp`, where a document's
 * `describes interface crm_erp` ends, spec 1.6).
 */
const STATEMENT_DECLARATION = new RegExp(
  `(?:${STATEMENT_DECLARATION_KEYWORDS.join("|")})(?=\\s+[A-Za-z_][A-Za-z0-9_]*\\s*["{])|interface(?=\\s+[A-Za-z_][A-Za-z0-9_]*\\s+[A-Za-z_])`,
);

function rewrite(rule: Rule): Rule[] {
  const { action } = rule as GeneratedRule;
  if (isGroup(action)) {
    const groups = action.map((group) => (group.token === "keyword" ? KEYWORD_IN_A_GROUP : group));
    return [{ ...rule, action: groups } as Rule];
  }
  if (action?.cases?.["@keywords"] !== undefined) {
    return [
      { regex: STATEMENT_DECLARATION, action: { token: "keyword" } },
      {
        regex: (rule as GeneratedRule).regex ?? "",
        action: {
          cases: {
            "@declarationKeywords": { token: "keyword" },
            "@keywords": { token: "attribute" },
            "@default": { token: "identifier" },
          },
        },
      },
    ];
  }
  if (action?.token === "TEXT_BLOCK") {
    return [{ regex: /"""/, action: { token: "string", next: "@textBlock" } }];
  }
  return [rule];
}

/** A symbol without a token (`{`, `}`, `(`, `)`) gets `operator`, as the other symbols. */
function operatorToken<T extends GeneratedAction>(action: T): T {
  const cases = action.cases as Readonly<Record<string, GeneratedAction>> | undefined;
  if (cases?.["@default"]?.token === "" && cases["@operators"] !== undefined) {
    return { ...action, cases: { ...cases, "@default": { token: "operator" } } };
  }
  return action.token === "" ? { ...action, token: "operator" } : action;
}

/** Every action of `rule` with `operatorToken`. */
function withOperators(rule: Rule): Rule {
  const { action } = rule as GeneratedRule;
  if (action === undefined) return rule;
  const next = isGroup(action) ? action.map(operatorToken) : operatorToken(action);
  return { ...rule, action: next } as Rule;
}

/** `ID`, the generated token of a plain identifier, is `identifier` here, as in `initial`. */
function identifierToken(rule: Rule): Rule {
  const { action } = rule as GeneratedRule;
  if (isGroup(action) || action?.token !== "ID") return rule;
  return { ...rule, action: { ...action, token: "identifier" } } as Rule;
}

/** The Monarch language of `.c4v` for `monaco.languages.setMonarchTokensProvider`. */
export function c4visualLanguage(): languages.IMonarchLanguage {
  const { tokenizer, ...rest } = generated;
  const initial = tokenizer.initial ?? [];
  return {
    ...rest,
    keywords: [...generated.keywords],
    // A soft keyword elsewhere than at a statement start is an identifier (`leading field`).
    declarationKeywords: DECLARATION_KEYWORDS.filter(
      (keyword) => !statementKeywords.has(keyword) && !softKeywords.has(keyword),
    ),
    softDeclarationKeywords: DECLARATION_KEYWORDS.filter((keyword) => softKeywords.has(keyword)),
    tokenizer: {
      ...tokenizer,
      initial: initial.flatMap(rewrite).map(withOperators),
      // A `properties` block: its keys are no statements (the soft keywords stay identifiers).
      properties: (tokenizer.properties ?? []).map(identifierToken).map(withOperators),
      textBlock: [
        { regex: /[^"]+/, action: { token: "string" } },
        { regex: /"""/, action: { token: "string", next: "@pop" } },
        { regex: /"/, action: { token: "string" } },
      ],
    },
  };
}

/** Comments, brackets and pairs of `.c4v` for `monaco.languages.setLanguageConfiguration`. */
export const C4V_LANGUAGE_CONFIGURATION: languages.LanguageConfiguration = {
  comments: { lineComment: "//", blockComment: ["/*", "*/"] },
  brackets: [["{", "}"]],
  autoClosingPairs: [
    { open: "{", close: "}" },
    { open: '"', close: '"', notIn: ["string", "comment"] },
  ],
  surroundingPairs: [
    { open: "{", close: "}" },
    { open: '"', close: '"' },
  ],
};
