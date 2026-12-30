import { creditsOf, withoutPicturesOf } from "@c4visual/markdown";
import { expect, test } from "vitest";

// That a text looks afterwards as its reader writes it without these pictures is tested where the reader is (`packages/import/test/html.test.ts`).

const HASH = "a".repeat(64);
const file = (name: string) => `https://wiki.example.com/wiki/Datei:${name}`;
const shows = (name: string, between = " ") =>
  `![Maske](picture:${HASH})${between}[CC BY 4.0](${file(name).replaceAll("&", "&amp;")})`;
const without = (text: string, ...names: string[]) =>
  withoutPicturesOf(text, new Set(names.map(file)));

test("only the pictures that are named go, with their licence, each time they are shown", () => {
  const [a, b] = [shows("A_&_B.png", "\\\n"), shows("B.png", "\\\n")];
  const text = `Text\n\n${a}\n\n${b}\n\n${a}\n`;
  expect(without(text, "A_&_B.png")).toBe(`Text\n\n${b}\n`);
  expect(creditsOf(without(text, "A_&_B.png"))).toHaveLength(1);
  expect(without(text, "C.png")).toBe(text);
  expect(without(a, "A_&_B.png")).toBe("");
});

test("a page of a megabyte full of pictures takes no time to speak of", () => {
  // The last one is a single line with half a megabyte of words before the first of them.
  for (const [before, between] of [
    ["", "\n\n"],
    ["", "\\\n"],
    ["Wort ".repeat(100_000), " x "],
  ] as const) {
    const one = shows("A.png") + between;
    const text = before + one.repeat(Math.floor((1_000_000 - before.length) / one.length));
    const started = performance.now();
    expect(without(text, "A.png")).not.toContain("picture:");
    expect(performance.now() - started).toBeLessThan(400);
  }
});
