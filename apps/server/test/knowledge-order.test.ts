// Which came first, an answer of a source or the state prepared with answers of its own (#997): the order in which they are saved says it, whatever the clock says.
import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { knowledgeStates } from "../src/db/schema.ts";
import { timeOfAnswer, timeOfOpening } from "../src/knowledge/order.ts";
import { useTestServer } from "./helpers.ts";
import { batch, knowledgeWorld, page } from "./knowledge-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });

const START = Date.now();
const at = (seconds: number) => new Date(START + seconds * 1000);

test("what is saved later has the later time; it leads the clock by no more than it has to", () => {
  const later = (from: Date) => new Date(from.getTime() + 1);
  expect(timeOfAnswer(at(9), undefined)).toEqual(at(9));
  expect(timeOfAnswer(at(9), { createdAt: at(5) })).toEqual(at(9));
  expect(timeOfAnswer(at(5), { createdAt: at(5) })).toEqual(later(at(5)));
  expect(timeOfAnswer(at(1), { createdAt: at(5) })).toEqual(later(at(5)));
  expect(timeOfOpening(at(9), { basisAt: null, aiAt: null })).toEqual(at(9));
  expect(timeOfOpening(at(9), { basisAt: at(5), aiAt: at(9) })).toEqual(later(at(9)));
  expect(timeOfOpening(at(1), { basisAt: at(7), aiAt: at(5) })).toEqual(later(at(7)));
});

test("nothing else writes one of these times", () => {
  const src = fileURLToPath(new URL("../src/", import.meta.url));
  const written = globSync("**/*.ts", { cwd: src }).flatMap((file) => {
    const path = file.replaceAll("\\", "/");
    if (path === "db/schema.ts" || path === "knowledge/order.ts") return [];
    const text = readFileSync(`${src}${file}`, "utf8");
    const values = [...text.matchAll(/\b(basisAt|aiAt): (.+?),?$/gm)].map(
      ([, column, value]) => `${path} ${column} ${value?.replace(/[\s)}]+$/, "")}`,
    );
    const opened = [...text.matchAll(/\.insert\(knowledgeStates\)[\s\S]+?createdAt: (.+?),?$/gm)];
    return [...values, ...opened.map(([, value]) => `${path} createdAt ${value}`)];
  });
  expect(written.sort()).toEqual(
    [
      // The answers of the state itself, with the time it has.
      "knowledge/entrance.ts aiAt createdAt",
      "knowledge/entrance.ts basisAt createdAt",
      "knowledge/entrance.ts basisAt timeOfAnswer(this.now(), state",
      "knowledge/entrance.ts createdAt timeOfOpening(now, source)",
      "knowledge/sources.ts aiAt await this.answeredAt(tx, id, ai ? { ai: seen } : {}, { ai",
      "knowledge/sources.ts basisAt await this.answeredAt(tx, id, { basis: seen }, { basis, text",
    ].sort(),
  );
});

const PREPARED = { basis: "contract", text: "Wartungsvertrag 12" } as const;
const LATER = { basis: "consent", text: "Schreiben vom 3. Mai" } as const;

test("a state that 0.6.6 has prepared keeps the times it has, and whatever is said from now on is later", async () => {
  let now = 0;
  const w = await knowledgeWorld(startServer, { now: () => at(now) });
  const { id } = await w.source("Quelle", "element:erp", "files");
  const answers = { ...PREPARED, ai: true, rightsHolder: "Beispiel AG" };
  const state = await w.entrance.open(id, w.by(), { uploaded: true, answers });
  await w.entrance.addBatch(state, 1, batch([page("a")]));
  await w.entrance.end(state, "complete");
  // As it was stored there: by the clock, which was an hour ahead then. The answers of the source were older.
  await w.server.db
    .update(knowledgeStates)
    .set({ createdAt: at(3600) })
    .where(eq(knowledgeStates.id, state));
  const holds = async () => (await w.call(w.expert, "GET", `${id}/state`)).json.answers;
  expect(await holds()).toEqual(answers);
  now = 5;
  expect((await w.call(w.expert, "PUT", `${id}/ai`, { ai: false })).status).toBe(200);
  expect(await holds()).toEqual({ ...answers, ai: false });
  expect((await w.use(id)).status).toBe(200);
  expect((await w.call(w.expert, "GET", id)).json.ai).toBe(false);
});

