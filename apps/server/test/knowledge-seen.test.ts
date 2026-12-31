// An answer is given against what the person saw (#1015, #1016): what somebody else has said since is not taken back by an old window.
import { type KnowledgeSeenAnswers, KnowledgeSourceFacts } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import { knowledgeSources } from "../src/db/schema.ts";
import { factsToStore, requireSeen } from "../src/knowledge/seen.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { batch, knowledgeWorld, page } from "./knowledge-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });

const A = { basis: "licence", text: "CC BY 4.0" } as const;
const B = { basis: "contract", text: "Vertrag 12" } as const;
const C = { basis: "consent", text: "Mail vom 1. März" } as const;
const NOW: Required<KnowledgeSeenAnswers> = { basis: A, ai: false, rightsHolder: "Neue AG" };
const changed = expect.objectContaining({ code: "knowledge_answers_changed" });
const attempt = (run: () => unknown) => {
  try {
    run();
    return "stored";
  } catch (error) {
    expect(error).toEqual(changed);
    return "refused";
  }
};

test.each([
  // [what holds now, what they saw, what they say]
  ["AI", { ai: false }, { ai: true }, { ai: true }, "refused"],
  ["AI, nobody had answered", { ai: false }, { ai: null }, { ai: true }, "refused"],
  ["AI, against what they saw", { ai: false }, { ai: false }, { ai: true }, "stored"],
  ["AI, saved by the first try", { ai: true }, { ai: false }, { ai: true }, "stored"],
  [
    "a „Nein“ in an upload, nobody has touched it",
    { ai: true },
    { ai: null },
    { ai: false },
    "refused",
  ],
  ["the same, seen as „Nein“", { ai: true }, { ai: false }, { ai: false }, "refused"],
  ["a „Nein“ said by itself before", { ai: false }, { ai: false }, { ai: false }, "stored"],
  ["basis", { basis: A }, { basis: B }, { ...C }, "refused"],
  ["basis, nobody had answered", { basis: A }, { basis: null }, { ...C }, "refused"],
  ["basis, only the text", { basis: { ...B, text: "x" } }, { basis: B }, { ...C }, "refused"],
  [
    "basis, a space at the end",
    { basis: { ...B, text: "Vertrag 12 " } },
    { basis: B },
    C,
    "stored",
  ],
  ["basis, saved by the first try", { basis: C }, { basis: B }, { ...C }, "stored"],
  [
    "holder",
    { rightsHolder: "Neue AG" },
    { rightsHolder: "Alt" },
    { rightsHolder: "X" },
    "refused",
  ],
  [
    "holder, none against empty",
    { rightsHolder: null },
    { rightsHolder: "" },
    { rightsHolder: "X" },
    "stored",
  ],
  ["holder nobody asks for", { rightsHolder: "Neue AG" }, { rightsHolder: "Alt" }, {}, "stored"],
  ["a page of 0.6.6 says nothing", { ai: false }, undefined, { ai: true }, "stored"],
] as const)("%s", (_, now, seen, said, expected) => {
  expect(attempt(() => requireSeen({ ...NOW, ...now }, seen, said))).toBe(expected);
});

const FACTS: KnowledgeSourceFacts = {
  ...{ name: "Wiki", kind: "wiki", publisher: "vendor", version: "24", language: "en" },
  ...{ licence: "CC BY 4.0", rightsHolder: "Beispiel AG", responsible: null, ended: false },
  outdatedMonths: 12,
};

