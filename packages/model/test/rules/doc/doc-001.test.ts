import { describe, expect, test } from "vitest";
import type { DocumentFile } from "../../../src/document-files";
import { doc001 } from "../../../src/rules/doc/doc-001";
import { document, model } from "../../builders";
import { compact } from "../vs/fixture";

const EDI = "catalog/anleitungen/edi.md";
const PRUEFEN = "departments/einkauf/pruefen.md";
const DOCUMENTS: readonly DocumentFile[] = [
  { path: EDI, id: "1" },
  { path: "departments/einkauf/latin1.md", id: null, unreadable: "encoding" },
  { path: PRUEFEN, id: "2" },
];

const URL = "https://dms.example/a/1";

describe("C4V-DOC-001: a document without a valid text", () => {
  test("a file that is there, also one that cannot be read, and a url alone are fine", () => {
    const company = model(
      document("edi", { file: EDI }),
      document("einkauf.pruefen", { file: PRUEFEN }),
      document("einkauf.alt", { file: "departments/einkauf/latin1.md" }),
      document("einkauf.extern", { url: URL }),
    );
    expect(doc001.check(company, { documents: DOCUMENTS })).toEqual([]);
  });

  test("missing: the file does not exist; one in other letter case is suggested", () => {
    const company = model(
      document("einkauf.a", { file: "departments/einkauf/fehlt.md", line: 1 }),
      document("einkauf.b", { file: "departments/einkauf/Pruefen.md", line: 2 }),
    );
    const found = doc001.check(company, { documents: DOCUMENTS });
    expect(compact(found)).toEqual([
      [
        "document:einkauf.a",
        {
          document: "document:einkauf.a",
          textProblem: "missing",
          file: "departments/einkauf/fehlt.md",
        },
      ],
      [
        "document:einkauf.b",
        {
          document: "document:einkauf.b",
          textProblem: "missing",
          file: "departments/einkauf/Pruefen.md",
          suggestion: PRUEFEN,
        },
      ],
    ]);
    expect(found.map(({ severity }) => severity)).toEqual(["error", "error"]);
  });

  test("outside: another area's folder, the root or another extension, whether it exists or not", () => {
    const files = [EDI, "departments/logistik/x.md", "README.md", "departments/einkauf/x.txt"];
    for (const file of files) {
      const found = doc001.check(model(document("einkauf.d", { file })), { documents: DOCUMENTS });
      expect(
        found.map(({ params }) => params),
        file,
      ).toEqual([{ document: "document:einkauf.d", textProblem: "outside", file }]);
    }
    const guide = model(document("d", { file: PRUEFEN }));
    expect(doc001.check(guide, { documents: DOCUMENTS })[0]?.params.textProblem).toBe("outside");
  });

  test("a document in the wrong place is not told that its text lies outside as well", () => {
    // C4V-FILE-001 (the block's id is not the folder's) and C4V-FILE-002 (a document at the top level).
    const sourceFile = "departments/einkauf/einkauf.c4v";
    for (const key of ["kauf.pruefen", "pruefen"]) {
      const misplaced = document(key, { file: PRUEFEN });
      const provenance = { ...misplaced.provenance, file: sourceFile };
      const company = model({ ...misplaced, provenance });
      expect(doc001.check(company, { documents: DOCUMENTS }), key).toEqual([]);
      const gone = model({ ...misplaced, provenance, file: "departments/einkauf/fehlt.md" });
      expect(doc001.check(gone, { documents: DOCUMENTS })[0]?.params.textProblem).toBe("missing");
      // A text of a third place does not move with it.
      const third = model({ ...misplaced, provenance, file: "departments/vertrieb/x.md" });
      expect(doc001.check(third, { documents: DOCUMENTS })[0]?.params.textProblem).toBe("outside");
    }
  });

  test("neither and both", () => {
    const company = model(
      document("einkauf.beides", { file: "departments/einkauf/fehlt.md", url: URL, line: 1 }),
      document("einkauf.keins", { line: 2 }),
    );
    expect(compact(doc001.check(company, { documents: DOCUMENTS }))).toEqual([
      ["document:einkauf.beides", { document: "document:einkauf.beides", textProblem: "both" }],
      ["document:einkauf.keins", { document: "document:einkauf.keins", textProblem: "neither" }],
    ]);
  });

  test("a caller that does not know the files hears only what the .c4v file shows", () => {
    const company = model(
      document("einkauf.fehlt", { file: "departments/einkauf/fehlt.md" }),
      document("einkauf.keins"),
    );
    expect(doc001.check(company).map(({ target }) => target)).toEqual(["document:einkauf.keins"]);
    expect(doc001.check(company, { documents: [] })).toHaveLength(2);
  });
});

test("a document that may have lost its file to a syntax error is not told that it has none", () => {
  const company = model(
    document("einkauf.a"),
    document("einkauf.b"),
    document("einkauf.c", { file: "README.md" }),
  );
  const documentsWithLostStatements = new Set([
    "document:einkauf.a",
    "document:einkauf.c",
  ] as const);
  const found = doc001.check(company, { documents: DOCUMENTS, documentsWithLostStatements });
  expect(found.map(({ target, params }) => [target, params.textProblem])).toEqual([
    ["document:einkauf.b", "neither"],
    // What it does say is still judged.
    ["document:einkauf.c", "outside"],
  ]);
});
