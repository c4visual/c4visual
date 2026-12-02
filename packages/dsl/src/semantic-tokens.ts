/**
 * `@c4visual/dsl/semantic-tokens`: the legend of the language server's semantic tokens
 * (`textDocument/semanticTokens/full`), the roles of the editor design's token table
 * (docs/design/README.md, "Editor"). Plain data without Langium, so the
 * editor's main thread reads it without the language services; the server sends the same legend
 * in `initialize`.
 *
 * A reference carries its family as a modifier (spec §4's namespace families): `architecture`
 * (systems and their parts, actors, OT, interfaces, the organisation, roles, processes, steps,
 * capabilities), `data` (Stammdaten objects and groups, transaction data, fields, KPIs, reports)
 * and `physical` (schemas, tables, columns). A declared id carries the family of its declaration
 * (none for a `propertyScale`'s property). A reference that does not resolve has no family.
 */

/** The token types, in legend order (a token's type is its index here). */
export const SEMANTIC_TOKEN_TYPES = [
  /** `system`, `interface`, `measure`, `table`, `local`, …: a keyword that starts a declaration. */
  "declarationKeyword",
  /** `protocol`, `carries`, `from`, `by`, `maps`, `not`, `in`, a `properties` key, …. */
  "attributeKeyword",
  /** A value of a value set: `rest`, `json`, `event`, `schedule`, `sum`, `up`, `true`, …. */
  "fixedValue",
  /** The id a declaration declares (`ma_bi_lead`, `nettoumsatz`, a step's BPMN id). */
  "declaredId",
  /** One segment of a reference that resolves, with its family as the modifier. */
  "reference",
  /** A segment of a reference that does not resolve (the unknown segment of a path). */
  "unresolvedReference",
  /** `"…"` and `"""…"""`. */
  "string",
  /** `100`, `0.5`. */
  "number",
  /** `->`, `<->`, `.`, `,`, `+ - * /`, `( )`, `{ }`. */
  "operator",
  /** `// …` and `/* … *\/`. */
  "comment",
] as const;

export type SemanticTokenType = (typeof SEMANTIC_TOKEN_TYPES)[number];

/** The token modifiers, in legend order (bit `1 << i`): the reference families. */
export const SEMANTIC_TOKEN_MODIFIERS = ["architecture", "data", "physical"] as const;

export type ReferenceFamily = (typeof SEMANTIC_TOKEN_MODIFIERS)[number];

/** The LSP `SemanticTokensLegend` of the language server. */
export const SEMANTIC_TOKENS_LEGEND: {
  readonly tokenTypes: string[];
  readonly tokenModifiers: string[];
} = {
  tokenTypes: [...SEMANTIC_TOKEN_TYPES],
  tokenModifiers: [...SEMANTIC_TOKEN_MODIFIERS],
};
