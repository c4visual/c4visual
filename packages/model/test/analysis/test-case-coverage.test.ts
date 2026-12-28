// Which steps no test case describes, and on which branch they stand (#578).
import { describe, expect, test } from "vitest";
import {
  type ModelElement,
  type ProcessBranches,
  type StepSequence,
  testCaseCoverage,
} from "../../src";
import * as b from "../builders";

const P2P = b.process("p2p", {
  department: "einkauf",
  bpmnFile: "departments/einkauf/p2p.bpmn",
  steps: [
    { id: "zahlen", name: "Zahlen" },
    { id: "bestellen", name: "Bestellen" },
    { id: "bemustern", name: "Bemustern" },
  ],
});
/** Drawn: bestellen, then "Neu?" with bemustern on „Ja“ and nothing on „Nein“, then ablegen (only drawn), zahlen. */
const SEQUENCE: StepSequence = {
  order: ["S", "bestellen", "G", "bemustern", "ablegen", "zahlen"],
  tasks: { ablegen: "Ablegen" },
};
const JA = { id: "ja", kind: "choice", at: { id: "G", name: "Neu?" }, name: "Ja" } as const;
const NEIN = { id: "nein", kind: "choice", at: { id: "G", name: "Neu?" }, name: "Nein" } as const;
const BRANCHES: ProcessBranches = { branches: [JA, NEIN], nodes: { bemustern: "ja" } };

const document = (
  id: string,
  steps: readonly (string | undefined)[],
  options: Partial<b.DocumentOptions> = {},
) =>
  b.document(`einkauf.${id}`, {
    kind: "test_case",
    file: `departments/einkauf/${id}.md`,
    describes: steps.map((step) => ({
      target: "process:p2p" as const,
      ...(step === undefined ? {} : { step }),
    })),
    ...options,
  });

const coverage = (
  documents: readonly ModelElement[],
  branches: ProcessBranches | undefined = BRANCHES,
) =>
  testCaseCoverage(b.model(b.department("einkauf"), P2P, ...documents), P2P, {
    sequence: SEQUENCE,
    ...(branches === undefined ? {} : { branches }),
  });
const untested = (...documents: readonly ModelElement[]) =>
  coverage(documents).untested.map(({ id }) => id);

describe("testCaseCoverage", () => {
  test("no test case: every step in the drawn order, with its branch; a branch without a step is not checked", () => {
    expect(coverage([])).toEqual({
      steps: 4,
      untested: [
        { id: "bestellen", name: "Bestellen" },
        { id: "bemustern", name: "Bemustern", branch: "ja" },
        { id: "ablegen", name: "Ablegen" },
        { id: "zahlen", name: "Zahlen" },
      ],
      wholeProcess: [],
      branches: [JA, NEIN],
      uncheckedBranches: ["nein"],
      branchesKnown: true,
    });
  });

  test.each([
    ["one step", [document("a", ["bestellen"])], ["bemustern", "ablegen", "zahlen"]],
    [
      "several steps of one text",
      [document("a", ["bestellen", "zahlen"])],
      ["bemustern", "ablegen"],
    ],
    [
      "a step that is only drawn",
      [document("a", ["ablegen"])],
      ["bestellen", "bemustern", "zahlen"],
    ],
    [
      "a test case kept elsewhere counts",
      [document("a", ["bestellen"], { file: undefined, url: "https://dms.example/1" })],
      ["bemustern", "ablegen", "zahlen"],
    ],
    [
      "a work instruction does not",
      [document("a", ["bestellen"], { kind: "work_instruction" })],
      ["bestellen", "bemustern", "ablegen", "zahlen"],
    ],
    [
      "a step that is gone does not",
      [document("a", ["alt"])],
      ["bestellen", "bemustern", "ablegen", "zahlen"],
    ],
  ] as const)("%s", (_, documents, expected) => {
    expect(untested(...documents)).toEqual(expected);
  });

  test("a test case for the whole process is named and counts for no step", () => {
    const found = coverage([
      document("ganz", [undefined]),
      document("beides", [undefined, "zahlen"]),
    ]);
    expect(found.wholeProcess).toEqual(["document:einkauf.beides", "document:einkauf.ganz"]);
    expect(found.untested.map(({ id }) => id)).toEqual(["bestellen", "bemustern", "ablegen"]);
  });

  test("a branch whose only steps stand on a branch inside it has steps", () => {
    const inner = { id: "innen", kind: "choice", within: "ja" } as const;
    const found = coverage([], { branches: [JA, inner, NEIN], nodes: { bemustern: "innen" } });
    expect(found.uncheckedBranches).toEqual(["nein"]);
  });

  test("a drawing that could not be read: no branch is known, and it says so", () => {
    const model = b.model(b.department("einkauf"), P2P);
    expect(testCaseCoverage(model, P2P)).toMatchObject({
      untested: [{ id: "zahlen" }, { id: "bestellen" }, { id: "bemustern" }],
      branches: [],
      uncheckedBranches: [],
      branchesKnown: false,
    });
    const written = b.process("p2p", { department: "einkauf", steps: [{ id: "a", name: "A" }] });
    expect(testCaseCoverage(b.model(written), written)).toMatchObject({ branchesKnown: true });
  });
});
