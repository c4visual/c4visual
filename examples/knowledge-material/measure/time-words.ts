// How long the word search takes on a real PostgreSQL with many passages: the scan of #566 (strpos over folded
// text), one statement for all words, ranked and cut in the database so that only the first rows travel.
//
// docker run -d --name c4v-658-pg --cpus 2 --memory 2g --shm-size 256m -e POSTGRES_PASSWORD=trial -p 127.0.0.1:5658:5432 postgres:17
// node --import ./apps/server/src/resolve-hooks.ts examples/knowledge-material/measure/time-words.ts load <output of make/large.mjs passages> <from> <to>
// node --import ./apps/server/src/resolve-hooks.ts examples/knowledge-material/measure/time-words.ts ask <size>

import { createReadStream, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import {
  foldSearched,
  searchableText,
  searchWords,
} from "../../../apps/server/src/documents/search-text.ts";

const pg = createRequire(new URL("../../../apps/server/package.json", import.meta.url))("pg");
const client = new pg.Client({
  connectionString: process.argv.includes("--url")
    ? process.argv[process.argv.indexOf("--url") + 1]
    : "postgres://postgres:trial@127.0.0.1:5658/postgres",
});
await client.connect();
const [, , what, first = "", from = "0", to = "0"] = process.argv;

if (what === "load") {
  await client.query(
    "create table if not exists passages (id integer primary key, name text not null, plain text not null, words text not null)",
  );
  let rows: [number, string, string, string][] = [];
  const flush = async () => {
    await client.query(
      "insert into passages select * from unnest($1::int[], $2::text[], $3::text[], $4::text[])",
      [0, 1, 2, 3].map((at) => rows.map((row) => row[at])),
    );
    rows = [];
  };
  const begin = performance.now();
  for await (const line of createInterface({ input: createReadStream(first) })) {
    const id = Number(/^\{"id":(\d+)/.exec(line)?.[1]);
    if (id <= Number(from) || id > Number(to)) continue;
    const passage = JSON.parse(line);
    const { plain, words } = searchableText(passage.text);
    rows.push([id, foldSearched(passage.title).text, plain, words]);
    if (rows.length === 2000) await flush();
  }
  if (rows.length > 0) await flush();
  console.log(`loaded ${from} to ${to} in ${Math.round((performance.now() - begin) / 1000)} s`);
} else {
  const size = Number(first);
  const questions = JSON.parse(
    readFileSync(new URL("../questions/questions.json", import.meta.url), "utf8"),
  ) as { id: string; question: string }[];
  const typed = [
    "Bestellung Freigabe",
    "EK-7001",
    "Lagerplatz sperren",
    "DPKZN",
    "Rechnung Betrag Lieferung",
  ];
  const run = async (text: string) => {
    const words = searchWords(text);
    const values: unknown[] = [];
    const has = (needle: string) => `strpos(t.w, $${values.push(needle)}) > 0`;
    const any = (needles: string[]) => `(${needles.map(has).join(" or ")})`;
    const level = words.map(({ forms, stems }) => {
      const list = [...stems];
      return `case when not ${any(list)} then 0 when ${any(forms.map((form) => ` ${form} `))} then 1
        when ${any(forms.map((form) => ` ${form}`))} then 0.9 when ${any([...forms])} then 0.7 else 0.4 end`;
    });
    // How rare a word is and the best rows, in one pass over the table.
    const sql = `with found as materialized (
        select id, ${level.map((one, at) => `${one} as l${at}`).join(", ")}
        from (select id, name || words as w from passages where id <= ${size} offset 0) t),
      rare as (select ${words.map((_, at) => `ln(1 + ${size}::float8 / greatest(count(*) filter (where l${at} > 0), 1)) as r${at}`).join(", ")} from found)
      select id, ${words.map((_, at) => `l${at} * r${at}`).join(" + ")} as score from found, rare
      where ${words.map((_, at) => `l${at} > 0`).join(" or ")} order by score desc, id limit 50`;
    const begin = performance.now();
    await client.query(sql, values);
    return { ms: performance.now() - begin, words: words.length };
  };
  await client.query("set max_parallel_workers_per_gather = 2");
  await run("warm up");
  const report = async (name: string, texts: string[]) => {
    const times: number[] = [];
    const until = performance.now() + 25_000;
    for (const text of texts) {
      times.push((await run(text)).ms);
      if (performance.now() > until) break;
    }
    times.sort((a, b) => a - b);
    const at = (share: number) =>
      Math.round(times[Math.min(times.length - 1, Math.floor(times.length * share))] ?? 0);
    console.log(
      `${size} passages, ${name}: median ${at(0.5)} ms, 95 of 100 within ${at(0.95)} ms (${times.length} searches)`,
    );
  };
  await report("a few words", [...typed, ...typed, ...typed, ...typed]);
  await report(
    "whole questions",
    questions.map(({ question }) => question),
  );
}
await client.end();
