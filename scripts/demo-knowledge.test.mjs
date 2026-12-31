import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { demoKnowledge, keyOf, TARGETS } from "./demo-knowledge.mjs";

// The demo company's knowledge sources are what `node scripts/demo-knowledge.mjs` makes of the material of #658, in both languages.
const [de, en] = await Promise.all(
  ["de", "en"].map(async (language) => {
    const { sources: made, pictures } = await demoKnowledge(language);
    const sources = Object.fromEntries(
      Object.entries(made).map(([name, text]) => [name, JSON.parse(text)]),
    );
    return { language, made, pictures, sources };
  }),
);

// Another version of zlib packs the same picture into other bytes, so its name is no part of the comparison.
const unnamed = (text) => text.replace(/picture:[0-9a-f]{64}/g, "picture:");

describe.each([de, en])("in $language", ({ language, made, pictures, sources: byName }) => {
  const target = TARGETS[language];
  const sources = Object.values(byName);
  const pages = sources.flatMap((source) => source.pages ?? []);

  test("the committed files are the ones the script makes", () => {
    expect(readdirSync(target).sort()).toEqual([...Object.keys(made), "pictures"].sort());
    const texts = Object.entries(made).map(([name, text]) => {
      const committed = readFileSync(join(target, name), "utf8").replaceAll("\r\n", "\n");
      expect(unnamed(committed), name).toBe(unnamed(text));
      return committed;
    });
    const named = [...texts.join("").matchAll(/picture:([0-9a-f]{64})/g)].map(([, hash]) => hash);
    const kept = readdirSync(join(target, "pictures")).map((name) => name.slice(0, -".png".length));
    expect(kept.sort()).toEqual([...new Set(named)].sort());
    expect(kept).toHaveLength(pictures.size);
    for (const hash of kept) {
      const bytes = readFileSync(join(target, "pictures", `${hash}.png`));
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(hash);
    }
  });

  test("50 pages in ten folders, 300 tables with 3,062 columns, and every link leads to a page", () => {
    const tables = sources.flatMap((source) => source.tables ?? []);
    const columns = tables.reduce((sum, table) => sum + table.columns.length, 0);
    expect([pages.length, tables.length, columns]).toEqual([60, 300, 3062]);
    let links = 0;
    for (const { pages = [] } of sources) {
      const targets = pages.map(({ reference }) => `page:${keyOf(reference)}`);
      for (const [, target] of pages.flatMap(({ text }) => [...text.matchAll(/\]\(([^)]*)\)/g)])) {
        expect(targets).toContain(target);
        links += 1;
      }
    }
    expect(links).toBeGreaterThan(60);
  });

  test("each says that it is invented, and excerpts may go to an AI", () => {
    for (const { ai, basis } of sources) {
      expect(ai).toBe(true);
      expect(basis.text).toMatch(language === "de" ? /erfunden/ : /^Invented /);
    }
  });

  test("the manual and the slides are whole, and say which of their pages no search can find", () => {
    const files = sources.flatMap(({ element, files = [] }) =>
      files.map(({ name, pages }) => [
        ...[element, name, pages.length],
        pages
          .filter(({ lost }) => lost.some(({ code }) => code === "scanned"))
          .map((p) => p.number),
      ]),
    );
    expect(files).toEqual([
      ["element:mes", `mes-manual-${language}.pdf`, 10, [9]],
      [
        ...["element:crm", language === "de" ? "crm-grundlagen-de.pptx" : "crm-basics-en.pptx"],
        ...[8, [8]],
      ],
    ]);
  });
});

