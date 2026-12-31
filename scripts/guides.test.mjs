// The guides for readers outside IT in German and English (ADR-0011, update 2026-11-12): each
// German page `docs/de/<path>.md` has the same sections as its English
// page `docs/<path>.md`. Both pages quote UI labels in „…“ and use no other
// quotation marks, so example data and other words stay unquoted; the reader guides of Getting
// started and Use set their labels in bold instead, as the documentation site's approved form does,
// and use no quotation marks at all (an image's caption and an HTML attribute are no quotation).
// Whether a quoted or bold label exists in the i18n resources is checked by docs-labels.test.mjs
// alone, for every guide with one rule. README.md names the viewing guide first in the Management "Start here",
// the KeyUser guide first in the KeyUser one and the interview guide in the
// department heads' one. The tour on the demo company is bilingual too; the KeyUser
// and Expert "Start here" entries link its parts in both languages, and its KeyUser and Expert
// parts link the KeyUser and review guides instead of repeating them.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { withoutEntries } from "./diagnostics-page.mjs";

const url = (file) => new URL(`../${file}`, import.meta.url);
const read = (file) => readFileSync(url(file), "utf8");

/** The German pages, below docs/de/ at the English page's path. */
const GERMAN_DIR = "docs/de";
/**
 * The bilingual guides that must exist: the viewing guide, the KeyUser guide and
 * the interview guide.
 */
const VIEWING = "use/read-the-architecture";
const KEYUSER = "use/keep-your-department-current";
const INTERVIEW = "use/interview";
const REQUIRED = [VIEWING, KEYUSER, INTERVIEW];

/** The README "Start here" audience whose entry links each required guide in both languages. */
const START_HERE = {
  [VIEWING]: "Management",
  [KEYUSER]: "Key users",
  [INTERVIEW]: "Department heads",
};

/**
 * The guides with a German page (their path below docs/, without `.md`), sorted. The documentation
 * site's route file `[part]/[page].md` is no guide: it frames the English-only pages.
 */
const BILINGUAL = readdirSync(url(GERMAN_DIR), { recursive: true })
  .map((entry) => String(entry).replaceAll("\\", "/"))
  .filter((file) => file.endsWith(".md") && file !== "index.md" && !file.includes("["))
  .map((file) => file.slice(0, -".md".length))
  .sort();

const pageOf = (name, locale) => `docs/${locale === "de" ? "de/" : ""}${name}.md`;

const blank = (match) => match.replace(/[^\n]/g, " ");

/** The text with fenced code, HTML comments and inline code blanked out, line breaks kept. */
function prose(text) {
  return text
    .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[^\n]*$|(?![\s\S]))/gm, blank)
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g, blank);
}

