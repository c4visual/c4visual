// How long the comparison of two long texts takes (#1012): it runs in the page, while somebody writes. Each text is one that took many seconds when a rule read the same signs again
// and again; now each takes a small part of a second. So the limit has room for a slow machine, and what breaks the rule is far above it.
import { describe, expect, test } from "vitest";
import { type Block, changedFigures } from "../src";

const LIMIT_MS = 3000;

const lines = (count: number, textOf: (at: number) => string): Block[] =>
  Array.from({ length: count }, (_, at) => ({
    kind: "paragraph",
    children: [{ kind: "text", text: textOf(at) }],
  }));
const one = (text: string) => lines(1, () => text);

function took(before: readonly Block[], after: readonly Block[]): number {
  const start = performance.now();
  changedFigures(before, after);
  return performance.now() - start;
}

describe("a line without an end", () => {
  test.each([
    ..."1. 5, ½ ,½ .½ 1½ :½ 1,:".split(" "),
    ..."1 0 - 1- 1– A a a/ µ/ ~ ( € ° , : …".split(" "),
    ...["123 ", "5 kg ", "kg ", "- ", "1 - ", "° ", "5 bis ", "nicht ", "aus a in b "],
  ])("only „%s“", (unit) => {
    const text = unit.repeat(120_000 / unit.length);
    expect(took(one(text), one(`${text} 7 kg`))).toBeLessThan(LIMIT_MS);
  });

  test("a number with noughts and another digit behind them", () => {
    const text = `1,${"0".repeat(120_000)}1 kg`;
    expect(took(one(text), one("2 kg"))).toBeLessThan(LIMIT_MS);
  });
});

describe("many sentences", () => {
  test("thousands of changed ones beside a very long one", () => {
    const before = lines(4000, (at) => `Nimm ${at} kg`);
    const after = one("Nimm 7 kg und Wort ".repeat(50_000));
    expect(took(before, after)).toBeLessThan(LIMIT_MS);
  });

  test("as many as are compared, all the same", () => {
    const text = "Nimm 5 kg. ".repeat(19_000);
    expect(took(one(text), one(`${text}Nimm 6 kg.`))).toBeLessThan(LIMIT_MS);
  });

  const table = (heads: readonly string[], rows: readonly (readonly string[])[]): Block[] => {
    const cells = (row: readonly string[]) => row.map((text) => [{ kind: "text" as const, text }]);
    return [
      { kind: "table", align: heads.map(() => null), head: cells(heads), rows: rows.map(cells) },
    ];
  };
  const rows = (count: number, cellsOf: (at: number) => string[]) =>
    Array.from({ length: count }, (_, at) => cellsOf(at));
  const HEADS = ["Nr.", "Druck min.", "Druck max."];

  test("a table of only numbers", () => {
    const before = table(
      HEADS,
      rows(3900, (at) => [`${at}`, `${at * 7} kg`, `${at * 3} bar`]),
    );
    const after = table(
      HEADS,
      rows(3900, (at) => [`${at}`, `${at * 7 + 1} kg`, `${at * 3} bar`]),
    );
    expect(took(before, after)).toBeLessThan(LIMIT_MS);
  });

  test("a table with every minimum and maximum swapped", () => {
    const before = table(
      HEADS,
      rows(3900, (at) => [`${at}`, `${at} bar`, `${at + 1} bar`]),
    );
    const after = table(
      HEADS,
      rows(3900, (at) => [`${at}`, `${at + 1} bar`, `${at} bar`]),
    );
    expect(took(before, after)).toBeLessThan(LIMIT_MS);
  });

  test("a very wide row, turned round", () => {
    const heads = Array.from({ length: 20_000 }, (_, at) => `Wert ${at}`);
    const row = heads.map((_, at) => `${at} kg`);
    expect(took(table(heads, [row]), table(heads, [row.toReversed()]))).toBeLessThan(LIMIT_MS);
  });

  test("thousands of tables, each with another head", () => {
    const all = (name: string, row: string[]) =>
      Array.from({ length: 5000 }, (_, at) => table([`${name} ${at}`, "Weg"], [row])).flat();
    expect(took(all("Druck", ["2 bar", "3 bar"]), all("Kraft", ["3 bar", "2 bar"]))).toBeLessThan(
      LIMIT_MS,
    );
  });
});
