// The table of a Word import (#564), pure: names, what goes together, several rows at once, documents that are there
// already, and the request a row becomes.
import type { WordImportFileText } from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import { beforeAll, describe, expect, test } from "vitest";
import { readProblem, saveProblem } from "../src/features/word-import/errors";
import {
  bulkValue,
  changedValue,
  departmentChoices,
  documentName,
  type ImportRow,
  isIncomplete,
  newRow,
  openProposalsOf,
  type RowValue,
  replacements,
  savedRow,
  shownNames,
  systemChoices,
} from "../src/features/word-import/rows";
import { ApiRequestError } from "../src/lib/api";

let result: CompileResult;
beforeAll(async () => {
  result = await compile(
    new Map([
      ["c4visual.json", '{ "dslVersion": "0" }\n'],
      [
        "catalog/systems.c4v",
        'system erp "ERP" {\n  module lager "Lager"\n}\ndocument neustart "Neustart" {\n  kind system_guide\n  url "https://a.example"\n}\n',
      ],
      [
        "departments/lager/lager.c4v",
        `department lager "Lager" {
  process packen "Packen" {}
  process annehmen "Annehmen" {}
  process alt "Alt" { properties { lifecycle "end_of_life" } }
  local system liste "Liste" { category spreadsheet }
  document scan "Ware scannen" {
    kind work_instruction
    url "https://a.example/1"
    describes annehmen
  }
  document hof "Hofordnung" {
    kind work_instruction
    url "https://a.example/2"
  }
}
`,
      ],
      ["departments/buero/buero.c4v", 'department buero "Büro" {\n}\n'],
    ]),
  );
});

const FILE: WordImportFileText = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "a.docx",
  bytes: 1,
  pictures: [],
  lost: [],
  markdown: "x\n",
};
const row = (key: string, value: Partial<RowValue>, more: Partial<ImportRow> = {}): ImportRow => {
  const base = newRow(key, `${key}.docx`, "org:lager");
  return { ...base, state: "ready", file: FILE, ...more, value: { ...base.value, ...value } };
};

describe("what a row holds", () => {
  test("the file's name becomes the document's", () => {
    expect(documentName("Ware_scannen  neu.DOCX")).toBe("Ware scannen neu");
    expect(documentName(".docx")).toBe(".docx");
    // From a Mac: „ü“ as two characters.
    expect(documentName("Gera\u0308t_pru\u0308fen.docx")).toBe("Gerät prüfen");
    expect(documentName(`${"x".repeat(250)}.docx`)).toHaveLength(200);
    // A name takes no control character and no half of a pair, which a cut would leave.
    expect(documentName("Ware\u0007annehmen.docx")).toBe("Ware annehmen");
    expect(documentName(`${"x".repeat(199)}😀.docx`)).toBe("x".repeat(199));
  });

  test("a process goes with its department, a step with its process, a system with a guide", () => {
    const value = row("a", { process: "process:annehmen", step: "s" }).value;
    expect(changedValue(value, { name: "Neu" })).toMatchObject({ step: "s" });
    expect(changedValue(value, { name: "Ware\tneu " }).name).toBe("Ware neu ");
    expect(changedValue(value, { process: "process:packen" })).toMatchObject({ step: "" });
    expect(changedValue(value, { department: "org:buero" })).toMatchObject({
      process: "",
      step: "",
    });
    const guide = changedValue(value, { kind: "system_guide" });
    expect(guide).toMatchObject({ department: "", process: "", step: "" });
    const about = changedValue(guide, { system: "element:erp" });
    expect(about.system).toBe("element:erp");
    expect(changedValue(about, { kind: "test_case" }).system).toBe("");
  });

  test("several rows at once: what is not chosen stays", () => {
    const { value } = row("a", { name: "A", kind: "test_case" });
    const place = { department: "org:lager", process: "process:packen" } as const;
    expect(bulkValue(value, { place })).toMatchObject({ kind: "test_case", name: "A", ...place });
    const guide = bulkValue(value, { system: "element:erp" });
    expect(guide).toMatchObject({ kind: "system_guide", system: "element:erp", department: "" });
    expect(bulkValue(guide, { place })).toMatchObject({ kind: "work_instruction", ...place });
    expect(bulkValue(guide, { kind: "test_case" })).toMatchObject({ department: "", system: "" });
  });

  test("files of the same name are told apart", () => {
    const rows = ["A.docx", "B.docx", "A.docx"].map((name, index) => newRow(`${index}`, name, ""));
    expect([...shownNames(rows).values()]).toEqual(["A.docx (1)", "B.docx", "A.docx (2)"]);
  });

  test("a name and a department are needed; a guide has none", () => {
    expect(isIncomplete(row("a", {}))).toBe(false);
    expect(isIncomplete(row("a", { name: " " }))).toBe(true);
    expect(isIncomplete(row("a", { department: "" }))).toBe(true);
    expect(isIncomplete(row("a", { department: "", kind: "system_guide" }))).toBe(false);
  });
});

