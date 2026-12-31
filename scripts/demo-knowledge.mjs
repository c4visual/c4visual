// Makes the knowledge sources of the demo company from the invented material of #658, as finished pages and tables:
// `node scripts/demo-knowledge.mjs`. The demo loads them without the knowledge container (apps/server/src/demo/demo-knowledge.ts); a test makes them
// again and finds no difference (scripts/demo-knowledge.test.mjs). Once in German and once in English, for the demo company in English (#1027).
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const EXAMPLES = fileURLToPath(new URL("../examples/", import.meta.url));
const MATERIAL = join(EXAMPLES, "knowledge-material");
const LAYER = join(EXAMPLES, "demo-company-layer");
/** Where the sources lie, by the language the demo company is read in. */
export const TARGETS = {
  de: join(LAYER, "knowledge"),
  en: join(LAYER, "translations", "en", "knowledge"),
};
const WIKI = "https://wiki.beispiel-erp.example";

const FACTS = { responsible: null, ended: false, outdatedMonths: 24 };
const VENDOR = { publisher: "vendor", version: "12" };

/** The titles of the folders: each is a page of the wiki, too, with its pages below it. */
const ENGLISH_FOLDERS = {
  finance: "Finance",
  inventory: "Inventory",
  production: "Production",
  purchasing: "Purchasing",
  sales: "Sales",
  system: "System",
};

/**
 * What the sources are called and made from, by the language the demo company is read in. `from` is a folder of the material, `at` what its
 * pages' addresses begin with.
 */
const WORDS = {
  de: {
    licence: "Für die Demo erfunden (MIT, wie C4visual)",
    basis:
      "Für das Beispielunternehmen erfunden, Teil von C4visual und wie C4visual unter der MIT-Lizenz.",
    wikis: {
      "erp-wiki-en.json": {
        ...{ name: "Beispiel ERP: Wiki des Herstellers (englisch)", language: "en" },
        ...{ from: "erp-wiki/en", at: "en", folders: ENGLISH_FOLDERS },
      },
      "erp-wiki-de.json": {
        ...{ name: "Beispiel ERP: Wiki des Herstellers (deutsch)", language: "de" },
        ...{ from: "erp-wiki/de", at: "de" },
        folders: {
          einkauf: "Einkauf",
          finanzen: "Finanzen",
          grundlagen: "Grundlagen",
          verkauf: "Verkauf",
        },
      },
    },
    erp: "Beispiel ERP AG",
    dictionary: { name: "ERP-Datenbank", basis: "Für das Beispielunternehmen erfunden." },
    mes: {
      ...{ name: "Beispiel MES: Bedienhandbuch", rightsHolder: "Beispiel Leittechnik GmbH" },
      ...{ file: "mes-manual/mes-manual-de.pdf", title: "MES Bedienhandbuch" },
    },
    crm: {
      ...{ name: "Beispiel CRM: Schulungsunterlagen", rightsHolder: "Beispiel CRM GmbH" },
      file: "crm-slides/crm-grundlagen-de.pptx",
      title: "CRM: Grundlagen für den Außendienst",
    },
  },
  en: {
    licence: "Invented for the demo (MIT, like C4visual)",
    basis:
      "Invented for the example company, part of C4visual and, like C4visual, under the MIT license.",
    wikis: {
      "erp-wiki-en.json": {
        ...{ name: "Example ERP: vendor wiki", language: "en" },
        ...{ from: "erp-wiki/en", at: "en", folders: ENGLISH_FOLDERS },
      },
      "erp-wiki-de.json": {
        ...{ name: "Example ERP: vendor wiki, further articles", language: "en" },
        ...{ from: "erp-wiki-articles", at: "articles" },
        folders: { basics: "Basics", finance: "Finance", purchasing: "Purchasing", sales: "Sales" },
      },
    },
    // The English material was written for the measurement of #658, which pins it: it names an invented vendor in German and is spelled in British.
    words: {
      "Beispiel Leittechnik GmbH": "Example Control Technology GmbH",
      ...{
        olour: "olor",
        Grey: "Gray",
        cancelled: "canceled",
        metres: "meters",
        Licence: "License",
      },
      // The demo company's word for the department „Arbeitsvorbereitung“.
      ...{ "roduction planning": "roduction engineering" },
    },
    erp: "Example ERP AG",
    dictionary: { name: "ERP Database", basis: "Invented for the example company." },
    mes: {
      ...{ name: "Example MES: user manual", rightsHolder: "Example Control Technology GmbH" },
      ...{ file: "mes-manual/mes-manual-en.pdf", title: "MES User Manual" },
    },
    crm: {
      ...{ name: "Example CRM: training material", rightsHolder: "Example CRM GmbH" },
      file: "crm-slides/crm-basics-en.pptx",
      title: "CRM: Basics for field sales",
    },
  },
};

