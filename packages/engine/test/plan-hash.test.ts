import { createHash } from "node:crypto";
import { contentIdOf, encodeUtf8 } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { planHashOf, sha256Hex } from "../src/plan-hash";

// The `planHash` of `applyOperations`: SHA-256, written out because the engine imports no
// Node built-ins and Web Crypto is async. Checked against `node:crypto` here.

const node = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

describe("sha256Hex", () => {
  test("matches the FIPS 180-4 examples", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  test("matches node:crypto across block boundaries and for non-ASCII text", () => {
    const texts = [
      "a".repeat(55),
      "a".repeat(56),
      "a".repeat(63),
      "a".repeat(64),
      "a".repeat(65),
      "x".repeat(1000),
      'system erp "ERP" {\n  description "Fertigungsaufträge, Stückliste"\n}\n',
      "Grüße \u{1F44B} € 日本",
    ];
    for (const text of texts) expect(sha256Hex(text), text.slice(0, 20)).toBe(node(text));
  });

  test("encodes a lone surrogate as U+FFFD, as TextEncoder does", () => {
    expect(sha256Hex("a\ud800b")).toBe(node("a�b"));
    for (const text of ["", "abc", "äöüß", "€", "😀 x", "\ud800", "a\udc00b", "x\ud83d", "\ud83dx"])
      expect(encodeUtf8(text), JSON.stringify(text)).toEqual(new Uint8Array(Buffer.from(text)));
  });
});

describe("planHashOf", () => {
  const a = { path: "catalog/a.c4v", content: "system a\n" };
  const b = { path: "departments/x/b.c4v", content: "department x\n" };

  test("does not depend on the order of the entries", () => {
    expect(planHashOf({ upsert: [a, b], delete: ["c", "d"] })).toBe(
      planHashOf({ upsert: [b, a], delete: ["d", "c"] }),
    );
  });

  test("changes with any path or content", () => {
    const hashes = new Set([
      planHashOf({ upsert: [a], delete: [] }),
      planHashOf({ upsert: [{ ...a, content: "system b\n" }], delete: [] }),
      planHashOf({ upsert: [{ ...a, path: "catalog/b.c4v" }], delete: [] }),
      planHashOf({ upsert: [], delete: [a.path] }),
      planHashOf({ upsert: [], delete: [] }),
    ]);
    expect(hashes.size).toBe(5);
    for (const hash of hashes) expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  // Previews are compared with hashes that other versions of the app made: the written form stays.
  test("hashes the written form", () => {
    expect(planHashOf({ upsert: [b, a], delete: ["d", "c"] })).toBe(
      node(
        '{"upsert":[["catalog/a.c4v","system a\\n"],["departments/x/b.c4v","department x\\n"]],"delete":["c","d"]}',
      ),
    );
    expect(planHashOf({ upsert: [a], delete: [] })).toBe(
      "9c889bfdb45dcbbdbf04ab0f594b1d8fdf40217013e70a82530a3e0ee56c647e",
    );
  });

  test("with what is deleted or replaced: a file that changed since the preview has another hash", () => {
    const bpmn = "departments/x/p.bpmn";
    const text = "departments/x/t.md";
    const gone = "departments/x/weg.md";
    const base = (drawing: string, ids: Readonly<Record<string, string | null>>) => ({
      files: new Map([
        [bpmn, drawing],
        [b.path, "department x\n"],
      ]),
      documents: Object.entries(ids).map(([path, id]) => ({ path, id })),
    });
    const changes = {
      upsert: [{ path: text, content: "neu\n" }, b],
      delete: [gone, bpmn],
    };
    const hash = planHashOf(changes, base("<a/>", { [text]: "1", [gone]: "2" }));
    expect(hash).toBe(
      node(
        JSON.stringify({
          upsert: [
            [b.path, b.content],
            [text, "neu\n"],
          ],
          delete: [bpmn, gone],
          was: [
            [bpmn, contentIdOf("<a/>")],
            [gone, "2"],
            [text, "1"],
          ],
        }),
      ),
    );
    for (const other of [
      base("<b/>", { [text]: "1", [gone]: "2" }),
      base("<a/>", { [text]: "3", [gone]: "2" }),
      base("<a/>", { [text]: "1", [gone]: "3" }),
      base("<a/>", { [text]: "1", [gone]: null }),
    ])
      expect(planHashOf(changes, other)).not.toBe(hash);
    // What a planner edits holds everything else in it: the file before does not count.
    const { files, documents } = base("<a/>", { [text]: "1", [gone]: "2" });
    const edited = { files: new Map(files).set(b.path, "anders\n"), documents };
    expect(planHashOf(changes, edited)).toBe(hash);
    // Nothing deleted and no text replaced: as without a base, also when nothing is known of it.
    expect(planHashOf({ upsert: [b], delete: [] }, edited)).toBe(
      planHashOf({ upsert: [b], delete: [] }),
    );
    expect(planHashOf(changes, { files: new Map(), documents: undefined })).toBe(
      planHashOf(changes),
    );
  });
});
