/** Reserved DSL identifiers (spec §2). The dsl grammar consistency test pins this data.
 * Kept compiler-free so structured operation validation does not load Langium.
 * Open values also take manual, count, site and legalEntity; declaration ids may not use these reserved words. The list stays at
 * spec 1.0: words the language adds later are {@link SOFT_KEYWORDS} (ADR-0002, ADR-0040). */
export const DSL_RESERVED_WORDS = [
  "actor",
  "asset",
  "attributes",
  "bpmn",
  "capabilities",
  "capability",
  "carries",
  "category",
  "city",
  "company",
  "component",
  "consumers",
  "container",
  "count",
  "department",
  "description",
  "external",
  "format",
  "group",
  "interface",
  "key",
  "kind",
  "lane",
  "leading",
  "legalEntity",
  "level",
  "local",
  "maintainedBy",
  "manual",
  "masterData",
  "middleware",
  "module",
  "origin",
  "owner",
  "partOf",
  "process",
  "properties",
  "propertyScale",
  "protocol",
  "reads",
  "role",
  "schedule",
  "site",
  "sites",
  "step",
  "supports",
  "system",
  "tags",
  "technology",
  "transactionData",
  "trigger",
  "url",
  "uses",
  "vendor",
  "via",
  "writes",
  "zone",
] as const;

/**
 * Soft keywords (spec §2, ADR-0040, ADR-0042): the words the language adds to the grammar after
 * spec 1.0, each release's all at once, so later changes only add statements: spec 1.1's (the KPI and data model
 * statements, {@link SOFT_KEYWORDS_1_1}) and spec 1.2's (the statements: physical sources and
 * the declared DWH). A soft keyword is a keyword only where a statement starts; everywhere
 * else it stays an identifier, so a workspace written for 1.0 or 1.1 keeps compiling: a declaration
 * id, a reference, a `properties` key, a BPMN id or a value may be one. Never in
 * {@link DSL_RESERVED_WORDS}: the dsl grammar's `Id` rule lists exactly these words, in this
 * (sorted) order, and its reserved words are the grammar's keywords without them (dsl
 * `test/dsl-keywords.test.ts`). Compiler-free, like the reserved words. Words are only added; a
 * soft keyword never becomes a reserved word.
 */
export const SOFT_KEYWORDS = [
  "aggregation",
  "aliases",
  "by",
  "caveat",
  "column",
  "database",
  "datatype",
  "dbt",
  "dialect",
  "direction",
  "field",
  "formula",
  "from",
  "grain",
  "history",
  "holds",
  "in",
  "landing",
  "loadsFrom",
  "maps",
  "measure",
  "measures",
  "not",
  "overTime",
  "question",
  "recipients",
  "references",
  "report",
  "schema",
  "snapshot",
  "surrogate",
  "table",
  "target",
  "time",
  "type",
  "unit",
  "value",
  "where",
] as const;

/**
 * The soft keywords of spec 1.1 (the statements), frozen: the spec's §17 example uses
 * every one of them (engine `test/spec-example.test.ts`), and words added later ({@link
 * SOFT_KEYWORDS}) are another release's. Never changed.
 */
export const SOFT_KEYWORDS_1_1 = [
  "aggregation",
  "aliases",
  "by",
  "caveat",
  "direction",
  "field",
  "formula",
  "from",
  "grain",
  "in",
  "measure",
  "measures",
  "not",
  "overTime",
  "question",
  "recipients",
  "references",
  "report",
  "snapshot",
  "target",
  "time",
  "type",
  "unit",
  "value",
  "where",
] as const;
