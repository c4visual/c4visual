import {
  type CompanyModel,
  describedTarget,
  diff,
  documentFolder,
  documentsByElement,
  elementReferences,
  type ModelDocument,
  withDocumentContents,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { department, document, iface, model, module, process, system } from "../builders";

// Documents (spec 1.6, ADR-0049): which element a `describes` line relates, the documents of an
// element (spec §14 step 11), the content id of a text and what a comparison shows of it.

const ELEMENTS = [
  department("einkauf"),
  department("logistik"),
  system("erp"),
  module("erp.mm"),
  system("wms"),
  system("einkauf.liste", { local: true }),
  iface("erp_wms", "erp", "wms"),
  process("p2p", { department: "einkauf", steps: [] }),
  process("versand", { department: "logistik", steps: [] }),
] as const;

describe("which targets relate a document (spec §16)", () => {
  const company = model(...ELEMENTS);
  const own = document("einkauf.d");
  const guide = document("d");

  test("a department's: its own processes and their steps only", () => {
    expect(describedTarget(company, own, { target: "process:p2p" })?.key).toBe("process:p2p");
    expect(describedTarget(company, own, { target: "process:p2p", step: "x" })?.key).toBe(
      "process:p2p",
    );
    for (const target of [
      "process:versand",
      "process:fehlt",
      "process:toString",
      "element:erp",
      "interface:erp_wms",
    ] as const) {
      expect(describedTarget(company, own, { target }), target).toBeUndefined();
    }
  });

  test("the catalog's: its systems, modules and interfaces, never local, never with a step", () => {
    for (const target of ["element:erp", "element:erp.mm", "interface:erp_wms"] as const) {
      expect(describedTarget(company, guide, { target })?.key, target).toBe(target);
      expect(describedTarget(company, guide, { target, step: "x" }), target).toBeUndefined();
    }
    for (const target of ["element:einkauf.liste", "process:p2p"] as const) {
      expect(describedTarget(company, guide, { target }), target).toBeUndefined();
    }
  });
});

test("the documents of each element: by key, the whole process before its steps", () => {
  const company = model(
    ...ELEMENTS,
    document("einkauf.b", {
      describes: [
        { target: "process:p2p", step: "zahlen" },
        { target: "process:p2p", step: "bestellen" },
        { target: "process:p2p" },
        { target: "process:versand" },
      ],
    }),
    document("einkauf.a", { describes: [{ target: "process:p2p" }] }),
    document("einkauf.ohne"),
    document("hilfe", { describes: [{ target: "interface:erp_wms" }, { target: "element:erp" }] }),
  );
  expect(documentsByElement(company)).toEqual({
    "element:erp": [{ document: "document:hilfe" }],
    "interface:erp_wms": [{ document: "document:hilfe" }],
    "process:p2p": [
      { document: "document:einkauf.a" },
      { document: "document:einkauf.b" },
      { document: "document:einkauf.b", step: "bestellen" },
      { document: "document:einkauf.b", step: "zahlen" },
    ],
  });
  expect(Object.keys(documentsByElement(company))).toEqual([
    "element:erp",
    "interface:erp_wms",
    "process:p2p",
  ]);
});

describe("the content id of a text", () => {
  const files = [
    { path: "catalog/erp.md", id: "a1" },
    { path: "departments/einkauf/a.md", id: "b2" },
    { path: "departments/einkauf/latin1.md", id: null, unreadable: "encoding" },
    { path: "departments/logistik/a.md", id: "c3" },
  ] as const;

  test("only of a readable file below the document's own folder", () => {
    expect(documentFolder({ department: "org:einkauf" })).toBe("departments/einkauf/");
    expect(documentFolder({})).toBe("catalog/");
    const before = model(
      document("einkauf.eigen", { file: "departments/einkauf/a.md" }),
      document("einkauf.fremd", { file: "departments/logistik/a.md" }),
      document("einkauf.katalog", { file: "catalog/erp.md" }),
      document("einkauf.kaputt", { file: "departments/einkauf/latin1.md" }),
      document("einkauf.fehlt", { file: "departments/einkauf/weg.md" }),
      document("einkauf.ohne"),
      document("hilfe", { file: "catalog/erp.md" }),
      document("hilfe_fremd", { file: "departments/einkauf/a.md" }),
    );
    const after = withDocumentContents(before, files);
    const contents = Object.values(after.elements).flatMap((element) =>
      element.kind === "document" && element.content !== undefined
        ? [[element.key, element.content]]
        : [],
    );
    expect(contents).toEqual([
      ["document:einkauf.eigen", "b2"],
      ["document:hilfe", "a1"],
    ]);
    expect(Object.keys(after.elements)).toEqual(Object.keys(before.elements));
  });

  test("the same model when no document has one", () => {
    const company = model(system("erp"));
    expect(withDocumentContents(company, files)).toBe(company);
  });
});

describe("what a comparison shows (spec §14 step 11)", () => {
  const of = (...documents: readonly ModelDocument[]): CompanyModel =>
    model(...ELEMENTS, ...documents);
  const DESCRIBES = [{ target: "process:p2p", step: "bestellen" }] as const;

  test("a changed text is a changed document", () => {
    const result = diff(
      of(document("einkauf.d", { content: "a1", describes: DESCRIBES })),
      of(document("einkauf.d", { content: "b2", describes: DESCRIBES })),
    );
    expect(result).toEqual({
      added: [],
      removed: [],
      changed: [
        {
          key: "document:einkauf.d",
          kind: "document",
          department: "org:einkauf",
          fields: [{ type: "value", path: ["content"], before: "a1", after: "b2" }],
        },
      ],
    });
  });

  test("another step is one item more and one less; another order is no change", () => {
    const lines = [{ target: "process:p2p", step: "a" }, { target: "process:p2p" }] as const;
    const before = of(document("einkauf.d", { describes: lines }));
    const reversed = of(document("einkauf.d", { describes: [...lines].reverse() }));
    expect(diff(before, reversed).changed).toEqual([]);
    const other = of(document("einkauf.d", { describes: [{ target: "process:p2p", step: "b" }] }));
    expect(diff(before, other).changed[0]?.fields).toEqual([
      {
        type: "items",
        path: ["describes"],
        added: [{ target: "process:p2p", step: "b" }],
        removed: [{ target: "process:p2p", step: "a" }, { target: "process:p2p" }],
      },
    ]);
  });

  test("a renamed process changes no document that names it", () => {
    const renamed = model(
      department("einkauf"),
      process("beschaffen", { department: "einkauf", steps: [] }),
      document("einkauf.d", { describes: [{ target: "process:beschaffen", step: "bestellen" }] }),
    );
    const before = model(
      department("einkauf"),
      process("p2p", { department: "einkauf", steps: [] }),
      document("einkauf.d", { describes: DESCRIBES }),
    );
    const options = { renamedKeys: { "process:p2p": "process:beschaffen" } } as const;
    expect(diff(before, renamed, options).changed.map((entry) => entry.key)).toEqual([
      "process:beschaffen",
    ]);
  });

  test("its references are its department and its targets, never a step id", () => {
    expect(elementReferences(document("einkauf.d", { describes: DESCRIBES }))).toEqual([
      { path: ["department"], key: "org:einkauf" },
      { path: ["describes"], key: "process:p2p" },
    ]);
  });
});
