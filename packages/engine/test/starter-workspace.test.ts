import { expect, test } from "vitest";
import { compile, STARTER_ORGANIZATION_FILE, starterWorkspace } from "../src/index";

// `starterWorkspace`: the two files an empty install's first import stands on.

test("c4visual.json and the company compile without a diagnostic", async () => {
  const files = starterWorkspace({
    company: "Müller & Söhne GmbH",
    locale: "de",
    comment: "Das Unternehmen mit seinen Standorten.",
  });
  expect([...files.keys()]).toEqual([STARTER_ORGANIZATION_FILE, "c4visual.json"]);
  expect(files.get("c4visual.json")).toBe('{\n  "dslVersion": "0",\n  "defaultLocale": "de"\n}\n');
  expect(files.get(STARTER_ORGANIZATION_FILE)).toBe(
    [
      "// Das Unternehmen mit seinen Standorten.",
      "",
      'company mueller_soehne_gmbh "Müller & Söhne GmbH" {',
      "}",
      "",
    ].join("\n"),
  );
  const { model, diagnostics } = await compile(files);
  expect(diagnostics).toEqual([]);
  expect(model.elements["org:mueller_soehne_gmbh"]).toMatchObject({
    kind: "company",
    name: "Müller & Söhne GmbH",
  });
});

test("a name that is a keyword, holds quotes or no letters still compiles", async () => {
  for (const [company, id] of [
    ["System", "system_2"],
    ['Die "Firma" \\ Co', "die_firma_co"],
    ["日本", "company_2"],
    ["3M", "company_3m"],
  ] as const) {
    const files = starterWorkspace({ company, locale: "en" });
    expect(files.get(STARTER_ORGANIZATION_FILE)?.startsWith(`company ${id} `), company).toBe(true);
    const { model, diagnostics } = await compile(files);
    expect(diagnostics, company).toEqual([]);
    expect(model.elements[`org:${id}`]).toMatchObject({ kind: "company", name: company });
  }
});