describe("the facts of a source", () => {
  test("each of them is one of those that are compared", () => {
    for (const field of Object.keys(KnowledgeSourceFacts.shape)) {
      const other = { ...FACTS, [field]: `anders ${field}` } as KnowledgeSourceFacts;
      // Somebody else has changed it, and this person has not: theirs stays.
      expect(factsToStore(other, FACTS, FACTS), field).toEqual(other);
      expect(factsToStore(FACTS, FACTS, other), field).toEqual(other);
      const third = { ...FACTS, [field]: "noch anders" } as unknown as KnowledgeSourceFacts;
      expect(
        attempt(() => factsToStore(other, FACTS, third)),
        field,
      ).toBe("refused");
    }
  });

  test("a page of 0.6.6 does not say what it saw: what it says is taken as it is", () => {
    const other = { ...FACTS, version: "25", licence: "Eigene" };
    expect(factsToStore(other, undefined, FACTS)).toBe(FACTS);
  });

  test("of the row of a source nothing comes along but its facts (#1047)", () => {
    const row = { ...FACTS, version: "25", ai: true, element: "element:erp" };
    expect(factsToStore(row, FACTS, { ...FACTS, name: "Neu" })).toEqual({
      ...{ ...FACTS, name: "Neu", version: "25" },
    });
  });

  test("whose it is and under which licence go together; a space or an empty text is no change", () => {
    const holder = { ...FACTS, rightsHolder: "Neue AG" };
    const licence = { ...FACTS, licence: "Eigene" };
    expect(attempt(() => factsToStore(holder, FACTS, licence))).toBe("refused");
    expect(factsToStore(holder, FACTS, { ...FACTS, version: "25" })).toEqual({
      ...{ ...holder, version: "25" },
    });
    const spaced = { ...FACTS, rightsHolder: "Beispiel AG " };
    expect(factsToStore(FACTS, spaced, { ...spaced, version: "25" }).rightsHolder).toBe(
      "Beispiel AG",
    );
  });
});

