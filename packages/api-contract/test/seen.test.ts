import { changedValues, isSameValue, mergeSeen } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";

type Pair = { a?: unknown; b?: unknown };

describe("what a save writes against what the person saw (#1047)", () => {
  test.each<[string, Pair, Pair, Pair, Pair, string[]]>([
    // now, seen, said → stored, clashes
    [
      "nobody else changed anything",
      { a: 1, b: 1 },
      { a: 1, b: 1 },
      { a: 2, b: 1 },
      { a: 2, b: 1 },
      [],
    ],
    [
      "somebody else changed another value",
      { a: 1, b: 3 },
      { a: 1, b: 1 },
      { a: 2, b: 1 },
      { a: 2, b: 3 },
      [],
    ],
    [
      "both changed the same to the same",
      { a: 2, b: 1 },
      { a: 1, b: 1 },
      { a: 2, b: 1 },
      { a: 2, b: 1 },
      [],
    ],
    [
      "both changed the same to different things",
      { a: 3, b: 1 },
      { a: 1, b: 1 },
      { a: 2, b: 1 },
      { a: 2, b: 1 },
      ["a"],
    ],
    ["it went to and fro", { a: 1, b: 1 }, { a: 1, b: 1 }, { a: 2, b: 1 }, { a: 2, b: 1 }, []],
    ["nothing was touched", { a: 3, b: 4 }, { a: 1, b: 1 }, { a: 1, b: 1 }, { a: 3, b: 4 }, []],
    ["a value is taken away", { a: 1, b: 1 }, { a: 1, b: 1 }, { b: 1 }, { b: 1 }, []],
    [
      "one is taken away that somebody else has changed",
      { a: 3, b: 1 },
      { a: 1, b: 1 },
      { b: 1 },
      { b: 1 },
      ["a"],
    ],
    [
      "one is changed that somebody else has taken away",
      { b: 1 },
      { a: 1, b: 1 },
      { a: 2, b: 1 },
      { a: 2, b: 1 },
      ["a"],
    ],
    ["somebody else added one the person never saw", { a: 1, b: 1 }, { a: 1 }, {}, { b: 1 }, []],
    [
      "spaces and an empty text are no change",
      { a: "x", b: "y" },
      { a: "", b: "z" },
      { a: "  ", b: "z " },
      { a: "x", b: "y" },
      [],
    ],
  ])("%s", (_, now, seen, said, stored, clashes) => {
    expect(mergeSeen(now, seen, said)).toEqual({ stored, clashes });
  });

  test("a switch never clashes: it has two values", () => {
    for (const now of [true, false])
      for (const seen of [true, false])
        for (const said of [true, false]) {
          const { stored, clashes } = mergeSeen({ on: now }, { on: seen }, { on: said });
          expect(clashes).toEqual([]);
          expect(stored.on).toBe(said === seen ? now : said);
        }
  });

  test("without what was seen all of it is written, as before", () => {
    expect(mergeSeen({ a: 3, b: 3 }, undefined, { a: 1, b: 2 })).toEqual({
      stored: { a: 1, b: 2 },
      clashes: [],
    });
  });

  test("values that are one statement are kept or written together", () => {
    const together = [["a", "b"]] as const;
    const seen = { a: 1, b: 1, c: 1 };
    // Somebody else changed one half, the person nothing of it.
    expect(mergeSeen({ a: 2, b: 1, c: 1 }, seen, { ...seen, c: 5 }, together)).toEqual({
      ...{ stored: { a: 2, b: 1, c: 5 }, clashes: [] },
    });
    // Each changed the other half.
    expect(mergeSeen({ a: 2, b: 1, c: 1 }, seen, { ...seen, b: 9 }, together).clashes).toEqual([
      "a",
      "b",
    ]);
  });

  test("names every object has are values like others", () => {
    const now = JSON.parse('{"constructor":1}');
    expect(mergeSeen(now, {}, {}).stored).toEqual(now);
    expect(mergeSeen({}, {}, JSON.parse('{"__proto__":1}')).clashes).toEqual([]);
    expect(changedValues({}, {})).toEqual([]);
  });

  test("saving again after the refusal, against what holds now, replaces it", () => {
    const now = { a: 3 };
    expect(mergeSeen(now, { a: 1 }, { a: 2 }).clashes).toEqual(["a"]);
    expect(mergeSeen(now, now, { a: 2 })).toEqual({ stored: { a: 2 }, clashes: [] });
  });

  test("says what is another by now", () => {
    expect(changedValues({ a: 1, b: " x", c: null }, { a: 2, b: "x", d: 1 })).toEqual(["a", "d"]);
    expect([isSameValue(null, ""), isSameValue(0, null), isSameValue(false, null)]).toEqual([
      true,
      false,
      false,
    ]);
  });
});
