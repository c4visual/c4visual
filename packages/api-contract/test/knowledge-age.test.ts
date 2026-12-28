import { expect, test } from "vitest";
import { isPossiblyOutdated, knowledgeDateWords } from "../src";

const NOW = new Date("2026-12-28T09:00:00.000Z");
const today = NOW.toISOString();

test("a file counts from its edition, so a manual of 2014 brought in today is marked at once", () => {
  expect(isPossiblyOutdated("files", { date: "2014-05-01", readAt: today }, NOW)).toBe(true);
  expect(isPossiblyOutdated("files", { date: "2026-05-01", readAt: today }, NOW)).toBe(false);
});

test("a file without an edition counts from the day it was brought in, one of a wiki from the last reading", () => {
  const old = "2025-12-28T09:00:00.000Z";
  const young = "2025-12-28T09:00:00.001Z";
  for (const kind of ["files", "wiki"] as const) {
    expect(isPossiblyOutdated(kind, { date: null, readAt: old }, NOW)).toBe(true);
    expect(isPossiblyOutdated(kind, { date: null, readAt: young }, NOW)).toBe(false);
  }
  // What a wiki page says of its own day does not make it old: it was found unchanged today.
  expect(isPossiblyOutdated("wiki", { date: "2014-05-01", readAt: today }, NOW)).toBe(false);
});

test("the time can be another one", () => {
  const page = { date: "2026-08-15", readAt: today };
  expect(isPossiblyOutdated("files", page, NOW, 3)).toBe(true);
  expect(isPossiblyOutdated("files", page, NOW, 6)).toBe(false);
});

test("which words a day gets", () => {
  expect(knowledgeDateWords("files", { date: null })).toBe("editionUnknown");
  expect(knowledgeDateWords("files", { date: "2014-05-01" })).toBe("edition");
  expect(knowledgeDateWords("wiki", { date: null })).toBe("lastRead");
  expect(knowledgeDateWords("wiki", { date: "2014-05-01" })).toBe("lastReadOf");
});
