import { createHash } from "node:crypto";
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
});
