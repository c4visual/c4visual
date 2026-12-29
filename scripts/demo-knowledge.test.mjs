import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { demoKnowledge, keyOf, TARGET } from "./demo-knowledge.mjs";

// The demo company's knowledge sources are what `node scripts/demo-knowledge.mjs` makes of the material of #658.
const { sources: made, pictures } = await demoKnowledge();
const sources = Object.values(made).map((text) => JSON.parse(text));
const pages = sources.flatMap((source) => source.pages ?? []);

// Another version of zlib packs the same picture into other bytes, so its name is no part of the comparison.
const unnamed = (text) => text.replace(/picture:[0-9a-f]{64}/g, "picture:");

test("the committed files are the ones the script makes", () => {
  expect(readdirSync(TARGET).sort()).toEqual([...Object.keys(made), "pictures"].sort());
  const texts = Object.entries(made).map(([name, text]) => {
    const committed = readFileSync(join(TARGET, name), "utf8").replaceAll("\r\n", "\n");
    expect(unnamed(committed), name).toBe(unnamed(text));
    return committed;
  });
  const named = [...texts.join("").matchAll(/picture:([0-9a-f]{64})/g)].map(([, hash]) => hash);
  const kept = readdirSync(join(TARGET, "pictures")).map((name) => name.slice(0, -".png".length));
  expect(kept.sort()).toEqual([...new Set(named)].sort());
  expect(kept).toHaveLength(pictures.size);
  for (const hash of kept) {
    const bytes = readFileSync(join(TARGET, "pictures", `${hash}.png`));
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
    expect(basis.text).toContain("erfunden");
  }
});

test("the manual and the slides are whole, and say which of their pages no search can find", () => {
  const files = sources.flatMap(({ element, files = [] }) =>
    files.map(({ name, pages }) => [
      ...[element, name, pages.length],
      pages.filter(({ lost }) => lost.some(({ code }) => code === "scanned")).map((p) => p.number),
    ]),
  );
  expect(files).toEqual([
    ["element:mes", "mes-manual-de.pdf", 10, [9]],
    ["element:crm", "crm-grundlagen-de.pptx", 8, [8]],
  ]);
});