/** `text` with the other words of its language, if it has any. */
const said = (text, language) =>
  Object.entries(WORDS[language].words ?? {}).reduce(
    (now, [from, to]) => now?.replaceAll(from, to) ?? null,
    text,
  );

/** What the knowledge container makes of a file: its pages, and its pictures as the server keeps them. */
async function file(path, language, facts) {
  const { readDocument } = await import("../packages/import/src/document/index.ts");
  const { cleanPicture } = await import("../apps/server/src/pictures/clean.ts");
  const data = readFileSync(join(MATERIAL, path));
  const listed = (lost) => Object.entries(lost).map(([code, count]) => ({ code, count }));
  const [pages, pictures, all] = [[], new Map(), []];
  await readDocument(new Uint8Array(data), {
    ...{ name: posix.basename(path), pages: 5000, copyAllowed: false, pictureBytes: 5_000_000 },
    zip: { files: 1000, unpackedBytes: 50_000_000 },
    take: async (picture) => {
      const { bytes } = cleanPicture(picture);
      const name = createHash("sha256").update(bytes).digest("hex");
      pictures.set(name, bytes);
      return name;
    },
    about: async (lost) => void all.push(...listed(lost)),
    page: async ({ lost, ...page }) => {
      const [title, text] = [said(page.title, language), said(page.text, language)];
      pages.push({ ...page, title, text, lost: listed(lost) });
    },
  });
  const { length: bytes } = data;
  return { file: { name: posix.basename(path), bytes, ...facts, lost: all, pages }, pictures };
}

/** A source of one file in the language `language`. */
async function files(element, language, version, edition) {
  const { licence, basis, [element]: about } = WORDS[language];
  const { name, rightsHolder, title } = about;
  const read = await file(about.file, language, { title, version, edition });
  return {
    source: {
      element: `element:${element}`,
      facts: {
        ...{ kind: "files", language, publisher: "vendor", version, rightsHolder, licence },
        ...{ name, ...FACTS },
      },
      ...{ basis: { basis: "own", text: basis }, ai: true, files: [read.file] },
    },
    pictures: read.pictures,
  };
}

const read = (...path) => readFileSync(join(MATERIAL, ...path), "utf8").replaceAll("\r\n", "\n");

/** How a page names another one: the first 32 digits of the SHA-256 of its reference (`KnowledgePageInput`). */
export const keyOf = (reference) =>
  createHash("sha256").update(reference).digest("hex").slice(0, 32);

function wiki(reader, { name, language, from, at, folders }) {
  const { licence, basis, erp: rightsHolder } = WORDS[reader];
  const found = readdirSync(join(MATERIAL, from)).sort();
  if (found.join() !== Object.keys(folders).join()) throw new Error(`Name the folders ${found}`);
  const page = (reference, parent, position, title, text) => ({
    ...{ reference, parent, position, title, text },
    original: { kind: "web", url: `${WIKI}/${reference}` },
    lost: [],
  });
  const pages = found.flatMap((folder, position) => {
    const top = `${at}/${folder}`;
    const below = readdirSync(join(MATERIAL, from, folder))
      .filter((file) => file.endsWith(".md"))
      .sort()
      .map((file, index) => {
        const [heading, ...rest] = said(read(from, folder, file), reader).split("\n");
        const text = rest
          .join("\n")
          .trim()
          .replace(/\]\(([^):]+)\.md\)/g, (_, path) => `](page:${keyOf(posix.join(top, path))})`);
        return page(`${top}/${file.slice(0, -3)}`, top, index, heading.replace(/^# /, ""), text);
      });
    const list = below.map(({ reference, title }) => `- [${title}](page:${keyOf(reference)})`);
    return [page(top, null, position, folders[folder], list.join("\n")), ...below];
  });
  return {
    element: "element:erp",
    facts: { name, kind: "wiki", language, ...VENDOR, rightsHolder, licence, ...FACTS },
    ...{ basis: { basis: "own", text: basis }, ai: true, pages },
  };
}

