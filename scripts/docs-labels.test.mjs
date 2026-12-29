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
// no label is set in italics. A label that exists can still be the wrong one, so a German reader guide is compared with its
// English twin as well: the labels of both stand in the same order, and each pair is one text of the app in two languages. An
// English label with several German words takes the word that scripts/docs-label-words.mjs has for the page.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { withoutEntries } from "./diagnostics-page.mjs";
import { GERMAN_WORDS } from "./docs-label-words.mjs";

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
        .split(/<\/?[a-z]+>/i)
        .join(""),
    ),
  );
}

/** The labels of one locale with the keys that show them: exact texts, and patterns for the texts with a placeholder. */
function labelsOf(locale) {
  const exact = new Map();
  const patterns = [];
  const add = (tree, path) => {
    for (const [name, value] of Object.entries(tree)) {
      const key = `${path}.${name}`;
      if (typeof value !== "string") {
        add(value, key);
        continue;
      }
      for (const form of labelForms(value)) {
        const parts = form.split("\u0000");
        if (parts.length === 1) exact.set(form, (exact.get(form) ?? new Set()).add(key));
        // A text of placeholders and punctuation only ("{{name}} ({{count}})") names no label.
        else if (/\p{L}/u.test(form)) {
          patterns.push([new RegExp(`^${parts.map(escapeRegExp).join(".+?")}$`, "u"), key]);
        }
      }
    }
  };
  for (const namespace of ["ui", "enums"])
    add(json(`packages/i18n/src/locales/${locale}/${namespace}.json`), namespace);
  const matching = new Map();
  return {
    has: (label) => exact.has(label) || patterns.some(([pattern]) => pattern.test(label)),
    /** The keys whose whole text the label is. */
    exact: (label) => exact.get(label) ?? new Set(),
    /** The keys with a placeholder the label may come from. */
    matching: (label) => {
      const known = matching.get(label);
      if (known !== undefined) return known;
      const keys = new Set(patterns.filter(([p]) => p.test(label)).map(([, key]) => key));
      matching.set(label, keys);
      return keys;
    },
  };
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

const overlap = (a, b) => [...a].some((key) => b.has(key));
const compared = new Map();

/** Whether one key of the app has the English and the German label. */
function isOneLabel(english, german) {
  const id = `${english}\u0000${german}`;
  const known = compared.get(id);
  if (known !== undefined) return known;
  const same =
    overlap(LABELS.en.exact(english), LABELS.de.exact(german)) ||
    overlap(LABELS.en.matching(english), LABELS.de.matching(german));
  compared.set(id, same);
  return same;
}

/** So far apart two labels may stand when the languages order a sentence differently. */
const NEARBY = 8;

/** The labels of a page and its German twin as pairs, in their order, and those left over on either side. */
function pairsOf(english, german) {
  const pairs = [];
  let [start, n, m] = [0, english.length, german.length];
  // Most labels stand one to one: only what lies between needs the comparison of each with each.
  while (start < Math.min(n, m) && isOneLabel(english[start].label, german[start].label))
    pairs.push([english[start], german[start++]]);
  while (Math.min(n, m) > start && isOneLabel(english[n - 1].label, german[m - 1].label))
    pairs.push([english[--n], german[--m]]);
  const longest = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= start; i--)
    for (let j = m - 1; j >= start; j--)
      longest[i][j] = isOneLabel(english[i].label, german[j].label)
        ? longest[i + 1][j + 1] + 1
        : Math.max(longest[i + 1][j], longest[i][j + 1]);
  const aside = [];
  const left = [];
  let [i, j] = [start, start];
  while (i < n || j < m) {
    if (i < n && j < m && isOneLabel(english[i].label, german[j].label))
      pairs.push([english[i++], german[j++]]);
    else if (j >= m || (i < n && longest[i + 1][j] >= longest[i][j + 1]))
      aside.push({ ...english[i++], at: j });
    else left.push({ ...german[j], at: j++ });
  }
  const alone = [];
  for (const label of aside) {
    const twin = left.findIndex(
      (other) => Math.abs(other.at - label.at) <= NEARBY && isOneLabel(label.label, other.label),
    );
    if (twin < 0) alone.push(label);
    else pairs.push([label, ...left.splice(twin, 1)]);
  }
  return { pairs, english: alone, german: left };
}

const TEXTS = Object.fromEntries(
  ["de", "en"].map((locale) => [
    locale,
    Object.fromEntries(
      ["ui", "enums"].map((name) => [
        name,
        json(`packages/i18n/src/locales/${locale}/${name}.json`),
      ]),
    ),
  ]),
);
/** The whole text of a key, without markup. */
const textOf = (locale, key) =>
  labelForms(key.split(".").reduce((tree, name) => tree?.[name], TEXTS[locale]) ?? "")[0];

