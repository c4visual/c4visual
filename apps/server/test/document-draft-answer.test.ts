// What stays of the pictures in an answer of the AI (#577): only those it was told of, whatever a file made it write, and
// in a time that grows with the length of the answer.
import { expect, test } from "vitest";
import { type DraftRequestInput, documentDraftResult } from "../src/ai/document-draft-request.ts";

const [NEW, KEPT] = ["a".repeat(64), "b".repeat(64)];
const input: Pick<DraftRequestInput, "files" | "revises"> = {
  files: [{ name: "a.docx", type: "word", pictures: [{ hash: NEW, type: "image/png" }] }],
  revises: { name: "Alt", text: `![Alte Maske](picture:${KEPT})\n` },
};
const textOf = (markdown: string) =>
  documentDraftResult(JSON.stringify({ name: "", markdown, contradictions: [] }), input)?.markdown;

test.each([
  ["a new one", "![Maske](picture:p1)", `![Maske](picture:${NEW})`],
  ["one of the present text", "![Maske](picture:k1)", `![Maske](picture:${KEPT})`],
  ["brackets in the description", "![Maske [Neu]](picture:k1)", `![Maske [Neu]](picture:${KEPT})`],
  ["an escaped bracket", "![Maske \\] x](picture:p1)", `![Maske \\] x](picture:${NEW})`],
  ["a title", '![Maske](picture:p1 "Titel")', `![Maske](picture:${NEW})`],
])("%s keeps its place", (_, markdown, expected) => {
  expect(textOf(`Vorher ${markdown} nachher`)).toBe(`Vorher ${expected} nachher\n`);
});

test.each([
  "![x](https://evil.example/p.png)",
  "![a [b]](https://evil.example/p.png)",
  '![x](<https://evil.example/p.png> "t")',
  "![x](picture:p2)",
  `![x](picture:${"c".repeat(64)})`,
  // Known here, but the AI was never told this address.
  `![x](picture:${KEPT})`,
  "![x](data:image/png;base64,AAAA)",
  "![out ![in](picture:p1)](https://evil.example/p.png)",
])("%s is taken out", (markdown) => {
  expect(textOf(`Vorher${markdown} nachher`)).toBe("Vorher nachher\n");
});

test("a link stays a link", () => {
  expect(textOf("[Portal](https://intern.example)")).toBe("[Portal](https://intern.example)\n");
});

test("an answer made to be slow is read in no time", () => {
  const started = performance.now();
  for (const slow of [
    `${"![".repeat(900)}a](${"x".repeat(4000)}`.repeat(20),
    "![".repeat(50_000),
    `![a](${" ".repeat(100_000)}`,
    "![a](x ".repeat(15_000),
    "](picture:p1".repeat(8000),
  ])
    textOf(slow);
  // It took minutes when a pattern tried every split.
  expect(performance.now() - started).toBeLessThan(3000);
});
