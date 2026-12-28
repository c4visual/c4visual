// Keeps the guides' UI labels true: a guide (the pages of docs/use/ and docs/de/ that are no reader
// guide, the import and the Expert tools) quotes the app's labels in „…“ (no screenshots), and every quoted label must exist
// in the i18n resources (`ui.json` and `enums.json` of packages/i18n), so a renamed button fails
// here instead of leaving a guide that names a button nobody finds. A German page (below `docs/de/`)
// quotes the German resources; an English page quotes the English ones and may add the German
// name beside it, so it is checked against both. A label with a placeholder (`{{count}}`) matches
// any text in its place ("Conflict in 1 file" is "Conflict in {{count}} file"); a label in bold
// inside a longer text (`<b>main has changed.</b> …`) matches on its own. „…“ in a guide is for
// UI labels only: example data and names go in `code` or plain text. The task-shaped admin guides
// in docs/operate/ and the customization guide quote labels the
// same way and are checked with them. The scenarios and snapshots guide names each
// scenario action as the English interface shows it, with the German label beside it. This is the
// one check of quoted labels against the i18n resources; scripts/guides.test.mjs checks the
// bilingual guides' sections and that they use no quotation marks besides „…“.
// The reader guides of the documentation site (Getting started and Use, in German and English)
// set the app's labels in bold instead, as the site's approved form does: there every bold text
// must be a label of the i18n resources, with the same locale rules; a term or a lead-in that is
// no label is set in italics.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, test } from "vitest";

const url = (file) => new URL(`../${file}`, import.meta.url);
const read = (file) => readFileSync(url(file), "utf8");
const json = (file) => JSON.parse(read(file));

/** Repo-relative paths of the Markdown files below `dir`, sorted. */
const markdownBelow = (dir) =>
  readdirSync(url(dir), { recursive: true })
    .map((entry) => `${dir}/${String(entry).replaceAll("\\", "/")}`)
    .filter((file) => file.endsWith(".md") && statSync(url(file)).isFile())
    .sort();

/** The reader guides: their labels are in bold (`**Landscape**`), and every bold text is a label. */
const READER_PAGES = [
  "getting-started/what-is-c4visual",
  "getting-started/quick-start",
  "getting-started/tour",
  "getting-started/rollout",
  "use/read-the-architecture",
  "use/process-map",
  "use/kpis",
  "use/keep-your-department-current",
  "use/work-instructions",
  "use/write-instructions",
  "use/ai-drafts",
  "use/interview",
  "use/review-and-decide",
  "use/scenarios",
  "use/faq",
  "use/troubleshooting",
];
const READER = READER_PAGES.flatMap((page) => [`docs/${page}.md`, `docs/de/${page}.md`]);

/** The guides that quote labels in „…“: the pages below docs/use/ and docs/de/ and some Model and Operate pages, never a reader guide. */
const GUIDES = [
  ...markdownBelow("docs/use"),
  ...markdownBelow("docs/de").filter((file) => file !== "docs/de/index.md"),
  "docs/model/import.md",
  "docs/model/expert-tools.md",
  "docs/operate/customization.md",
  "docs/operate/documents.md",
  "docs/operate/git-and-mirror.md",
  "docs/operate/running.md",
].filter((file) => !READER.includes(file));

/** Every string of a resource tree. */
const strings = (tree) =>
  typeof tree === "string" ? [tree] : Object.values(tree).flatMap((value) => strings(value));

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const squash = (text) => text.replace(/\s+/g, " ").trim();

/**
 * What a resource string offers as labels: the whole text and each bold part, markup dropped;
 * `{{param}}`, `<tag/>` and `$t(key)` stand for any text.
 */
function labelForms(value) {
  const bold = [...value.matchAll(/<b>([\s\S]*?)<\/b>/g)].map(([, part]) => part);
  return [value, ...bold].map((form) =>
    squash(
      form
        .replace(/\{\{[^}]+\}\}|<[a-z]+\/>|\$t\([^)]*\)/gi, "\u0000")
        .replace(/<\/?[a-z]+>/gi, ""),
    ),
  );
}

/** The labels of one locale: exact texts, and patterns for the texts with a placeholder. */
function labelsOf(locale) {
  const exact = new Set();
  const patterns = [];
  for (const namespace of ["ui", "enums"]) {
    for (const value of strings(json(`packages/i18n/src/locales/${locale}/${namespace}.json`))) {
      for (const form of labelForms(value)) {
        const parts = form.split("\u0000");
        if (parts.length === 1) exact.add(form);
        // A text of placeholders and punctuation only ("{{name}} ({{count}})") names no label.
        else if (/\p{L}/u.test(form)) {
          patterns.push(new RegExp(`^${parts.map(escapeRegExp).join(".+?")}$`, "u"));
        }
      }
    }
  }
  return { has: (label) => exact.has(label) || patterns.some((pattern) => pattern.test(label)) };
}

const LABELS = { de: labelsOf("de"), en: labelsOf("en") };

/** The locales a guide's labels may come from: below `docs/de/` German, every other page English or German. */
const localesOf = (file) => (file.startsWith("docs/de/") ? ["de"] : ["en", "de"]);

const blank = (match) => match.replace(/[^\n]/g, " ");

/** The prose of a page: fenced code, HTML comments and inline code blanked out. */
const prose = (text) =>
  text
    .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[^\n]*$|(?![\s\S]))/gm, blank)
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g, blank);

