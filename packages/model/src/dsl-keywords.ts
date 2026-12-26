import { compareStrings } from "./keys";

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
 * Soft keywords (spec §2, ADR-0040) by the spec version that added them. A soft keyword is a keyword
 * only where a statement starts; everywhere else (a declaration id, a reference, a `properties`
 * key, a BPMN id, a value) it stays an identifier, so a workspace written for an earlier version
 * keeps compiling. A new version adds its words here, all at once, and to the dsl grammar's `Id`
 * rule; the words of a released version never change and never become reserved words. Each
 * version's example in the spec uses every one of its words (engine `test/spec-example*.test.ts`).
 */
export const SOFT_KEYWORDS_BY_VERSION = {
  // The KPI and data model statements (ADR-0040).
  "1.1": [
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
  ],
  // Physical sources and the declared DWH (ADR-0042).
  "1.2": [
    "column",
    "database",
    "datatype",
    "dbt",
    "dialect",
    "history",
    "holds",
    "landing",
    "loadsFrom",
    "maps",
    "schema",
    "surrogate",
    "table",
  ],
  // Value streams and process hand-offs (ADR-0043).
  "1.3": ["notTriggers", "stage", "triggers", "valueStream"],
  // Value stream targets (ADR-0043).
  "1.4": ["avoids", "expects", "guideline"],
  // A step's called process (ADR-0048).
  "1.5": ["calls"],
  // Documents (ADR-0049).
  "1.6": ["describes", "document", "file"],
} as const;

type SoftKeyword = (typeof SOFT_KEYWORDS_BY_VERSION)[keyof typeof SOFT_KEYWORDS_BY_VERSION][number];

/**
 * Every soft keyword, sorted. Never in {@link DSL_RESERVED_WORDS}: the dsl grammar's `Id` rule lists
 * exactly these words in this order, and its reserved words are the grammar's keywords without
 * them (dsl `test/dsl-keywords.test.ts`).
 */
export const SOFT_KEYWORDS: readonly SoftKeyword[] = Object.values(SOFT_KEYWORDS_BY_VERSION)
  .flat()
  .sort(compareStrings);

/** The soft keywords of spec 1.1, the words of the spec's §17 example. */
export const SOFT_KEYWORDS_1_1 = SOFT_KEYWORDS_BY_VERSION["1.1"];
