// What the process editor does with a save's answer that comes after its dialog was closed,
// without the page: `saveAnswer` decides, `savedBatches` picks the link changes
// that apply again on the page's own commit.
import type { EditOperation, ProcessKey } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { savedBatches } from "../src/features/process-edit/link-working-copy";
import { type SaveSnapshot, saveAnswer } from "../src/features/process-edit/save";

const PROCESS = "process:o2c" as ProcessKey;
const COMMIT = "4f2c9a1".padEnd(40, "0");
const NEXT = "9b31e07".padEnd(40, "0");

function link(step: string): EditOperation {
  return { op: "linkStep", process: PROCESS, step, reads: [] };
}

const FIRST = link("Task_Angebot");
const SECOND = link("Task_Auftrag");
const OPERATIONS: readonly EditOperation[] = [FIRST];
const SNAPSHOT: SaveSnapshot = {
  ref: "main",
  commit: COMMIT,
  operations: OPERATIONS,
  drawing: undefined,
};

describe("saveAnswer", () => {
  test("nothing changed since the submit: done, the page opens the journey", () => {
    expect(saveAnswer(SNAPSHOT, { ...SNAPSHOT, applying: false })).toBe("done");
  });

  test("a drawing change, a link change or one still applying: the work is kept", () => {
    const now = { ...SNAPSHOT, applying: false };
    expect(saveAnswer(SNAPSHOT, { ...now, drawing: "<definitions/>" })).toBe("kept");
    expect(saveAnswer(SNAPSHOT, { ...now, operations: [FIRST, SECOND] })).toBe("kept");
    expect(saveAnswer(SNAPSHOT, { ...now, applying: true })).toBe("kept");
    // "Verwerfen" after the submit is a change as well: the page stays where the user is.
    expect(saveAnswer(SNAPSHOT, { ...now, operations: [] })).toBe("kept");
    const drawn = { ...SNAPSHOT, drawing: "<definitions/>" };
    expect(saveAnswer(drawn, { ...drawn, applying: false })).toBe("done");
    expect(saveAnswer(drawn, { ...drawn, drawing: "<definitions id='x'/>", applying: false })).toBe(
      "kept",
    );
  });

  test("another ref, or a commit the page has rebased off since: ignored", () => {
    const now = { ...SNAPSHOT, applying: false };
    expect(saveAnswer(SNAPSHOT, { ...now, ref: "scenario/ziel" })).toBe("ignore");
    expect(saveAnswer(SNAPSHOT, { ...now, commit: NEXT, drawing: "<definitions/>" })).toBe(
      "ignore",
    );
  });
});

describe("savedBatches", () => {
  const tool: EditOperation = {
    op: "addLocalSystem",
    department: "org:vertrieb",
    id: "excel",
    name: "Excel",
  } as unknown as EditOperation;
  const batches = [
    { operations: [FIRST] },
    { operations: [tool, SECOND] },
    { operations: [link("x")] },
  ];

  test("the batches the save wrote already: those whose operations start the saved ones", () => {
    expect(savedBatches(batches, [])).toBe(0);
    expect(savedBatches(batches, [FIRST])).toBe(1);
    // A new tool and its link are one batch: neither applies again (the id would be taken).
    expect(savedBatches(batches, [FIRST, tool, SECOND])).toBe(2);
  });

  test("saved operations that are not where the batches start: every batch is newer work", () => {
    // "Verwerfen" after the submit: the working copy started over.
    expect(savedBatches([{ operations: [SECOND] }], [FIRST])).toBe(0);
    // Equal, but not the same operations (another apply).
    expect(savedBatches(batches, [link("Task_Angebot")])).toBe(0);
    // Half a batch is no batch.
    expect(savedBatches(batches, [FIRST, tool])).toBe(0);
    expect(savedBatches([], [FIRST])).toBe(0);
  });
});
