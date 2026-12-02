import { type Locale, locales, namespaces, resources } from "@c4visual/i18n";
import { describe, expect, test } from "vitest";
import { leaves } from "./helpers";

/** Rows of every table in docs/reference/glossary.md: column 1 is German, column 2 English. */
function glossaryRows(): Array<Record<Locale, string>> {
  const [doc] = Object.values(
    import.meta.glob<string>("../../../docs/reference/glossary.md", {
      eager: true,
      import: "default",
      query: "?raw",
    }),
  );
  return (doc ?? "")
    .split("\n")
    .filter((line) => line.startsWith("|") && !line.startsWith("|---"))
    .map((line) => line.split("|").map((cell) => cell.trim()))
    .filter(([, de]) => de !== "Deutsch")
    .map(([, de = "", en = ""]) => ({ de, en }));
}

/** Cells that name several terms in a way a plain split cannot recover. */
const expansions: Record<string, readonly string[]> = {
  "core / support / management process": ["Core process", "Support process", "Management process"],
};

/** Ways a glossary cell can map to resource terms: whole, split on ", " or " / ", or expanded. */
function readings(cell: string): string[][] {
  const expanded = expansions[cell];
  return [[cell], cell.split(", "), cell.split(" / "), ...(expanded ? [[...expanded]] : [])];
}

function terms(locale: Locale): string[] {
  const glossary: Record<string, Record<string, { term: string }>> = resources[locale].glossary;
  return Object.values(glossary).flatMap((section) =>
    Object.values(section).map((entry) => entry.term),
  );
}

const rows = glossaryRows();
const normalize = (term: string) => term.toLowerCase();

describe.each(locales)("glossary (%s)", (locale) => {
  const known = new Set(terms(locale).map(normalize));

  test("the glossary tables are found", () => {
    expect(rows.length).toBeGreaterThan(50);
  });

  test("every term of docs/reference/glossary.md has a resource entry", () => {
    for (const row of rows) {
      const covered = readings(row[locale]).some((reading) =>
        reading.every((term) => known.has(normalize(term))),
      );
      expect(covered, row[locale]).toBe(true);
    }
  });

  test("every resource entry comes from docs/reference/glossary.md", () => {
    const documented = new Set(
      rows.flatMap((row) => readings(row[locale]).flat()).map((term) => normalize(term)),
    );
    for (const term of terms(locale)) expect(documented.has(normalize(term)), term).toBe(true);
  });
});

describe("one German word per term", () => {
  // A BPMN lane is "Lane" in every German text (app, diagnostics, modeler, designs).
  test.each(namespaces)('%s: a lane is never called "Bahn"', (namespace) => {
    for (const [path, value] of leaves(resources.de[namespace])) {
      expect(String(value), `de:${namespace}:${path}`).not.toMatch(/\bBahn(en)?\b/i);
    }
  });

  // A `surrogate` column is a "Surrogatschlüssel" (glossary), never an "Ersatzschlüssel".
  test.each(namespaces)('%s: a surrogate key is never called "Ersatzschlüssel"', (namespace) => {
    for (const [path, value] of leaves(resources.de[namespace])) {
      expect(String(value), `de:${namespace}:${path}`).not.toMatch(/Ersatzschlüssel/i);
    }
  });
});
