import { expect, test } from "vitest";
import { misplaced } from "../src/knowledge/entrance.ts";

/** Pages by what they name as their parent, as they are written before the tree is settled. */
const tree = (parents: Record<string, string | null>) =>
  Object.entries(parents).map(([key, parent]) => ({ key, parent, below: parent, children: 0 }));

test("a tree that is right needs the number of pages below only", () => {
  expect(misplaced(tree({ a: null, b: "a", c: "a", d: "c" }))).toEqual([
    { key: "a", below: null, children: 2 },
    { key: "c", below: "a", children: 1 },
  ]);
  const settled = [
    { key: "a", parent: null, below: null, children: 1 },
    { key: "b", parent: "a", below: "a", children: 0 },
  ];
  expect(misplaced(settled)).toEqual([]);
});

test("a page without its parent comes to the top, and back below it once that one is there", () => {
  expect(misplaced(tree({ a: "x", b: "a" }))).toEqual([{ key: "a", below: null, children: 1 }]);
  const later = [
    { key: "a", parent: "x", below: null, children: 0 },
    { key: "x", parent: null, below: null, children: 0 },
  ];
  expect(misplaced(later)).toEqual([
    { key: "a", below: "x", children: 0 },
    { key: "x", below: null, children: 1 },
  ]);
});

test("a ring is opened at one page, and every page can be reached from the top", () => {
  const pages = tree({ a: "c", b: "a", c: "b", d: "b", self: "self" });
  const places = new Map(pages.map(({ key, below }) => [key, below]));
  for (const { key, below } of misplaced(pages)) places.set(key, below);
  expect([...places.values()].filter((below) => below === null)).toHaveLength(2);
  for (const { key } of pages) {
    let steps = 0;
    for (let at: string | null = key; at !== null; at = places.get(at) ?? null)
      expect(steps++).toBeLessThan(pages.length);
  }
});

test("a chain as long as a source is settled in one pass", () => {
  const chain = Object.fromEntries(
    Array.from({ length: 200_000 }, (_, at) => [`p${at}`, `p${at + 1}`]),
  );
  // Only the last one names a page that is not there.
  const [top, ...rest] = misplaced(tree(chain)).reverse();
  expect(top).toEqual({ key: "p199999", below: null, children: 1 });
  expect(rest).toHaveLength(199_998);
});
