// The entries of the help page "Diagnostics" (docs/reference/diagnostics.md and docs/de/…), written from the
// texts of packages/i18n, which the app shows, too (#739). Between two marks of an area stands a table
// of its codes and one entry per code; everything else on the page is written by hand.
//
//   node scripts/diagnostics-page.mjs     writes both pages
//
// scripts/diagnostics-page.test.mjs fails when a page is not what this writes.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { diagnosticHelp, diagnosticSeverity } from "../packages/i18n/src/diagnostic-help.ts";

const url = (path) => new URL(`../${path}`, import.meta.url);
const read = (path) => readFileSync(url(path), "utf8");

export const PAGES = {
  en: "docs/reference/diagnostics.md",
  de: "docs/de/reference/diagnostics.md",
};

const WORDS = {
  en: {
    severity: { error: "Error", warning: "Warning", info: "Info" },
    table: ["Code", "Severity", "What is wrong"],
    says: "C4visual says:",
    means: "What it means:",
    matters: "Why it matters:",
    fix: "How to fix it:",
  },
  de: {
    severity: { error: "Fehler", warning: "Warnung", info: "Hinweis" },
    table: ["Code", "Schwere", "Was nicht stimmt"],
    says: "C4visual meldet:",
    means: "Was das heißt:",
    matters: "Warum es wichtig ist:",
    fix: "So beheben Sie es:",
  },
};

/** Escaped for Markdown, except between backticks: there the page would show the entity itself. */
const plain = (text) =>
  text
    .split(/(`[^`]*`)/)
    .map((part, i) => (i % 2 ? part : part.replaceAll("<", "&lt;").replaceAll(">", "&gt;")))
    .join("");

/** A message of which one param is a sentence of its own (`enums:<set>.<value>`): the page shows this one of them. */
const SENTENCES = { "C4V-VAL-009": { param: "notice", set: "noticeDay", value: "open" } };

/** A message with "…" where the app puts the names of the model. */
export const messageText = (message) =>
  plain(message.replace(/\{\{[^}]*\}\}/g, "…").replaceAll("….", "…"));

/** The table and the entries of one area (`MD`) in one language. */
export function areaEntries(area, locale) {
  const words = WORDS[locale];
  const messages = JSON.parse(read(`packages/i18n/src/locales/${locale}/diagnostics.json`));
  const enums = JSON.parse(read(`packages/i18n/src/locales/${locale}/enums.json`));
  const messageOf = (code) => {
    const sentence = SENTENCES[code];
    return sentence === undefined
      ? messages[code]
      : messages[code].replace(`{{${sentence.param}}}`, enums[sentence.set][sentence.value]);
  };
  const codes = Object.keys(diagnosticSeverity)
    .filter((code) => code.startsWith(`C4V-${area}-`))
    .sort();
  const table = [
    `| ${words.table.join(" | ")} |`,
    "|---|---|---|",
    ...codes.map((code) => {
      const severity = words.severity[diagnosticSeverity[code]];
      return `| [${code}](#${code.toLowerCase()}) | ${severity} | ${diagnosticHelp[locale][code]?.name} |`;
    }),
  ];
  const entries = codes.map((code) => {
    const help = diagnosticHelp[locale][code];
    return [
      `<a id="${code.toLowerCase()}"></a>`,
      "",
      `### ${code}: ${help?.name}`,
      "",
      `**${words.severity[diagnosticSeverity[code]]}.** ${words.says} ${messageText(messageOf(code))}`,
      "",
      `**${words.means}** ${plain(help?.means ?? "")}`,
      "",
      `**${words.matters}** ${plain(help?.matters ?? "")}`,
      "",
      `**${words.fix}**`,
      "",
      ...(help?.fix ?? []).map((line) => `- ${plain(line)}`),
    ].join("\n");
  });
  return [table.join("\n"), ...entries].join("\n\n");
}

const AREA = /(<!-- codes: ([A-Z]+)[^\n]*-->\n)[\s\S]*?(\n<!-- \/codes -->)/g;

/**
 * A page without its written entries, its lines kept: what the guides' tests read, since the „…“ of an entry
 * hold what a finding names and not the app's labels.
 */
export const withoutEntries = (text) =>
  text.replace(AREA, (entries) => entries.replace(/[^\n]/g, ""));

/** The areas a page has marks for, in its order. */
export const areasOf = (text) => [...text.matchAll(AREA)].map(([, , area]) => area);

/** The page with its entries written anew. */
export const withEntries = (text, locale) =>
  text.replace(AREA, (_, open, area, close) => `${open}\n${areaEntries(area, locale)}\n${close}`);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [locale, page] of Object.entries(PAGES)) {
    writeFileSync(url(page), withEntries(read(page), locale));
    console.log(`${page}: written`);
  }
}
