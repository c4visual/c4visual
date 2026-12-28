import { describe, expect, test } from "vitest";
import { diagnosticParams, locales, resources } from "../src";
import { type DiagnosticHelp, diagnosticHelp, diagnosticSeverity } from "../src/diagnostic-help";

const codes = Object.keys(diagnosticParams).sort();
const entries = locales.flatMap((locale) =>
  Object.entries(diagnosticHelp[locale]).map(
    ([code, help]) => [`${locale} ${code}`, help] as [string, DiagnosticHelp],
  ),
);

describe("the explanations of the diagnostic codes", () => {
  test.each(locales)("every code has one in %s", (locale) => {
    const written = Object.keys(diagnosticHelp[locale]);
    expect(codes.filter((code) => !written.includes(code))).toEqual([]);
    expect(written).toEqual(codes);
  });

  test("each code has the severity of the spec", () => {
    const [spec = ""] = Object.values(
      import.meta.glob<string>("../../../docs/reference/language-specification.md", {
        eager: true,
        query: "?raw",
        import: "default",
      }),
    );
    const rows = spec.matchAll(/^\| (C4V-[A-Z]+-\d{3}) \| (error|warning|info) \|/gm);
    expect(diagnosticSeverity).toEqual(Object.fromEntries([...rows].map(([, c, s]) => [c, s])));
  });

  test("each says what it means, why it matters and how to fix it, in whole sentences", () => {
    for (const [name, help] of entries) {
      expect(Object.keys(help).sort(), name).toEqual(["fix", "matters", "means", "name"]);
      expect(help.fix.length, name).toBeGreaterThan(0);
      for (const text of [help.means, help.matters, ...help.fix]) expect(text, name).toMatch(/\.$/);
    }
  });

  test("a name is short, no sentence, and no other code has it", () => {
    for (const locale of locales) {
      const names = Object.values(diagnosticHelp[locale]).map(({ name }) => name);
      expect(new Set(names).size).toBe(names.length);
      for (const name of names) {
        expect(name).not.toMatch(/\.$|C4V-/);
        expect(name.length, name).toBeLessThanOrEqual(60);
      }
    }
  });

  test("they are plain text: no param of a message, no markup but backticks in pairs", () => {
    for (const [name, help] of entries) {
      for (const text of [help.name, help.means, help.matters, ...help.fix]) {
        expect(text, name).not.toMatch(/\{\{|\*|\]\(|</);
        expect(text.split("`").length % 2, name).toBe(1);
      }
    }
  });

  test("they are no part of the resources every app bundles", () => {
    expect(Object.keys(resources.de)).toEqual(["diagnostics", "enums", "glossary", "ui"]);
  });
});
