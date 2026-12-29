// Joins what the words find with what a search model finds, and counts as ask.ts does.
// node --import ./apps/server/src/resolve-hooks.ts examples/knowledge-material/measure/ask-meaning.ts
//   <folder with passages.jsonl and the vectors> <folder of ask-bm25.ts> <out> [50|1000|10000|all|inside] [--fresh | --questions=<file>] [--short]
//
//   words     BM25 (ask-bm25.ts), and in front of it what has a code of the question, as #665 asks
//   meaning   the model alone: a page is as near as its nearest passage
//   joined    the lists of words and model, each place worth 1 / (60 + place); this usual way of joining ranks needs no weights, and
//             60 is its usual number, taken before it was tried
//   apart     as joined, but the model's list is made for German and for English pages apart, and all three lists are
//             joined: a model can prefer pages in the language of the question. Written down before it was tried
// Two more ways were added after the first results, because joining by ranks favours what both lists have, and
// words never find a page in the other language; neither has a number to adjust:
//
//   turns     by turns one page of the model and one of the words. At first the words began; the same pages stand among
//             the first ten either way, but the right one is the very first more often when the model begins
//   lists     German and English pages in two lists, each joined as above; the place is that in the list where the
//             right page stands. Two lists of five show ten hits; compare it only with ten of the others
// What has a code of the question stays in front, as in the word search.
//
// --short keeps the first 256 numbers of each vector as whole numbers of one byte, as the search of #665 stores them.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { insideSystem, QUESTIONS, QUESTIONS_NAME, spread, systemOf } from "./pages.ts";

