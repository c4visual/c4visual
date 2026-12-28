import {
  CONTEXT_PACK_CHUNK_KINDS,
  CONTEXT_PACK_FORMAT,
  type ContextPack,
  contextPack,
  contextPackChunk,
  contextPackChunkJson,
  contextPackJson,
  contextPackMarkdown,
} from "@c4visual/context-pack";
import { compile } from "@c4visual/engine";
import { locales } from "@c4visual/i18n";
import {
  type CompanyModel,
  FIELD_TYPES,
  FILTER_OPERATORS,
  HISTORY_ROLES,
  isElementKey,
  MEASURE_AGGREGATIONS,
  MEASURE_DIRECTIONS,
  OVER_TIME_AGGREGATIONS,
  SNAPSHOT_KINDS,
  SQL_DIALECTS,
  TABLE_ROLES,
} from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { compiledExample, EXAMPLE_FILES } from "./helpers";

// The AI context pack of the golden example (ADR-0013 update 2026-11-28): byte-identical per
// commit and locale, de and en differ only in texts, and no chunk holds a record.

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

let model: CompanyModel;
const packs = new Map<string, ContextPack>();

beforeAll(async () => {
  ({ model } = await compiledExample());
  for (const locale of locales) packs.set(locale, contextPack(model, { locale, commit: COMMIT }));
});

const packOf = (locale: string): ContextPack => packs.get(locale) as ContextPack;

describe("deterministic", () => {
  test.each(locales)("%s: two runs give byte-identical Markdown and JSON", (locale) => {
    // The second run reads a copy of the model: nothing depends on object identity or a cache.
    const again = contextPack(structuredClone(model), { locale, commit: COMMIT });
    expect(contextPackMarkdown(again)).toBe(contextPackMarkdown(packOf(locale)));
    expect(contextPackJson(again)).toBe(contextPackJson(packOf(locale)));
  });

  test("the commit is the only input besides the model and the locale", () => {
    const folder = contextPack(model, { locale: "de" });
    expect(folder.chunks[0]?.data).not.toHaveProperty("commit");
    expect(contextPackMarkdown(folder)).not.toContain(COMMIT);
    expect(contextPackMarkdown(packOf("de"))).toContain(`\`${COMMIT}\``);
    // Without the header, the chunks are the same.
    expect(folder.chunks.slice(1)).toEqual(packOf("de").chunks.slice(1));
  });
});

