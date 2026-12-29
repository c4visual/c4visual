// Makes the knowledge sources of the demo company from the invented material of #658, as finished pages and tables:
// `node scripts/demo-knowledge.mjs`. The demo loads them without the knowledge container (apps/server/src/demo/demo-knowledge.ts); a test makes them
// again and finds no difference (scripts/demo-knowledge.test.mjs).
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const EXAMPLES = fileURLToPath(new URL("../examples/", import.meta.url));
const MATERIAL = join(EXAMPLES, "knowledge-material");
export const TARGET = join(EXAMPLES, "demo-company-layer", "knowledge");
const WIKI = "https://wiki.beispiel-erp.example";

const FACTS = { responsible: null, ended: false, outdatedMonths: 24 };
const VENDOR = {
  ...{ publisher: "vendor", version: "12", rightsHolder: "Beispiel ERP AG" },
  licence: "Für die Demo erfunden (MIT, wie C4visual)",
};
const OWN = {
  basis: "own",
  text: "Für das Beispielunternehmen erfunden, Teil von C4visual und wie C4visual unter der MIT-Lizenz.",
};

/** The titles of the folders: each is a page of the wiki, too, with its pages below it. */
const FOLDERS = {
  en: {
    finance: "Finance",
    inventory: "Inventory",
    production: "Production",
    purchasing: "Purchasing",
    sales: "Sales",
    system: "System",
  },
  de: {
    einkauf: "Einkauf",
    finanzen: "Finanzen",
    grundlagen: "Grundlagen",
    verkauf: "Verkauf",
  },
};

/** What the knowledge container makes of a file: its pages, and its pictures as the server keeps them. */
async function file(path, facts) {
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
    page: async ({ lost, ...page }) => void pages.push({ ...page, lost: listed(lost) }),
  });
  const { length: bytes } = data;
  return { file: { name: posix.basename(path), bytes, ...facts, lost: all, pages }, pictures };
}

const files = (element, facts, read) => ({
  source: {
    element,
    facts: { kind: "files", language: "de", ...VENDOR, ...facts, ...FACTS },
    ...{ basis: OWN, ai: true, files: read.map(({ file }) => file) },
  },
  pictures: new Map(read.flatMap(({ pictures }) => [...pictures])),
});

const manual = async () =>
  files(
    "element:mes",
    {
      name: "Beispiel MES: Bedienhandbuch",
      ...{ version: "7.2", rightsHolder: "Beispiel Leittechnik GmbH" },
    },
    [
      await file("mes-manual/mes-manual-de.pdf", {
        ...{ title: "MES Bedienhandbuch", version: "7.2", edition: "2026-03-01" },
      }),
    ],
  );

const slides = async () =>
  files(
    "element:crm",
    {
      name: "Beispiel CRM: Schulungsunterlagen",
      ...{ version: "2026.1", rightsHolder: "Beispiel CRM GmbH" },
    },
    [
      await file("crm-slides/crm-grundlagen-de.pptx", {
        title: "CRM: Grundlagen für den Außendienst",
        ...{ version: "2026.1", edition: null },
      }),
    ],
  );

const read = (...path) => readFileSync(join(MATERIAL, ...path), "utf8").replaceAll("\r\n", "\n");

/** How a page names another one: the first 32 digits of the SHA-256 of its reference (`KnowledgePageInput`). */
export const keyOf = (reference) =>
  createHash("sha256").update(reference).digest("hex").slice(0, 32);

function wiki(language, name) {
  const folders = FOLDERS[language];
  const found = readdirSync(join(MATERIAL, "erp-wiki", language)).sort();
  if (found.join() !== Object.keys(folders).join()) throw new Error(`Name the folders ${found}`);
  const page = (reference, parent, position, title, text) => ({
    ...{ reference, parent, position, title, text },
    original: { kind: "web", url: `${WIKI}/${reference}` },
    lost: [],
  });
  const pages = found.flatMap((folder, position) => {
    const top = `${language}/${folder}`;
    const below = readdirSync(join(MATERIAL, "erp-wiki", language, folder))
      .filter((file) => file.endsWith(".md"))
      .sort()
      .map((file, at) => {
        const [heading, ...rest] = read("erp-wiki", language, folder, file).split("\n");
        const text = rest
          .join("\n")
          .trim()
          .replace(/\]\(([^):]+)\.md\)/g, (_, path) => `](page:${keyOf(posix.join(top, path))})`);
        return page(`${top}/${file.slice(0, -3)}`, top, at, heading.replace(/^# /, ""), text);
      });
    const list = below.map(({ reference, title }) => `- [${title}](page:${keyOf(reference)})`);
    return [page(top, null, position, folders[folder], list.join("\n")), ...below];
  });
  return {
    element: "element:erp",
    facts: { name, kind: "wiki", language, ...VENDOR, ...FACTS },
    ...{ basis: OWN, ai: true, pages },
  };
}

/** The cells of a line of a CSV file without line breaks in its cells. */
const cellsOf = (line) =>
  [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(
    ([, quoted, plain]) => quoted?.replaceAll('""', '"') ?? plain,
  );

function dictionary() {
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
      description: cell("COLUMN_COMMENT"),
    });
  }
  return {
    element: "element:erp",
    facts: {
      ...{ name: "ERP-Datenbank", kind: "dictionary", publisher: "own", version: "12" },
      ...{ language: "de", licence: null, rightsHolder: "Muster Antriebstechnik", ...FACTS },
    },
    basis: { basis: "own-database", text: "Für das Beispielunternehmen erfunden." },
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

/** The sources by the names of their files, and the pictures by their hashes. */
export async function demoKnowledge() {
  const [mes, crm] = [await manual(), await slides()];
  return {
    sources: {
      "erp-wiki-en.json": textOf(wiki("en", "Beispiel ERP: Wiki des Herstellers (englisch)")),
      "erp-wiki-de.json": textOf(wiki("de", "Beispiel ERP: Wiki des Herstellers (deutsch)")),
      "erp-datenbank.json": textOf(dictionary()),
      "mes-handbuch.json": textOf(mes.source),
      "crm-schulung.json": textOf(crm.source),
    },
    pictures: new Map([...mes.pictures, ...crm.pictures]),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // The readers are TypeScript.
  await import("../apps/server/src/resolve-hooks.ts");
  const { sources, pictures } = await demoKnowledge();
  rmSync(join(TARGET, "pictures"), { recursive: true, force: true });
  mkdirSync(join(TARGET, "pictures"), { recursive: true });
  const made = [
    ...Object.entries(sources),
    ...[...pictures].map(([hash, bytes]) => [`pictures/${hash}.png`, bytes]),
  ];
  for (const [name, content] of made) {
    writeFileSync(join(TARGET, name), content);
    console.log(`${name}: ${Math.round(content.length / 1000)} kB`);
  }
}
