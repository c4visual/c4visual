// Drafted test cases without React (#578): the text the app writes from a proposal, the way in words, and what is saved and kept.
import type { ProposedTestCase } from "@c4visual/api-contract";
import type { ProcessBranch, TakenByDocuments } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { lacksExpectedResults } from "../src/features/document-editor/document-change";
import { readMarkdown } from "../src/features/documents/markdown-tree";
import {
  branchPath,
  branchText,
  openResults,
  pathText,
  sourceNames,
} from "../src/features/test-cases/cases";
import {
  chosenCases,
  newTestCases,
  startWriting,
  storedWork,
  type TestCaseWork,
  textOf,
  workIn,
} from "../src/features/test-cases/written";
import { createI18n } from "../src/i18n";

const { t } = createI18n("de");

const CASE: ProposedTestCase = {
  name: "Bestellung über 5.000 €",
  kind: "branch",
  steps: ["anlegen", "freigeben"],
  branches: ["ja"],
  initial: "Lieferant ist angelegt.\nBedarf liegt vor.",
  data: "",
  rows: [
    {
      action: "Preis | Menge *eingeben*",
      expected: "Nummer erscheint",
      open: false,
      source: "document:einkauf.anlegen",
    },
    { action: "Freigeben", expected: "Wer wird benachrichtigt?", open: true },
    { action: "Senden", expected: "", open: true },
  ],
};
const JA: ProcessBranch = {
  id: "ja",
  kind: "choice",
  at: { id: "G", name: "Über 5.000 €?" },
  name: "Ja",
};
const INNER: ProcessBranch = { id: "innen", kind: "event", name: "Storno", within: "ja" };
const WORK: TestCaseWork = {
  draft: "d",
  basis: {
    commit: "a".repeat(40),
    steps: [
      { id: "anlegen", name: "Anlegen" },
      { id: "freigeben", name: "Freigeben" },
    ],
    coverage: {
      steps: 2,
      untested: [],
      wholeProcess: [],
      branches: [JA, INNER],
      uncheckedBranches: [],
      branchesKnown: true,
    },
    documents: [
      { key: "document:einkauf.anlegen", name: "Bestellung anlegen", source: "instruction" },
    ],
  },
  cases: [CASE, { ...CASE, kind: "exception" }, { ...CASE, name: "Bleibt weg" }],
  picked: [0, 1],
  written: [],
  writing: false,
};
const written = startWriting(WORK, "process:p2p", "org:einkauf", t);

describe("the text of a case", () => {
  test("the template filled in; an open result asks its question", () => {
    const [first] = written.written;
    expect(first && textOf(first)).toBe(`## Ausgangslage

Lieferant ist angelegt.

Bedarf liegt vor.

## Testdaten

## Schritte

| Schritt | Erwartetes Ergebnis |
| --- | --- |
| Preis \\| Menge \\*eingeben\\* | Nummer erscheint |
| Freigeben | Offen: Wer wird benachrichtigt? |
| Senden | Offen: erwartetes Ergebnis klären |
`);
    const tree = readMarkdown(first === undefined ? "" : textOf(first)) ?? [];
    expect(lacksExpectedResults(tree)).toBeUndefined();
  });
});

describe("a case in words", () => {
  test("branches by their labels, else by where they lead", () => {
    expect(branchText(JA, t)).toBe("Über 5.000 €? Ja");
    expect(branchText({ id: "x", kind: "choice", at: { id: "G" }, to: "Buchen" }, t)).toBe(
      "weiter zu „Buchen“",
    );
    expect(branchText({ id: "x", kind: "choice" }, t)).toBe("Zweig ohne Namen");
    expect(branchPath("innen", [JA, INNER], t)).toBe("Über 5.000 €? Ja, Storno");
    expect(branchPath(undefined, [JA], t)).toBeUndefined();
  });

  test("the way, what is open, and where the results come from", () => {
    expect(pathText(CASE, WORK.basis, t)).toBe("Anlegen → Freigeben (Über 5.000 €? Ja)");
    expect(openResults(CASE)).toBe(2);
    expect(sourceNames(CASE, WORK.basis.documents)).toEqual(["Bestellung anlegen"]);
  });
});

describe("what is saved", () => {
  const TAKEN: TakenByDocuments = { keys: new Set(), files: new Set(), paths: [] };

  test("each case is a test case of the department for its steps; two of one name get two files", () => {
    const [first, second, ...more] = newTestCases(chosenCases(written), TAKEN, "de");
    expect(more).toEqual([]);
    expect(first?.operation).toEqual({
      op: "addDocument",
      department: "org:einkauf",
      name: CASE.name,
      id: first?.place.id,
      kind: "test_case",
      file: first?.place.file,
      describes: [
        { target: "process:p2p", step: "anlegen" },
        { target: "process:p2p", step: "freigeben" },
      ],
    });
    expect(first?.place.file).toMatch(/^departments\/einkauf\/testfaelle\/.+\.md$/);
    expect(second?.place.file).not.toBe(first?.place.file);
    expect(second?.place.key).not.toBe(first?.place.key);
    expect(TAKEN.keys.size + TAKEN.files.size).toBe(0);
  });
});

describe("what this browser keeps", () => {
  const roundTrip = (work: TestCaseWork) => workIn(JSON.parse(JSON.stringify(storedWork(work))));

  test("the answer, what was picked and the corrected texts come back", () => {
    const back = roundTrip(written);
    expect(back?.cases).toEqual(WORK.cases);
    expect(back?.picked).toEqual([0, 1]);
    expect(back?.written.map(textOf)).toEqual(written.written.map(textOf));
  });

  test("one that is taken out and picked again keeps its corrections", () => {
    const [first, second] = written.written;
    if (first === undefined || second === undefined) throw new Error("two cases");
    const renamed = { ...first, value: { ...first.value, name: "Neu" } };
    const without = { ...written, written: [renamed, second], picked: [1] };
    expect(chosenCases(without).map(({ index }) => index)).toEqual([1]);
    const again = startWriting({ ...without, picked: [0, 1] }, "process:p2p", "org:einkauf", t);
    expect(chosenCases(again).map(({ value }) => value.name)).toEqual(["Neu", CASE.name]);
  });

  test("anything else is no work, and a text that cannot be read starts again", () => {
    for (const stored of [undefined, null, {}, { ...storedWork(written), cases: 1 }])
      expect(workIn(stored)).toBeUndefined();
    const broken = storedWork(written) as { written: { doc: unknown }[] };
    const [first, second] = broken.written;
    const back = workIn({ ...broken, written: [{ ...first, doc: { type: "nein" } }, second] });
    expect(back?.written.map(({ index }) => index)).toEqual([1]);
    // Back at the list: going on fills the template in again.
    expect(back?.writing).toBe(false);
    if (back === undefined) throw new Error("no work");
    const again = startWriting(back, "process:p2p", "org:einkauf", t);
    expect(chosenCases(again).map(({ index }) => index)).toEqual([0, 1]);
  });
});
