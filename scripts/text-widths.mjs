// IBM Plex's glyph advances for the layout's text estimate:
//
//   node scripts/text-widths.mjs advances [--check]
//   node scripts/text-widths.mjs measure
//
// `advances` reads the advance widths of IBM Plex Sans 400 and 600 and IBM Plex Mono 400 from
// IBM's unmodified WOFF files, the fonts packages/diagram-ui bundles (ADR-0019), and writes
// them to packages/views/src/layout/plex-advances.ts; with `--check` it only fails when that file
// is not current (scripts/text-widths.test.mjs runs the check in `pnpm test`).
//
// `measure` renders the example's de/en texts in Playwright Chromium (from apps/web) with the
// bundled woff2 files of packages/diagram-ui, as the canvas draws them (a `<span>` with
// `white-space: pre`, kerning and ligatures on), and writes their widths to
// packages/views/test/fixtures/plex-widths.json; packages/views/test/layout-room.test.ts checks
// that `textWidth` is never below them and at most a documented bound above. Re-run it after an
// IBM Plex upgrade. Not part of `pnpm test` (it needs Chromium).
// Install Chromium once: pnpm --filter @c4visual/web exec playwright install --only-shell chromium

import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const IBM = path.join(ROOT, "packages", "diagram-ui", "node_modules", "@ibm");
export const ADVANCES_FILE = path.join(
  ROOT,
  "packages",
  "views",
  "src",
  "layout",
  "plex-advances.ts",
);
const WIDTHS_FILE = path.join(ROOT, "packages", "views", "test", "fixtures", "plex-widths.json");

/** The faces the estimate uses: IBM's complete WOFF files (the woff2 subsets have the same advances). */
export const FACES = {
  sansRegular: path.join(IBM, "plex-sans", "fonts", "complete", "woff", "IBMPlexSans-Regular.woff"),
  sansSemiBold: path.join(
    IBM,
    "plex-sans",
    "fonts",
    "complete",
    "woff",
    "IBMPlexSans-SemiBold.woff",
  ),
  monoRegular: path.join(IBM, "plex-mono", "fonts", "complete", "woff", "IBMPlexMono-Regular.woff"),
};

/** The code points `from` to `to` (both included) as a string. */
const range = (from, to) =>
  Array.from({ length: to - from + 1 }, (_, i) => String.fromCodePoint(from + i)).join("");

/**
 * The glyphs of the table: printable ASCII, Latin-1's letters and signs, the typographic marks
 * the example and the translations use, and the further signs and letters of the faces the canvas
 * bundles (packages/diagram-ui/src/theme/fonts.css: the rest of the Latin1 subset's signs, the
 * Latin2 subset's Latin Extended-A letters and the capital sharp s, and the Pi subset's UI
 * arrows). Others fall back to their
 * base letter, else 1 em. New glyphs go at the end: the tables keep their order.
 */
export const GLYPHS = [
  ...range(0x20, 0x7e),
  ...[...range(0xa1, 0xff)].filter((glyph) => glyph !== "\u00ad"),
  ..."‘’‚“”„–—…•‹›€",
  "\u00a0",
  "\u0131",
  ...range(0x152, 0x153),
  ...range(0x2020, 0x2021),
  "\u2030",
  "\u2044",
  "\u2122",
  "\u2212",
  ...range(0x100, 0x101),
  ...range(0x104, 0x130),
  ...range(0x132, 0x151),
  ...range(0x154, 0x17f),
  "\u1e9e",
  "\u2192",
  "\u2194",
].join("");

// --- WOFF ------------------------------------------------------------------------------------

/** The tables of a WOFF 1.0 file, inflated (https://www.w3.org/TR/WOFF/). */
export function woffTables(buffer) {
  if (buffer.toString("latin1", 0, 4) !== "wOFF") throw new Error("not a WOFF 1.0 file");
  const count = buffer.readUInt16BE(12);
  const tables = new Map();
  for (let i = 0; i < count; i += 1) {
    const at = 44 + 20 * i;
    const tag = buffer.toString("latin1", at, at + 4);
    const offset = buffer.readUInt32BE(at + 4);
    const compressed = buffer.readUInt32BE(at + 8);
    const original = buffer.readUInt32BE(at + 12);
    const data = buffer.subarray(offset, offset + compressed);
    tables.set(tag, compressed < original ? inflateSync(data) : data);
  }
  return tables;
}