describe("chunks", () => {
  test("a header, then one chunk per Stammdaten object, fact and KPI, each kind by key", () => {
    const pack = packOf("de");
    expect(pack.format).toBe(CONTEXT_PACK_FORMAT);
    expect(pack.chunks.map((chunk) => `${chunk.kind} ${chunk.id}`)).toEqual([
      "header header",
      "masterData data:arbeitsplan",
      "masterData data:kunde",
      "masterData data:lieferant",
      "masterData data:material",
      "masterData data:stueckliste",
      "fact data:lagerbestand",
      "fact data:rechnung",
      "fact data:rechnungsposition",
      "measure measure:bestandsmenge",
      "measure measure:gutschriftenquote",
      "measure measure:nettoumsatz",
      "measure measure:umsatz",
      "physical physical:data:lagerbestand@element:erp",
      "physical physical:data:rechnung@element:erp",
      "physical physical:data:rechnungsposition@element:erp",
      "documents documents",
    ]);
    const kinds = pack.chunks.map((chunk) => CONTEXT_PACK_CHUNK_KINDS.indexOf(chunk.kind));
    expect(kinds).toEqual([...kinds].sort((a, b) => a - b));
  });

  test("the header names the company, currency, fiscal year, locale and commit and lists the chunks", () => {
    const header = packOf("en").chunks[0];
    expect(header?.data).toMatchObject({
      format: 1,
      company: "org:muster",
      companyName: "Muster Fertigung GmbH",
      currency: "EUR",
      fiscalYearStart: 1,
      locale: "en",
      commit: COMMIT,
    });
    expect(header?.kind === "header" && header.data.contents.map((entry) => entry.id)).toEqual(
      packOf("en")
        .chunks.slice(1)
        .map((chunk) => chunk.id),
    );
    expect(header?.markdown).toMatch(/^# Business data model: Muster Fertigung GmbH\n/);
    expect(header?.markdown).toContain("- **Fiscal year starts in:** January\n");
  });

  test("a KPI's chunk carries what explain_measure answers, the reports included", () => {
    const chunk = contextPackChunk(packOf("de"), "measure:nettoumsatz");
    expect(chunk?.data).toMatchObject({
      measure: "measure:nettoumsatz",
      department: "org:geschaeftsfuehrung",
      description: "Fakturierter Nettowert nach Gutschriften.",
      unit: "EUR",
      additivity: "additive",
      from: "field:rechnungsposition.nettowert",
      aggregation: "sum",
      fact: "data:rechnungsposition",
      time: ["field:rechnung.datum"],
      where: [
        {
          path: ["field:rechnung.kunde", "field:kunde.branche"],
          operator: "notIn",
          values: ["SO"],
        },
      ],
      origin: { origin: "element:erp" },
      reports: ["report:monatsbericht"],
    });
    expect(chunk?.markdown).toContain(
      "- **Definition:** Fakturierter Nettowert nach Gutschriften.\n",
    );
    expect(chunk?.markdown).toContain("### Woher kommt die Zahl?\n");
    expect(contextPackChunk(packOf("de"), "measure:gutschriftenquote")?.data).toMatchObject({
      formula: "(umsatz - nettoumsatz) / umsatz * 100",
      additivity: "nonAdditive",
    });
  });

  test("a fact's chunk carries its grain, header, dimensions with roles and writing steps", () => {
    const chunk = contextPackChunk(packOf("en"), "data:rechnungsposition");
    expect(chunk?.data).toMatchObject({
      grain: "Eine Zeile je Rechnungsposition",
      keyFields: ["field:rechnung.nummer", "field:rechnungsposition.position"],
      header: "data:rechnung",
      dimensions: [
        { dimension: "data:kunde", roles: [["field:rechnung.kunde"]], conformed: true },
        { dimension: "data:material", roles: [["field:rechnungsposition.material"]] },
        { dimension: "site", roles: [["field:rechnung.werk"]], conformed: true },
      ],
      writtenBy: [{ process: "process:o2c", data: "data:rechnung" }],
    });
  });

  test("an object's chunk carries its groups, leading systems, fields and code lists", () => {
    const chunk = contextPackChunk(packOf("de"), "data:kunde");
    expect(chunk?.data).toMatchObject({
      businessKey: "Kundennummer",
      owner: "org:vertrieb",
      groups: [
        { group: "data:kunde.kaufmaennisch", leading: ["element:erp"] },
        { group: "data:kunde.kontakt", leading: ["element:crm"] },
      ],
    });
    expect(chunk?.markdown).toContain("  - Werte: `MB` Maschinenbau, `AU` Automotive, `SO`\n");
  });

  test("the Markdown pack is the chunks' Markdown, the JSON pack lists the chunks' JSON", () => {
    const pack = packOf("de");
    expect(contextPackMarkdown(pack)).toBe(pack.chunks.map((chunk) => chunk.markdown).join("\n"));
    for (const chunk of pack.chunks.slice(1)) {
      expect(
        chunk.markdown.startsWith(
          `## ${{ measure: "Kennzahl", fact: "Fakt", masterData: "Stammdaten", physical: "Physische Tabellen", documents: "Dokumente" }[chunk.kind as string]}: ${chunk.title}\n`,
        ),
      ).toBe(true);
    }
    const json = JSON.parse(contextPackJson(pack));
    expect(json.chunks.map((chunk: { id: string }) => chunk.id)).toEqual(
      pack.chunks.map((chunk) => chunk.id),
    );
    const last = pack.chunks.at(-1);
    if (last === undefined) throw new Error("no chunk");
    expect(JSON.parse(contextPackChunkJson(last))).toEqual(json.chunks.at(-1));
    expect(contextPackChunk(pack, "data:angebot")).toBeUndefined();
  });
});

describe("de and en", () => {
  test("give the same chunks and data; only the header's locale and the texts differ", () => {
    const [de, en] = [packOf("de"), packOf("en")];
    expect(en.chunks.map((chunk) => chunk.id)).toEqual(de.chunks.map((chunk) => chunk.id));
    de.chunks.forEach((chunk, index) => {
      const other = en.chunks[index];
      expect(other?.kind).toBe(chunk.kind);
      if (chunk.kind === "header") {
        expect({ ...other?.data, locale: "de" }).toEqual(chunk.data);
      } else {
        expect(other?.data).toEqual(chunk.data);
        expect(other?.title).toBe(chunk.title);
      }
    });
  });

  test("the Markdown has the same lines with the same keys, names and codes", () => {
    const de = contextPackMarkdown(packOf("de")).split("\n");
    const en = contextPackMarkdown(packOf("en")).split("\n");
    expect(en.length).toBe(de.length);
    expect(contextPackMarkdown(packOf("en"))).not.toBe(contextPackMarkdown(packOf("de")));
    const codeSpans = (line: string) =>
      [...line.matchAll(/`([^`]+)`/g)]
        .map(([, span]) => span)
        .filter((span) => span !== "de" && span !== "en");
    de.forEach((line, index) => {
      expect(codeSpans(en[index] ?? ""), line).toEqual(codeSpans(line));
    });
  });
});

describe("no records", () => {
  /** Every line of the example's files: names, descriptions, codes and targets come from them. */
  const declared = new Set(
    [...EXAMPLE_FILES.values()].flatMap((text) => text.split(/\r?\n/).map((line) => line.trim())),
  );
  const declaredText = [...declared].join("\n");
  const VALUE_SETS = new Set<string>([
    ...CONTEXT_PACK_CHUNK_KINDS,
    ...FIELD_TYPES,
    ...FILTER_OPERATORS,
    ...MEASURE_AGGREGATIONS,
    ...MEASURE_DIRECTIONS,
    ...OVER_TIME_AGGREGATIONS,
    ...SNAPSHOT_KINDS,
    "additive",
    "semiAdditive",
    "nonAdditive",
    "site",
    "legalEntity",
    "EUR",
    // The physical chunks: dialects, table roles, history roles, join kinds, why a
    // join or a KPI is not derivable.
    ...SQL_DIALECTS,
    ...TABLE_ROLES,
    ...HISTORY_ROLES,
    "references",
    "businessKey",
    "header",
    "org",
    "date",
    "role",
    "validity",
    "current",
    "noDimensionTable",
    "missingPair",
    "noKey",
    "factDate",
    "history",
    "aggregation",
    "field",
    "time",
    "where",
  ]);
  /** A table alias of a physical chunk's FROM: `f`, `h`, `h1` …, `d1` …. */
  const ALIAS = /^(?:f|h\d*|d\d+)$/;
  /** The words SQL text adds to the declared names, literals and aliases. */
  const SQL_WORDS = new Set(
    "ON AND OR IS NULL NOT IN SUM AVG MIN MAX COUNT DISTINCT TRUE FALSE 1 0 *".split(" "),
  );
  /** The properties that hold SQL text: built from declared names, codes and aliases only. */
  const SQL_TEXT = new Set(["sql", "on", "expression"]);

  /** SQL text whose every name and literal is declared (quotes taken off), an alias or a keyword. */
  function declaredSql(text: string): boolean {
    const tokens = text.match(/'(?:[^']|'')*'|"(?:[^"]|"")*"|\[[^\]]*\]|`[^`]*`|[^\s.,()=<>]+/g);
    return (tokens ?? []).every((token) => {
      const quoted = /^['"[`]/.test(token);
      const inner = quoted ? token.slice(1, -1).replaceAll("''", "'").replaceAll('""', '"') : token;
      return SQL_WORDS.has(token) || ALIAS.test(token) || declaredText.includes(inner);
    });
  }

  /** Every leaf of `value` with its property name. */
  function leaves(value: unknown, name = ""): [string, unknown][] {
    if (Array.isArray(value)) return value.flatMap((item) => leaves(item, name));
    if (typeof value === "object" && value !== null) {
      return Object.entries(value).flatMap(([key, item]) => leaves(item, key));
    }
    return [[name, value]];
  }

  test.each(locales)(
    "%s: every value of every chunk is a key, a value of a DSL set or declared text",
    (locale) => {
      const pack = packOf(locale);
      for (const chunk of pack.chunks) {
        for (const [name, value] of leaves(chunk.data)) {
          const where = `${chunk.id} ${name}: ${String(value)}`;
          expect(name, where).not.toMatch(/count|rows?$|sample|record|total|profil/i);
          if (typeof value === "number") {
            // The only numbers: the format version and the fiscal year's first month.
            expect(["format", "fiscalYearStart"], where).toContain(name);
            continue;
          }
          if (typeof value === "boolean") {
            expect(value, where).toBe(true);
            continue;
          }
          expect(typeof value, where).toBe("string");
          const text = value as string;
          if (SQL_TEXT.has(name)) {
            expect(declaredSql(text), where).toBe(true);
            continue;
          }
          const known =
            isElementKey(text) ||
            contextPackChunk(pack, text) !== undefined ||
            // The header lists a physical chunk by its title: the fact's and the system's names.
            pack.chunks.some((entry) => entry.kind === "physical" && entry.title === text) ||
            ALIAS.test(text) ||
            VALUE_SETS.has(text) ||
            text === locale ||
            text === COMMIT ||
            text
              .split("\n")
              .every((line) => line.trim() === "" || declaredText.includes(line.trim()));
          expect(known, where).toBe(true);
        }
      }
    },
  );
});

describe("Markdown safety", () => {
  test("a declared line that starts with # cannot open a chunk of its own", async () => {
    const { model: tiny } = await compile(
      new Map([
        ["c4visual.json", `{ "dslVersion": "0", "currency": "chf", "fiscalYearStart": 4 }`],
        [
          "catalog/data.c4v",
          [
            'masterData artikel "Artikel" {',
            '  description """',
            "    # Keine Überschrift",
            "    Zweite Zeile",
            '    """',
            "}",
            "",
          ].join("\n"),
        ],
      ]),
    );
    const pack = contextPack(tiny, { locale: "de" });
    expect(pack.chunks[0]?.data).toMatchObject({ currency: "CHF", fiscalYearStart: 4 });
    expect(pack.chunks[0]?.markdown).toContain("- **Geschäftsjahr beginnt im:** April\n");
    expect(pack.chunks[0]?.markdown).toMatch(/^# Geschäftsdatenmodell\n/);
    const markdown = contextPackMarkdown(pack);
    expect(markdown).toContain("\n\\# Keine Überschrift\nZweite Zeile\n");
    expect(markdown.match(/^#{1,2} /gm)).toEqual(["# ", "## "]);
  });

  test("a setext underline or a code fence in a declared text opens no block of its own", async () => {
    const { model: tiny } = await compile(
      new Map([
        ["c4visual.json", `{ "dslVersion": "0" }`],
        [
          "catalog/data.c4v",
          [
            'masterData artikel "Artikel" {',
            '  description """',
            "    Keine Überschrift",
            "    ===",
            "    ```",
            "    Kein Code",
            '    """',
            "}",
            'masterData kunde "Kunde" {}',
            "",
          ].join("\n"),
        ],
      ]),
    );
    const markdown = contextPackMarkdown(contextPack(tiny, { locale: "de" }));
    expect(markdown).toContain("\nKeine Überschrift\n\\===\n\\```\nKein Code\n");
    // No line opens a fence, so the next chunk's heading is one.
    expect(markdown).not.toMatch(/^```/m);
    expect(markdown.match(/^#{1,2} /gm)).toEqual(["# ", "## ", "## "]);
  });
});