/** The cells of a line of a CSV file without line breaks in its cells. */
const cellsOf = (line) =>
  [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(
    ([, quoted, plain]) => quoted?.replaceAll('""', '"') ?? plain,
  );

/**
 * What a column says in English. Its text is put together from phrases, `X (Y)` and `X (Y zu: Z)`; those of `phrases-en.json` are each one's
 * English. The names of the tables and columns stay as they are: they are the physical ones.
 */
function inEnglish(phrases, text) {
  const phrase = (german) => {
    if (!Object.hasOwn(phrases, german)) throw new Error(`phrases-en.json lacks „${german}“`);
    return phrases[german];
  };
  const [, first, below] = /^(.*?) \((.*)\)$/.exec(text) ?? [null, text];
  if (below === undefined) return phrase(first);
  return `${phrase(first)} (${below.split(" zu: ").map(phrase).join(" for: ")})`;
}

function dictionary(language) {
  const { name, basis } = WORDS[language].dictionary;
  const phrases = language === "en" && JSON.parse(read("erp-dictionary", "phrases-en.json"));
  const [head, ...lines] = read("erp-dictionary", "erp-dictionary.csv").trim().split("\n");
  const at = Object.fromEntries(cellsOf(head).map((name, index) => [name, index]));
  const tables = new Map();
  for (const cells of lines.map(cellsOf)) {
    const cell = (name) => cells[at[name]] || null;
    const names = {
      database: cell("TABLE_CATALOG"),
      schema: cell("TABLE_SCHEMA"),
      name: cell("TABLE_NAME"),
    };
    const key = JSON.stringify(names);
    if (!tables.has(key)) tables.set(key, { ...names, columns: [] });
    tables.get(key).columns.push({
      name: cell("COLUMN_NAME"),
      type: cell("DATA_TYPE"),
      key: cell("IS_KEY") === "YES",
      description: phrases ? inEnglish(phrases, cell("COLUMN_COMMENT")) : cell("COLUMN_COMMENT"),
    });
  }
  return {
    element: "element:erp",
    facts: {
      ...{ name, kind: "dictionary", publisher: "own", version: "12" },
      ...{ language, licence: null, rightsHolder: "Muster Antriebstechnik", ...FACTS },
    },
    basis: { basis: "own-database", text: basis },
    ...{ ai: true, tables: [...tables.values()] },
  };
}

/** One line for each page or table, so that a change shows where it is. */
function textOf({ pages, tables, files, ...source }) {
  if (files !== undefined) {
    const texts = files.map((one) => textOf(one).trimEnd().replaceAll("\n", "\n    "));
    return `${JSON.stringify(source, null, 2).slice(0, -2)},\n  "files": [\n    ${texts.join(",\n    ")}\n  ]\n}\n`;
  }
  const [name, items] = pages === undefined ? ["tables", tables] : ["pages", pages];
  const lines = items.map((item) => `    ${JSON.stringify(item)}`).join(",\n");
  return `${JSON.stringify(source, null, 2).slice(0, -2)},\n  "${name}": [\n${lines}\n  ]\n}\n`;
}

/** The sources by the names of their files, and the pictures by their hashes, for a reader of `language`. The files' names are the same in both. */
export async function demoKnowledge(language) {
  const mes = await files("mes", language, "7.2", "2026-03-01");
  const crm = await files("crm", language, "2026.1", null);
  const wikis = Object.entries(WORDS[language].wikis).map(([file, about]) => [
    file,
    textOf(wiki(language, about)),
  ]);
  return {
    sources: {
      ...Object.fromEntries(wikis),
      "erp-datenbank.json": textOf(dictionary(language)),
      "mes-handbuch.json": textOf(mes.source),
      "crm-schulung.json": textOf(crm.source),
    },
    pictures: new Map([...mes.pictures, ...crm.pictures]),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // The readers are TypeScript.
  await import("../apps/server/src/resolve-hooks.ts");
  for (const [language, target] of Object.entries(TARGETS)) {
    const { sources, pictures } = await demoKnowledge(language);
    rmSync(join(target, "pictures"), { recursive: true, force: true });
    mkdirSync(join(target, "pictures"), { recursive: true });
    const made = [
      ...Object.entries(sources),
      ...[...pictures].map(([hash, bytes]) => [`pictures/${hash}.png`, bytes]),
    ];
    for (const [name, content] of made) {
      writeFileSync(join(target, name), content);
      console.log(`${language}/${name}: ${Math.round(content.length / 1000)} kB`);
    }
  }
}