/** Unicode code point → glyph id, from the cmap's Windows Unicode BMP subtable (format 4). */
function cmapFormat4(cmap) {
  const count = cmap.readUInt16BE(2);
  for (let i = 0; i < count; i += 1) {
    const platform = cmap.readUInt16BE(4 + 8 * i);
    const encoding = cmap.readUInt16BE(6 + 8 * i);
    const offset = cmap.readUInt32BE(8 + 8 * i);
    if (platform !== 3 || encoding !== 1 || cmap.readUInt16BE(offset) !== 4) continue;
    const segments = cmap.readUInt16BE(offset + 6) / 2;
    const ends = offset + 14;
    const starts = ends + 2 * segments + 2;
    const deltas = starts + 2 * segments;
    const ranges = deltas + 2 * segments;
    return (code) => {
      for (let s = 0; s < segments; s += 1) {
        if (code > cmap.readUInt16BE(ends + 2 * s)) continue;
        const start = cmap.readUInt16BE(starts + 2 * s);
        if (code < start) return 0;
        const delta = cmap.readInt16BE(deltas + 2 * s);
        const range = cmap.readUInt16BE(ranges + 2 * s);
        if (range === 0) return (code + delta) & 0xffff;
        const glyph = cmap.readUInt16BE(ranges + 2 * s + range + 2 * (code - start));
        return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
      }
      return 0;
    };
  }
  throw new Error("no Windows Unicode BMP cmap");
}

/** Parses each table of `table` at an offset once (coverage and class tables are shared). */
function memo(parse) {
  const parsed = new WeakMap();
  return (table, at) => {
    if (!parsed.has(table)) parsed.set(table, new Map());
    const byOffset = parsed.get(table);
    if (!byOffset.has(at)) byOffset.set(at, parse(table, at));
    return byOffset.get(at);
  };
}

/** Glyph id → coverage index (OpenType Coverage table, formats 1 and 2), else -1. */
const coverage = memo(parseCoverage);
/** Glyph id → class (OpenType ClassDef table, formats 1 and 2); unlisted glyphs are class 0. */
const classDef = memo(parseClassDef);

function parseCoverage(table, at) {
  const format = table.readUInt16BE(at);
  const count = table.readUInt16BE(at + 2);
  const index = new Map();
  for (let i = 0; i < count; i += 1) {
    if (format === 1) index.set(table.readUInt16BE(at + 4 + 2 * i), i);
    else {
      const start = table.readUInt16BE(at + 4 + 6 * i);
      const end = table.readUInt16BE(at + 6 + 6 * i);
      const first = table.readUInt16BE(at + 8 + 6 * i);
      for (let glyph = start; glyph <= end; glyph += 1) index.set(glyph, first + glyph - start);
    }
  }
  return (glyph) => index.get(glyph) ?? -1;
}

function parseClassDef(table, at) {
  const format = table.readUInt16BE(at);
  const classes = new Map();
  if (format === 1) {
    const start = table.readUInt16BE(at + 2);
    const count = table.readUInt16BE(at + 4);
    for (let i = 0; i < count; i += 1) classes.set(start + i, table.readUInt16BE(at + 6 + 2 * i));
  } else {
    const count = table.readUInt16BE(at + 2);
    for (let i = 0; i < count; i += 1) {
      const start = table.readUInt16BE(at + 4 + 6 * i);
      const end = table.readUInt16BE(at + 6 + 6 * i);
      const value = table.readUInt16BE(at + 8 + 6 * i);
      for (let glyph = start; glyph <= end; glyph += 1) classes.set(glyph, value);
    }
  }
  return (glyph) => classes.get(glyph) ?? 0;
}

