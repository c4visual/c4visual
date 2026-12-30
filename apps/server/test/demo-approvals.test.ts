// The approvals that come with the demo company (#853, ADR-0049 update 2026-12-30): the list fits the company, and what a database may hold of them in a public demo.
// The load itself is in demo.test.ts, the start of a public demo in public-demo.test.ts.
import { compile } from "@c4visual/engine";
import { contentIdOf, documentFileOf, elementsOfKind } from "@c4visual/model";
import { expect, test } from "vitest";
import { documentConfirmations } from "../src/db/schema.ts";
import {
  holdsOnlyDemoApprovals,
  loadDemoApprovals,
  readDemoApprovals,
  readDemoTexts,
} from "../src/demo/demo-approvals.ts";
import { demoWordOf, isDemoWord } from "../src/documents/demo-word.ts";
import { TextRecordStore } from "../src/documents/text-records.ts";
import { companyTexts, DEMO_DIR, companyFiles as example } from "./demo-company.ts";
import { useTestDatabases } from "./helpers.ts";

const COMMIT = "a".repeat(40);
const database = useTestDatabases();
const approvals = await readDemoApprovals(DEMO_DIR);
const result = await compile(
  example,
  [...companyTexts].flatMap(([path, text]) => (text === null ? [] : [documentFileOf(path, text)])),
);

test("each names a text of the company with the department that owns it, and some texts stay open", () => {
  const { elements } = result.model;
  for (const { document: key, content, personName } of approvals) {
    const document = elements[key];
    if (document?.kind !== "document" || document.department === undefined)
      throw new Error(`${key} is no document of a department`);
    expect(document.content).toBe(content);
    expect(personName).toBe(`${elements[document.department]?.name} (Beispielunternehmen)`);
  }
  const named = new Set<string>(approvals.map(({ document }) => document));
  const open = elementsOfKind(result.model, "document").filter(
    ({ key, content, department }) =>
      content !== undefined && department !== undefined && !named.has(key),
  );
  expect(named.size).toBe(4);
  // The tour and a browser test let the Key-User approve this one.
  expect(open.map(({ key }) => key)).toContain("document:einkauf.bestellung_anlegen");
});

test("only a name without an account is the demo's word", () => {
  const personName = demoWordOf("Einkauf");
  expect(isDemoWord({ personId: null, personName })).toBe(true);
  expect(isDemoWord({ personId: "00000000-0000-4000-8000-000000000001", personName })).toBe(false);
  expect(isDemoWord({ personId: null, personName: "Kai Keyuser" })).toBe(false);
  expect(isDemoWord({ personId: null, personName: null })).toBe(false);
});

test("a text that is not the company's is left out and logged, the others come in", async () => {
  const { db } = await database();
  const logged: object[] = [];
  const log = { info: () => {}, error: (of: object) => void logged.push(of) };
  const [first, ...rest] = approvals;
  if (first === undefined) throw new Error("no approval");
  const models = { readCompiled: async () => ({ commit: COMMIT, result }) } as never;
  const deps = { models, records: new TextRecordStore(db) };
  await loadDemoApprovals(deps, [{ ...first, content: "0".repeat(64) }, ...rest], COMMIT, log);
  const rows = await db.select().from(documentConfirmations);
  expect(rows.map(({ document }) => document).sort()).toEqual(
    rest.map(({ document }) => document).sort(),
  );
  expect(logged).toEqual([{ document: first.document }]);
});

test("a public demo may hold what came with a demo company, also of another release, and nothing a person said", async () => {
  const { db } = await database();
  const texts = await readDemoTexts(DEMO_DIR);
  const own = approvals.map((one) => ({
    ...{ ...one, commit: COMMIT, state: "approved" as "approved" | "taken-over", personId: null },
    ...{ at: new Date(), facts: [] },
  }));
  const [first] = own;
  if (first === undefined) throw new Error("no approval");
  const holds = async (rows: readonly (typeof own)[number][], commits = [COMMIT]) => {
    await db.delete(documentConfirmations);
    if (rows.length > 0) await db.insert(documentConfirmations).values([...rows]);
    return holdsOnlyDemoApprovals(db, texts, new Set(commits));
  };
  expect(await holds([])).toBe(true);
  expect(await holds(own)).toBe(true);
  // Another release may approve fewer, others, or under another name of the department.
  expect(await holds(own.slice(1))).toBe(true);
  const other = {
    document: "document:einkauf.bestellung_anlegen" as const,
    content: textOf("bestellung-anlegen"),
  };
  expect(await holds([...own, { ...first, ...other }])).toBe(true);
  expect(await holds([{ ...first, personName: demoWordOf("Vertrieb") }])).toBe(true);
  // Somebody's word, also once their account is gone; a text or a commit that is not the demo's.
  expect(await holds([...own, { ...first, personName: "Kai Keyuser" }])).toBe(false);
  expect(await holds([...own.slice(1), { ...first, content: "0".repeat(64) }])).toBe(false);
  expect(await holds([...own.slice(1), { ...first, state: "taken-over" }])).toBe(false);
  expect(await holds(own, ["b".repeat(40)])).toBe(false);
});

const textOf = (name: string) => {
  const text = companyTexts.get(`departments/einkauf/anleitungen/${name}.md`);
  if (text == null) throw new Error(`no text ${name}`);
  return contentIdOf(text);
};
