// What the writing page sends (#568), pure: a new document's id and file, the operations of a changed one, and what is
// still missing.
import { type CompileResult, compile } from "@c4visual/engine";
import { documentFileOf, type ModelDocument } from "@c4visual/model";
import { beforeAll, expect, test } from "vitest";
import {
  addOperation,
  catalogTarget,
  changeOperations,
  type DocumentValue,
  lacksExpectedResults,
  missingIn,
  newDocumentPlace,
  newValue,
  sameValue,
  valueOfDocument,
  withPlace,
} from "../src/features/document-editor/document-change";
import { parseMarkdown } from "../src/features/documents/markdown-tree";

const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/systems.c4v", 'system erp "ERP" {\n  module mm "Einkauf"\n}\n'],
  [
    "departments/lager/lager.c4v",
    `department lager "Lager" {
  role lagerist "Lagerist/in"
  local system liste "Liste" { category spreadsheet }
  process annehmen "Ware annehmen" { 
    step scannen "Scannen" { role lagerist }
  }
  document scan "Ware scannen" {
    kind work_instruction
    file "Anleitungen/ware-scannen.md"
    describes annehmen step "scannen"
  }
}
`,
  ],
]);
const TEXT = "departments/lager/Anleitungen/ware-scannen.md";
let result: CompileResult;
beforeAll(async () => {
  result = await compile(FILES, [documentFileOf(TEXT, "x\n")]);
});
const scan = () => result.model.elements["document:lager.scan"] as ModelDocument;

test("starts with the place somebody came from, when they may write there", () => {
  const { model } = result;
  const places = ["org:lager", "catalog"] as const;
  expect(newValue(model, { process: "process:annehmen", step: "scannen" }, places)).toEqual({
    name: "",
    place: "org:lager",
    kind: "work_instruction",
    targets: [{ target: "process:annehmen", step: "scannen" }],
  });
  expect(newValue(model, { system: "element:erp" }, places).kind).toBe("system_guide");
  expect(newValue(model, {}, places).place).toBe("");
  expect(newValue(model, {}, ["org:lager"]).place).toBe("org:lager");
});

test("a guide is about the catalog's systems, never about a department's own tool", () => {
  expect(catalogTarget(result.model, "element:erp.mm")).toBe("element:erp.mm");
  expect(catalogTarget(result.model, "element:lager.liste")).toBeUndefined();
  expect(catalogTarget(result.model, "process:annehmen")).toBeUndefined();
});

test("a new document never takes the file of another text, also not in other letter case", () => {
  const value: DocumentValue = { ...valueOfDocument(scan()), name: "Ware scannen" };
  const paths = [...FILES.keys(), TEXT, "departments/lager/Anleitungen/lose.md"];
  const place = newDocumentPlace(value, result.model, paths, "de");
  expect(place).toEqual({
    id: "ware_scannen_2",
    key: "document:lager.ware_scannen_2",
    file: "departments/lager/Anleitungen/ware-scannen-2.md",
  });
  // A text that no document names is there all the same.
  expect(newDocumentPlace({ ...value, name: "Lose" }, result.model, paths, "de")?.id).toBe(
    "lose_2",
  );
  expect(addOperation(value, { id: "x", file: "departments/lager/x.md" })).toEqual({
    op: "addDocument",
    department: "org:lager",
    name: "Ware scannen",
    id: "x",
    kind: "work_instruction",
    file: "departments/lager/x.md",
    describes: [{ target: "process:annehmen", step: "scannen" }],
  });
});

test("only what somebody changed is sent", () => {
  const seed = valueOfDocument(scan());
  const operations = (value: DocumentValue) => changeOperations("document:lager.scan", seed, value);
  expect(
    operations({
      ...seed,
      name: " Ware scannen ",
      targets: [...seed.targets, { target: "", step: "" }],
    }),
  ).toEqual([]);
  expect(sameValue(seed, { ...seed, name: "Ware scannen " })).toBe(true);
  expect(
    operations({
      ...seed,
      name: "Neu",
      kind: "test_case",
      targets: [{ target: "process:annehmen", step: "" }],
    }),
  ).toEqual([
    { op: "renameDocument", document: "document:lager.scan", name: "Neu" },
    { op: "setDocumentField", document: "document:lager.scan", kind: "test_case" },
    {
      op: "setDocumentField",
      document: "document:lager.scan",
      describes: [{ target: "process:annehmen" }],
    },
  ]);
});

test("a place somebody else added meanwhile stays, one they took away stays away", () => {
  const seed = valueOfDocument(scan());
  const [scannen] = seed.targets;
  if (scannen === undefined) throw new Error("no target");
  const mine = { ...seed, targets: [...seed.targets, { ...scannen, step: "" }] };
  const theirs = { ...seed, targets: [{ ...scannen, step: "buchen" }] };
  expect(changeOperations("document:lager.scan", seed, mine, theirs)).toEqual([
    {
      op: "setDocumentField",
      document: "document:lager.scan",
      describes: [{ target: "process:annehmen" }, { target: "process:annehmen", step: "buchen" }],
    },
  ]);
});

test("another department has other processes, and the catalog another kind", () => {
  const moved = withPlace(valueOfDocument(scan()), "catalog");
  expect(moved).toMatchObject({ kind: "system_guide", targets: [{ target: "", step: "" }] });
});

test("says what is missing, one thing at a time", () => {
  const value = valueOfDocument(scan());
  expect(missingIn({ ...value, name: " " }, false)).toBe("name");
  expect(missingIn({ ...value, place: "" }, true)).toBe("place");
  expect(missingIn(value, false)).toBe("text");
  expect(missingIn({ ...value, url: "dms/7" }, false)).toBe("url");
  expect(missingIn({ ...value, url: "https://dms.example/7" }, false)).toBeUndefined();
});

test("a test case needs a table with expected results that somebody filled in", () => {
  const lacks = (text: string) => lacksExpectedResults(parseMarkdown(text));
  expect(lacks("## Testdaten\n\n| Feld | Wert |\n|---|---|\n| a | b |\n")).toBe(true);
  expect(lacks("| Schritt | Erwartetes Ergebnis |\n|---|---|\n|  |  |\n")).toBe(true);
  expect(lacks("| Schritt | Erwartetes Ergebnis |\n|---|---|\n| Sichern |  |\n")).toBe(false);
  expect(lacks("- x\n\n  | Step | Expected result |\n  |---|---|\n  | a | b |\n")).toBe(false);
});