/**
 * The labels a page quotes in „…“, with their line, line breaks inside a quote folded to one
 * space. A „ without its closing “ (or a nested „) is reported as a label of its own, so it fails.
 */
function quotedLabels(text) {
  const body = prose(text);
  const lineAt = (index) => body.slice(0, index).split("\n").length;
  return [...body.matchAll(/„([^„“]*)(“?)/g)].map((match) => ({
    line: lineAt(match.index),
    label: match[2] === "“" ? squash(match[1]) : `unclosed „${squash(match[1]).slice(0, 40)}`,
  }));
}

/** The bold texts of a page, with their line, line breaks inside folded to one space. */
function boldLabels(text) {
  const body = prose(text);
  const lineAt = (index) => body.slice(0, index).split("\n").length;
  return [...body.matchAll(/\*\*(?=\S)([^*]*?\S)\*\*/g)].map((match) => ({
    line: lineAt(match.index),
    label: squash(match[1]),
  }));
}

const isKnown = (file, label) => localesOf(file).some((locale) => LABELS[locale].has(label));

describe("UI labels quoted in the guides", () => {
  test.each(["de", "en"])("the viewing guide uses its locale's matrix symbols (%s)", (locale) => {
    const file = `docs/${locale === "de" ? "de/" : ""}use/read-the-architecture.md`;
    const text = squash(read(file));
    const cells = json(`packages/i18n/src/locales/${locale}/ui.json`).views.matrix.cell;
    for (const { symbol, label } of Object.values(cells)) {
      expect(text).toContain(`| **${symbol}** | **${label}**:`);
    }
  });

  test("the checker reads labels, placeholders and bold parts", () => {
    expect(quotedLabels("Click „Merge“, then\n„Update\n  proposal #3“ and `„code“`.")).toEqual([
      { line: 1, label: "Merge" },
      { line: 2, label: "Update proposal #3" },
    ]);
    expect(quotedLabels("„open")).toEqual([{ line: 1, label: "unclosed „open" }]);
    expect(LABELS.en.has("Merge")).toBe(true);
    expect(LABELS.en.has("Conflict in 1 file")).toBe(true);
    expect(LABELS.en.has("main has changed.")).toBe(true);
    expect(LABELS.de.has("Übernehmen")).toBe(true);
    expect(LABELS.en.has("Übernehmen")).toBe(false);
    expect(LABELS.en.has("Merge everything now")).toBe(false);
    expect(LABELS.en.has("Anything at all")).toBe(false);
    expect(isKnown("docs/use/x.md", "Prüfung")).toBe(true);
    expect(isKnown("docs/de/use/x.md", "Review")).toBe(false);
    // One placeholder rule for every guide: any text stands in for `{{count}}`, a number
    // as well as a word.
    expect(LABELS.de.has("Führt 5 Stammdaten-Objekte")).toBe(true);
    expect(LABELS.de.has("Führt viele Stammdaten-Objekte")).toBe(true);
    expect(LABELS.en.has("7 of 8 steps linked")).toBe(true);
    expect(LABELS.de.has("Nach Ebene (ISA-95)")).toBe(true);
    expect(LABELS.de.has("Nach Ebene")).toBe(false);
    expect(LABELS.en.has("Nach Werk")).toBe(false);
    expect(isKnown("docs/use/read-the-architecture.md", "Nach Werk")).toBe(true);
    expect(isKnown("docs/de/use/read-the-architecture.md", "Landscape")).toBe(false);
  });

  test("the Expert review guide names the app's labels", () => {
    expect(READER).toContain("docs/use/review-and-decide.md");
    expect(boldLabels(read("docs/use/review-and-decide.md")).length).toBeGreaterThan(50);
  });

  test.each(["de", "en"])("the scenarios guide names each scenario action (%s)", (locale) => {
    const text = squash(read(`docs/${locale === "de" ? "de/" : ""}use/scenarios.md`));
    const scenarios = json(`packages/i18n/src/locales/${locale}/ui.json`).scenarios;
    const actions = [
      (t) => t.switcher.createScenario,
      (t) => t.switcher.createSnapshot,
      (t) => t.changes.show,
      (t) => t.changes.compareWith,
      (t) => t.refresh.button,
      (t) => t.switcher.propose,
      (t) => t.propose.confirm,
      (t) => t.switcher.archive,
    ];
    const named = actions.map((pick) => `**${pick(scenarios)}**`);
    expect(named.filter((label) => !text.includes(label))).toEqual([]);
  });

  test("the checker reads bold labels", () => {
    expect(boldLabels("**Landscape** and\n**Show\n  changes**, `**code**` ** no **")).toEqual([
      { line: 1, label: "Landscape" },
      { line: 2, label: "Show changes" },
    ]);
  });

  test.each(READER)("every bold text of %s is a label of its i18n resources", (file) => {
    const unknown = boldLabels(read(file))
      .filter(({ label }) => !isKnown(file, label))
      .map(({ line, label }) => `${file}:${line} **${label}**`);
    expect(unknown).toEqual([]);
  });

  test.each(GUIDES)("every label %s quotes exists in its i18n resources", (file) => {
    // The entries of the diagnostic codes come from the resources: their „…“ hold what a finding names.
    const text = read(file).replace(/<!-- codes: [\s\S]*?<!-- \/codes -->/g, (entries) =>
      entries.replace(/[^\n]/g, ""),
    );
    const unknown = quotedLabels(text)
      .filter(({ label }) => !isKnown(file, label))
      .map(({ line, label }) => `${file}:${line} „${label}“`);
    expect(unknown).toEqual([]);
  });
});
