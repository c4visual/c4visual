// Edit operations and the texts of documents (ADR-0049, #562): a `FileSet` never holds a Markdown file, so
// what a plan does to one goes by the list of the workspace's texts, together with the drawings.
import { type AppliedOperations, applyOperations, plannedDeclarations } from "@c4visual/engine";
import { documentFileOf, type EditOperation, type InterviewOperation } from "@c4visual/model";
import { expect, test } from "vitest";
import { fileSet } from "./helpers";

const LAGER = "departments/lager/lager.c4v";
const DRAWING = "departments/lager/annehmen.bpmn";
const SCAN = "departments/lager/anleitungen/scan.md";
const BOTH = "departments/lager/anleitungen/beides.md";
const drawing = (...tasks: string[]) => `<bpmn:definitions
  xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="urn:test">
  <bpmn:process id="P">${tasks.map((id) => `<bpmn:task id="${id}" name="${id}" />`).join("")}</bpmn:process>
</bpmn:definitions>`;
const files = fileSet({
  "c4visual.json": '{ "dslVersion": "0" }',
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  [DRAWING]: drawing("scannen", "pruefen"),
  [LAGER]: `department lager "Lager" {
  process annehmen "Ware annehmen" {
    bpmn "annehmen.bpmn"
    step scannen "Scannen" { manual }
  }

  document scan "Scannen" {
    kind work_instruction
    file "anleitungen/scan.md"
    describes annehmen step "scannen"
  }

  document beides "Beides" {
    kind work_instruction
    file "anleitungen/beides.md"
    describes annehmen step "scannen"
    describes annehmen step "pruefen"
  }
}
`,
});
const documents = [documentFileOf(BOTH, "b\n"), documentFileOf(SCAN, "s\n")];
const removeStep = (step: string, more: object = {}): EditOperation => ({
  op: "removeStep",
  process: "process:annehmen",
  step,
  ...more,
});
const apply = async (
  operations: readonly InterviewOperation[],
  options: Parameters<typeof applyOperations>[2] = {},
): Promise<AppliedOperations> => {
  const result = await applyOperations(files, operations, { documents, ...options });
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result;
};
const found = (applied: AppliedOperations) =>
  applied.introduced.map(({ code }) => code).filter((code) => code.startsWith("C4V-DOC"));

test("a document goes with its text, and nothing is left to report", async () => {
  const applied = await apply([{ op: "removeDocument", document: "document:lager.scan" }]);
  expect(applied.deleted).toEqual([SCAN]);
  expect([...applied.files.keys()]).toEqual([LAGER]);
  expect(found(applied)).toEqual([]);
  // Without the list of texts nobody knows whether there is one to delete.
  const blind = await apply([{ op: "removeDocument", document: "document:lager.scan" }], {
    documents: undefined,
  });
  expect(blind.deleted).toEqual([]);
});

test("the plan of a deletion is another one once the text changed (ADR-0022: confirm again)", async () => {
  const remove = [{ op: "removeDocument", document: "document:lager.scan" }] as const;
  const { planHash } = await apply(remove);
  expect((await apply(remove)).planHash).toBe(planHash);
  const changed = [documentFileOf(BOTH, "b\n"), documentFileOf(SCAN, "changed\n")];
  expect((await apply(remove, { documents: changed })).planHash).not.toBe(planHash);
});

test("so is the plan that replaces a text, but not one whose other texts changed (#568)", async () => {
  const rename = [{ op: "renameDocument", document: "document:lager.scan", name: "Neu" }] as const;
  const extraChanges = { upsert: [{ path: SCAN, content: "mine\n" }], delete: [] };
  const { planHash } = await apply(rename, { extraChanges });
  const theirs = [documentFileOf(BOTH, "b\n"), documentFileOf(SCAN, "theirs\n")];
  expect((await apply(rename, { extraChanges, documents: theirs })).planHash).not.toBe(planHash);
  const other = [documentFileOf(BOTH, "other\n"), ...documents.filter(({ path }) => path === SCAN)];
  expect((await apply(rename, { extraChanges, documents: other })).planHash).toBe(planHash);
});

test("a later operation of the batch sees the text as gone", async () => {
  const applied = await apply([
    { op: "removeDocument", document: "document:lager.scan" },
    {
      op: "addDocument",
      department: "org:lager",
      id: "neu",
      name: "Neu",
      kind: "test_case",
      file: SCAN,
    },
    { op: "removeDocument", document: "document:lager.neu" },
  ]);
  expect(applied.deleted).toEqual([SCAN]);
  // The last one names the same text, which is no longer there to delete.
  expect(applied.edits.map(({ deletes }) => deletes)).toEqual([[SCAN], [], []]);
});

test("a new document and its text are one change", async () => {
  const file = "departments/lager/anleitungen/neu.md";
  const add: EditOperation = {
    op: "addDocument",
    department: "org:lager",
    name: "Neu",
    kind: "work_instruction",
    file,
    describes: [{ target: "process:annehmen", step: "pruefen" }],
  };
  const applied = await apply([add], {
    extraChanges: { upsert: [{ path: file, content: "# Neu\n" }], delete: [] },
  });
  expect([...applied.files.keys()]).toEqual([file, LAGER]);
  expect(found(applied)).toEqual([]);
  expect(found(await apply([add]))).toEqual(["C4V-DOC-001"]);
});

test("a drawn task is still a step: its document keeps the line", async () => {
  const applied = await apply([removeStep("scannen")]);
  expect(applied.files.get(LAGER)).not.toContain("step scannen");
  expect(applied.files.get(LAGER)?.match(/describes annehmen step "scannen"/g)).toHaveLength(2);
  expect(found(applied)).toEqual([]);
});

test("the drawing as it will be decides: a task that leaves it takes the line along", async () => {
  const extraChanges = { upsert: [{ path: DRAWING, content: drawing("pruefen") }], delete: [] };
  const refused = await applyOperations(files, [removeStep("scannen")], {
    documents,
    extraChanges,
  });
  expect(refused).toEqual({
    ok: false,
    index: 0,
    failure: { reason: "documents_unanswered", params: { documents: ["document:lager.scan"] } },
  });
  const applied = await apply(
    [removeStep("scannen", { removeDocuments: ["document:lager.scan"] })],
    { extraChanges },
  );
  expect(applied.deleted).toEqual([SCAN]);
  expect(applied.files.get(LAGER)).not.toContain('"scannen"');
  expect(found(applied)).toEqual([]);
});

test("an interview has nobody to ask: the document stays, and the operation says so", async () => {
  const interview = { department: "org:lager" } as const;
  const extraChanges = { upsert: [{ path: DRAWING, content: drawing("pruefen") }], delete: [] };
  const applied = await apply([removeStep("scannen")], { interview, extraChanges });
  const answered = removeStep("scannen", { keepDocuments: ["document:lager.scan"] });
  expect(applied.operations).toEqual([answered]);
  expect(applied.summaries[0]?.params.keepDocuments).toEqual(["document:lager.scan"]);
  expect(applied.files.get(LAGER)).toContain('document scan "Scannen"');
  expect(applied.deleted).toEqual([]);
  // The stored operation replays to the same plan, and without the interview too.
  expect((await apply(applied.operations, { extraChanges })).planHash).toBe(applied.planHash);
});

test("what an interview's operations declare is known without an answer as well", async () => {
  const without = new Map(files);
  without.set(DRAWING, drawing("pruefen"));
  const planned = await plannedDeclarations(without, [removeStep("scannen")], {
    interview: { department: "org:lager" },
  });
  expect(planned).toEqual({ ok: true, declared: [[]] });
});
