import { expect, test } from "vitest";
import { readMarkdown } from "../src/features/documents/markdown-tree";
import { openPoints } from "../src/features/documents/open-points";

const count = (text: string) => openPoints(readMarkdown(text) ?? []);

test("an open point begins a paragraph, an entry, a quote or a cell, bold or not, in both languages", () => {
  expect(count("**Offen:** Freigabegrenze\n\nopen: who approves")).toBe(2);
  expect(count("1. Öffnen\n2. **Offen:** Transaktion\n   - Offen : Feld")).toBe(2);
  expect(count("> Open: limit")).toBe(1);
  expect(count("| Schritt | Ergebnis |\n| --- | --- |\n| Sichern | **Offen:** Meldung |")).toBe(1);
});

test("the word inside a sentence, and in code, is none", () => {
  expect(count("Der Punkt ist noch offen: klären.\n\nOffene Bestellungen prüfen")).toBe(0);
  expect(count("```\nOffen: x\n```")).toBe(0);
});