describe.each([
  ["in the same millisecond", 0],
  ["after the clock was set back by an hour", -3600],
])("answers %s", (_, step) => {
  /** A source with something in use, and the clock, which moves by `step` between two changes. */
  async function world(kind: "files" | "dictionary") {
    let now = 0;
    const w = await knowledgeWorld(startServer, { now: () => at(now) });
    const { id } = await w.source("Quelle", "element:erp", kind);
    const put = async (what: string, body: object) =>
      expect((await w.call(w.expert, "PUT", `${id}${what}`, body)).status).toBe(200);
    const open = async (ai: boolean) => {
      const answers = {
        ...{ ...PREPARED, ai },
        ...(kind === "files" ? { rightsHolder: "Beispiel AG" } : {}),
      };
      const state = await w.entrance.open(id, w.by(), { uploaded: true, answers });
      if (kind === "files") await w.entrance.addBatch(state, 1, batch([page("a")]));
      await w.entrance.end(state, "complete");
    };
    const holds = async () => (await w.call(w.expert, "GET", `${id}/state`)).json.answers;
    const inUse = async () => {
      expect((await w.use(id)).status).toBe(200);
      const { ai, details } = (await w.call(w.expert, "GET", id)).json;
      const { basis, text } = details.maintenance.basis;
      return { ai, basis, text };
    };
    const tick = () => {
      now += step;
    };
    return { ...w, id, put, open, holds, inUse, tick };
  }

  test.each([
    ["files", false],
    ["files", true],
    ["dictionary", false],
    ["dictionary", true],
  ] as const)("%s: what the source says after the opening holds (AI %s)", async (kind, ai) => {
    const w = await world(kind);
    await w.open(!ai);
    w.tick();
    await w.put("/ai", { ai });
    w.tick();
    await w.put("/basis", LATER);
    expect(await w.holds()).toMatchObject({ ...LATER, ai });
    expect(await w.inUse()).toEqual({ ...LATER, ai });
  });

  test.each([
    ["files", false],
    ["files", true],
    ["dictionary", false],
    ["dictionary", true],
  ] as const)("%s: what it said before does not (AI %s)", async (kind, ai) => {
    const w = await world(kind);
    await w.put("/ai", { ai: !ai });
    w.tick();
    await w.put("/basis", LATER);
    w.tick();
    await w.open(ai);
    expect(await w.holds()).toMatchObject({ ...PREPARED, ai });
    expect(await w.inUse()).toEqual({ ...PREPARED, ai });
  });

  test("the holder of the rights, too, and answers that go to and fro", async () => {
    const w = await world("files");
    await w.open(true);
    for (const ai of [false, true, false]) {
      w.tick();
      await w.put("/ai", { ai });
      expect((await w.holds()).ai).toBe(ai);
    }
    w.tick();
    const { name, details } = (await w.call(w.expert, "GET", w.id)).json;
    const { kind, publisher, licence, version, language, responsible, ended } = details;
    const facts = { name, kind, publisher, licence, version, language, responsible, ended };
    await w.put("", { ...facts, rightsHolder: "Neue AG" });
    expect(await w.holds()).toEqual({ ...PREPARED, ai: false, rightsHolder: "Neue AG" });
    // The next one is prepared after all of them.
    expect((await w.inUse()).ai).toBe(false);
    w.tick();
    await w.open(true);
    expect((await w.holds()).ai).toBe(true);
  });
});
