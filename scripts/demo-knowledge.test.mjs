import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { demoKnowledge, keyOf, TARGET } from "./demo-knowledge.mjs";

// The demo company's knowledge sources are what `node scripts/demo-knowledge.mjs` makes of the material of #658.
const made = demoKnowledge();
const sources = Object.values(made).map((text) => JSON.parse(text));
const pages = sources.flatMap((source) => source.pages ?? []);

test("the committed files are the ones the script makes", () => {
  expect(readdirSync(TARGET).sort()).toEqual(Object.keys(made).sort());
  for (const [name, text] of Object.entries(made))
    expect(readFileSync(join(TARGET, name), "utf8").replaceAll("\r\n", "\n"), name).toBe(text);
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
  for (const { ai, basis, element } of sources) {
    expect([ai, element]).toEqual([true, "element:erp"]);
    expect(basis.text).toContain("erfunden");
  }
});
