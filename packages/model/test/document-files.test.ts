import {
  contentIdOf,
  documentFileOf,
  documentList,
  encodeUtf8,
  isDocumentPath,
  MAX_DOCUMENT_BYTES,
  sameDocumentList,
  storedText,
  textBytes,
  withDocumentContents,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { document, model } from "./builders";

describe("contentIdOf", () => {
  // The ids `git hash-object` gives these texts.
  test.each([
    ["the empty text", "", "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391"],
    ["one line", "hello\n", "ce013625030ba8dba906f756967f9e9ca394464a"],
    ["umlauts", "Übergabe prüfen\n", "43ce1ea853d11e1781335fe648e567443b5f4446"],
  ])("%s", (_name, text, id) => expect(contentIdOf(text)).toBe(id));
});

// `encodeUtf8` itself is compared with Node's encoder by the engine's `plan-hash.test.ts`.
test("textBytes counts what encodeUtf8 writes", () => {
  for (const text of ["", "abc", "äöüß", "€", "😀 x", "\ud800", "a\udc00b", "x\ud83d", "\ud83dx"]) {
    expect(textBytes(text), JSON.stringify(text)).toBe(encodeUtf8(text).length);
  }
});

test("storedText drops one byte order mark and writes CRLF as LF, nothing else", () => {
  expect(storedText("\ufeffa\r\nb\r\n")).toBe("a\nb\n");
  expect(storedText("\ufeff\ufeffa\rb\n")).toBe("\ufeffa\rb\n");
  expect(storedText("")).toBe("");
});

describe("isDocumentPath", () => {
  test.each(["catalog/erp.md", "catalog/a/b/erp.md", "departments/einkauf/bestellen.md"])(
    "%s is the text of a document",
    (path) => expect(isDocumentPath(path)).toBe(true),
  );
  test.each([
    "README.md",
    "docs/catalog/erp.md",
    "catalog/erp.MD",
    "catalog/.md",
    "departments/README.md",
    "departments/ein-kauf/bestellen.md",
    "departments/einkauf/bestellen.markdown",
    "Catalog/erp.md",
  ])("%s is not", (path) => expect(isDocumentPath(path)).toBe(false));
});

describe("documentFileOf", () => {
  test("counts UTF-8 bytes against the limit", () => {
    const fits = "ä".repeat(MAX_DOCUMENT_BYTES / 2);
    expect(documentFileOf("catalog/a.md", fits)).toEqual({
      path: "catalog/a.md",
      id: contentIdOf(fits),
    });
    expect(documentFileOf("catalog/a.md", `${fits}x`)).toEqual({
      path: "catalog/a.md",
      id: null,
      unreadable: "size",
    });
  });
});

describe("documentList", () => {
  const file = (path: string) => ({ path, id: contentIdOf(path) });

  test("sorts by path and keeps each path once, whatever the order", () => {
    const a = file("catalog/a.md");
    const b = file("departments/einkauf/b.md");
    expect(documentList([b, a, b])).toEqual([a, b]);
    expect(documentList([a, b])).toEqual(documentList([b, a]));
  });

  test("marks names the server refuses, and keeps their ids", () => {
    const names = [
      "catalog/aux.md",
      "catalog/was?.md",
      "catalog/a\\b.md",
      "catalog/sch\ufffdler.md",
    ];
    for (const path of names) {
      expect(documentList([file(path)]), path).toEqual([{ ...file(path), unreadable: "name" }]);
    }
  });

  test("marks the later of two paths that differ only in letter case, until the other is gone", () => {
    const upper = file("catalog/ERP.md");
    const lower = file("catalog/erp.md");
    const both = documentList([lower, upper]);
    expect(both).toEqual([upper, { ...lower, unreadable: "name" }]);
    expect(documentList(both.filter(({ path }) => path !== upper.path))).toEqual([lower]);
    // Also through a folder.
    const [, twin] = documentList([file("catalog/A/x.md"), file("catalog/a/y.md")]);
    expect(twin).toMatchObject({ path: "catalog/a/y.md", unreadable: "name" });
  });

  test("a refused name does not hide the text: its document has the content id", () => {
    const path = "catalog/aux.md";
    const guide = document("hilfe", { file: path });
    const { elements } = withDocumentContents(model(guide), documentList([file(path)]));
    expect(elements[guide.key]).toEqual({ ...guide, content: file(path).id });
  });

  test("keeps the reason of a text that cannot be read", () => {
    const broken = { path: "catalog/aux.md", id: null, unreadable: "encoding" } as const;
    expect(documentList([broken])).toEqual([broken]);
  });
});

test("sameDocumentList: the same files, texts and problems in the same order", () => {
  const a = { path: "catalog/a.md", id: "1" };
  const b = { path: "catalog/b.md", id: null, unreadable: "size" } as const;
  expect(sameDocumentList([a, b], [{ ...a }, { ...b }])).toBe(true);
  expect(sameDocumentList([], [])).toBe(true);
  for (const other of [
    [a],
    [b, a],
    [{ ...a, id: "2" }, b],
    [{ ...a, path: "catalog/c.md" }, b],
    [a, { ...b, unreadable: "encoding" as const }],
    [{ ...a, unreadable: "name" as const }, b],
  ])
    expect(sameDocumentList([a, b], other)).toBe(false);
});