/** Bytes of a ValueRecord, and the offset of its XAdvance in it (-1 without one). */
function valueRecord(format) {
  let size = 0;
  for (let bit = format; bit !== 0; bit >>= 1) size += 2 * (bit & 1);
  const xAdvance = format & 0x0004 ? 2 * ((format & 0x0001) + ((format & 0x0002) >> 1)) : -1;
  return { size, xAdvance };
}

/**
 * The XAdvance a PairPos subtable (lookup type 2, formats 1 and 2) adds between `first` and
 * `second` (both glyph ids): value1's and value2's, else undefined when it does not cover them.
 */
function pairAdvance(gpos, at, first, second) {
  const format = gpos.readUInt16BE(at);
  const covered = coverage(gpos, at + gpos.readUInt16BE(at + 2))(first);
  if (covered < 0) return undefined;
  const value1 = valueRecord(gpos.readUInt16BE(at + 4));
  const value2 = valueRecord(gpos.readUInt16BE(at + 6));
  const advance = (record) =>
    (value1.xAdvance < 0 ? 0 : gpos.readInt16BE(record + value1.xAdvance)) +
    (value2.xAdvance < 0 ? 0 : gpos.readInt16BE(record + value1.size + value2.xAdvance));
  if (format === 1) {
    const set = at + gpos.readUInt16BE(at + 10 + 2 * covered);
    const count = gpos.readUInt16BE(set);
    const stride = 2 + value1.size + value2.size;
    for (let i = 0; i < count; i += 1) {
      const record = set + 2 + stride * i;
      if (gpos.readUInt16BE(record) === second) return advance(record + 2);
    }
    return undefined;
  }
  const class1 = classDef(gpos, at + gpos.readUInt16BE(at + 8))(first);
  const class2 = classDef(gpos, at + gpos.readUInt16BE(at + 10))(second);
  const class2Count = gpos.readUInt16BE(at + 14);
  const stride = value1.size + value2.size;
  return advance(at + 16 + stride * (class1 * class2Count + class2));
}

/** The subtables of the GPOS `kern` feature's pair lookups, per lookup (extensions resolved). */
function kernLookups(gpos) {
  const features = gpos.readUInt16BE(6);
  const lookups = gpos.readUInt16BE(8);
  const indices = new Set();
  for (let i = 0; i < gpos.readUInt16BE(features); i += 1) {
    const record = features + 2 + 6 * i;
    if (gpos.toString("latin1", record, record + 4) !== "kern") continue;
    const feature = features + gpos.readUInt16BE(record + 4);
    for (let j = 0; j < gpos.readUInt16BE(feature + 2); j += 1) {
      indices.add(gpos.readUInt16BE(feature + 4 + 2 * j));
    }
  }
  return [...indices]
    .sort((a, b) => a - b)
    .map((index) => {
      const lookup = lookups + gpos.readUInt16BE(lookups + 2 + 2 * index);
      const type = gpos.readUInt16BE(lookup);
      const subtables = [];
      for (let k = 0; k < gpos.readUInt16BE(lookup + 4); k += 1) {
        const at = lookup + gpos.readUInt16BE(lookup + 6 + 2 * k);
        if (type === 2) subtables.push(at);
        else if (type === 9 && gpos.readUInt16BE(at + 2) === 2) {
          subtables.push(at + gpos.readUInt32BE(at + 4));
        }
      }
      return subtables;
    });
}

/**
 * A face's units per em, advance width per glyph of `glyphs` and its positive kerning: the pairs
 * of `glyphs` that the `kern` feature moves apart, by how much (font units). Each lookup adds the
 * most any of its subtables gives the pair, an upper bound of what a shaper applies; pairs moved
 * together are left out (the estimate keeps their room).
 */
