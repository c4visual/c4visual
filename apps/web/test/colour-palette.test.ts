// The palette of „Einfärben nach“ (ADR-0039) in its three places: the contract's value set that
// the server stores, diagram-ui's tokens and classes, and the export palette of
// `@c4visual/views/export`. Here, because this app depends on all three packages.
import { PALETTE_COLOURS as CONTRACT } from "@c4visual/api-contract";
import { PALETTE_COLOURS as CANVAS, PALETTE_CLASSES } from "@c4visual/diagram-ui";
import { EXPORT_THEMES } from "@c4visual/views/export";
import { expect, test } from "vitest";

test("the contract, the canvas and the export name the same ten colours", () => {
  expect([...CANVAS]).toEqual([...CONTRACT]);
  expect(Object.keys(PALETTE_CLASSES)).toEqual([...CONTRACT]);
  for (const theme of ["light", "dark"] as const) {
    const keys = Object.keys(EXPORT_THEMES[theme]).filter((key) => key.startsWith("palette-"));
    expect(keys).toEqual(
      CONTRACT.flatMap((colour) => ["tint", "border", "text"].map((p) => `palette-${colour}-${p}`)),
    );
  }
});
