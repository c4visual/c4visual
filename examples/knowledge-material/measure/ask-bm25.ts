// The questions asked with BM25, the textbook way of ranking by words, beside our own (ask.ts). Nothing here was adjusted
// to the questions: k1 = 1.2 and b = 0.75 are the usual constants; the word forms are Snowball's, German for German
// pages and English for English ones, taken from PostgreSQL's dictionaries, which also drop words such as „der“;
// title and headings count twice (their words are added to the text twice); a page is as good as its best passage.
//
// node --import ./apps/server/src/resolve-hooks.ts examples/knowledge-material/measure/ask-bm25.ts
//   <read> <haystack> <out>      with the PostgreSQL of time-words.ts running

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { searchableText } from "../../../apps/server/src/documents/search-text.ts";
import {
  haystackPages,
  insideSystem,
  materialPages,
  passagesOf,
  QUESTIONS,
  spread,
  systemOf,
} from "./pages.ts";

const K1 = 1.2;
const B = 0.75;
const NAME = 2;

const [read = "", haystack = "", out = ""] = process.argv.slice(2);
const material = materialPages(read);
const pages = [...material, ...haystackPages(haystack).sort((a, b) => spread(a.id) - spread(b.id))];
const own = material.filter((page) => page.layer === "documentation").length;

/** Words as they are written, small; signs inside a code stay. */
const tokens = (text: string) =>
  text
    .normalize("NFC")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+(?:[-_./][\p{L}\p{N}]+|__[\p{L}\p{N}]+)*/gu) ?? [];
const GERMAN = new Set(
  "der die das und ist nicht mit für auf ein eine werden sie von den im zu".split(" "),
);
const ENGLISH = new Set("the and is not with for on a an are you of to in it that this".split(" "));

interface Entry {
  page: number;
  dictionary: boolean;
  german: boolean;
  length: number;
  counts: Map<string, number>;
}
const vocabulary = new Set<string>();
const entries: Entry[] = pages.flatMap((page, number) => {
  const all = tokens(page.markdown);
  const german =
    all.filter((word) => GERMAN.has(word)).length > all.filter((word) => ENGLISH.has(word)).length;
  return passagesOf(page, number).map((passage) => {
    const name = tokens(passage.name);
    const words = [
      ...tokens(searchableText(passage.text).plain),
      ...Array.from({ length: NAME }, () => name).flat(),
    ];
    const counts = new Map<string, number>();
    for (const word of words) {
      vocabulary.add(word);
      counts.set(word, (counts.get(word) ?? 0) + 1);
    }
    return { page: number, dictionary: page.layer === "dictionary", german, length: 0, counts };
  });
});
const questions: {
  id: string;
  group: string;
  question: string;
  page?: string;
  also?: string[];
}[] = JSON.parse(readFileSync(QUESTIONS, "utf8"));
for (const { question } of questions) for (const word of tokens(question)) vocabulary.add(word);

const pg = createRequire(new URL("../../../apps/server/package.json", import.meta.url))("pg");
const client = new pg.Client({
  connectionString: "postgres://postgres:trial@127.0.0.1:5658/postgres",
});
await client.connect();
const stems = new Map<string, [string, string]>();
const list = [...vocabulary];
for (let at = 0; at < list.length; at += 50_000) {
  const { rows } = await client.query(
    `select w, (ts_lexize('german_stem', w))[1] as de, (ts_lexize('english_stem', w))[1] as en
      from unnest($1::text[]) as w`,
    [list.slice(at, at + 50_000)],
  );
  // A stop word has no form.
  for (const { w, de, en } of rows) stems.set(w, [de ?? "", en ?? ""]);
}
await client.end();
for (const entry of entries) {
  const counts = new Map<string, number>();
  for (const [word, count] of entry.counts) {
    const stem = stems.get(word)?.[entry.german ? 0 : 1] ?? "";
    if (stem === "") continue;
    counts.set(stem, (counts.get(stem) ?? 0) + count);
    entry.length += count;
  }
  entry.counts = counts;
}

/** Which passages have a form, German and English ones apart. */
const having = new Map<string, Entry[]>();
for (const entry of entries)
  for (const stem of entry.counts.keys()) {
    const key = `${entry.german ? "de" : "en"} ${stem}`;
    const some = having.get(key);
    if (some === undefined) having.set(key, [entry]);
    else some.push(entry);
  }

/**
 * Codes and exact names of a question, in small letters: letters with a digit (`EK-2140`, `Q9`), a name with a sign
 * inside (`erp.retry.max`, `YY_FIELD`, `/BEI/LAGPL`), or at least four capitals. A bare number is none: „300 Euro“
 * would put every page with 300 in front.
 */
