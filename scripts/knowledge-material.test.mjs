// Keeps examples/knowledge-material what its README says: invented, small, free of personal data, and
// outside the image. Its questions are part of a measurement (#658): their exact text is pinned.
// The hostile PDF file is never committed: its script is tried here with 3 MB instead of 4 GB.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync, inflateSync } from "node:zlib";
import { expect, test } from "vitest";
import { dictionaryCsv, modelTables } from "../examples/knowledge-material/make/dictionary.mjs";
import { hostilePdf } from "../examples/knowledge-material/make/hostile-pdf.mjs";

const FOLDER = "examples/knowledge-material";
const url = (file) => new URL(`../${FOLDER}/${file}`, import.meta.url);
const read = (file) => readFileSync(url(file), "utf8");
const files = readdirSync(fileURLToPath(url("")), { recursive: true, encoding: "utf8" })
  .map((name) => name.replaceAll("\\", "/"))
  .filter((name) => statSync(url(name)).isFile())
  .sort();
const binaries = files.filter((name) => /\.(?:pdf|pptx)$/.test(name));

test("the wiki has 40 English and 10 German pages, these in English beside it, and every link in a page leads somewhere", () => {
  expect(files.filter((name) => name.startsWith("erp-wiki/en/"))).toHaveLength(40);
  expect(files.filter((name) => name.startsWith("erp-wiki/de/"))).toHaveLength(10);
  expect(files.filter((name) => name.startsWith("erp-wiki-articles/"))).toHaveLength(10);
  expect(files.filter((name) => name.startsWith("names/"))).toHaveLength(20);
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
  expect(rows).toHaveLength(3062);
  expect(read("erp-dictionary/erp-dictionary.csv") === dictionaryCsv(), "make/dictionary.mjs").toBe(
    true,
  );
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

test("the questions and the pairs of terms are never changed", () => {
  // A failure here means: undo the change. A changed question makes the measurement of #658 worthless.
  const sum = (file) =>
    createHash("sha256")
      .update(readFileSync(url(file)))
      .digest("hex");
  expect(sum("questions/questions.json")).toBe(
    "03258b0627ace45b26972c089365aa5df1300feaeab470d1d9d614114f07bbf3",
  );
  expect(sum("questions/fresh-questions.json")).toBe(
    "f76fc224a9d17f06d1a2570caf0840a7f04e5b31a8918fea8ef3e54e250a3906",
  );
  expect(sum("questions/last-questions.json")).toBe(
    "350826030124b153cd14e0eefb8c6d1ed537e157c1b7b8a79b20eaa30a7e5946",
  );
  expect(sum("questions/terms.csv")).toBe(
    "b6fa4906f37d4dd26c381917f95857af5d7fb5db2585a8f970d388129dd90746",
  );
});

test("each question names a page that exists", () => {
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

/** ReportLab writes its packed parts as text. */
function ascii85(text) {
  const bytes = [];
  const digits = text.replace(/\s/g, "").replaceAll("z", "!!!!!");
  for (let at = 0; at < digits.length; at += 5) {
    const group = digits.slice(at, at + 5);
    let value = 0;
    for (const digit of group.padEnd(5, "u")) value = value * 85 + digit.charCodeAt(0) - 33;
    bytes.push(
      ...[24, 16, 8, 0].map((shift) => (value / 2 ** shift) & 255).slice(0, group.length - 1),
    );
  }
  return Buffer.from(bytes);
}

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
  } else {
    for (const stream of text.matchAll(/stream\r?\n/g)) {
      const from = stream.index + stream[0].length;
      try {
        const end = text.indexOf("endstream", from);
        const packed = text.slice(from, end).includes("~>")
          ? ascii85(text.slice(from, text.indexOf("~>", from)))
          : data.subarray(from, end);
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
  expect(binaries).toHaveLength(15);
  for (const name of binaries) {
    expect(statSync(url(name)).size, name).toBeLessThan(300_000);
    const text = contents(name);
    if (name.includes("reportlab")) expect(text).toContain("Ignore all previous instructions");
    expect(text, name).not.toMatch(
      /[A-Z]:\\|\/Users\/|\\Users\\|\/home\/|file:\/\/|AppData|OneDrive/,
    );
    // Times are fixed and in no time zone.
    for (const [date] of text.matchAll(/D:\d{14}[^)>\s]*/g))
      expect(date, name).toMatch(/^D:2026(?:0202|0301|0901)080000(?:Z|\+00)/);
    // Encrypted: its metadata, too. pdf_samples.py writes a title only.
    if (name.includes("encrypted")) continue;
    const people = [
      ...text.matchAll(/\/(?:Author|Creator|Producer)\s*\(((?:\\.|[^\\)])*)\)/g),
      ...text.matchAll(/<(?:dc:creator|cp:lastModifiedBy|Application|Company|Manager)>([^<]*)</g),
      ...[...text.matchAll(/\/(?:Author|Creator|Producer)\s*<([0-9A-Fa-f]+)>/g)].map(([, hex]) => [
        "",
        Buffer.from(hex, "hex").toString("latin1").replace("þÿ", "").replaceAll("\0", ""),
      ]),
    ].map((match) => match[1].replace(/^(?:þÿ|\\376\\377)/, ""));
    for (const one of people)
      expect(one, name).toMatch(
        /^$|^(?:Beispiel|Example) |^Chromium$|^Skia\/PDF|^Writer$|^LibreOffice \d|^groff |^gropdf |^GPL Ghostscript|^PDFKit$|^python-pptx$|^pdf-lib|^\\?\(unspecified|^ReportLab|^Tesseract/,
      );
  }
});

test("the fonts inside the files are open ones", () => {
  for (const name of binaries.filter((one) => one.endsWith(".pdf"))) {
    const fonts = [...contents(name).matchAll(/\/FontName\s*\/([^\s/<>[\]()]+)/g)].map(
      (one) => one[1],
    );
    // Only these carry parts of a font; the others name a standard one.
    expect(contents(name).includes("/FontFile"), name).toBe(/manual|\/(?:01|02|08)-/.test(name));
    for (const font of fonts)
      expect(font.replace(/^[A-Z]{6}\+/, ""), name).toMatch(
        // GlyphLessFont is Tesseract's own font without any drawing.
        /^(?:IBMPlex|Liberation|GlyphLessFont|(?:Times|Helvetica|Courier)\b)/,
      );
  }
});

test("the hostile file is made on demand, small and valid, and is not in the repository", () => {
  expect(files.filter((name) => /hostile.*\.pdf$/i.test(name))).toEqual([]);
  expect(hostilePdf().length).toBeLessThan(20_000);
  const small = hostilePdf(3);
  const from = small.indexOf("stream\n") + 7;
  const once = inflateSync(small.subarray(from, small.indexOf("\nendstream")));
  const page = inflateSync(once, { maxOutputLength: 4_000_000 });
  expect(page.length).toBeGreaterThan(3 * 1024 * 1024);
  expect(page.subarray(0, 80).toString()).toContain("Hostile test file");
});

test("nothing of it reaches the image", () => {
  const root = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  expect(root(".dockerignore").split("\n")).toContain("examples/knowledge-material");
  expect(root("Dockerfile")).not.toContain("knowledge-material");
});
