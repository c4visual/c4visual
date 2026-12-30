import { creditsOf, picturesAsLinks } from "@c4visual/markdown";
import { checkMarkdown } from "@c4visual/markdown/parse";
import { expect, test } from "vitest";

const HASH = "a".repeat(64);
const file = (name: string) => `https://wiki.example.com/wiki/Datei:${name}`;
const shows = (name: string, alt = "Maske", between = " ") =>
  `![${alt}](picture:${HASH})${between}[CC BY 4.0](${file(name)})`;
const without = (text: string, ...names: string[]) =>
  picturesAsLinks(text, new Set(names.map(file)));

test("a link with the words of the picture stands in its place, wherever a reader writes one", () => {
  const link = `[Maske](${file("A.png")})`;
  const line = shows("A.png", "Maske", "\\\n");
  for (const [text, expected] of [
    [`${line}\n`, `${link}\n`],
    [`${line}\\\nMehr\n`, `${link}\\\nMehr\n`],
    [`Mit ${shows("A.png")} speichern\n`, `Mit ${link} speichern\n`],
    // Around it there was a link of its own.
    [`[![Maske](picture:${HASH})](https://y.example/z)\\\n[CC0](${file("A.png")})\n`, `${link}\n`],
    [`> ${shows("A.png", "Maske", "\\\n> ")}\n> x\n`, `> ${link}\n> x\n`],
    [`- ${shows("A.png", "Maske", "\\\n  ")}\n- x\n`, `- ${link}\n- x\n`],
    [`| K |\n| --- |\n| ${shows("A.png")} |\n`, `| K |\n| --- |\n| ${link} |\n`],
    // A "!" right before it would make a picture of the link.
    [`Achtung!${shows("A.png")}\n`, `Achtung\\!${link}\n`],
  ] as const) {
    expect(without(text, "A.png")).toBe(expected);
    expect(checkMarkdown(expected, { maxParts: 100 })).toMatchObject({ problems: [] });
  }
});

test("only the pictures that are named go, each time they are shown", () => {
  const text = `${shows("A.png")}\n\n${shows("B.png")}\n\n${shows("A.png")}\n`;
  const left = without(text, "A.png");
  expect(creditsOf(left)).toEqual([{ text: "CC BY 4.0", address: file("B.png") }]);
  expect(left).toContain(shows("B.png"));
  expect(without(text, "C.png")).toBe(text);
});

test("a picture without words is called as its file, and no name is read as a mark", () => {
  expect(without(shows("Maske_%5B1%5D_*neu*.png", ""), "Maske_%5B1%5D_*neu*.png")).toBe(
    `[Maske \\[1\\] \\*neu\\*.png](${file("Maske_%5B1%5D_*neu*.png")})`,
  );
  expect(without(shows("%E0%A4%A.png", ""), "%E0%A4%A.png")).toContain("[%E0%A4%A.png](");
  expect(without(shows("A.png", "Bild \\[1\\]"), "A.png")).toContain("[Bild \\[1\\]](");
});
