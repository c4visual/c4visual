import type * as Dsl from "@c4visual/dsl";
import { applyOperations } from "@c4visual/engine";
import type { EditOperation } from "@c4visual/model";
import { beforeAll, expect, test, vi } from "vitest";
import { exampleFile, fileSet, readExample } from "./helpers";

// The hints `applyOperations` passes to the planners: the BPMN step order of every process
// whose `.bpmn` file parses, read as the files will be (extra changes included), for each
// operation. `planOperation` is wrapped to record them; it still plans. The step order is computed
// when a planner reads it, while its workspace is current, so the wrapper records a plain
// copy read during the call; the same hints give the same copy.
//
// Less work per test: one batch on the example for the file, before the tests (its
// findings delta is not under test, so `base` skips the compile of the input); the extra changes
// run on a workspace of one process.

const hints = vi.hoisted(() => [] as Dsl.PlanHints[]);
const copies = vi.hoisted(() => new WeakMap<Dsl.PlanHints, Dsl.PlanHints>());
/** The linked workspace each operation is planned on. */
const workspaces = vi.hoisted(() => [] as Dsl.LinkedWorkspace[]);

vi.mock("@c4visual/dsl", async (importOriginal) => {
  const actual = await importOriginal<typeof Dsl>();
  return {
    ...actual,
    planOperation: (...args: Parameters<typeof actual.planOperation>) => {
      const given = args[2] ?? {};
      const copy = copies.get(given) ?? { ...given };
      copies.set(given, copy);
      hints.push(copy);
      workspaces.push(args[0] as Dsl.LinkedWorkspace);
      return actual.planOperation(...args);
    },
  };
});

const BPMN = "departments/vertrieb/processes/order-to-cash.bpmn";
const O2C_ORDER = [
  "StartEvent_Anfrage",
  "Task_Angebot",
  "Task_Auftrag",
  "Task_Auftragsbestaetigung",
  "Task_Kommissionieren",
  "Task_Versand",
  "Task_Rechnung",
  "EndEvent_Abgeschlossen",
];
/** Its tasks: what the drawing holds beside the events (ADR-0049 §2). */
const O2C_TASKS = O2C_ORDER.filter((id) => id.startsWith("Task_"));
/** The findings delta is not under test: an empty "before" spares the compile of the input. */
const NO_BASE = { base: { diagnostics: [] } };
const describe: EditOperation = {
  op: "setDescription",
  element: "process:o2c",
  description: "Neu",
};

/** The hints of two operations on the example. */
let exampleHints: Dsl.PlanHints[];
beforeAll(async () => {
  hints.length = 0;
  await applyOperations(readExample(), [describe, { ...describe, description: "Neuer" }], NO_BASE);
  exampleHints = [...hints];
});

test("each operation gets the BPMN step order of the example", () => {
  expect(exampleHints).toHaveLength(2);
  expect(exampleHints[0]).toEqual({
    drawnTasks: { "process:o2c": expect.arrayContaining(O2C_TASKS) },
    stepOrder: { "process:o2c": O2C_ORDER },
    workspacePaths: new Set(readExample().keys()),
  });
  expect(exampleHints[1]).toEqual(exampleHints[0]);
});

test("the step order reads the .bpmn files as the extra changes leave them", async () => {
  // The example's o2c process alone, without its .bpmn file: a generated draft brings it.
  const vertrieb = fileSet({
    "departments/vertrieb/vertrieb.c4v": [
      'department vertrieb "Vertrieb" {',
      '  process o2c "Order-to-Cash" {',
      '    bpmn "processes/order-to-cash.bpmn"',
      "  }",
      "}",
      "",
    ].join("\n"),
  });
  const upsert = (content: string) => ({
    ...NO_BASE,
    extraChanges: { upsert: [{ path: BPMN, content }], delete: [] },
  });

  hints.length = 0;
  await applyOperations(vertrieb, [describe], NO_BASE);
  expect(hints).toEqual([{ drawnTasks: {}, stepOrder: {}, workspacePaths: expect.any(Set) }]);

  hints.length = 0;
  await applyOperations(vertrieb, [describe], upsert(exampleFile(BPMN)));
  expect(hints).toEqual([
    {
      drawnTasks: { "process:o2c": expect.arrayContaining(O2C_TASKS) },
      stepOrder: { "process:o2c": O2C_ORDER },
      workspacePaths: expect.any(Set),
    },
  ]);

  // An extra change that breaks the file takes the order away.
  const withBpmn = new Map([...vertrieb, [BPMN, exampleFile(BPMN)]]);
  hints.length = 0;
  await applyOperations(withBpmn, [describe], upsert("<kein-bpmn/>"));
  expect(hints).toEqual([{ drawnTasks: {}, stepOrder: {}, workspacePaths: expect.any(Set) }]);
});