export function faceAdvances(file, glyphs = GLYPHS) {
  const tables = woffTables(readFileSync(file));
  const head = tables.get("head");
  const hhea = tables.get("hhea");
  const hmtx = tables.get("hmtx");
  const unitsPerEm = head.readUInt16BE(18);
  const metrics = hhea.readUInt16BE(34);
  const glyphOf = cmapFormat4(tables.get("cmap"));
  const ids = [...glyphs].map((glyph) => {
    const id = glyphOf(glyph.codePointAt(0));
    if (id === 0)
      throw new Error(`${path.basename(file)} has no glyph for ${JSON.stringify(glyph)}`);
    return id;
  });
  const advances = ids.map((id) => hmtx.readUInt16BE(4 * Math.min(id, metrics - 1)));
  const gpos = tables.get("GPOS");
  const lookups = gpos === undefined ? [] : kernLookups(gpos);
  const kerning = [];
  for (const [i, first] of ids.entries()) {
    for (const [j, second] of ids.entries()) {
      let total = 0;
      for (const subtables of lookups) {
        const values = subtables
          .map((at) => pairAdvance(gpos, at, first, second))
          .filter((value) => value !== undefined);
        if (values.length > 0) total += Math.max(...values);
      }
      if (total > 0) kerning.push([glyphs[i] + glyphs[j], total]);
    }
  }
  return { unitsPerEm, advances, kerning };
}

// --- advances --------------------------------------------------------------------------------

function version(pkg) {
  return JSON.parse(readFileSync(path.join(IBM, pkg, "package.json"), "utf8")).version;
}

/** `source` as Biome formats it at `file` (the repository's formatter, so lint passes). */
function biomeFormat(source, file) {
  const biome = path.join(ROOT, "node_modules", "@biomejs", "biome", "bin", "biome");
  const result = spawnSync(process.execPath, [biome, "format", `--stdin-file-path=${file}`], {
    input: source,
    encoding: "utf8",
  });
  if (result.status !== 0) throw new Error(`biome format failed: ${result.stderr}`);
  return result.stdout;
}

/** The text of packages/views/src/layout/plex-advances.ts. */
export function advancesSource() {
  return biomeFormat(unformattedAdvances(), ADVANCES_FILE);
}

function unformattedAdvances() {
  const regular = faceAdvances(FACES.sansRegular);
  const semiBold = faceAdvances(FACES.sansSemiBold);
  const mono = faceAdvances(FACES.monoRegular);
  for (const face of [regular, semiBold, mono]) {
    if (face.unitsPerEm !== 1000) throw new Error(`units per em ${face.unitsPerEm}, not 1000`);
  }
  const monoAdvances = new Set(mono.advances);
  if (monoAdvances.size !== 1) throw new Error("IBM Plex Mono is not monospaced in the table");
  if (mono.kerning.length > 0)
    throw new Error("IBM Plex Mono kerns: the estimate assumes it does not");
  const rows = (advances) => {
    const lines = [];
    for (let i = 0; i < advances.length; i += 16) {
      lines.push(`  ${advances.slice(i, i + 16).join(", ")},`);
    }
    return lines.join("\n");
  };
  /** Pairs by amount, each amount's pairs concatenated, 60 glyphs (30 pairs) a line. */
  const kerning = (pairs) => {
    const byAmount = new Map();
    for (const [pair, amount] of pairs)
      byAmount.set(amount, [...(byAmount.get(amount) ?? []), pair]);
    return [...byAmount.keys()]
      .sort((a, b) => a - b)
      .map((amount) => {
        const all = byAmount.get(amount);
        const lines = [];
        for (let i = 0; i < all.length; i += 30)
          lines.push(JSON.stringify(all.slice(i, i + 30).join("")));
        return `  ${amount}:\n    ${lines.join(" +\n    ")},`;
      })
      .join("\n");
  };
  return `// Generated by scripts/text-widths.mjs (\`node scripts/text-widths.mjs advances\`), do not edit.
// Metrics read from IBM Plex Sans ${version("plex-sans")} and IBM Plex Mono ${version("plex-mono")}: IBM's unmodified
// font files, which packages/diagram-ui bundles (OFL-1.1, ADR-0019). Only their advance
// widths and kerning amounts, in 1/1000 em, no outlines or font program.

/** The glyphs of the tables below, one advance each, in this order. */
export const PLEX_GLYPHS = ${JSON.stringify(GLYPHS)};

/** IBM Plex Sans 400. */
export const PLEX_SANS_REGULAR: readonly number[] = [
${rows(regular.advances)}
];

/** IBM Plex Sans 600. */
export const PLEX_SANS_SEMIBOLD: readonly number[] = [
${rows(semiBold.advances)}
];

/**
 * The pairs of \`PLEX_GLYPHS\` that IBM Plex Sans 400's \`kern\` feature moves apart, by amount:
 * each string concatenates its pairs (two glyphs each). Pairs it moves together are left out.
 */
export const PLEX_SANS_REGULAR_KERNING: Readonly<Record<number, string>> = {
${kerning(regular.kerning)}
};

/** The same for IBM Plex Sans 600. */
export const PLEX_SANS_SEMIBOLD_KERNING: Readonly<Record<number, string>> = {
${kerning(semiBold.kerning)}
};

/** IBM Plex Mono 400: every glyph is this wide; it has no kerning. */
export const PLEX_MONO_ADVANCE = ${[...monoAdvances][0]};
`;
}

