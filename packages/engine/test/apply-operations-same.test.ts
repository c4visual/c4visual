import type { InterviewOperation } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { applyOperations, plannedDeclarations } from "../src";
import { compareList, readCompany } from "./compare-lists";
import { fileSet } from "./helpers";
import { OneByOne } from "./one-by-one";

// `applyOperations` answers to the letter what the plain way answers, which links the whole workspace after every operation
// (test/one-by-one.ts, #870): texts, order of the edits, renamed keys, refusals with their index, `planHash` and findings.
// Here a few lists; test/compare-lists.ts runs thousands. A list that ever differed belongs here with its seed.

const company = readCompany("muster");

describe("lists made up from the example company", () => {
  test.each([1, 2, 3, 4, 5, 6, 7, 8])("seed %i", async (seed) => {
    const compared = await compareList(seed, company, 6);
    expect(compared.differences).toEqual([]);
    expect(compared.planned).toBeGreaterThan(3);
  });
});

/** Each operation needs what the ones before it declared, renamed or took away. */
const CHAIN: readonly InterviewOperation[] = [
  { op: "addLocalSystem", department: "org:sales", name: "Liste", id: "liste" },
  {
    op: "addProcess",
    department: "org:sales",
    name: "Angebot",
    id: "angebot",
    steps: [{ name: "Prüfen", id: "pruefen" }],
  },
  { op: "linkStep", process: "process:angebot", step: "pruefen", system: "element:sales.liste" },
  { op: "addUsage", by: "org:sales", target: "element:sales.liste" },
  // The key changes, and with it every reference written above.
  { op: "promoteLocal", local: "element:sales.liste", id: "angebotsliste" },
  {
    op: "addInterface",
    name: "Liste an ERP",
    source: "element:angebotsliste",
    target: "element:erp",
  },
  { op: "addLocalSystem", department: "org:sales", name: "ERP Kopie", id: "kopie" },
  { op: "addUsage", by: "org:sales", target: "element:sales.kopie" },
  { op: "mapLocal", local: "element:sales.kopie", target: "element:erp" },
  { op: "removeUsage", by: "org:sales", target: "element:erp" },
  { op: "setElementField", element: "element:angebotsliste", name: "Angebotsliste" },
  { op: "linkStep", process: "process:angebot", step: "pruefen", system: "element:erp" },
];

describe("a chain in which each operation needs the ones before it", () => {
  const files = fileSet({
    "catalog/org.c4v": 'company muster "Muster" {}\n',
    "catalog/systems.c4v": 'system erp "ERP" {\n}\n',
    "departments/sales/sales.c4v": 'department sales "Sales" {\n}\n',
  });
  let plain: OneByOne;

  beforeAll(async () => {
    plain = await OneByOne.start(files);
    for (const operation of CHAIN) expect(await plain.plan(operation)).toBeUndefined();
  });

  test("is planned as in the plain way", async () => {
    expect(await applyOperations(files, CHAIN)).toStrictEqual(await plain.result());
  });

  test("a name that was renamed away is refused at its index", async () => {
    const late: InterviewOperation = {
      op: "addUsage",
      by: "org:sales",
      target: "element:sales.liste",
    };
    const failure = await plain.plan(late);
    expect(failure?.reason).toBe("not_found");
    expect(await applyOperations(files, [...CHAIN, late])).toStrictEqual({
      ok: false,
      index: CHAIN.length,
      failure,
    });
  });

  test("the keys each operation declares are those of the states between", async () => {
    const run = await OneByOne.start(files);
    let before = new Set(Object.keys(run.model.elements));
    const declared: string[][] = [];
    for (const operation of CHAIN) {
      await run.plan(operation);
      const after = new Set(Object.keys(run.model.elements));
      declared.push([...after].filter((key) => !before.has(key)).sort());
      before = after;
    }
    expect(await plannedDeclarations(files, CHAIN)).toStrictEqual({ ok: true, declared });
  });
});
