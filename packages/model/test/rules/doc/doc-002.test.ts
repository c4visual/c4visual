import { expect, test } from "vitest";
import type { DocumentKey } from "../../../src";
import { doc002 } from "../../../src/rules/doc/doc-002";
import { document, model } from "../../builders";

test("C4V-DOC-002: a readable Markdown file no document names, at the start of the file", () => {
  const company = model(
    document("edi", { file: "catalog/edi.md" }),
    document("einkauf.extern", { url: "https://dms.example/a/1" }),
  );
  const documents = [
    { path: "catalog/edi.md", id: "1" },
    { path: "catalog/kaputt.md", id: null, unreadable: "size" as const },
    { path: "departments/einkauf/README.md", id: "2" },
  ];
  const start = { line: 0, character: 0 };
  expect(doc002.check(company, { documents })).toEqual([
    {
      code: "C4V-DOC-002",
      severity: "info",
      params: { file: "departments/einkauf/README.md" },
      source: { file: "departments/einkauf/README.md", range: { start, end: start } },
    },
  ]);
  expect(doc002.check(company)).toEqual([]);
});

test("a text C4V-DOC-001 suggests for a misspelled file is not called needless", () => {
  const company = model(document("edi", { file: "catalog/Edi.md" }));
  const file = (path: string) => ({ path, id: "1" });
  expect(doc002.check(company, { documents: [file("catalog/edi.md")] })).toEqual([]);
  // When the named file exists, the other spelling is a file of its own.
  const both = [file("catalog/Edi.md"), file("catalog/edi.md")];
  expect(doc002.check(company, { documents: both }).map(({ params }) => params.file)).toEqual([
    "catalog/edi.md",
  ]);
});

test("nothing is said of a folder whose document may have lost its file to a syntax error", () => {
  const company = model(document("einkauf.a"), document("einkauf.b", { url: "https://x.example" }));
  const documents = [
    { path: "catalog/x.md", id: "1" },
    { path: "departments/einkauf/x.md", id: "2" },
  ];
  const found = (...keys: DocumentKey[]) =>
    doc002
      .check(company, { documents, documentsWithLostStatements: new Set(keys) })
      .map(({ params }) => params.file);
  expect(found("document:einkauf.a")).toEqual(["catalog/x.md"]);
  // One that has a text all the same lost something else.
  expect(found("document:einkauf.b")).toEqual(["catalog/x.md", "departments/einkauf/x.md"]);
  expect(found("document:einkauf.weg")).toEqual(["catalog/x.md", "departments/einkauf/x.md"]);
});