test("an operation that changes no .c4v file keeps the linked workspace and the hints", async () => {
  const vertrieb = fileSet({
    "departments/vertrieb/vertrieb.c4v": [
      'department vertrieb "Vertrieb" {',
      '  process o2c "Order-to-Cash" {',
      '    bpmn "processes/order-to-cash.bpmn"',
      "  }",
      "}",
      "",
    ].join("\n"),
    [BPMN]: exampleFile(BPMN),
  });
  hints.length = 0;
  workspaces.length = 0;
  // The second sets the description the first wrote: no change, so nothing is parsed before the third.
  const result = await applyOperations(vertrieb, [describe, describe, describe], NO_BASE);
  expect(result.ok).toBe(true);
  expect(workspaces).toHaveLength(3);
  // Compared without reading them: the files of a workspace that is over throw (`updateUnlinked`).
  expect(workspaces[1] === workspaces[0]).toBe(false);
  expect(workspaces[2] === workspaces[1]).toBe(true);
  expect(hints[2]).toBe(hints[1]);
  expect(hints[1]).toEqual({
    drawnTasks: { "process:o2c": expect.arrayContaining(O2C_TASKS) },
    stepOrder: { "process:o2c": O2C_ORDER },
    workspacePaths: new Set(vertrieb.keys()),
  });
});

test("a step calls a process an earlier operation of the batch adds; its delete breaks the call", async () => {
  const files = fileSet({
    "catalog/organization.c4v": 'company muster "Muster GmbH" {}\n',
    "departments/vertrieb/vertrieb.c4v":
      'department vertrieb "Vertrieb" {\n  process a "A" {\n    step s "S"\n  }\n}\n',
    "departments/logistik/logistik.c4v":
      'department logistik "Logistik" {\n  process l "L" {\n    step s "S"\n  }\n}\n',
  });
  const called = await applyOperations(
    files,
    [
      { op: "addProcess", department: "org:vertrieb", name: "Neu", id: "neu" },
      { op: "linkStep", process: "process:a", step: "s", calls: "process:neu" },
      { op: "linkStep", process: "process:l", step: "s", calls: "process:neu" },
    ],
    NO_BASE,
  );
  if (!called.ok) throw new Error(called.failure.reason);
  expect(called.files.get("departments/vertrieb/vertrieb.c4v")).toContain("      calls neu\n");
  expect(called.introduced.filter((finding) => finding.severity === "error")).toEqual([]);
  const removed = await applyOperations(
    new Map([...files, ...called.files]),
    [{ op: "removeProcess", process: "process:neu", removeReferences: true }],
    NO_BASE,
  );
  if (!removed.ok) throw new Error(removed.failure.reason);
  // The own department's `calls` goes along; Logistik's stays and is a new error.
  expect(removed.files.get("departments/vertrieb/vertrieb.c4v")).not.toContain("neu");
  expect(
    removed.introduced
      .filter((finding) => finding.severity === "error")
      .map((finding) => [finding.code, finding.source?.file]),
  ).toEqual([["C4V-REF-001", "departments/logistik/logistik.c4v"]]);
});

test("removeProcess deletes the process's .bpmn file, which the hints name", async () => {
  const vertrieb = fileSet({
    "departments/vertrieb/vertrieb.c4v": [
      'department vertrieb "Vertrieb" {',
      '  process o2c "Order-to-Cash" {',
      '    bpmn "processes/order-to-cash.bpmn"',
      "  }",
      "}",
      "",
    ].join("\n"),
    [BPMN]: exampleFile(BPMN),
  });
  const result = await applyOperations(
    vertrieb,
    [{ op: "removeProcess", process: "process:o2c" }],
    NO_BASE,
  );
  if (!result.ok) throw new Error(result.failure.reason);
  expect(result.deleted).toEqual([BPMN]);
  expect(result.files.get("departments/vertrieb/vertrieb.c4v")).toBe(
    'department vertrieb "Vertrieb" {\n}\n',
  );
  expect(result.summaries).toEqual([{ op: "removeProcess", params: { process: "process:o2c" } }]);
});
