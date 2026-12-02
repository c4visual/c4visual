// scripts/text-widths.mjs: the glyph advances of packages/views are IBM Plex's own, read
// from IBM's font files that packages/diagram-ui bundles, and the generated file is current.

import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  ADVANCES_FILE,
  advancesSource,
  FACES,
  faceAdvances,
  GLYPHS,
  sampleTexts,
} from "./text-widths.mjs";

test("packages/views/src/layout/plex-advances.ts is current (node scripts/text-widths.mjs advances)", () => {
  expect(readFileSync(ADVANCES_FILE, "utf8")).toBe(advancesSource());
});

test("IBM Plex: 1000 units per em, tabular digits, Mono 0.6 em without kerning", () => {
  const regular = faceAdvances(FACES.sansRegular);
  const semiBold = faceAdvances(FACES.sansSemiBold);
  const mono = faceAdvances(FACES.monoRegular);
  for (const face of [regular, semiBold, mono]) {
    expect(face.unitsPerEm).toBe(1000);
    expect(face.advances).toHaveLength([...GLYPHS].length);
  }
  const at = (face, glyph) => face.advances[[...GLYPHS].indexOf(glyph)];
  for (const digit of "0123456789") {
    expect(at(regular, digit)).toBe(600);
    expect(at(semiBold, digit)).toBe(600);
  }
  expect(at(regular, "i")).toBe(250);
  expect(at(semiBold, "W")).toBe(949);
  expect(new Set(mono.advances)).toEqual(new Set([600]));
  expect(mono.kerning).toEqual([]);
});

test("positive kerning comes from the kern feature; pairs moved closer are left out", () => {
  const regular = new Map(faceAdvances(FACES.sansRegular).kerning);
  // '"T' is moved apart, "Te" and "AV" closer
  expect(regular.get('"T')).toBe(15);
  expect(regular.has("Te")).toBe(false);
  expect(regular.has("AV")).toBe(false);
  for (const amount of regular.values()) expect(amount).toBeGreaterThan(0);
  // no pair with a space or the meta line's separator: words and parts add up to their line
  for (const pair of regular.keys()) expect(pair).not.toMatch(/[ ·]/);
  for (const pair of new Map(faceAdvances(FACES.sansSemiBold).kerning).keys()) {
    expect(pair).not.toMatch(/[ ·]/);
  }
});

test("the measured texts: the example's names and ids, the de/en view labels, glyphs of the table", () => {
  const { sans, upper, mono } = sampleTexts();
  expect(sans).toContain("Fertigungsnetz Werk A");
  expect(sans).toContain("Datenhoheitsmatrix");
  expect(sans).toContain("Data ownership matrix");
  expect(upper).toContain("FERTIGUNGSNETZ WERK A");
  expect(mono).toContain("kunde.kaufmaennisch");
  const glyphs = new Set(GLYPHS);
  for (const text of [...sans, ...upper, ...mono]) {
    expect(
      [...text].every((glyph) => glyphs.has(glyph)),
      text,
    ).toBe(true);
  }
});
