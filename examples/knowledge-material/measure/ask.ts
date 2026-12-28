// Asks the 90 questions with the word search of C4visual (#566): the same words, folding, forms and weights
// (apps/server/src/documents/search-text.ts; the order of the hits as in `answer` of search.ts), here over passages.
//
// node --import ./apps/server/src/resolve-hooks.ts examples/knowledge-material/measure/ask.ts
//   --read <folder of run-readers.mjs> --haystack <folder> --out <folder> [--pages 1000] [--way words|english|pairs] [--rule today|open] [--inside] [--fresh]
//
//   --inside  each question only among the pages of its own system and of one real product (pages.ts)
//
//   words    the German question as it is
//   english  the same question in English, as an AI client can send it, together with the German one
//   pairs    the German question; a word of terms.csv also searches its English partner, which counts less
//
//   today    exactly as the search on „Anleitungen“: eight words at most, and a passage needs words worth half of the
//            question. Made for a few words typed into a field
//   open     for whole questions: every word counts, nothing is cut off, and what has a code or a name written in
//            capitals comes first (#665). Written down before it was tried, and not adjusted to the questions

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  fold,
  foldSearched,
  LEVEL_WEIGHTS,
  levelInName,
  levelOf,
  type SearchWord,
  searchableText,
  searchWords,
} from "../../../apps/server/src/documents/search-text.ts";
import {
  haystackPages,
  insideSystem,
  materialPages,
  type Page,
  passagesOf,
  QUESTIONS,
  spread,
  systemOf,
} from "./pages.ts";

const { values } = parseArgs({
  options: {
    read: { type: "string" },
    haystack: { type: "string" },
    out: { type: "string" },
    pages: { type: "string" },
    way: { type: "string", default: "words" },
    rule: { type: "string", default: "today" },
    inside: { type: "boolean", default: false },
    fresh: { type: "boolean", default: false },
    questions: { type: "string" },
  },
});
const { read, haystack, out, way, rule } = values;
if (read === undefined || out === undefined) throw new Error("--read and --out are needed");

interface Question {
  id: string;
  group: string;
  question: string;
  questionEn?: string;
  page?: string;
  also?: string[];
}
const questions: Question[] = JSON.parse(readFileSync(QUESTIONS, "utf8"));
const partners = new Map(
  readFileSync(new URL("../questions/terms.csv", import.meta.url), "utf8")
    .trim()
    .split("\n")
    .slice(1)
    .map((line) => line.split(";") as [string, string]),
);

const material = materialPages(read);
const real = haystack === undefined ? [] : haystackPages(haystack);
const own = material.filter((page) => page.layer === "documentation").length;
const wanted = values.pages === undefined ? real.length : Math.max(Number(values.pages) - own, 0);
const pages: Page[] = [
  ...material,
  ...real.sort((a, b) => spread(a.id) - spread(b.id)).slice(0, wanted),
];

interface Entry {
  page: number;
  name: string;
  words: string;
  headings: string;
}
const layers = { documentation: [] as Entry[], dictionary: [] as Entry[] };
for (const [number, page] of pages.entries())
  for (const passage of passagesOf(page, number)) {
    const text = searchableText(passage.text);
    layers[page.layer].push({
      page: number,
      name: foldSearched(passage.name).text,
      words: text.words,
      headings: text.headings,
    });
  }

/** A word of the question with, as a weaker way, its partner in English. */
interface Asked extends SearchWord {
  readonly partner?: readonly SearchWord[];
  /** A code, or a name written in capitals. */
  readonly code?: boolean;
}
/** What a hit through the partner is worth beside one of the word itself. */
const PARTNER = 0.6;

/** All words of a text; `searchWords` alone stops after eight. */
function wordsOf(text: string): Asked[] {
  if (rule === "today") return searchWords(text);
  const words = new Map<string, Asked>();
  for (const token of text.split(/[^\p{L}\p{N}._-]+/u)) {
    // Beside a second word a word such as „der“ counts for nothing, as in a whole question.
    for (const word of searchWords(`${token} x0x0`)) {
      const base = word.forms[0] ?? "";
      const code = /\d|[._]/.test(base) || (/^[\p{Lu}\d]{4,}$/u.test(token) && token.length > 3);
      if (base !== "x0x0" && !words.has(base)) words.set(base, { ...word, code });
    }
  }
  return [...words.values()];
}

function asked(question: Question): Asked[] {
  if (way === "english") {
    const german = wordsOf(question.question);
    const known = new Set(german.map(({ forms }) => forms[0]));
    return [
      ...german,
      ...wordsOf(question.questionEn ?? "").filter(({ forms }) => !known.has(forms[0])),
    ];
  }
  const words = wordsOf(question.question);
  if (way !== "pairs") return words;
  return words.map((word) => {
    const found = [...partners].filter(([german]) =>
      searchWords(german).some((term) => term.stems.some((stem) => word.stems.includes(stem))),
    );
    return { ...word, partner: found.flatMap(([, english]) => searchWords(english)) };
  });
}

const countOf = (text: string, needles: readonly string[]) =>
  needles.reduce((sum, needle) => {
    let count = 0;
    for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length))
      count++;
    return sum + count;
  }, 0);