function codesOf(question: string): Set<string> {
  const written =
    question.normalize("NFC").match(/[\p{L}\p{N}]+(?:[-_./][\p{L}\p{N}]+|__[\p{L}\p{N}]+)*/gu) ??
    [];
  const shapes = [
    /\d/,
    /_/,
    /\p{L}{2}\.\p{L}{2}/u,
    /^[\p{Lu}\d]{4,}$/u,
    /^\p{Lu}{2,}\/\p{Lu}{2,}/u,
  ];
  return new Set(
    written
      .filter((word) => /\p{L}/u.test(word) && shapes.some((shape) => shape.test(word)))
      .map((word) => word.toLowerCase()),
  );
}

interface Among {
  readonly inside: (entry: Entry) => boolean;
  readonly passages: number;
  readonly average: number;
}
function among(inside: (entry: Entry) => boolean): Among {
  const some = entries.filter(inside);
  return {
    inside,
    passages: some.length,
    average: some.reduce((sum, entry) => sum + entry.length, 0) / some.length,
  };
}

function rank(
  { inside, passages, average }: Among,
  question: string,
): { list: number[]; codes: number[] } {
  const scores = new Map<Entry, number>();
  for (const word of new Set(tokens(question))) {
    const [german, english] = stems.get(word) ?? ["", ""];
    const found = [
      ...(german === "" ? [] : (having.get(`de ${german}`) ?? [])),
      ...(english === "" ? [] : (having.get(`en ${english}`) ?? [])),
    ].filter(inside);
    const rare = Math.log(1 + (passages - found.length + 0.5) / (found.length + 0.5));
    for (const entry of found) {
      const times = entry.counts.get(entry.german ? german : english) ?? 0;
      scores.set(
        entry,
        (scores.get(entry) ?? 0) +
          (rare * times * (K1 + 1)) / (times + K1 * (1 - B + (B * entry.length) / average)),
      );
    }
  }
  const best = new Map<number, number>();
  const codes = codesOf(question);
  const withCodes = new Map<number, number>();
  for (const [entry, score] of scores) {
    if (score > (best.get(entry.page) ?? 0)) best.set(entry.page, score);
    let found = 0;
    for (const code of codes) {
      const stem = stems.get(code)?.[entry.german ? 0 : 1] ?? "";
      if (stem !== "" && entry.counts.has(stem)) found++;
    }
    if (found > (withCodes.get(entry.page) ?? 0)) withCodes.set(entry.page, found);
  }
  const list = [...best].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([page]) => page);
  return {
    list,
    // The more codes of the question a page has, the further in front.
    codes: list
      .filter((page) => withCodes.has(page))
      .sort((a, b) => (withCodes.get(b) ?? 0) - (withCodes.get(a) ?? 0)),
  };
}

const TARGETS = { code: [3, 15], german: [5, 18], english: [5, 20], names: [5, 16] } as const;
mkdirSync(out, { recursive: true });
const only = process.argv
  .find((one) => one.startsWith("--only="))
  ?.slice(7)
  .split(",");
for (const size of [own, 1000, 10_000, "all", "inside"] as const) {
  if (only !== undefined && !only.includes(String(size))) continue;
  const last =
    typeof size === "number" ? material.length + Math.max(size - own, 0) : Number.POSITIVE_INFINITY;
  const scopes = new Map<string, Among>();
  const amongFor = (dictionary: boolean, scope: ReturnType<typeof systemOf>) => {
    const key = `${dictionary} ${size === "inside" ? scope : ""}`;
    const known = scopes.get(key);
    if (known !== undefined) return known;
    const made = among(
      (entry) =>
        entry.page < last &&
        entry.dictionary === dictionary &&
        (size !== "inside" || insideSystem(scope, pages[entry.page]?.id ?? "")),
    );
    scopes.set(key, made);
    return made;
  };
  const lists: Record<string, { list: string[]; codes: string[] }> = {};
  const results = questions.map((question) => {
    const dictionary = question.page?.startsWith("erp-dictionary") === true;
    const ranked = rank(amongFor(dictionary, systemOf(question.page ?? "")), question.question);
    const idOf = (page: number) => pages[page]?.id ?? "";
    const hits = ranked.list.map(idOf);
    lists[question.id] = { list: hits.slice(0, 200), codes: ranked.codes.slice(0, 200).map(idOf) };
    const right = [question.page, ...(question.also ?? [])];
    return {
      id: question.id,
      group: question.group,
      place: hits.findIndex((id) => right.includes(id)) + 1 || null,
      first: hits.slice(0, 5),
    };
  });
  const summary = Object.entries(TARGETS).map(([group, [first, target]]) => {
    const those = results.filter((one) => one.group === group);
    const within = those.filter(({ place }) => place !== null && place <= first).length;
    return `${group} ${within}/${those.length} (${target})`;
  });
  const name = size === own ? "50" : String(size);
  writeFileSync(
    path.join(out, `bm25-words-${name}.json`),
    `${JSON.stringify({ summary, results, lists }, null, 1)}\n`,
  );
  console.log(`bm25 ${name}: ${summary.join("  ")}`);
}
