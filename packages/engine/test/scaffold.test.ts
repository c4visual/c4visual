import { stringLiteral } from "@c4visual/dsl";
import { STARTER_VALUE_STREAM, starterValueStream } from "@c4visual/model";
import { expect, test } from "vitest";
import {
  compile,
  identifierOf,
  SCAFFOLD_VALUE_STREAMS_FILE,
  type ScaffoldTexts,
  scaffoldFiles,
} from "../src/index";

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
      `company my_company ${stringLiteral(company)} {`,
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

test("a company name with a line break or quotes is written as a literal that compiles", async () => {
  const company = 'Die "Firma"\r\nund Söhne \\ Co';
  const files = await scaffoldFiles({ company, locale: "de", texts: TEXTS, fallbackName: "X" });
  expect(files.get("catalog/organization.c4v")).toContain(
    'company die_firma_und_soehne_co "Die \\"Firma\\"\\nund Söhne \\ Co" {',
  );
  const { model, diagnostics } = await compile(files);
  expect(diagnostics).toEqual([]);
  expect(model.elements["org:die_firma_und_soehne_co"]?.name).toBe('Die "Firma"\nund Söhne \\ Co');
});

// The scaffold's ids only; that the spreadsheet import (`suggestId`) gives the same ids for the
// same raw names is tested with the model's transliterate (#130).
test("identifierOf writes letters, ligatures and full-width forms in ASCII", () => {
  expect(identifierOf("Größe & Übermaß AG")).toBe("groesse_uebermass_ag");
  expect(identifierOf("3D Druck")).toBeUndefined();
  // Letters Unicode does not decompose, and compatibility forms (a ligature, full-width letters).
  expect(identifierOf("Ørsted Æble Łódź")).toBe("orsted_aeble_lodz");
  expect(identifierOf("Œuvre Đorđe Þór")).toBe("oeuvre_dorde_thor");
  expect(identifierOf("ﬁnanz ＡＧ")).toBe("finanz_ag");
  expect(identifierOf("Café Crème")).toBe("cafe_creme");
});

test("identifierOf gives a decomposed name the id of the composed one", () => {
  for (const name of ["Müller & Söhne", "Größe Übermaß", "Café Crème"]) {
    const decomposed = name.normalize("NFD");
    expect(decomposed, name).not.toBe(name.normalize("NFC"));
    expect(identifierOf(decomposed), name).toBe(identifierOf(name.normalize("NFC")));
  }
  expect(identifierOf("Müller".normalize("NFD"))).toBe("mueller");
  expect(identifierOf("Müller")).toBe("mueller");
});

test("with the starter value stream: Order-to-Cash with its eight stages, still no diagnostic", async () => {
  const stream = starterValueStream({
    name: "Order-to-Cash",
    stage: { anfrage: "Anfrage", angebot: "Angebot", zahlung: "Zahlung" },
  });
  const files = await scaffoldFiles({
    company: "Muster GmbH",
    locale: "de",
    texts: { ...TEXTS, valueStreams: "Die Wertströme." },
    fallbackName: "Mein Unternehmen",
    valueStream: stream,
  });
  expect([...files.keys()]).toEqual([
    "c4visual.json",
    "catalog/organization.c4v",
    "catalog/systems.c4v",
    SCAFFOLD_VALUE_STREAMS_FILE,
    "departments/it/it.c4v",
  ]);
  expect(files.get(SCAFFOLD_VALUE_STREAMS_FILE)).toBe(
    [
      "// Die Wertströme.",
      "",
      'valueStream order_to_cash "Order-to-Cash" {',
      '  stage anfrage "Anfrage"',
      '  stage angebot "Angebot"',
      // A stage without a name in `names` keeps its id as its name.
      '  stage auftrag "auftrag"',
      '  stage planung "planung"',
      '  stage fertigung "fertigung"',
      '  stage versand "versand"',
      '  stage faktura "faktura"',
      '  stage zahlung "Zahlung"',
      "}",
      "",
    ].join("\n"),
  );
  const { model, diagnostics } = await compile(files);
  // No error or warning: only one info per stage that no process stands on yet (C4V-VS-005).
  expect(diagnostics.map((diagnostic) => `${diagnostic.code} ${diagnostic.severity}`)).toEqual(
    STARTER_VALUE_STREAM.stages.map(() => "C4V-VS-005 info"),
  );
  expect(model.elements["valueStream:order_to_cash"]).toMatchObject({ name: "Order-to-Cash" });
  for (const id of STARTER_VALUE_STREAM.stages)
    expect(model.elements[`stage:order_to_cash.${id}`], id).toBeDefined();
});
