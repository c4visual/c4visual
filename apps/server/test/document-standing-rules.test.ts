// How a text stands (ADR-0049 §7, #571): one case per rule of `standingOf`, on rows, a version and a history written by hand. The page
// and the list over REST are in document-standing.test.ts and document-standing-cases.test.ts.
import { contentIdOf, documentFacts } from "@c4visual/model";
import { expect, test } from "vitest";
import {
  type ApprovalRow,
  type Compiled,
  type ConfirmationRow,
  type FactRow,
  NO_RECORDS,
  standingOf,
  type TextRecords,
  textDocuments,
} from "../src/documents/standing.ts";
import { DOCUMENT, einkauf, historyWith, line, version } from "./document-version-fixtures.ts";

const CONTENT = contentIdOf("Alt.\n");
const HISTORY = historyWith(line(4));
const WITH_NEU = einkauf({ steps: { bestellen: "system neu", freigeben: "manual" } });
let id = 0;
const said = (
  commit: string,
  state: "approved" | "taken-over",
  personName: string,
  day: number,
) => ({
  id: ++id,
  document: DOCUMENT,
  content: CONTENT,
  commit,
  state,
  personId: null,
  personName,
  at: new Date(Date.UTC(2026, 11, day)),
});
const approval = (...args: Parameters<typeof said>): ApprovalRow => ({
  ...said(...args),
  transport: "rest",
  fromCommit: false,
  writerId: null,
  writerName: "Lena",
});
const factsIn = ({ model, stepSequences }: Compiled) =>
  textDocuments(model).flatMap((document) => documentFacts(model, stepSequences, document));
const facts = (compiled: Compiled, commit: string, more: Partial<FactRow> = {}): FactRow[] =>
  factsIn(compiled).map(({ target, step, parts }) => ({
    id: ++id,
    document: DOCUMENT,
    content: CONTENT,
    commit,
    target,
    step: step ?? "",
    added: false,
    line: null,
    parts: parts.map((part) => ({ ...part, changed: false })),
    fromCommit: false,
    ...more,
  }));
const confirmation = (compiled: Compiled, ...args: Parameters<typeof said>): ConfirmationRow => ({
  ...said(...args),
  personId: "kai",
  facts: factsIn(compiled),
});

async function standing(compiled: Compiled, records: Partial<TextRecords>, history = HISTORY) {
  const [document] = textDocuments(compiled.model);
  if (document === undefined) throw new Error("the version has no document");
  const all = { ...NO_RECORDS, ...records };
  const found = await history.settle(() => standingOf(history, compiled, document, all));
  return (
    found && {
      by: `${found.approval.state} ${found.approval.personName}`,
      writer: found.approval.writerName,
      confirmed: found.confirmation?.personName,
      changes: found.changes.flatMap(({ step, parts }) =>
        parts.map(({ state, facts }) => [step, state, ...facts.map(({ fact }) => fact)].join(" ")),
      ),
    }
  );
}

test("„Freigegeben“ before „Übernommen“, then the latest", async () => {
  const now = await version();
  const rows = [
    approval("c0", "approved", "Alt", 1),
    approval("c1", "approved", "Kai", 2),
    approval("c2", "taken-over", "Eva", 3),
  ];
  const all = ["c0", "c1", "c2"].flatMap((commit) => facts(now, commit));
  expect(await standing(now, { approvals: rows, facts: all })).toMatchObject({
    by: "approved Kai",
    changes: [],
  });
  expect(await standing(now, {})).toBeUndefined();
});

test("a word given for the facts of now goes before a weightier one for others", async () => {
  const [then, now] = [await version(), await version(WITH_NEU)];
  const approvals = [approval("c0", "approved", "Kai", 1), approval("c1", "taken-over", "Eva", 2)];
  const all = [...facts(then, "c0"), ...facts(now, "c1")];
  expect(await standing(now, { approvals, facts: all })).toMatchObject({ by: "taken-over Eva" });
  // Where none fits the weightiest counts, with what is different.
  expect(await standing(now, { approvals: approvals.slice(0, 1), facts: all })).toMatchObject({
    by: "approved Kai",
    changes: ["bestellen changed system"],
  });
});

test("only a word whose commit the version contains, under the name the text has there", async () => {
  const now = await version();
  const records = (commit: string) => ({
    approvals: [approval(commit, "approved", "Kai", 1)],
    facts: facts(now, commit),
  });
  expect(await standing(now, records("elsewhere"))).toBeUndefined();
  const NEW = "document:einkauf.beschaffen";
  const history = historyWith(line(2), { renames: { c1: { [DOCUMENT]: NEW } } });
  const renamed = await version(einkauf({ id: "beschaffen" }));
  expect(await standing(renamed, records("c0"), history)).toMatchObject({ by: "approved Kai" });
  // A new document under the old name has nothing of it.
  expect(await standing(now, records("c0"), history)).toBeUndefined();
});

test("„Gilt weiterhin“ stands beside the approval, and approves a text that was only taken over", async () => {
  const [then, now] = [await version(), await version(WITH_NEU)];
  const confirmations = [confirmation(now, "c2", "approved", "Kai", 5)];
  const approved = { approvals: [approval("c0", "approved", "Alt", 1)], facts: facts(then, "c0") };
  expect(await standing(now, { ...approved, confirmations })).toEqual({
    by: "approved Alt",
    writer: "Lena",
    confirmed: "Kai",
    changes: [],
  });
  const taken = { ...approved, approvals: [approval("c0", "taken-over", "Eva", 1)] };
  expect(await standing(now, { ...taken, confirmations })).toEqual({
    by: "approved Kai",
    writer: "Lena",
    confirmed: undefined,
    changes: [],
  });
});

test("a step that is gone is a change, a line given up before is none, unless a merge kept it", async () => {
  const both = await version(einkauf({ describes: ["bestellen", "freigeben"] }));
  const now = await version(einkauf({ steps: { bestellen: "system erp" } }));
  const approvals = [approval("c0", "approved", "Kai", 1)];
  const first = facts(both, "c0");
  const mark = (commit: string, kind: "given-up" | "kept") =>
    facts(both, commit, { line: kind, parts: [] }).filter(({ step }) => step === "freigeben");
  const gone = { by: "approved Kai", changes: ["freigeben gone"] };
  expect(await standing(now, { approvals, facts: first })).toMatchObject(gone);
  const givenUp = [...first, ...mark("c1", "given-up")];
  expect(await standing(now, { approvals, facts: givenUp })).toMatchObject({ changes: [] });
  expect(
    await standing(now, { approvals, facts: [...givenUp, ...mark("c2", "kept")] }),
  ).toMatchObject(gone);
});

test("a line the text got after the word is compared with the facts of that day", async () => {
  const attached = await version(einkauf({ describes: ["bestellen", "freigeben"] }));
  const approvals = [approval("c0", "approved", "Kai", 1)];
  const added = facts(attached, "c1", { added: true }).filter(({ step }) => step === "freigeben");
  // On the day of the word the text named the step as well, with other facts.
  const before = await version(
    einkauf({
      describes: ["bestellen", "freigeben"],
      steps: { bestellen: "system erp", freigeben: "system erp" },
    }),
  );
  const all = [...facts(before, "c0"), ...added];
  expect(await standing(attached, { approvals, facts: all })).toMatchObject({ changes: [] });
  const now = await version(
    einkauf({
      describes: ["bestellen", "freigeben"],
      steps: { bestellen: "system erp", freigeben: "system neu" },
    }),
  );
  expect((await standing(now, { approvals, facts: all }))?.changes.join()).toContain("freigeben");
});
