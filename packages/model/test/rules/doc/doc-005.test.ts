import { expect, test } from "vitest";
import { doc005 } from "../../../src/rules/doc/doc-005";
import { document, model } from "../../builders";

test("C4V-DOC-005: each Markdown file that cannot be read, with the reason, named or not", () => {
  const company = model(document("edi", { file: "catalog/edi.md" }));
  const documents = [
    { path: "catalog/edi.md", id: null, unreadable: "encoding" as const },
    { path: "catalog/gross.md", id: null, unreadable: "size" as const },
    { path: "catalog/gut.md", id: "1" },
    { path: "catalog/con.md", id: "2", unreadable: "name" as const },
  ];
  const found = doc005.check(company, { documents });
  expect(
    found.map(({ params, severity, source, target }) => [params, severity, source?.file, target]),
  ).toEqual(
    (["con", "edi", "gross"] as const).map((name) => {
      const file = `catalog/${name}.md`;
      const unreadable = { con: "name", edi: "encoding", gross: "size" }[name];
      return [{ file, unreadable }, "warning", file, undefined];
    }),
  );
  expect(doc005.check(company)).toEqual([]);
});
