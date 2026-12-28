// Keeps examples/knowledge-material what its README says: invented, small, free of personal data, and
// outside the image. Its questions are part of a measurement (#658): their numbers and pages are pinned.
// The PDF and PowerPoint files are read here as bytes only; the hostile one is never unpacked.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync, inflateSync } from "node:zlib";
import { expect, test } from "vitest";
import { dictionary, modelTables } from "../examples/knowledge-material/make/dictionary.mjs";

const FOLDER = "examples/knowledge-material";
const url = (file) => new URL(`../${FOLDER}/${file}`, import.meta.url);
const read = (file) => readFileSync(url(file), "utf8");
const files = readdirSync(fileURLToPath(url("")), { recursive: true, encoding: "utf8" })
  .map((name) => name.replaceAll("\\", "/"))
  .filter((name) => statSync(url(name)).isFile())
  .sort();
const HOSTILE = "pdf-samples/10-HOSTILE-unpacks-to-4-GB.pdf";
const binaries = files.filter((name) => /\.(?:pdf|pptx)$/.test(name));

test("the wiki has 40 English and 10 German pages, and every link in a page leads somewhere", () => {
  expect(files.filter((name) => name.startsWith("erp-wiki/en/"))).toHaveLength(40);
  expect(files.filter((name) => name.startsWith("erp-wiki/de/"))).toHaveLength(10);
  const dead = files
    .filter((name) => name.endsWith(".md"))
    .flatMap((name) =>
      [...read(name).matchAll(/\]\((?!https?:)([^)#]+)/g)]
        .map((link) => posix.join(posix.dirname(name), link[1]))
        .filter((target) => !existsSync(url(target)))
        .map((target) => `${name}: ${target}`),
    );
  expect(dead).toEqual([]);
});

test("a wiki page explains the error the demo's guide names, another tells the standard differently", () => {
  const guide = readFileSync(
    new URL("../demo-company/catalog/anleitungen/erp-fehlermeldungen.md", url("")),
    "utf8",
  );
  expect(guide).toContain("EK-2140");
  expect(read("erp-wiki/en/purchasing/error-ek-2140.md")).toMatch(/^# EK-2140: /);
  // The demo: released per plant by the head of purchasing, and the order is not saved.
  expect(guide).toContain("Die Einkaufsleitung gibt den Lieferanten für das Werk frei");
  expect(read("erp-wiki/en/purchasing/supplier-release.md")).toContain("**all plants**");
});

test("the dictionary has 300 tables, and one column differs from the demo company's model", () => {
  const rows = read("erp-dictionary/erp-dictionary.csv").trim().split("\n").slice(1);
  const columns = new Map(
    rows.map((row) => {
      const [, , table, column, , ...rest] = row.split(",");
      const type = /^"?([^"]+?)"?,(?:YES|NO),(YES|NO),/.exec(rest.join(","));
      return [`${table}.${column}`, `${type?.[1]} ${type?.[2] === "YES"}`];
    }),
  );
  expect(new Set(rows.map((row) => row.split(",")[2])).size).toBe(300);
  expect(rows).toHaveLength(dictionary().reduce((sum, table) => sum + table.columns.length, 0));
  const model = modelTables(
    readFileSync(new URL("../demo-company/catalog/schemas/erp.c4v", url("")), "utf8"),
  );
  expect(model.length).toBeGreaterThan(10);
  const different = model.flatMap((table) =>
    table.columns
      .filter(({ name, type, key }) => columns.get(`${table.name}.${name}`) !== `${type} ${key}`)
      .map(({ name }) => `${table.name}.${name}`),
  );
  expect(different).toEqual(["RUECKMELDUNG.AUSSCHUSSGRUND"]);
});

test("the questions keep their numbers, and each names a page that exists", () => {
  const questions = JSON.parse(read("questions/questions.json"));
  const count = (group) => questions.filter((question) => question.group === group).length;
  expect(["code", "german", "english", "names", "none"].map(count)).toEqual([15, 20, 25, 20, 10]);
  expect(new Set(questions.map((question) => question.id)).size).toBe(90);
  for (const { id, group, page, also = [] } of questions) {
    expect(page === undefined, id).toBe(group === "none");
    for (const one of page ? [page, ...also] : [])
      expect(files, `${id}: ${one}`).toContain(one.split("#")[0]);
    if (group === "german") expect(page, id).toMatch(/\/de\/|-de\./);
    if (group === "english") expect(page, id).toMatch(/\/en\/|-en\./);
  }
  const terms = read("questions/terms.csv").trim().split("\n").slice(1);
  expect(terms.length).toBeLessThanOrEqual(200);
  for (const term of terms) expect(term).toMatch(/^[^;]+;[^;]+$/);
});

/** What stands in a file, its packed parts included, once as it is and once without zero bytes (UTF-16). */
function contents(name) {
  const data = readFileSync(url(name));
  const text = data.toString("latin1");
  const parts = [text];
  if (name.endsWith(".pptx")) {
    for (let at = text.indexOf("PK\x03\x04"); at >= 0; at = text.indexOf("PK\x03\x04", at + 4)) {
      const from = at + 30 + data.readUInt16LE(at + 26) + data.readUInt16LE(at + 28);
      const packed = data.subarray(from, from + data.readUInt32LE(at + 18));
      parts.push(
        (data.readUInt16LE(at + 8) === 8 ? inflateRawSync(packed) : packed).toString("utf8"),
      );
    }
  } else if (name !== HOSTILE) {
    for (const stream of text.matchAll(/stream\r?\n/g)) {
      const from = stream.index + stream[0].length;
      try {
        const packed = data.subarray(from, text.indexOf("endstream", from));
        parts.push(inflateSync(packed, { maxOutputLength: 4_000_000 }).toString("latin1"));
      } catch {
        // A picture or a font program in another form; the names around it stand in the file itself.
      }
    }
  }
  const whole = parts.join("\n");
  return `${whole}\n${whole.replaceAll("\0", "")}`;
}

test("the binary files are small and tell nothing about who made them where", () => {
  expect(binaries).toHaveLength(14);
  const own = [userInfo().username, hostname()].filter((name) => name.length > 4);
  for (const name of binaries) {
    expect(statSync(url(name)).size, name).toBeLessThan(300_000);
    const text = contents(name);
    expect(text, name).not.toMatch(
      /[A-Z]:\\|\/Users\/|\\Users\\|\/home\/|file:\/\/|AppData|OneDrive/,
    );
    // The runner of a container is called "root" or "node": only a person's name says something.
    for (const one of own.filter((word) => !/^(?:root|node|runner|muster)$/.test(word)))
      expect(text.toLowerCase().includes(one.toLowerCase()), `${name}: ${one}`).toBe(false);
    // Times are fixed and in no time zone.
    for (const [date] of text.matchAll(/D:\d{14}[^)>\s]*/g))
      expect(date, name).toMatch(/^D:2026(?:0202|0301)080000(?:Z|\+00)/);
    // Encrypted: its metadata, too. pdf_samples.py writes a title only.
    if (name.includes("encrypted")) continue;
    const people = [
      ...text.matchAll(/\/(?:Author|Creator|Producer)\s*\(((?:\\.|[^\\)])*)\)/g),
      ...text.matchAll(/<(?:dc:creator|cp:lastModifiedBy|Company|Manager)>([^<]*)</g),
      ...[...text.matchAll(/\/(?:Author|Creator|Producer)\s*<([0-9A-Fa-f]+)>/g)].map(([, hex]) => [
        "",
        Buffer.from(hex, "hex").toString("latin1").replace("þÿ", "").replaceAll("\0", ""),
      ]),
    ].map((match) => match[1].replace(/^(?:þÿ|\\376\\377)/, ""));
    for (const one of people)
      expect(one, name).toMatch(
        /^$|^Beispiel |^Chromium$|^Skia\/PDF|^Writer$|^LibreOffice \d|^groff |^gropdf |^GPL Ghostscript|^PDFKit$|^pdf-lib|^\\?\(unspecified|^ReportLab|^Tesseract/,
      );
  }
});

test("the fonts inside the files are open ones", () => {
  for (const name of binaries.filter((one) => one.endsWith(".pdf"))) {
    const fonts = [...contents(name).matchAll(/\/FontName\s*\/([^\s/<>[\]()]+)/g)].map(
      (one) => one[1],
    );
    for (const font of fonts)
      expect(font.replace(/^[A-Z]{6}\+/, ""), name).toMatch(
        // GlyphLessFont is Tesseract's own font without any drawing.
        /^(?:IBMPlex|Liberation|GlyphLessFont|(?:Times|Helvetica|Courier)\b)/,
      );
  }
});

test("nothing of it reaches the image", () => {
  const root = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  expect(root(".dockerignore").split("\n")).toContain("examples/knowledge-material");
  expect(root("Dockerfile")).not.toContain("knowledge-material");
});
