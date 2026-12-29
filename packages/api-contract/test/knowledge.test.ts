import { expect, test } from "vitest";
import {
  KnowledgeBatch,
  KnowledgeSource,
  KnowledgeSourceFacts,
  knowledgePictureUrl,
} from "../src/index";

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

test("an answer may have a field this version does not know, a request may not", () => {
  const facts = {
    kind: "wiki",
    publisher: "vendor",
    version: null,
    language: null,
    licence: null,
    rightsHolder: null,
    responsible: null,
    ended: false,
  };
  const id = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0001";
  const details = { ...facts, live: null, maintenance: null, later: 1 };
  const answer = { id, element: "element:erp", name: "Wiki", ai: false, details };
  expect(KnowledgeSource.safeParse(answer).success).toBe(true);
  expect(KnowledgeSourceFacts.safeParse({ ...facts, name: "Wiki" }).success).toBe(true);
  expect(KnowledgeSourceFacts.safeParse({ ...facts, name: "Wiki", later: 1 }).success).toBe(false);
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

test("the address of a picture says when it is one of the state nobody has decided on", () => {
  expect(knowledgePictureUrl("s", "h")).toBe("/api/v1/knowledge/sources/s/pictures/h");
  expect(knowledgePictureUrl("s", "h", true)).toBe(
    "/api/v1/knowledge/sources/s/pictures/h?prepared=true",
  );
});
