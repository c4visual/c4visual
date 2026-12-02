// The bounded memory of a GitWorkspace's reads by full object id.

import { DEFAULT_OBJECT_CACHE_BYTES } from "@c4visual/workspace";
import { describe, expect, test } from "vitest";
import { ObjectCache } from "../src/git/object-cache";

/** What an entry of key `key` and `bytes` bytes costs (the key, the entry's 64 bytes). */
const cost = (key: string, bytes: number) => bytes + key.length + 64;

describe("ObjectCache", () => {
  test("keeps answers within its bound and drops the least recently used first", () => {
    const cache = new ObjectCache<string>(cost("a", 100) * 2);
    cache.set("a", "A", 100);
    cache.set("b", "B", 100);
    expect(cache.size).toBe(cost("a", 100) * 2);
    // `a` used again: `b` is now the oldest.
    expect(cache.get("a")).toBe("A");
    cache.set("c", "C", 100);
    expect([cache.get("a"), cache.get("b"), cache.get("c")]).toEqual(["A", undefined, "C"]);
    expect(cache.size).toBe(cost("a", 100) * 2);
  });

  test("keeps no answer larger than the whole bound, and drops nothing for it", () => {
    const cache = new ObjectCache<string>(cost("a", 100));
    cache.set("a", "A", 100);
    cache.set("big", "B", 101);
    expect([cache.get("a"), cache.get("big")]).toEqual(["A", undefined]);
  });

  test("replaces an answer under the same key without counting it twice", () => {
    const cache = new ObjectCache<string>(1_000);
    cache.set("a", "A", 100);
    cache.set("a", "A2", 200);
    expect(cache.get("a")).toBe("A2");
    expect(cache.size).toBe(cost("a", 200));
  });

  test("a bound of 0 keeps nothing; a negative or fractional one is refused", () => {
    const cache = new ObjectCache<string>(0);
    cache.set("a", "A", 0);
    expect(cache.get("a")).toBeUndefined();
    expect(cache.size).toBe(0);
    expect(() => new ObjectCache(-1)).toThrow(RangeError);
    expect(() => new ObjectCache(1.5)).toThrow(RangeError);
    expect(DEFAULT_OBJECT_CACHE_BYTES).toBe(16 * 1024 * 1024);
  });
});
