import { guardFormula, writeCsv } from "@c4visual/import";
import { guardCsvFormula, tableCsv } from "@c4visual/views";
import { describe, expect, test } from "vitest";

// The two CSV writers (ADR-0032, update of 2026-12-08): the table downloads (`tableCsv` of
// `packages/views`, isomorphic) and the import template (`writeCsv` of `packages/import`, Node
// only) repeat one formula guard and one quoting rule, because neither package may depend on the
// other. The CLI depends on both: here they are held to the same function of their input.

/** Every text of up to `length` characters of `alphabet`, in a fixed order. */
function texts(alphabet: readonly string[], length: number): string[] {
  const all = [""];
  let last = [""];
  for (let round = 0; round < length; round++) {
    last = last.flatMap((text) => alphabet.map((ch) => text + ch));
    all.push(...last);
  }
  return all;
}

const ALPHABET = [",", ";", "'", '"', "=", "+", "-", "@", "a", " ", "\t", "\n", "\r"];

describe("the CSV formula guard of the table downloads and of the import template", () => {
  test("guardCsvFormula and guardFormula give the same text for every text of up to four characters", () => {
    const all = texts(ALPHABET, 4);
    expect(all).toHaveLength(1 + 13 + 13 ** 2 + 13 ** 3 + 13 ** 4);
    const different = all.filter((text) => guardCsvFormula(text) !== guardFormula(text, "csv"));
    expect(different.slice(0, 5)).toEqual([]);
  });

  test("tableCsv and writeCsv write the same file", () => {
    // One record per text of up to three characters, and a few longer ones.
    const rows = [
      ...texts(ALPHABET, 3).map((text) => [text, "end"]),
      ["x,=cmd|'/c calc'!A1,y", "kern, -kritisch", 'say "hi"', "a;b", "two\r\nlines", "Größe"],
    ];
    expect(new TextDecoder("utf-8", { ignoreBOM: true }).decode(writeCsv(rows))).toBe(
      tableCsv(rows),
    );
  });
});