const [vectors = "", asked = "", out = "", size = "all"] = process.argv.slice(2);
const number = /^\d+$/.test(size) ? size : undefined;
const pages: string[] = JSON.parse(readFileSync(path.join(vectors, "pages.json"), "utf8"));
const rows = (file: string) =>
  readFileSync(path.join(vectors, file), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
const passages: { page: number; text: string }[] = rows("passages.jsonl");
const pageOf = passages.map(({ page }) => page);
const numberOf = new Map(pages.map((id, at) => [id, at]));
/** Positive for a German page: its small German words less its small English ones. */
const tongue = new Map<number, number>();
for (const { page, text } of passages) {
  const german =
    text.match(/\b(?:der|die|das|und|ist|nicht|mit|ein|eine|sie|von|den|zu)\b/gi)?.length ?? 0;
  const english =
    text.match(/\b(?:the|and|is|not|with|for|on|a|are|you|of|to|that)\b/gi)?.length ?? 0;
  tongue.set(page, (tongue.get(page) ?? 0) + german - english);
}
const questions: {
  id: string;
  group: string;
  page?: string;
  also?: string[];
}[] = JSON.parse(readFileSync(QUESTIONS, "utf8"));
const listsOf = (rule: string): Record<string, { list: string[]; codes: string[] }> =>
  JSON.parse(readFileSync(path.join(asked, `${rule}-words-${size}.json`), "utf8")).lists;
const bm25 = listsOf("bm25");

// The same part of the real pages as in ask.ts.
const own = pages.filter((id) => !id.startsWith("haystack/")).length;
const real = pages
  .map((id, at) => ({ id, at }))
  .filter(({ id }) => id.startsWith("haystack/"))
  .sort((a, b) => spread(a.id) - spread(b.id));
const inside = new Set([
  ...pages.keys().filter((at) => !(pages[at] ?? "").startsWith("haystack/")),
  ...real
    .slice(0, number === undefined ? undefined : Math.max(Number(number) - own, 0))
    .map(({ at }) => at),
]);

const floats = (file: string) => {
  const data = readFileSync(path.join(vectors, file));
  return new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4);
};
mkdirSync(out, { recursive: true });
const WAYS = ["words", "meaning", "joined", "apart", "turns", "lists"] as const;
const TARGETS = { code: [3, 15], german: [5, 18], english: [5, 20], names: [5, 16] } as const;
const files = readdirSync(vectors);
for (const model of files.flatMap((name) => /^(.+)\.0\.f32$/.exec(name)?.[1] ?? [])) {
  if (!files.includes(`${model}.${QUESTIONS_NAME}.f32`)) continue;
  const PARTS = files.filter((name) => name.replace(/\.\d+\.f32$/, "") === model).length;
  const FULL = floats(`${model}.${QUESTIONS_NAME}.f32`).length / questions.length;
  const WIDTH = process.argv.includes("--short") ? 256 : FULL;
  const kept = (file: string) => {
    const all = floats(file);
    if (WIDTH === FULL) return all;
    const short = new Float32Array((all.length / FULL) * WIDTH);
    for (let row = 0; row < all.length / FULL; row++) {
      const some = all.subarray(row * FULL, row * FULL + WIDTH);
      const length = Math.hypot(...some);
      for (const [at, value] of some.entries())
        short[row * WIDTH + at] = Math.round((value / length) * 254) / 254;
    }
    return short;
  };
  const parts = Array.from({ length: PARTS }, (_, part) => kept(`${model}.${part}.f32`));
  const ask = kept(`${model}.${QUESTIONS_NAME}.f32`);
  const results = questions.map((question, index) => {
    const vector = ask.subarray(index * WIDTH, (index + 1) * WIDTH);
    const nearest = new Map<number, number>();
    const scope = systemOf(question.page ?? "");
    for (const [at, page] of pageOf.entries()) {
      if (!inside.has(page)) continue;
      if (size === "inside" && !insideSystem(scope, pages[page] ?? "")) continue;
      const part = parts[at % PARTS] as Float32Array;
      const from = Math.floor(at / PARTS) * WIDTH;
      let near = 0;
      for (let value = 0; value < WIDTH; value++)
        near += (vector[value] as number) * (part[from + value] as number);
      if (near > (nearest.get(page) ?? -1)) nearest.set(page, near);
    }
    const order = [...nearest].sort((a, b) => b[1] - a[1]).map(([page]) => page);
    const idsOf = (some: number[]) => some.map((page) => pages[page] ?? "");
    const meaning = idsOf(order);
    const isGerman = (page: number) => (tongue.get(page) ?? 0) > 0;
    const codes = bm25[question.id]?.codes ?? [];
    const byWords = [...new Set([...codes, ...(bm25[question.id]?.list ?? [])])];
    const join = (...lists: string[][]) => {
      const score = new Map<string, number>();
      for (const list of lists)
        for (const [place, id] of list.slice(0, 200).entries())
          score.set(id, (score.get(id) ?? 0) + 1 / (61 + place));
      for (const id of codes) score.set(id, (score.get(id) ?? 0) + 1);
      return [...score].sort((a, b) => b[1] - a[1]).map(([id]) => id);
    };
    const joined = join(meaning, byWords);
    const apart = join(
      idsOf(order.filter(isGerman)),
      idsOf(order.filter((page) => !isGerman(page))),
      byWords,
    );
    const turns = [
      ...new Set([
        ...codes,
        ...Array.from({ length: 200 }, (_, at) => [meaning[at], byWords[at]]).flat(),
      ]),
    ].filter((id) => id !== undefined);
    // Both lists as a person sees them; the right page may stand in either, whatever its language.
    const listOf = (german: boolean) =>
      join(
        idsOf(order.filter((page) => isGerman(page) === german)),
        byWords.filter((id) => isGerman(numberOf.get(id) ?? -1) === german),
      ).filter((id) => isGerman(numberOf.get(id) ?? -1) === german);
    const lists = [listOf(true), listOf(false)];
    const right = [question.page, ...(question.also ?? [])];
    const place = (list: string[]) => list.findIndex((id) => right.includes(id)) + 1 || null;
    // The dictionaries take part by words only.
    const table = question.page?.startsWith("erp-dictionary") === true;
    return {
      id: question.id,
      group: question.group,
      words: place(byWords),
      meaning: table ? null : place(meaning),
      joined: table ? place(byWords) : place(joined),
      apart: table ? place(byWords) : place(apart),
      turns: table ? place(byWords) : place(turns),
      lists: table
        ? place(byWords)
        : lists.map(place).reduce((a, b) => (a !== null && (b === null || a < b) ? a : b), null),
      nearest: Number([...nearest.values()].reduce((a, b) => Math.max(a, b), -1).toFixed(3)),
      first: joined.slice(0, 5),
      firstTurns: (table ? byWords : turns).slice(0, 20),
      firstWords: byWords.slice(0, 300),
      firstMeaning: table ? [] : meaning.slice(0, 300),
      firstGerman: table ? [] : idsOf(order.filter(isGerman)).slice(0, 100),
      firstEnglish: table ? [] : idsOf(order.filter((page) => !isGerman(page))).slice(0, 100),
    };
  });
  const count = (way: (typeof WAYS)[number]) =>
    Object.entries(TARGETS).flatMap(([group, [first, target]]) => {
      const those = results.filter((one) => one.group === group);
      if (those.length === 0) return [];
      return `${group} ${those.filter((one) => (one[way] ?? Number.POSITIVE_INFINITY) <= first).length}/${those.length} (${target})`;
    });
  writeFileSync(
    path.join(out, `${model}-${size}.json`),
    `${JSON.stringify({ model, pages: inside.size, results }, null, 1)}\n`,
  );
  for (const way of WAYS)
    console.log(`${size.padEnd(6)} ${model.padEnd(7)} ${way.padEnd(7)} ${count(way).join("  ")}`);
}