test("the choices: every department one may write for, no archived process, no local system", () => {
  expect(departmentChoices(result.model, () => true, "de")).toEqual([
    { key: "org:buero", name: "Büro", processes: [] },
    {
      key: "org:lager",
      name: "Lager",
      processes: [
        { key: "process:annehmen", name: "Annehmen" },
        { key: "process:packen", name: "Packen" },
      ],
    },
  ]);
  expect(departmentChoices(result.model, (key) => key === "org:buero", "de")).toHaveLength(1);
  expect(systemChoices(result.model, "de").map(({ name }) => name)).toEqual(["ERP", "ERP · Lager"]);
});

describe("a document of the same name", () => {
  const found = (...rows: ImportRow[]) =>
    [...replacements(result.model, rows)].map(([key, { document, replace }]) => [
      key,
      document.key,
      replace,
    ]);

  test("is replaced unless the row is about another process; the person's answer counts", () => {
    const name = "ware  SCANNEN";
    expect(found(row("a", { name }))).toEqual([["a", "document:lager.scan", true]]);
    expect(found(row("a", { name, process: "process:annehmen" }))).toEqual([
      ["a", "document:lager.scan", true],
    ]);
    expect(found(row("a", { name, process: "process:packen" }))).toEqual([
      ["a", "document:lager.scan", false],
    ]);
    const answer = (replace: boolean) =>
      ({ answer: { document: "document:lager.scan", replace } }) as const;
    expect(found(row("a", { name, process: "process:packen" }, answer(true)))).toEqual([
      ["a", "document:lager.scan", true],
    ]);
    expect(found(row("a", { name }, answer(false)))).toEqual([["a", "document:lager.scan", false]]);
    // An answer about one document says nothing about another.
    expect(found(row("a", { name: "Hofordnung" }, answer(false)))).toEqual([
      ["a", "document:lager.hof", true],
    ]);
    expect(found(row("a", { name, department: "org:buero" }))).toEqual([]);
    expect(found(row("a", { name: "Neustart", kind: "system_guide", department: "" }))).toEqual([
      ["a", "document:neustart", true],
    ]);
  });

  test("is replaced by one file only", () => {
    expect(found(row("a", { name: "Hofordnung" }), row("b", { name: "Hofordnung" }))).toEqual([
      ["a", "document:lager.hof", true],
    ]);
  });

  test("the request of a row, new or in the place of a document", () => {
    const plain = row("a", { name: " Neu ", process: "process:packen", step: "s1" });
    expect(savedRow(plain, undefined)).toEqual({
      file: FILE.id,
      name: "Neu",
      kind: "work_instruction",
      department: "org:lager",
      process: "process:packen",
      step: "s1",
    });
    const again = row("b", { name: "Hofordnung" });
    expect(savedRow(again, replacements(result.model, [again]).get("b"))).toEqual({
      file: FILE.id,
      replace: "document:lager.hof",
    });
    expect(savedRow(row("c", { name: "" }), undefined)).toBeUndefined();
  });

  test("the open proposals that hold it: by name in the same place, or the one it replaces", () => {
    const proposed = [
      { proposal: 4, document: "document:lager.neu", name: "Neu" },
      { proposal: 5, document: "document:buero.neu", name: "Neu" },
      { proposal: 6, document: "document:neu", name: "Neu" },
      { proposal: 7, document: "document:lager.hof" },
    ] as const;
    expect(openProposalsOf(row("a", { name: "neu" }), undefined, proposed)).toEqual([4]);
    const guide = row("a", { name: "Neu", kind: "system_guide", department: "" });
    expect(openProposalsOf(guide, undefined, proposed)).toEqual([6]);
    const again = row("b", { name: "Hofordnung" });
    const replacement = replacements(result.model, [again]).get("b");
    expect(openProposalsOf(again, replacement, proposed)).toEqual([7]);
  });
});

test("every refusal has a text of its own kind", () => {
  const error = (code: ConstructorParameters<typeof ApiRequestError>[0], details?: unknown) =>
    new ApiRequestError(code, 400, "x", details);
  expect(readProblem(error("invalid_word_file", { reason: "macros" }))).toEqual({
    key: "wordImport.errors.macros",
  });
  expect(readProblem(error("word_import_full", { limit: "bytes", max: 524_288_000 }))).toEqual({
    key: "wordImport.errors.full_bytes",
    max: 500,
  });
  expect(readProblem(error("word_import_full", { limit: "person", max: 1_048_576_000 }))).toEqual({
    key: "wordImport.errors.full_person",
    max: 1000,
  });
  expect(readProblem(new Error("x"))).toEqual({ key: "wordImport.save.failed" });
  for (const [code, key] of [
    ["forbidden", "forbidden"],
    ["invalid_edit", "gone"],
    ["compile_errors", "errors"],
    ["payload_too_large", "tooLarge"],
    ["picture_store_full", "picturesFull"],
    ["network_error", "network"],
    ["internal_error", "failed"],
  ] as const)
    expect(saveProblem(error(code)).key, code).toBe(`wordImport.save.${key}`);
  for (const code of ["merge_conflict", "compile_errors"] as const)
    expect(saveProblem(error(code, { conflicts: [], proposal: 12 }))).toEqual({
      key: "wordImport.save.proposalBehind",
      number: 12,
    });
  expect(saveProblem(error("invalid_word_file", { reason: "empty" }))).toEqual({
    key: "wordImport.errors.empty",
  });
});
