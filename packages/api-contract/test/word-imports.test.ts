import { describe, expect, test } from "vitest";
import {
  MergeImportProposalsRequest,
  ProposalsQuery,
  SaveWordImportRequest,
  WORD_IMPORT_LIMITS,
  WordImportRow,
} from "../src/index";

// What an import's save and the joint merge of its proposals accept (#564).

const id = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const COMMIT = "a".repeat(40);
const row = (index: number, more: object = {}) => ({
  file: id(index),
  name: "Ware annehmen",
  kind: "work_instruction",
  department: "org:lager",
  ...more,
});
const save = (files: object[]) =>
  SaveWordImportRequest.safeParse({ target: "main", base: COMMIT, locale: "de", files }).success;

describe("what a file becomes", () => {
  test("a department's document, a guide of the catalog, or the text of a document", () => {
    for (const value of [
      row(1),
      row(1, { process: "process:p2p", step: "Task_1" }),
      row(1, { kind: "system_guide", department: undefined }),
      row(1, { kind: "system_guide", department: undefined, system: "element:erp.lager" }),
      { file: id(1), replace: "document:lager.scan" },
    ])
      expect(WordImportRow.safeParse(value).success, JSON.stringify(value)).toBe(true);
  });

  test("not a process without its department, a step without its process, or a mix", () => {
    for (const value of [
      row(1, { department: undefined, process: "process:p2p" }),
      row(1, { step: "Task_1" }),
      row(1, { system: "element:erp" }),
      row(1, { name: " " }),
      row(1, { name: "a\nb" }),
      row(1, { replace: "document:lager.scan" }),
      row(1, { kind: "manual" }),
      row(1, { file: "1" }),
    ])
      expect(WordImportRow.safeParse(value).success, JSON.stringify(value)).toBe(false);
  });
});

test("each file and each replaced document once, into a version that can be written", () => {
  const replaced = (index: number) => ({ file: id(index), replace: "document:lager.scan" });
  expect(save([row(1), row(2), replaced(3)])).toBe(true);
  expect(save([row(1), row(1)])).toBe(false);
  expect(save([replaced(1), replaced(2)])).toBe(false);
  expect(save([])).toBe(false);
  const many = Array.from({ length: WORD_IMPORT_LIMITS.files + 1 }, (_, index) => row(index));
  expect(save(many.slice(1))).toBe(true);
  expect(save(many)).toBe(false);
  const request = { base: COMMIT, locale: "de", files: [row(1)] };
  for (const target of ["proposal/1", "snapshot/q4", COMMIT])
    expect(SaveWordImportRequest.safeParse({ ...request, target }).success, target).toBe(false);
});

test("the joint merge names each proposal once, with the head that was seen", () => {
  const merge = (numbers: number[], more: object = {}) =>
    MergeImportProposalsRequest.safeParse({
      import: id(1),
      proposals: numbers.map((number) => ({ number, expectedHead: COMMIT, ...more })),
    }).success;
  expect(merge([1, 2])).toBe(true);
  expect(merge([1, 1])).toBe(false);
  expect(merge([])).toBe(false);
  expect(merge([1], { expectedHead: "main" })).toBe(false);
});

test("the list's filter is the id of an import", () => {
  expect(ProposalsQuery.parse({ import: id(1) })).toEqual({ import: id(1) });
  expect(ProposalsQuery.safeParse({ import: "x" }).success).toBe(false);
});
