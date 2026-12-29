import { expect, test } from "vitest";
import { compareRefs } from "../src";

const sorted = (...names: string[]) =>
  names
    .map((name) => ({ name }))
    .sort(compareRefs)
    .map(({ name }) => name);

test("proposals stand by their number, also one longer than a number can hold", () => {
  const long = `proposal/${"9".repeat(20)}`;
  expect(sorted(long, "proposal/10", "proposal/9", "proposal/2")).toEqual([
    "proposal/2",
    "proposal/9",
    "proposal/10",
    long,
  ]);
});

test("a name that is no number stands after the proposals, an unknown kind at the end", () => {
  expect(sorted("other/a", "proposal/x", "proposal/3", "main")).toEqual([
    "main",
    "proposal/3",
    "proposal/x",
    "other/a",
  ]);
});
