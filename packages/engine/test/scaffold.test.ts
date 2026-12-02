import { expect, test } from "vitest";
import { compile, dslString, identifierOf, type ScaffoldTexts, scaffoldFiles } from "../src/index";

// `scaffoldFiles` (from apps/cli): the four files of a new workspace, which `c4visual init`
// writes and the web's "Eigenes Unternehmen anlegen" commits. The texts are the caller's.

const TEXTS: ScaffoldTexts = {
  organization: "Das Unternehmen.",
  systems: "Die IT-Systeme. Zum Beispiel:",
  department: "Eine Abteilung.",
};

test("four files in path order that compile without a diagnostic", async () => {
  const files = await scaffoldFiles({
    company: "Müller & Söhne GmbH",
    locale: "de",
    texts: TEXTS,
    fallbackName: "Mein Unternehmen",
  });
  expect([...files.keys()]).toEqual([
    "c4visual.json",
    "catalog/organization.c4v",
    "catalog/systems.c4v",
    "departments/it/it.c4v",
  ]);
  expect(files.get("c4visual.json")).toBe('{\n  "dslVersion": "0",\n  "defaultLocale": "de"\n}\n');
  expect(files.get("catalog/organization.c4v")).toBe(
    '// Das Unternehmen.\n\ncompany mueller_soehne_gmbh "Müller & Söhne GmbH" {\n}\n',
  );
  expect(files.get("catalog/systems.c4v")?.startsWith("// Die IT-Systeme. Zum Beispiel:\n")).toBe(
    true,
  );
  expect(files.get("departments/it/it.c4v")).toBe(
    '// Eine Abteilung.\n\ndepartment it "IT" {\n}\n',
  );
  const { model, diagnostics } = await compile(files);
  expect(diagnostics).toEqual([]);
  expect(model.elements["org:mueller_soehne_gmbh"]).toMatchObject({ name: "Müller & Söhne GmbH" });
});

test("a keyword or a name without letters falls back to the fallback name's identifier", async () => {
  for (const company of ["System", "株式会社", "3D Druck"]) {
    const files = await scaffoldFiles({
      company,
      locale: "en",
      texts: TEXTS,
      fallbackName: "My company",
    });
    expect(files.get("catalog/organization.c4v"), company).toContain(
      `company my_company ${dslString(company)} {`,
    );
    expect((await compile(files)).diagnostics, company).toEqual([]);
  }
});

test("a comment text stays on its one comment line", async () => {
  const files = await scaffoldFiles({
    company: "ACME",
    locale: "en",
    texts: { ...TEXTS, organization: "Two\nlines" },
    fallbackName: "My company",
  });
  expect(files.get("catalog/organization.c4v")?.split("\n")[0]).toBe("// Two lines");
});

test("identifierOf and dslString", () => {
  expect(identifierOf("Größe & Übermaß AG")).toBe("groesse_uebermass_ag");
  expect(identifierOf("3D Druck")).toBeUndefined();
  expect(dslString('Die "Firma" \\ Co')).toBe('"Die \\"Firma\\" \\\\ Co"');
});
