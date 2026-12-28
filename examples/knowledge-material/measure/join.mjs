// Compares ways of joining several searches for each question: the German question, its translation, and the
// searches an AI client would send. Input: the result of ask-meaning.ts for a list of questions whose ids end in
// ~0 (German), ~1 (translated) and ~2 to ~5 (the client's), made with --questions=<file>.
// node examples/knowledge-material/measure/join.mjs <folder with <model>-inside.json and <model>-all.json> [<model>]
// The last two columns are the places among which 80 and 95 of 100 right pages stand, "-" where a way never finds so many.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const [, , folder, model = "granite"] = process.argv;
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const questions = new Map(
  ["questions", "fresh-questions", "last-questions"]
    .flatMap((name) => read(new URL(`../questions/${name}.json`, import.meta.url)))
    .map((question) => [question.id, question]),
);

/** One page of each list by turns. */
const byTurns = (lists) => {
  const all = Array.from({ length: 100 }, (_, at) => lists.map((list) => list[at])).flat();
  return [...new Set(all.filter((id) => id !== undefined))];
};
/** Each place is worth 1 / (60 + place). */
const byRanks = (lists) => {
  const score = new Map();
  for (const list of lists)
    for (const [at, id] of list.entries()) score.set(id, (score.get(id) ?? 0) + 1 / (61 + at));
  return [...score].sort((a, b) => b[1] - a[1]).map(([id]) => id);
};
const words = (search) => search.firstWords;
// The dictionaries take part by words only.
const vectors = (search) => (search.firstMeaning.length > 0 ? search.firstMeaning : words(search));
const both = (search) => byTurns([search.firstMeaning, words(search)]);

const WAYS = {
  "words, German": ([de]) => words(de),
  "words, German and translated": ([de, en]) => byTurns([words(de), words(en)]),
  "vectors, German": ([de]) => vectors(de),
  "vectors, translated": ([, en]) => vectors(en),
  "words and vectors, by turns": ([de]) => both(de),
  "words de+en, vectors de": ([de, en]) => byTurns([words(de), de.firstMeaning, words(en)]),
  "words de+en, vectors de+en": ([de, en]) =>
    byTurns([words(de), de.firstMeaning, words(en), en.firstMeaning]),
  "the same by ranks": ([de, en]) =>
    byRanks([words(de), de.firstMeaning, words(en), en.firstMeaning]),
  "words de+en, both languages apart": ([de, en]) =>
    byTurns([words(de), words(en), de.firstGerman, de.firstEnglish]),
  "vectors, both languages apart": ([de]) => byTurns([de.firstGerman, de.firstEnglish]),
  "client: 4 searches": (all) => byRanks(all.slice(2).map(both)),
  "client: question and 4 searches": (all) => byRanks([all[0], ...all.slice(2)].map(both)),
  "client: 4 searches, vectors only": (all) => byRanks(all.slice(2).map(vectors)),
};

for (const size of ["inside", "all"]) {
  const file = path.join(folder, `${model}-${size}.json`);
  if (!existsSync(file)) continue;
  const searches = new Map();
  for (const one of read(file).results) {
    const [id, number] = one.id.split("~");
    const some = searches.get(id) ?? [];
    some[Number(number)] = one;
    searches.set(id, some);
  }
  const right = (id, list) => {
    const { page, also = [] } = questions.get(id);
    return list.some((one) => one === page || also.includes(one));
  };
  console.log(
    `\n${size === "inside" ? "Inside one system" : "Over everything"}: first 10 | first 20 | first 50 | places for 80 and 95 %`,
  );
  for (const [name, way] of Object.entries(WAYS)) {
    const found = (limit) =>
      [...searches].filter(([id, all]) => right(id, way(all).slice(0, limit))).length;
    const share = (count) =>
      `${count}/${searches.size} = ${Math.round((100 * count) / searches.size)} %`;
    const places = [...searches]
      .map(([id, all]) => way(all).findIndex((one) => right(id, [one])))
      .map((at) => (at < 0 ? Number.POSITIVE_INFINITY : at + 1))
      .sort((a, b) => a - b);
    const until = (part) => {
      const place = places[Math.ceil(places.length * part) - 1];
      return String(Number.isFinite(place) ? place : "-").padStart(5);
    };
    console.log(
      `${name.padEnd(34)} ${share(found(10)).padEnd(16)} | ${share(found(20)).padEnd(16)} | ${share(found(50)).padEnd(16)} | ${until(0.8)} ${until(0.95)}`,
    );
  }
}