/** The headings as `<level>:<number>`: "## 3. Die Landschaft lesen" is `2:3`. */
function sections(text) {
  return [...prose(text).matchAll(/^ {0,3}(#{1,6})[ \t]+(.*)$/gm)].map(
    ([, hashes, heading]) => `${hashes.length}:${/^(\d+(?:\.\d+)*)\.?\s/.exec(heading)?.[1] ?? ""}`,
  );
}

/** The quotation marks around a UI label, on German and English pages alike (docs-labels.test.mjs). */
const QUOTES = ["„", "“"];

/** The reader guides (Getting started and Use) whose labels are bold (docs-labels.test.mjs). */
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

/** The prose without HTML tags and the captions of images and links (`](src "Caption")`). */
const withoutMarkup = (text) =>
  prose(text)
    .replace(/<[a-z][^>\n]*>/gi, blank)
    .replace(/(\]\([^)\s]+)(\s+"[^"\n]*")\)/g, (_, link, title) => `${link}${blank(title)})`);

/**
 * The quoted labels of a page, whitespace collapsed (a label may wrap), and the quotation marks
 * left over outside a pair: any of „ “ ” and the straight double quote.
 */
function quoted(text) {
  const [open, close] = QUOTES;
  const pair = new RegExp(`${open}([^„“”"]*)${close}`, "g");
  const body = withoutMarkup(text);
  const labels = [...body.matchAll(pair)].map(([, label]) => label.replace(/\s+/g, " ").trim());
  const stray = [...body.replace(pair, "").matchAll(/[„“”"]/g)].map(([mark]) => mark);
  return { labels, stray };
}

/** The bold texts of a page (a reader guide's labels), and every quotation mark it holds. */
function bold(text) {
  const body = withoutMarkup(text);
  const labels = [...body.matchAll(/\*\*(?=\S)([^*]*?\S)\*\*/g)].map(([, label]) => label);
  const marks = [...body.matchAll(/[„“”"]/g)].map(([mark]) => mark);
  return { labels, marks };
}

describe("bilingual guides", () => {
  test("the required guides exist in German and English", () => {
    expect(BILINGUAL).toEqual(expect.arrayContaining(REQUIRED));
    for (const name of BILINGUAL) {
      expect(existsSync(url(pageOf(name, "en"))), pageOf(name, "en")).toBe(true);
    }
  });

  test.each(BILINGUAL)("%s: both language versions have the same sections", (name) => {
    const de = sections(read(pageOf(name, "de")));
    const en = sections(read(pageOf(name, "en")));
    expect(de.length).toBeGreaterThan(1);
    expect(de).toEqual(en);
  });

  const quoting = BILINGUAL.filter((name) => !READER_PAGES.includes(name));
  for (const locale of ["de", "en"]) {
    // A page without app labels (the language guide, the tutorial) quotes nothing at all.
    test.each(quoting)(`%s (${locale}): it quotes UI labels in „…“ and nothing else`, (name) => {
      const { stray } = quoted(withoutEntries(read(pageOf(name, locale))));
      expect(stray, `quote UI labels in ${QUOTES.join("…")} only`).toEqual([]);
    });
    test.each(READER_PAGES)(`%s (${locale}): it sets UI labels in bold, without quotes`, (name) => {
      const { labels, marks } = bold(read(pageOf(name, locale)));
      expect(labels.length).toBeGreaterThan(0);
      expect(marks, "set UI labels in bold, and quote nothing").toEqual([]);
    });
  }

  test("the reader guides exist in German and English", () => {
    expect(BILINGUAL).toEqual(expect.arrayContaining(READER_PAGES));
  });

  test("the „…“ guides quote app labels", () => {
    for (const locale of ["de", "en"])
      expect(
        quoting.flatMap((name) => quoted(read(pageOf(name, locale))).labels).length,
      ).toBeGreaterThan(50);
  });

  test("the checker reads sections, quoted labels and stray quotation marks", () => {
    expect(sections("# T\n\n## 1. Eins\n\n```md\n## 9. not a heading\n```\n### 1.2 Sub\n")).toEqual(
      ["1:", "2:1", "3:1.2"],
    );
    expect(quoted("„Landschaft“ und „Seite oder\n Aktion suchen …“, `„code“`")).toEqual({
      labels: ["Landschaft", "Seite oder Aktion suchen …"],
      stray: [],
    });
    expect(quoted('„Landscape“ and "Grouping", “Level” and „open')).toEqual({
      labels: ["Landscape"],
      stray: ['"', '"', "“", "”", "„"],
    });
    expect(
      bold('<p class="lead">L</p> **Landscape**, ![A](a.png "Caption.") and `**code**`'),
    ).toEqual({ labels: ["Landscape"], marks: [] });
    expect(bold("**Grouping** and „Level“").marks).toEqual(["„", "“"]);
  });
});

describe("the tour", () => {
  /** The text of the section `## <heading>` of a page, up to the next `## `. */
  const part = (page, heading) => {
    const text = read(page);
    const start = text.indexOf(`\n## ${heading}\n`);
    expect(start, `${page}: ## ${heading}`).toBeGreaterThan(-1);
    const rest = text.slice(start + 1);
    const end = rest.indexOf("\n## ");
    return end === -1 ? rest : rest.slice(0, end);
  };

  test.each([
    ["de", "Als Key-User Vertrieb", "Als Expert: Prüfung und Editor"],
    ["en", "As the key user of Sales", "As Expert: review and editor"],
  ])(
    "(%s) its KeyUser part links the KeyUser guide, its Expert part the review guide",
    (locale, keyuserPart, expertPart) => {
      const page = pageOf("getting-started/tour", locale);
      expect(part(page, keyuserPart)).toContain("](../use/keep-your-department-current.md");
      expect(part(page, expertPart)).toContain("](../use/review-and-decide.md");
    },
  );
});

/** The "Start here" entry of README.md for an audience. */
function startHere(audience) {
  const readme = read("README.md");
  const start = readme.slice(readme.indexOf("\n## Start here\n"));
  const section = start.slice(0, start.indexOf("\n## ", 1));
  return section.split(/\n(?=- )/).find((e) => e.startsWith(`- **${audience}**`));
}

describe("README", () => {
  test.each([
    ["Management", VIEWING],
    ["Key users", KEYUSER],
  ])("the Start here of %s links the %s guide first, in English and German", (audience, name) => {
    const entry = startHere(audience);
    expect(entry).toBeDefined();
    expect(/\]\(([^)]+)\)/.exec(entry)?.[1]).toBe(pageOf(name, "en"));
    for (const locale of ["de", "en"]) expect(entry).toContain(`](${pageOf(name, locale)})`);
  });

  test.each(Object.entries(START_HERE))("the %s guide is the %s Start here", (name, audience) => {
    const entry = startHere(audience);
    expect(entry).toBeDefined();
    for (const locale of ["de", "en"]) expect(entry).toContain(`](${pageOf(name, locale)})`);
  });

  test.each([
    [
      "Key users",
      [
        "getting-started/tour.md#as-the-key-user-of-sales",
        "de/getting-started/tour.md#als-key-user-vertrieb",
      ],
    ],
    [
      "Experts",
      [
        "getting-started/tour.md#as-expert-review-and-editor",
        "de/getting-started/tour.md#als-expert-prüfung-und-editor",
      ],
    ],
  ])("the %s Start here links its part of the tour in English and German", (audience, parts) => {
    const entry = startHere(audience);
    expect(entry).toBeDefined();
    for (const part of parts) expect(entry).toContain(`](docs/${part})`);
  });

  test("every required guide names its Start here audience", () => {
    expect(Object.keys(START_HERE).sort()).toEqual([...REQUIRED].sort());
  });
});