describe("the English ones say what the German ones say", () => {
  /** The pages of the wiki's articles, each beside the one it was made from. */
  const ARTICLES = {
    einkauf: "purchasing",
    "einkauf/lohnbearbeitung": "purchasing/subcontracting-with-provided-parts",
    finanzen: "finance",
    "finanzen/belege-anhaengen": "finance/attach-and-find-documents",
    "finanzen/skonto": "finance/cash-discount",
    grundlagen: "basics",
    "grundlagen/export-in-tabellen": "basics/export-to-a-spreadsheet",
    "grundlagen/listen-und-varianten": "basics/lists-and-variants",
    "grundlagen/meldungen": "basics/message-numbers",
    "grundlagen/navigation": "basics/navigation",
    "grundlagen/vertretung": "basics/set-up-a-deputy",
    verkauf: "sales",
    "verkauf/anzahlung-und-schlussrechnung": "sales/down-payment-and-final-invoice",
    "verkauf/preisaenderung-zum-stichtag": "sales/change-prices-on-a-key-date",
  };
  const whole = ({ title, text }) => `${title ?? ""}\n${text}`;
  const pagesOf = ({ sources }, name) => sources[name].files[0].pages;
  const wikiOf = ({ sources }) =>
    new Map(sources["erp-wiki-de.json"].pages.map((page) => [page.reference, page]));

  test("the same files about the same systems, all in English", () => {
    const shape = ({ sources }) =>
      Object.entries(sources).map(([name, { element, facts }]) => [
        ...[name, element, facts.kind, facts.publisher, facts.version],
      ]);
    expect(shape(en)).toEqual(shape(de));
    // A page without a title says so, too: the server takes no other.
    const parts = (one) =>
      pagesOf(one, "mes-handbuch.json").map((page) => [Object.keys(page), page.title === null]);
    expect(parts(en)).toEqual(parts(de));
    for (const { facts } of Object.values(en.sources)) expect(facts.language).toBe("en");
  });

  test("a page has the figures, codes, headings, steps and rows of its German one", () => {
    const [german, english] = [wikiOf(de), wikiOf(en)];
    expect([...german.keys()].sort()).toEqual(
      Object.keys(ARTICLES)
        .map((one) => `de/${one}`)
        .sort(),
    );
    expect(english.size).toBe(german.size);
    const pairs = [
      ...Object.entries(ARTICLES).map(([from, to]) => [
        german.get(`de/${from}`),
        english.get(`articles/${to}`),
      ]),
      ...pagesOf(de, "crm-schulung.json").map((page, at) => [
        page,
        pagesOf(en, "crm-schulung.json")[at],
      ]),
    ];
    const told = (page) => {
      const text = whole(page).replace(/(?:page|picture):[0-9a-f]+/g, "");
      return {
        figures: (text.match(/\d+(?:[.,]\d+)*/g) ?? [])
          .map((one) => one.replace(/[.,]/g, ""))
          .sort(),
        codes: (text.match(/`[^`]+`|CRM-E\d+/g) ?? []).map((one) => one.replace("Strg", "Ctrl")),
        lines: text.split("\n").map((line) => /^(?:#+|\d+\.|\s*-|\||!)?/.exec(line)?.[0]),
      };
    };
    for (const [from, to] of pairs)
      expect([from.reference ?? from.number, told(to)]).toEqual([
        from.reference ?? from.number,
        told(from),
      ]);
  });

  test("the dictionary has the same tables, columns and types, and every description is an English one", () => {
    const [german, english] = [de, en].map(({ sources }) => sources["erp-datenbank.json"].tables);
    const plain = (tables) =>
      tables.map(({ columns, ...table }) => [
        table,
        columns.map(({ description: _, ...column }) => column),
      ]);
    expect(plain(english)).toEqual(plain(german));
    const said = new Map();
    for (const [at, { columns }] of german.entries())
      for (const [index, { description }] of columns.entries())
        said.set(description, english[at].columns[index].description);
    expect(new Set(said.values()).size).toBe(said.size);
    const signs = (text) => text.match(/\d+|(?<!\p{L})[A-Z]{1,2}(?![\p{L}.-])/gu) ?? [];
    for (const [text, other] of said) expect([text, signs(other)]).toEqual([text, signs(text)]);
    // One nobody uses would hide a change of the German one.
    const phrases = new Set(
      [...said.keys()].flatMap((text) => {
        const [, first, below] = /^(.*?) \((.*)\)$/.exec(text) ?? [null, text];
        return [first, ...(below?.split(" zu: ") ?? [])];
      }),
    );
    const listed = JSON.parse(
      readFileSync(
        new URL("../examples/knowledge-material/erp-dictionary/phrases-en.json", import.meta.url),
        "utf8",
      ),
    );
    expect(Object.keys(listed).sort()).toEqual([...phrases].sort());
    expect(Object.keys(listed).filter((one) => listed[one] === one)).toEqual(["Material", "Name"]);
  });

  test("no German is left but the names of tables and columns", () => {
    const GERMAN =
      /[äöüßÄÖÜ„]|\bBeispiel\b|\b(?:und|oder|der|das|den|dem|des|ein|eine|einen|einer|für|mit|nicht|wird|werden|ist|sind|auf|aus|bei|beim|nach|von|vom|zu|zum|zur|im|je|ab|über|ohne|durch|wenn|noch|nur|auch|Sie)\b/i;
    const texts = Object.values(en.sources).flatMap(
      ({ facts, basis, pages = [], files = [], tables = [] }) => [
        ...[facts.name, facts.rightsHolder, facts.licence ?? "", basis.text],
        ...[...pages, ...files.flatMap((one) => one.pages)].map(whole),
        ...files.map(({ title }) => title),
        ...tables.flatMap(({ columns }) => columns.map(({ description }) => description)),
      ],
    );
    expect(texts.length).toBeGreaterThan(3000);
    // The reader heads a slide's notes in both languages, and MIT is a license.
    const german = texts.filter((text) =>
      GERMAN.test(text.replace(/Notizen \/ Notes|\bMIT\b/g, "")),
    );
    expect(german).toEqual([]);
  });
});