describe("two people at one source", () => {
  async function two(kind: "files" | "wiki" = "wiki") {
    const w = await knowledgeWorld(startServer);
    const { id, details } = await w.source("Wiki", "element:erp", kind);
    const other = await sessionFor(w.server, [{ role: "expert" }]);
    const source = async () => (await w.call(w.expert, "GET", id)).json;
    const put = (who: typeof other, what: string, body: object) =>
      w.call(who, "PUT", `${id}${what}`, body);
    const { live: _, maintenance: __, ...rest } = details ?? {};
    const facts = { name: "Wiki", ...rest };
    return { ...w, id, other, source, put, facts };
  }

  test("a „Ja“ from before a „Nein“ is refused and changes nothing; the „Nein“ is not, whatever they saw", async () => {
    const w = await two();
    await w.put(w.expert, "/ai", { ai: true });
    expect((await w.put(w.other, "/ai", { ai: false, seen: true })).status).toBe(200);
    const late = await w.put(w.expert, "/ai", { ai: true, seen: true });
    expect([late.status, late.json.code]).toEqual([409, "knowledge_answers_changed"]);
    expect((await w.source()).ai).toBe(false);
    expect((await w.put(w.expert, "/ai", { ai: true, seen: false })).json.ai).toBe(true);
    // Again, because only the answer to it got lost.
    expect((await w.put(w.expert, "/ai", { ai: true, seen: false })).status).toBe(200);
    expect((await w.put(w.other, "/ai", { ai: false, seen: false })).json.ai).toBe(false);
  });

  test("a „Nein“ that was only preselected is one that nobody has said: it takes no „Ja“ back (#1059)", async () => {
    const w = await two();
    const untouched = { ai: false, seen: null, preselected: true };
    // The question was open when the window was opened, and somebody has answered it since.
    await w.put(w.other, "/ai", { ai: true });
    const refused = await w.put(w.expert, "/ai", untouched);
    expect([refused.status, refused.json.code]).toEqual([409, "knowledge_answers_changed"]);
    expect((await w.source()).ai).toBe(true);
    // Clicked it holds, whatever the window saw.
    expect((await w.put(w.expert, "/ai", { ai: false, seen: null })).status).toBe(200);
    expect((await w.source()).ai).toBe(false);
  });

  test("a preselected „Nein“ answers a question that is still open (#1059)", async () => {
    const w = await two();
    await w.server.db.update(knowledgeSources).set({ ai: false, aiAt: null });
    const answer = await w.put(w.expert, "/ai", { ai: false, seen: null, preselected: true });
    expect(answer.status).toBe(200);
    expect((await w.source()).details.maintenance.aiAnswer).not.toBeNull();
  });

  test("the basis, and the facts nobody touched", async () => {
    const w = await two();
    expect((await w.put(w.other, "/basis", { ...B, seen: A })).status).toBe(200);
    expect((await w.put(w.expert, "/basis", { ...C, seen: A })).status).toBe(409);
    expect((await w.source()).details.maintenance.basis).toMatchObject(B);

    const theirs = { ...w.facts, rightsHolder: "Neue AG", language: "de" };
    expect((await w.put(w.other, "", { ...theirs, seen: w.facts })).status).toBe(200);
    const mine = await w.put(w.expert, "", { ...w.facts, version: "25", seen: w.facts });
    // The answer says what is stored now, not what the window had.
    expect(mine.json.details).toMatchObject({
      ...{ version: "25", rightsHolder: "Neue AG", language: "de" },
    });
    const both = await w.put(w.expert, "", { ...w.facts, language: "fr", seen: w.facts });
    expect([both.status, both.json.code]).toEqual([409, "knowledge_answers_changed"]);
    expect((await w.source()).details.language).toBe("de");
  });

  test("an old holder of the rights does not get into files that wait", async () => {
    const w = await two("files");
    const answers = { ...B, ai: true, rightsHolder: "Beispiel AG" };
    const state = await w.entrance.open(w.id, w.by(), { uploaded: true, answers });
    await w.entrance.addBatch(state, 1, batch([page("a")]));
    await w.put(w.other, "", { ...w.facts, rightsHolder: "Neue AG", seen: w.facts });
    await w.put(w.expert, "", { ...w.facts, version: "25", seen: w.facts });
    const { json } = await w.call(w.expert, "GET", `${w.id}/state`);
    expect(json.answers.rightsHolder).toBe("Neue AG");
  });

  test("files are not prepared with an old „Ja“, and an untouched „Nein“ beside them replaces no „Ja“ (#1045)", async () => {
    const w = await two("files");
    await w.put(w.expert, "/ai", { ai: true });
    const seen = { basis: A, ai: true, rightsHolder: "Beispiel AG" };
    const file = { name: "a.pdf", bytes: 5, title: "a", version: null, edition: null };
    const open = (body: object) =>
      w.call(w.expert, "POST", `${w.id}/files`, {
        ...{ ...A, ai: true, rightsHolder: "Beispiel AG", seen },
        ...{ files: [{ ...file, pictures: true }], ...body },
      });
    const waiting = async () => (await w.source()).details.maintenance.open;
    await w.put(w.other, "/ai", { ai: false });
    expect((await open({})).json.code).toBe("knowledge_answers_changed");
    expect([await waiting(), (await w.source()).ai]).toEqual([null, false]);

    await w.put(w.other, "/ai", { ai: true });
    await w.put(w.other, "/basis", B);
    // What nobody has clicked is the same as the window saw it, or stood there before anybody had answered.
    for (const saw of [false, null]) {
      const untouched = { ai: false, seen: { ...seen, basis: B, ai: saw } };
      expect((await open({ ...B, ...untouched })).json.code).toBe("knowledge_answers_changed");
      expect([await waiting(), (await w.source()).ai]).toEqual([null, true]);
    }
    // One that was clicked has come by itself, whatever becomes of the files.
    expect((await w.put(w.expert, "/ai", { ai: false, seen: null })).status).toBe(200);
    const no = { ai: false, seen: { ...seen, ai: false } };
    expect((await open({ ...C, ...no })).json.code).toBe("knowledge_answers_changed");
    expect([await waiting(), (await w.source()).ai]).toEqual([null, false]);
    // With what holds now before their eyes they may say what they like.
    const again = { basis: B, ai: false, rightsHolder: "Beispiel AG" };
    expect((await open({ ...C, seen: again })).status).toBe(201);
  });
});
