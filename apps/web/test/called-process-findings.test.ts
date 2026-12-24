// The findings about a step's called process (C4V-PR-010, C4V-PR-011: at the process, without a
// step): which of them a step has a part in, and which go when the save removes a step.
import { type CompileResult, compile } from "@c4visual/engine";
import type { ProcessKey } from "@c4visual/model";
import { beforeAll, expect, test } from "vitest";
import {
  calledProcessFindings,
  findingsOfRemovedCalls,
} from "../src/features/process-journey/called-process-findings";

let result: CompileResult;

beforeAll(async () => {
  const process = (id: string, calls: readonly string[], archived = false) =>
    [
      `  process ${id} "${id}" {`,
      ...(archived ? ['    properties { lifecycle "end_of_life" }'] : []),
      ...calls.map((called, i) => `    step s${i + 1} "S" { calls ${called} }`),
      "  }",
    ].join("\n");
  result = await compile(
    new Map([
      ["c4visual.json", '{ "dslVersion": "0" }\n'],
      [
        "departments/d/d.c4v",
        [
          'department d "D" {',
          // a → b → a and a → c → a; s3 only leads into the loop d ↔ e; old is archived.
          process("a", ["b", "c", "d", "old", "old"]),
          process("b", ["a"]),
          process("c", ["a"]),
          process("d", ["e"]),
          process("e", ["d"]),
          process("self", ["self", "old"]),
          process("old", ["a"], true),
          "}",
          "",
        ].join("\n"),
      ],
    ]),
  );
});

const found = (process: ProcessKey, calls: ProcessKey | undefined) =>
  calledProcessFindings(result.model, result.diagnostics, process, calls).map(({ code }) => code);

test("a step has a part in the loop its process leads back on, and in its archived process", () => {
  expect(found("process:a", "process:b")).toEqual(["C4V-PR-010"]);
  // The finding shows one loop; the other step closes one of its own.
  expect(found("process:a", "process:c")).toEqual(["C4V-PR-010"]);
  expect(found("process:a", "process:d")).toEqual([]);
  // An archived process's own calls count for nothing.
  expect(found("process:a", "process:old")).toEqual(["C4V-PR-011"]);
  expect(found("process:self", "process:self")).toEqual(["C4V-PR-010"]);
  expect(found("process:a", undefined)).toEqual([]);
});

const removed = (process: ProcessKey, steps: readonly string[]) =>
  findingsOfRemovedCalls(result.model, result.diagnostics, process, steps)
    .map(({ code, target }) => `${code} ${target}`)
    .sort();

test("removed steps take along only what no other call causes", () => {
  // a → c → a stays: only b is on no loop any more.
  expect(removed("process:a", ["s1"])).toEqual(["C4V-PR-010 process:b"]);
  expect(removed("process:a", ["s1", "s2"])).toEqual([
    "C4V-PR-010 process:a",
    "C4V-PR-010 process:b",
    "C4V-PR-010 process:c",
  ]);
  // Two steps name the archived process.
  expect(removed("process:a", ["s4"])).toEqual([]);
  expect(removed("process:a", ["s4", "s5"])).toEqual(["C4V-PR-011 process:a"]);
  expect(removed("process:self", ["s1"])).toEqual(["C4V-PR-010 process:self"]);
  expect(removed("process:a", [])).toEqual([]);
});