/** The German words the app has for an English label that is a whole text, not a bold part of one. */
const germanWords = (label) =>
  new Set(
    [...LABELS.en.exact(label)]
      .filter((key) => textOf("en", key) === label)
      .map((key) => textOf("de", key)),
  );

/** What is wrong with the labels of a German reader guide, compared with its English twin. */
function wrongLabels(page, englishText, germanText) {
  // An English guide may add the German name of a label; that has no twin.
  const english = boldLabels(englishText).filter(({ label }) => LABELS.en.has(label));
  const { pairs, ...alone } = pairsOf(english, boldLabels(germanText));
  const wrong = [
    ...alone.english.map(({ line, label }) => `docs/${page}.md:${line} **${label}** has no twin`),
    ...alone.german.map(({ line, label }) => `docs/de/${page}.md:${line} **${label}** has no twin`),
  ];
  const others = new Map();
  for (const [{ label }, { line, label: word }] of pairs) {
    if (germanWords(label).size < 2) continue;
    const place = `docs/de/${page}.md:${line} **${word}** for „${label}“`;
    const entry = GERMAN_WORDS[label];
    if (entry === undefined)
      wrong.push(`${place}: several German words, none in docs-label-words.mjs`);
    else if (word === [entry].flat()[0]) continue;
    else if ([entry].flat()[1]?.[word]?.[page] === undefined)
      wrong.push(`${place}: not in docs-label-words.mjs`);
    else others.set(`${label}\u0000${word}`, (others.get(`${label}\u0000${word}`) ?? 0) + 1);
  }
  for (const [label, entry] of Object.entries(GERMAN_WORDS))
    for (const [word, places] of Object.entries([entry].flat()[1] ?? {})) {
      const found = others.get(`${label}\u0000${word}`) ?? 0;
      if (places[page] !== undefined && places[page] !== found)
        wrong.push(
          `docs/de/${page}.md: **${word}** for „${label}“ ${found} times, not ${places[page]}`,
        );
    }
  return wrong;
}

const twins = (page) => [read(`docs/${page}.md`), read(`docs/de/${page}.md`)];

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
    const unknown = quotedLabels(withoutEntries(read(file)))
      .filter(({ label }) => !isKnown(file, label))
      .map(({ line, label }) => `${file}:${line} „${label}“`);
    expect(unknown).toEqual([]);
  });

  test.each(READER_PAGES)("the German labels of %s are those of its English twin", (page) => {
    expect(wrongLabels(page, ...twins(page))).toEqual([]);
  });

  // Each stood in a guide until 0.6.3 (#756): a German word of the app, but of another place.
  test.each([
    ["use/read-the-architecture", "ein nach **Werk**", "ein nach **Standort**"],
    ["use/read-the-architecture", "zeigt **Auffälligkeiten**", "zeigt **Befunde**"],
    ["use/read-the-architecture", "unter **Darstellung**", "unter **Ansehen**"],
    ["use/read-the-architecture", "**Verweis auf**", "**Verweist auf**"],
    ["use/read-the-architecture", "**Ursprung**", "**Herkunft**"],
    ["use/read-the-architecture", "**nicht angegeben**", "**nicht gesetzt**"],
    ["use/kpis", "| **Verantwortlich** |", "| **Eigentümer** |"],
    ["use/kpis", "- **Hinweise** und", "- **Vorsicht** und"],
    ["use/kpis", "heißt **Herkunft**", "heißt **Quelle**"],
    ["use/kpis", "**Kennzahlen** und **Hinweise**", "**Kennzahlen** und **Vorsicht**"],
    ["use/kpis", "dann **Werk**", "dann **Standort**"],
  ])("in %s the wrong word instead of „%s“ is found", (page, right, wrong) => {
    const [english, german] = twins(page);
    expect(german.split(right)).toHaveLength(2);
    expect(wrongLabels(page, english, german.replace(right, wrong))).toHaveLength(1);
  });

  test("a German name beside an English label is the same label", () => {
    const pages = [...markdownBelow("docs/model"), ...markdownBelow("docs/operate")];
    const beside = pages.flatMap((file) =>
      [...prose(read(file)).matchAll(/„([^„“]+)“\s+\(„([^„“]+)“\)/g)].map((match) => ({
        file,
        names: [squash(match[1]), squash(match[2])],
      })),
    );
    expect(beside.length).toBeGreaterThan(150);
    const wrong = beside.filter(
      ({ names: [first, second] }) => !isOneLabel(first, second) && !isOneLabel(second, first),
    );
    expect(wrong).toEqual([]);
  });
});
