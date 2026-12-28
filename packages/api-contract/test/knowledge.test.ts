import { expect, test } from "vitest";
import { KnowledgeBatch } from "../src/index";

const HASH = "ab".repeat(32);
const page = {
  reference: "https://wiki.example.com/Bestellung",
  parent: null,
  position: 0,
  title: "Bestellung",
  text: `# Bestellung\n\n![Maske](picture:${HASH})`,
  original: { kind: "web", url: "https://wiki.example.com/Bestellung" },
  lost: [{ code: "formula", count: 2 }],
};
const batch = (change: object = {}) => ({
  pages: [{ ...page, ...change }],
  stays: [],
  unread: [],
});
const accepted = (value: unknown) => KnowledgeBatch.safeParse(value).success;

test("a batch holds new pages, those that stay and those that were not read", () => {
  expect(
    accepted({
      pages: [
        page,
        {
          ...page,
          reference: "handbuch.pdf#12",
          parent: page.reference,
          original: { kind: "file", file: "handbuch.pdf", page: 12 },
          version: "24.1",
          date: "2026-03-01",
          revision: "8812",
        },
      ],
      stays: [{ reference: "a" }, { reference: "b", place: { parent: null, position: 3 } }],
      unread: [{ reference: "c", code: "too-slow" }],
    }),
  ).toBe(true);
});

test.each([
  ["an unknown field", batch({ author: "Eva" })],
  ["an unknown field of the batch", { ...batch(), state: 1 }],
  ["a title of two lines", batch({ title: "a\nb" })],
  ["an empty title", batch({ title: "" })],
  ["a title of nothing but spaces", batch({ title: " \u00A0" })],
  [
    "an original that is a script",
    batch({ original: { kind: "web", url: "javascript:alert(1)" } }),
  ],
  [
    "an original with the fields of both kinds",
    batch({ original: { kind: "file", file: "a", url: "b" } }),
  ],
  ["free text for what was lost", batch({ lost: [{ code: "Siehe Seite 3", count: 1 }] })],
  ["too many pages", { ...batch(), pages: Array.from({ length: 101 }, () => page) }],
])("refuses %s", (_, value) => {
  expect(accepted(value)).toBe(false);
});