// --- measure ---------------------------------------------------------------------------------

/**
 * The faces and sizes the canvas draws text in, and which texts are measured in each: Sans 400 at
 * 12px (meta lines, tile lines) and 13px (tile names), Sans 600 at 12px to 15px (badges, edge
 * labels, titles, headings) and in uppercase at 12px (lane labels), Mono 400 at 12px (ids).
 */
const MEASURED_FACES = [
  { family: "IBM Plex Sans", weight: 400, size: 12, texts: "sans" },
  { family: "IBM Plex Sans", weight: 400, size: 13, texts: "sans" },
  { family: "IBM Plex Sans", weight: 600, size: 12, texts: "sans" },
  { family: "IBM Plex Sans", weight: 600, size: 13, texts: "sans" },
  { family: "IBM Plex Sans", weight: 600, size: 14, texts: "sans" },
  { family: "IBM Plex Sans", weight: 600, size: 15, texts: "sans" },
  { family: "IBM Plex Sans", weight: 600, size: 12, texts: "upper" },
  { family: "IBM Plex Mono", weight: 400, size: 12, texts: "mono" },
];

function c4vFiles(dir) {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".c4v"))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort();
}

function stringsOf(value, out) {
  if (typeof value === "string") out.push(value);
  else if (value && typeof value === "object")
    for (const v of Object.values(value)) stringsOf(v, out);
  return out;
}

/**
 * The texts to measure: the example's names and ids (every quoted string and identifier of its
 * `.c4v` files), and the German and English labels the views and the canvas show (`enums`, the
 * `views` and `canvas` parts of `ui`), with sample counts for their params; one line each, at most
 * 60 characters, only glyphs of the table (others fall back to `system-ui`, whose widths differ
 * per platform).
 */
export function sampleTexts() {
  const example = path.join(ROOT, "examples", "muster-fertigung");
  const names = new Set();
  const ids = new Set();
  for (const file of c4vFiles(example)) {
    const text = readFileSync(file, "utf8").replace(/\/\/[^\n]*/g, "");
    for (const match of text.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)) names.add(match[1]);
    for (const match of text
      .replace(/"(?:[^"\\\n]|\\.)*"/g, "")
      .matchAll(/\b[a-z][a-z0-9_.]*\b/g)) {
      if (match[0].includes("_") || match[0].includes(".")) ids.add(match[0]);
    }
  }
  const labels = new Set();
  for (const locale of ["de", "en"]) {
    const dir = path.join(ROOT, "packages", "i18n", "src", "locales", locale);
    const enums = JSON.parse(readFileSync(path.join(dir, "enums.json"), "utf8"));
    const ui = JSON.parse(readFileSync(path.join(dir, "ui.json"), "utf8"));
    for (const text of stringsOf([enums, ui.views, ui.canvas], [])) {
      for (const count of ["2", "12"]) {
        labels.add(text.replace(/\{\{\s*count\s*\}\}/g, count).replace(/\{\{[^}]*\}\}/g, "Lager"));
      }
    }
  }
  const glyphs = new Set(GLYPHS);
  const keep = (text) =>
    text.length > 0 && text.length <= 60 && [...text].every((glyph) => glyphs.has(glyph));
  const sans = [...new Set([...names, ...labels])].filter(keep).sort();
  return {
    sans,
    // Lane labels are drawn in uppercase (12px semibold).
    upper: [...new Set(sans.map((text) => text.toUpperCase()))].sort(),
    mono: [...ids].filter(keep).sort(),
  };
}

