// What a reader notices of a changed page (#936): links by the page they lead to, long paragraphs by their sentences.
import { readMarkdown } from "@c4visual/markdown/parse";
import { expect, test } from "vitest";
import { textDifference } from "../src/features/documents/text-difference";
import { comparable, whatDiffers } from "../src/features/knowledge/page-difference";

const place = (digit: string) => digit.repeat(32);
const read = (text: string, links: Readonly<Record<string, string>> = {}) =>
  comparable(
    readMarkdown(text, { pageLinks: true }) ?? [],
    Object.entries(links).map(([page, key]) => ({ page: place(page), key: place(key) })),
  );
const to = (digit: string, label = "dort") => `[${label}](page:${place(digit)})`;

test.each([
  ["the same page at another place", `Siehe ${to("1")}.`, `Siehe ${to("2")}.`, "nothing"],
  ["another page", `Siehe ${to("1")}.`, `Siehe ${to("3")}.`, "links"],
  ["a link that leads nowhere now", `Siehe ${to("1")}.`, `Siehe ${to("4")}.`, "links"],
  ["one that never led anywhere", `Siehe ${to("4")}.`, "Siehe dort.", "nothing"],
  ["another label", `Siehe ${to("1")}.`, `Siehe ${to("2", "hier")}.`, "text"],
  ["another web address", "[a](https://a.example)", "[a](https://b.example)", "links"],
  [
    "a picture",
    `![Maske](picture:${"a1".repeat(32)})`,
    `![Maske](picture:${"b2".repeat(32)})`,
    "text",
  ],
  ["another way to write it", "* a\n* b", "- a\n- b", "nothing"],
  ["in a table", `| A |\n|---|\n| ${to("1")} |`, `| A |\n|---|\n| ${to("3")} |`, "links"],
  [
    "in a list and a quote",
    `- x ${to("1")}\n\n> ${to("1")}`,
    `- x ${to("2")}\n\n> ${to("2")}`,
    "nothing",
  ],
] as const)("%s", (_, before, after, differs) => {
  // Places 1 (before) and 2 (now) are the same page, 3 is another one, and 4 leads nowhere.
  expect(whatDiffers(read(before, { 1: "a" }), read(after, { 2: "a", 3: "b" }))).toBe(differs);
});

test("one long paragraph is compared sentence by sentence, a short one stays whole", () => {
  const sentence = (at: number) => `Schritt ${at} wird vor dem Buchen im Lager geprüft.`;
  const long = (changed?: number) =>
    Array.from({ length: 80 }, (_, at) =>
      at === changed ? "Hier steht etwas ganz anderes." : sentence(at),
    ).join(" ");
  const parts = textDifference(read(long()), read(long(40)));
  expect(parts?.filter(({ state }) => state === "same")).toHaveLength(79);
  expect(read(`${sentence(1)} ${sentence(2)}`)).toHaveLength(1);
  // Bold text and links stay whole, whatever stands in them.
  const bold = read(`**Achtung. Gefahr.** ${long()}`);
  expect(bold[0]).toMatchObject({ children: [{ kind: "strong" }, { kind: "text" }] });
});

test("the longest page a source may have is no longer cut than its sentences allow", () => {
  const text = "Ein Satz. ".repeat(100_000);
  const start = performance.now();
  expect(read(text)).toHaveLength(1);
  expect(performance.now() - start).toBeLessThan(5000);
});
