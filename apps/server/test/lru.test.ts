import { describe, expect, test } from "vitest";
import { ByteLruCache, LruCache, remembered } from "../src/model/lru.ts";

test("drops the least recently used entry beyond its capacity", () => {
  const cache = new LruCache<string, number>(2);
  cache.set("a", 1);
  cache.set("b", 2);
  expect(cache.get("a")).toBe(1);
  cache.set("c", 3);
  expect(cache.has("b")).toBe(false);
  expect(cache.get("a")).toBe(1);
  expect(cache.get("c")).toBe(3);
  expect(cache.size).toBe(2);
});

test("set refreshes an existing key without growing", () => {
  const cache = new LruCache<string, number>(2);
  cache.set("a", 1);
  cache.set("b", 2);
  cache.set("a", 10);
  cache.set("c", 3);
  expect(cache.get("a")).toBe(10);
  expect(cache.has("b")).toBe(false);
  expect(cache.delete("a")).toBe(true);
  expect(cache.size).toBe(1);
});

test("rejects a capacity below one", () => {
  expect(() => new LruCache(0)).toThrow(RangeError);
  expect(() => new LruCache(1.5)).toThrow(RangeError);
});

describe("ByteLruCache", () => {
  test("drops the least recently used entries until the bytes fit", () => {
    const cache = new ByteLruCache<string, string>(10);
    expect(cache.set("a", "A", 4)).toBe(true);
    expect(cache.set("b", "B", 4)).toBe(true);
    expect(cache.get("a")).toBe("A");
    expect(cache.set("c", "C", 4)).toBe(true);
    expect(cache.has("b")).toBe(false);
    expect([cache.get("a"), cache.get("c")]).toEqual(["A", "C"]);
    expect([cache.size, cache.bytes]).toEqual([2, 8]);
    // A new value for a key replaces its size.
    expect(cache.set("a", "AA", 6)).toBe(true);
    expect([cache.size, cache.bytes]).toEqual([2, 10]);
    expect(cache.delete("c")).toBe(true);
    expect(cache.delete("c")).toBe(false);
    expect(cache.bytes).toBe(6);
  });

  test("keeps no entry larger than the bound and drops the key's old value", () => {
    const cache = new ByteLruCache<string, string>(10);
    cache.set("a", "A", 4);
    cache.set("b", "B", 4);
    expect(cache.set("b", "big", 11)).toBe(false);
    expect([cache.has("a"), cache.has("b"), cache.bytes]).toEqual([true, false, 4]);
    expect(cache.set("c", "C", 10)).toBe(true);
    expect([cache.has("a"), cache.size, cache.bytes]).toEqual([false, 1, 10]);
  });

  test("rejects a negative or fractional bound or size", () => {
    expect(() => new ByteLruCache(-1)).toThrow(RangeError);
    expect(() => new ByteLruCache(1.5)).toThrow(RangeError);
    expect(() => new ByteLruCache(10).set("a", 1, -1)).toThrow(RangeError);
  });
});

describe("remembered", () => {
  test("everybody who asks while it is read gets the same, and the least recently used one goes first", async () => {
    const cache = new LruCache<string, Promise<string>>(2);
    const asked: string[] = [];
    const read = (key: string) =>
      remembered(cache, key, async () => {
        asked.push(key);
        return key.toUpperCase();
      });
    expect(await Promise.all([read("a"), read("a")])).toEqual(["A", "A"]);
    await read("b");
    await read("a");
    await read("c");
    await read("a");
    expect(asked).toEqual(["a", "b", "c"]);
    await read("b");
    expect(asked).toEqual(["a", "b", "c", "b"]);
  });

  test("one that failed is read again, and does not take away what was read anew meanwhile", async () => {
    const cache = new LruCache<string, Promise<number>>(2);
    let fail = (_: Error) => {};
    const first = remembered(cache, "a", () => new Promise<number>((_, reject) => (fail = reject)));
    cache.delete("a");
    const second = remembered(cache, "a", async () => 2);
    fail(new Error("too late"));
    await expect(first).rejects.toThrow("too late");
    expect(await remembered(cache, "a", async () => 3)).toBe(2);
    await second;
    cache.delete("a");
    await expect(remembered(cache, "a", () => Promise.reject(new Error("no")))).rejects.toThrow();
    expect(await remembered(cache, "a", async () => 4)).toBe(4);
  });
});
