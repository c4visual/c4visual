// The help page "Diagnostics" says what the app says (#739): scripts/diagnostics-page.mjs writes its entries from
// packages/i18n.

import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { diagnosticHelp, diagnosticSeverity } from "../packages/i18n/src/diagnostic-help.ts";
import { areasOf, messageText, PAGES, withEntries } from "./diagnostics-page.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const codes = Object.keys(diagnosticSeverity).sort();

test.each(Object.entries(PAGES))(
  "the page in %s is what the texts of the app give",
  (locale, page) => {
    const text = read(page);
    expect(text === withEntries(text, locale), "run: node scripts/diagnostics-page.mjs").toBe(true);
    // Every code has its entry, with its anchor and its name.
    const entries = [...text.matchAll(/^<a id="([^"]+)"><\/a>\n\n### (C4V-[A-Z]+-\d{3}): (.+)$/gm)];
    expect(entries.map(([, , code]) => code).sort()).toEqual(codes);
    for (const [, anchor, code, name] of entries)
      expect([anchor, name]).toEqual([code.toLowerCase(), diagnosticHelp[locale][code]?.name]);
  },
);

test("both pages have the same areas in the same order", () => {
  const [en, de] = [areasOf(read(PAGES.en)), areasOf(read(PAGES.de))];
  expect(de).toEqual(en);
  expect([...en].sort()).toEqual([...new Set(codes.map((code) => code.split("-")[1]))].sort());
});

test("a message shows … for the names of the model, and no markup", () => {
  expect(messageText("„{{consumer}}“ nutzt „{{data}}“ (->).")).toBe("„…“ nutzt „…“ (-&gt;).");
  expect(messageText("<b> schreibt `a.b -> c`.")).toBe("&lt;b&gt; schreibt `a.b -> c`.");
});
