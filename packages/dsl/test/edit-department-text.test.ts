import { expect, test } from "vitest";
import { isEditFailure, planOperation } from "../src/index.js";
import { roundTrip } from "./edit-helpers.js";
import { link } from "./link-helpers.js";

const PATH = "departments/d/d.c4v";
const TEXT = 'department d { role helper "Helper" }';
const hints = {
  interview: {
    department: "org:d" as const,
    basePaths: new Set([PATH]),
    createdPaths: new Set<string>(),
  },
};
test.each([
  '// Ä author 🌍\r\ndepartment d "Abteilung Ω" {} // ✨',
  '// own comment\ndepartment d "D" {}\n',
  '// own comment\r\ndepartment d "D" {} // keep',
  'department d "D" {}\r',
])("append preserves outside bytes and round trips: %j", async (before) => {
  const result = await roundTrip(
    { [PATH]: before },
    (linked) => {
      const plan = planOperation(
        linked,
        { op: "writeDepartmentText", path: PATH, mode: "append", text: TEXT },
        hints,
      );
      if (isEditFailure(plan)) throw Error(JSON.stringify(plan));
      return plan;
    },
    { idempotent: false },
  );
  expect(result.files[PATH]?.startsWith(before)).toBe(true);
  expect(result.edit.files[0]?.edits).toHaveLength(1);
});
test("create round trips without changing any original file", async () => {
  const target = "departments/d/notes.c4v";
  const before = 'department d "D" {}';
  const result = await roundTrip(
    { [PATH]: before },
    (linked) => {
      const plan = planOperation(
        linked,
        { op: "writeDepartmentText", path: target, mode: "create", text: TEXT },
        hints,
      );
      if (isEditFailure(plan)) throw Error(JSON.stringify(plan));
      return plan;
    },
    { idempotent: false },
  );
  expect(result.files[PATH]).toBe(before);
  expect(result.files[target]).toBe(TEXT);
});
test("text with an umlaut in an id is refused with the transliterated id (C4V-SYN-003)", async () => {
  const linked = await link({ [PATH]: 'department d "D" {}' });
  const text = 'department d { role prüfer "Prüfer" }';
  expect(
    planOperation(linked, { op: "writeDepartmentText", path: PATH, mode: "append", text }, hints),
  ).toEqual({
    reason: "invalid_text",
    params: { file: PATH, expected: "DSL", line: 2, character: 23, suggestion: "pruefer" },
  });
});
test("text with a keyword as an id is refused: an ID is expected there (C4V-SYN-004)", async () => {
  const linked = await link({ [PATH]: 'department d "D" {}' });
  const text = 'department d { role role "R" }';
  expect(
    planOperation(linked, { op: "writeDepartmentText", path: PATH, mode: "append", text }, hints),
  ).toEqual({
    reason: "invalid_text",
    params: { file: PATH, expected: "ID", line: 2, character: 21 },
  });
});
