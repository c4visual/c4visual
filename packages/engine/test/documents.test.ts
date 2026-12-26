import { createHash } from "node:crypto";
import { applyOperations, compile, createCompiler } from "@c4visual/engine";
import { contentIdOf, type DocumentFile } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { fileSet } from "./helpers";

// The Markdown files of a workspace (spec 1.6, ADR-0049) are an input of their own: a list with
// content ids. A text never reaches the compile.

const FILES = fileSet({ "catalog/org.c4v": `company muster "Muster GmbH" { }` });
const document = (path: string, text = path): DocumentFile => ({ path, id: contentIdOf(text) });
const ERP = document("catalog/erp.md");
const BROKEN: DocumentFile = { path: "catalog/latin1.md", id: null, unreadable: "encoding" };

test("a content id is git's id of the text's blob, at every length around a block", () => {
  const git = (text: string) =>
    createHash("sha1")
      .update(`blob ${Buffer.byteLength(text, "utf8")}\0${text}`)
      .digest("hex");
  for (const character of ["a", "ü", "€", "🏭"]) {
    for (let length = 0; length <= 130; length++) {
      const text = character.repeat(length);
      expect(contentIdOf(text), `${length} × ${character}`).toBe(git(text));
    }
  }
  const long = "Bestellung öffnen, prüfen und speichern. ".repeat(500);
  expect(contentIdOf(long)).toBe(git(long));
  expect(contentIdOf("a\ud800b")).toBe(git("a\ufffdb"));
});

describe("compile with documents", () => {
  test("counts them, in any order, and an unreadable one stops nothing", async () => {
    const result = await compile(FILES, [BROKEN, ERP]);
    expect(result.stats.files).toMatchObject({ catalog: 1, document: 2, ignored: 0 });
    expect(result.diagnostics).toEqual([]);
    expect(Object.keys(result.model.elements)).toEqual(["org:muster"]);
    expect(await compile(FILES, [ERP, BROKEN])).toEqual(result);
  });

  test("a text among the files is no input", async () => {
    const files = new Map([...FILES, ["catalog/erp.md", "system { broken"]]);
    expect(await compile(files)).toEqual(await compile(FILES));
  });

  test("the incremental compiler keeps the list until a change names another", async () => {
    const compiler = createCompiler();
    expect(await compiler.load(FILES, [ERP])).toEqual(await compile(FILES, [ERP]));
    const change = [["catalog/erp.c4v", `system erp "ERP" { }`]] as const;
    const next = new Map([...FILES, ...change]);
    expect(await compiler.update({ upsert: change })).toEqual(await compile(next, [ERP]));
    expect(await compiler.update({ documents: [] })).toEqual(await compile(next));
  });
});

describe("a document carries the content id of its text", () => {
  const files = fileSet({
    "catalog/org.c4v": `company muster "Muster GmbH" { }`,
    "catalog/erp.c4v": `document erp "ERP" { kind system_guide  file "erp.md" }`,
  });
  const content = (result: Awaited<ReturnType<typeof compile>>) => {
    const element = result.model.elements["document:erp"];
    return element?.kind === "document" ? element.content : undefined;
  };

  test("a changed text changes the document, also in the incremental compiler", async () => {
    const compiler = createCompiler();
    expect(content(await compiler.load(files, [ERP]))).toBe(ERP.id);
    const changed = document(ERP.path, "anders");
    const next = await compiler.update({ documents: [changed] });
    expect(content(next)).toBe(changed.id);
    expect(next).toEqual(await compile(files, [changed]));
  });

  test("absent without the file and for an unreadable one", async () => {
    expect(content(await compile(files))).toBeUndefined();
    const unreadable: DocumentFile = { path: ERP.path, id: null, unreadable: "size" };
    expect(content(await compile(files, [unreadable]))).toBeUndefined();
  });
});

describe("applyOperations with documents", () => {
  const operation = {
    op: "setDescription",
    element: "org:muster",
    description: "Ein Hersteller",
  } as const;
  const apply = async (options: Parameters<typeof applyOperations>[2]) => {
    const applied = await applyOperations(FILES, [operation], options);
    if (!applied.ok) throw new Error(applied.failure.reason);
    return applied;
  };

  test("the result is compiled with the workspace's documents", async () => {
    expect((await apply({ documents: [ERP] })).result.stats.files.document).toBe(1);
  });

  test("extra changes may write and delete a text", async () => {
    const applied = await apply({
      documents: [ERP, document("catalog/alt.md")],
      extraChanges: {
        upsert: [
          { path: "catalog/neu.md", content: "Neu\n" },
          { path: ERP.path, content: ERP.path },
        ],
        delete: ["catalog/alt.md", "catalog/fehlt.md"],
      },
    });
    // The unchanged text is no change, a missing one no delete.
    expect([...applied.files.keys()]).toEqual(["catalog/neu.md", "catalog/org.c4v"]);
    expect(applied.deleted).toEqual(["catalog/alt.md"]);
    expect(applied.result.stats.files.document).toBe(2);
  });
});