/** The pages in the order of the search, best first. */
function search(
  entries: readonly Entry[],
  words: readonly Asked[],
  phrase: string,
): { page: number; codes: number }[] {
  if (words.length === 0) return [];
  const look = (entry: Entry, word: Asked) => {
    const level = LEVEL_WEIGHTS[levelOf(entry.words, word)];
    const name = levelInName(entry.name, word);
    if (level > 0 || name > 0)
      return {
        level,
        count: countOf(entry.words, word.stems),
        heading: word.stems.some((stem) => entry.headings.includes(stem)),
        name: LEVEL_WEIGHTS[name] * (name >= 3 ? 2 : 0.5),
        share: 1,
      };
    for (const partner of word.partner ?? []) {
      const level = LEVEL_WEIGHTS[levelOf(entry.words, partner)];
      const name = levelInName(entry.name, partner);
      if (level > 0 || name > 0)
        return {
          level,
          count: countOf(entry.words, partner.stems),
          heading: false,
          name: LEVEL_WEIGHTS[name] * (name >= 3 ? 2 : 0.5),
          share: PARTNER,
        };
    }
    return undefined;
  };
  const having = words.map(() => 0);
  const found: { entry: Entry; words: ReturnType<typeof look>[] }[] = [];
  for (const entry of entries) {
    const all = words.map((word) => look(entry, word));
    if (!all.some((one) => one !== undefined)) continue;
    for (const [at, one] of all.entries())
      if (one !== undefined) having[at] = (having[at] ?? 0) + 1;
    found.push({ entry, words: all });
  }
  const weights = having.map((count) => (count === 0 ? 0 : Math.log(1 + entries.length / count)));
  const all = weights.reduce((sum, weight) => sum + weight, 0);
  if (all === 0) return [];
  const complete = found.filter(({ words }) => words.every((one) => one !== undefined));
  const kept =
    rule === "open"
      ? found
      : complete.length > 0
        ? complete
        : found.filter(
            ({ words }) =>
              words.reduce((sum, one, at) => sum + (one ? (weights[at] ?? 0) : 0), 0) / all >= 0.5,
          );
  const scored = kept.map(({ entry, words: has }) => ({
    page: entry.page,
    codes:
      rule === "open"
        ? has.filter((one, at) => one && one.level >= 0.9 && words[at]?.code).length
        : 0,
    score:
      (words.length > 1 && (entry.words.includes(phrase) || entry.name.includes(phrase))
        ? all / words.length
        : 0) +
      has.reduce(
        (sum, one, at) =>
          one === undefined
            ? sum
            : sum +
              (weights[at] ?? 0) *
                one.share *
                (one.level * (0.5 + one.count / (one.count + 3)) +
                  (one.heading ? 0.5 : 0) +
                  one.name),
        0,
      ),
  }));
  scored.sort((a, b) => b.codes - a.codes || b.score - a.score || a.page - b.page);
  const pagesOnce = new Map<number, { page: number; codes: number }>();
  for (const { page, codes } of scored)
    if (!pagesOnce.has(page)) pagesOnce.set(page, { page, codes });
  return [...pagesOnce.values()];
}

/** The first pages of each question, for ask-meaning.ts. */
const lists: Record<string, { list: string[]; codes: string[] }> = {};
const results = questions.map((question) => {
  const words = asked(question);
  const phrase = fold(question.question).text.trimEnd();
  const right = [question.page, ...(question.also ?? [])].filter((id) => id !== undefined);
  const layer = question.page?.startsWith("erp-dictionary") ? "dictionary" : "documentation";
  const begin = performance.now();
  const scope = systemOf(question.page ?? "");
  const entries = values.inside
    ? layers[layer].filter(({ page }) => insideSystem(scope, pages[page]?.id ?? ""))
    : layers[layer];
  const ranked = search(entries, words, phrase);
  const hits = ranked.map(({ page }) => page);
  const idOf = (page: number) => pages[page]?.id ?? "";
  lists[question.id] = {
    list: hits.slice(0, 200).map(idOf),
    codes: ranked
      .filter(({ codes }) => codes > 0)
      .slice(0, 200)
      .map(({ page }) => idOf(page)),
  };
  const place = hits.findIndex((page) => right.includes(pages[page]?.id ?? "")) + 1;
  return {
    id: question.id,
    group: question.group,
    place: place === 0 ? null : place,
    hits: hits.length,
    ms: Math.round(performance.now() - begin),
    words: words.map(({ forms }) => forms[0]),
    first: hits.slice(0, 5).map((page) => pages[page]?.id),
  };
});
const TARGETS = { code: [3, 15], german: [5, 18], english: [5, 20], names: [5, 16] } as const;
const summary = Object.fromEntries(
  Object.entries(TARGETS).map(([group, [first, target]]) => {
    const those = results.filter((result) => result.group === group);
    const within = (limit: number) =>
      those.filter(({ place }) => place !== null && place <= limit).length;
    return [
      group,
      {
        first,
        right: within(first),
        of: those.length,
        target,
        ten: within(10),
        found: within(1e9),
      },
    ];
  }),
);
mkdirSync(out, { recursive: true });
const name = `${rule}-${way}-${values.inside ? "inside" : (values.pages ?? "all")}`;
const about = {
  rule,
  way,
  pages: pages.filter((page) => page.layer === "documentation").length,
  passages: layers.documentation.length,
  tables: layers.dictionary.length,
};
writeFileSync(
  path.join(out, `${name}.json`),
  `${JSON.stringify({ about, summary, results, lists }, null, 1)}\n`,
);
console.log(
  `${rule} ${way}${values.inside ? " inside one system" : ""} ${about.pages} pages, ${about.passages} passages: ${Object.entries(
    summary,
  )
    .map(
      ([group, one]) =>
        `${group} ${one.right}/${one.of} (target ${one.target}, first ten ${one.ten}, found ${one.found})`,
    )
    .join("; ")}`,
);