/** `<style>` with the bundled woff2 faces of packages/diagram-ui, as data URLs. */
function fontFaces() {
  const css = readFileSync(
    path.join(ROOT, "packages", "diagram-ui", "src", "theme", "fonts.css"),
    "utf8",
  );
  const base = path.join(ROOT, "packages", "diagram-ui", "src", "theme");
  return css.replace(/url\("([^"]+)"\)/g, (_, url) => {
    const data = readFileSync(path.resolve(base, url)).toString("base64");
    return `url("data:font/woff2;base64,${data}")`;
  });
}

async function measure() {
  const requireFromWeb = createRequire(path.join(ROOT, "apps", "web", "package.json"));
  const { chromium } = requireFromWeb("@playwright/test");
  const samples = sampleTexts();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><style>${fontFaces()}</style><body></body>`);
    const faces = await page.evaluate(
      async ({ faces, samples }) => {
        const span = document.createElement("span");
        span.style.whiteSpace = "pre";
        span.style.position = "absolute";
        document.body.append(span);
        for (const face of faces) {
          await document.fonts.load(
            `${face.weight} 16px "${face.family}"`,
            samples[face.texts].join(""),
          );
        }
        return faces.map((face) => {
          span.style.font = `${face.weight} ${face.size}px "${face.family}"`;
          const widths = samples[face.texts].map((text) => {
            span.textContent = text;
            // In 1/64 px (Chromium's LayoutUnit): exact in JSON.
            return span.getBoundingClientRect().width;
          });
          return { ...face, widths };
        });
      },
      { faces: MEASURED_FACES, samples },
    );
    const loaded = await page.evaluate(() =>
      [...document.fonts].filter((face) => face.status === "loaded").map((face) => face.family),
    );
    if (!loaded.includes("IBM Plex Sans") || !loaded.includes("IBM Plex Mono")) {
      throw new Error(`IBM Plex did not load (${loaded.join(", ") || "no face"})`);
    }
    const fixture = {
      $comment: [
        "Widths in px of the example's de/en texts in IBM Plex, measured by",
        "`node scripts/text-widths.mjs measure` (a <span> with white-space: pre in Playwright",
        "Chromium, the woff2 files of packages/diagram-ui); each face's widths in the order of its",
        "texts. test/layout-room.test.ts checks textWidth and monoWidth against them.",
      ].join(" "),
      chromium: browser.version(),
      texts: samples,
      faces,
    };
    writeFileSync(WIDTHS_FILE, biomeFormat(JSON.stringify(fixture), WIDTHS_FILE));
    const count = faces.reduce((sum, face) => sum + face.widths.length, 0);
    console.log(`${count} widths → ${path.relative(ROOT, WIDTHS_FILE)}`);
  } finally {
    await browser.close();
  }
}

// --- main ------------------------------------------------------------------------------------

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, flag] = process.argv.slice(2);
  if (command === "advances") {
    const source = advancesSource();
    if (flag === "--check") {
      if (readFileSync(ADVANCES_FILE, "utf8") !== source) {
        console.error(
          `${path.relative(ROOT, ADVANCES_FILE)} is stale: node scripts/text-widths.mjs advances`,
        );
        process.exit(1);
      }
    } else {
      writeFileSync(ADVANCES_FILE, source);
      console.log(`wrote ${path.relative(ROOT, ADVANCES_FILE)}`);
    }
  } else if (command === "measure") {
    await measure();
  } else {
    console.error("usage: node scripts/text-widths.mjs advances [--check] | measure");
    process.exit(2);
  }
}
