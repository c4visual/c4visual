// The word search with an index that needs no extension: each passage carries an array of its word forms and codes, with
// a GIN index on it, and how often each stands there. Ranked by BM25 (ask-bm25.ts) inside PostgreSQL.
//
// A whole question has common words that stand in very many passages. Reading all of them is what makes it slow, so
// the index is asked for the rarest words first, until CANDIDATES passages are reached; these are ranked with
// all words. `load` takes the real passages of write-passages.ts first and fills up with generated ones.
//
// node --import ./apps/server/src/resolve-hooks.ts examples/knowledge-material/measure/time-index.ts load <passages.jsonl> <generated.jsonl> <size>
// node … time-index.ts ask     times, and how often the first five are those of the full ranking

import { createReadStream, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";

const CANDIDATES = 20_000;
const pg = createRequire(new URL("../../../apps/server/package.json", import.meta.url))("pg");
const client = new pg.Client({
  connectionString: "postgres://postgres:trial@127.0.0.1:5658/postgres",
});
await client.connect();
const tokens = (text: string) =>
  text
    .normalize("NFC")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+(?:[-_./][\p{L}\p{N}]+|__[\p{L}\p{N}]+)*/gu) ?? [];
const forms = new Map<string, string[]>();
/** The forms of each word in German and in English; a stop word of either language has none in that one. */
async function learn(words: Iterable<string>) {
  const unknown = [...new Set(words)].filter((word) => !forms.has(word) && word.length < 200);
  if (unknown.length === 0) return;
  const { rows } = await client.query(
    `select w, (ts_lexize('german_stem', w))[1] as de, (ts_lexize('english_stem', w))[1] as en from unnest($1::text[]) as w`,
    [unknown],
  );
  for (const { w, de, en } of rows)
    forms.set(w, de === null || en === null ? [] : [...new Set<string>([de, en])]);
}

const [, , what, real = "", generated = "", size = "0"] = process.argv;
if (what === "load") {
  await client.query(`drop table if exists indexed; drop table if exists rarity;
    create table indexed (id integer primary key, length integer not null, terms text[] not null, times smallint[] not null)`);
  const begin = performance.now();
  let id = 0;
  let batch: string[] = [];
  const flush = async () => {
    const words = batch.map(tokens);
    await learn(words.flat());
    const rows = words.map((some) => {
      const counts = new Map<string, number>();
      for (const word of some)
        for (const form of forms.get(word) ?? []) counts.set(form, (counts.get(form) ?? 0) + 1);
      const terms = [...counts.keys()].sort();
      return { length: some.length, terms, times: terms.map((term) => counts.get(term) ?? 0) };
    });
    // Arrays of different lengths go as text.
    const literal = (values: readonly (string | number)[]) =>
      `{${values.map((value) => `"${String(value).replace(/["\\]/g, "\\$&")}"`).join(",")}}`;
    await client.query(
      `insert into indexed select i, l, t::text[], n::smallint[]
        from unnest($1::int[], $2::int[], $3::text[], $4::text[]) as x(i, l, t, n)`,
      [
        rows.map(() => ++id),
        rows.map((row) => row.length),
        rows.map((row) => literal(row.terms)),
        rows.map((row) => literal(row.times)),
      ],
    );
    batch = [];
  };
  for (const file of [real, generated])
    for await (const line of createInterface({ input: createReadStream(file) })) {
      if (id + batch.length >= Number(size)) break;
      const passage = JSON.parse(line);
      batch.push(passage.title === undefined ? passage.text : `${passage.title}\n${passage.text}`);
      if (batch.length === 2000) await flush();
    }
  if (batch.length > 0) await flush();
  const seconds = () => Math.round((performance.now() - begin) / 1000);
  const loaded = seconds();
  await client.query(
    "create index indexed_terms on indexed using gin (terms) with (fastupdate = off)",
  );
  const built = seconds() - loaded;
  await client.query(`create table rarity as select term, count(*)::int as passages from indexed, unnest(terms) as term group by term;
    alter table rarity add primary key (term); analyze indexed; analyze rarity`);
  const { rows } = await client.query(
    `select pg_total_relation_size('indexed') / 1000000 as all_mb, pg_relation_size('indexed_terms') / 1000000 as index_mb,
      pg_total_relation_size('rarity') / 1000000 as rarity_mb`,
  );
  console.log(
    JSON.stringify({ passages: id, loadSeconds: loaded, indexSeconds: built, ...rows[0] }),
  );
} else {
  const { rows: about } = await client.query(
    "select count(*)::int as passages, avg(length)::float8 as average from indexed",
  );
  const { passages, average } = about[0];
  const questions: { group: string; question: string }[] = JSON.parse(
    readFileSync(new URL("../questions/questions.json", import.meta.url), "utf8"),
  );
  await learn(questions.flatMap(({ question }) => tokens(question)));
  const search = async (text: string, limit: number) => {
    const wanted = [...new Set(tokens(text).flatMap((word) => forms.get(word) ?? []))];
    const from = performance.now();
    const { rows: rare } = await client.query(
      "select term, passages from rarity where term = any($1::text[]) order by passages",
      [wanted],
    );
    const asked: string[] = [];
    let sum = 0;
    for (const { term, passages: having } of rare) {
      if (asked.length > 0 && sum + having > limit) break;
      asked.push(term);
      sum += having;
    }
    const weights = rare.map(({ passages: having }: { passages: number }) =>
      Math.log(1 + (passages - having + 0.5) / (having + 0.5)),
    );
    const { rows } = await client.query(
      `select id, (select sum(w.weight * i.times[p] * 2.2 / (i.times[p] + 1.2 * (0.25 + 0.75 * i.length / $4::float8)))
          from unnest($2::text[], $3::float8[]) as w(term, weight), array_position(i.terms, w.term) as p
          where p is not null) as score
        from indexed i where terms && $1::text[] order by score desc nulls last, id limit 5`,
      [asked, rare.map(({ term }: { term: string }) => term), weights, average],
    );
    return { ms: performance.now() - from, first: rows.map(({ id }: { id: number }) => id) };
  };
  const typed = [
    "Bestellung Freigabe",
    "EK-2140",
    "Lagerplatz sperren",
    "DPKZN",
    "Rechnung Betrag Lieferung",
  ];
  await learn(typed.flatMap(tokens));
  const report = (name: string, times: number[]) => {
    times.sort((a, b) => a - b);
    const at = (share: number) => Math.round(times[Math.floor((times.length - 1) * share)] ?? 0);
    console.log(
      `${passages} passages, ${name}: median ${at(0.5)} ms, 95 of 100 within ${at(0.95)} ms, slowest ${at(1)} ms (${times.length})`,
    );
  };
  for (const text of typed) await search(text, CANDIDATES);
  const few: number[] = [];
  for (let run = 0; run < 4; run++)
    for (const text of typed) few.push((await search(text, CANDIDATES)).ms);
  report("a few words", few);
  const whole: number[] = [];
  const quick: number[][] = [];
  for (const { question } of questions) {
    const { ms, first } = await search(question, CANDIDATES);
    whole.push(ms);
    quick.push(first);
  }
  report("whole questions", whole);
  let same = 0;
  let compared = 0;
  const until = performance.now() + 45_000;
  for (const [index, { question }] of questions.entries()) {
    if (performance.now() > until) break;
    const { first } = await search(question, Number.POSITIVE_INFINITY);
    compared += first.length;
    same += first.filter((id) => quick[index]?.includes(id)).length;
  }
  console.log(
    `of the first five of the full ranking ${same} of ${compared} are among the quick first five`,
  );
}
await client.end();
