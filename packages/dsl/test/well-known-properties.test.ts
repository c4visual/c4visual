import { merge } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { propertyValueDiagnostics } from "../src/index.js";
import { build } from "./build-helpers.js";
import { summary } from "./link-helpers.js";
import { type LspWorkspace, lspWorkspace } from "./lsp-helpers.js";

// The well-known properties (spec §5): `properties` keys typed by convention. A malformed
// value is C4V-VAL-005, a value outside the built-in values C4V-VAL-006; a declared scale of the
// key replaces the built-in check (C4V-VAL-003). Completion offers the keys and values.

/** The property value findings of the files (after the merge, as the engine runs them). */
async function findings(files: Readonly<Record<string, string>>): Promise<unknown[]> {
  const built = await build(files);
  const { model } = merge(built.partials);
  return summary(propertyValueDiagnostics(built.workspace.files, model));
}

const system = (properties: string) => `system erp "ERP" { properties { ${properties} } }`;

describe("C4V-VAL-005: a malformed date or number", () => {
  test("a date key needs YYYY-MM-DD, at the value, targeting the element", async () => {
    expect(await findings({ "catalog/s.c4v": system(`contract_end "31.12.2028"`) })).toEqual([
      {
        code: "C4V-VAL-005",
        params: { value: "31.12.2028", property: "contract_end", valueFormat: "date" },
        at: "catalog/s.c4v:0:45",
        target: "element:erp",
      },
    ]);
    expect(
      await findings({
        "catalog/s.c4v": system(
          `contract_end "2028-12-31" lifecycle_until "2027-02-30" vendor_support_until "2030-06-30"`,
        ),
      }),
    ).toEqual([
      expect.objectContaining({
        code: "C4V-VAL-005",
        params: { value: "2027-02-30", property: "lifecycle_until", valueFormat: "date" },
      }),
    ]);
  });

  test("whole numbers and numbers", async () => {
    const found = await findings({
      "catalog/s.c4v": system(
        `notice_period_months "drei" users "1.5" cost_per_year "48.000,00" "cost_per_year" "1"`,
      ),
    });
    expect(found).toEqual([
      expect.objectContaining({
        params: { value: "drei", property: "notice_period_months", valueFormat: "integer" },
      }),
      expect.objectContaining({
        params: { value: "1.5", property: "users", valueFormat: "integer" },
      }),
      expect.objectContaining({
        params: { value: "48.000,00", property: "cost_per_year", valueFormat: "number" },
      }),
    ]);
    expect(
      await findings({
        "catalog/s.c4v": system(`notice_period_months "3" users "250" cost_per_year "1250.50"`),
      }),
    ).toEqual([]);
  });
});

describe("C4V-VAL-006: a value outside the built-in values", () => {
  test("names the built-in values and suggests the closest one", async () => {
    expect(await findings({ "catalog/s.c4v": system(`lifecycle "activ"`) })).toEqual([
      {
        code: "C4V-VAL-006",
        params: {
          value: "activ",
          property: "lifecycle",
          expected: ["planned", "active", "phase_out", "end_of_life"],
          suggestion: "active",
        },
        at: "catalog/s.c4v:0:42",
        target: "element:erp",
      },
    ]);
    const hosting = await findings({ "catalog/s.c4v": system(`hosting "keller" disposition "x"`) });
    expect(hosting.map((item) => (item as { code: string }).code)).toEqual([
      "C4V-VAL-006",
      "C4V-VAL-006",
    ]);
  });

  test("the German words of criticality are aliases; free text keys take anything", async () => {
    expect(
      await findings({
        "catalog/s.c4v": system(
          `criticality "hoch" lifecycle "end_of_life" hosting "saas" disposition "migrate" business_owner "Leitung Vertrieb" it_owner ""`,
        ),
      }),
    ).toEqual([]);
    expect(await findings({ "catalog/s.c4v": system(`criticality "hoh"`) })).toEqual([
      expect.objectContaining({
        code: "C4V-VAL-006",
        params: expect.objectContaining({ suggestion: "hoch" }),
      }),
    ]);
  });

  test("a declared scale of the key replaces the built-in values (C4V-VAL-003)", async () => {
    const files = {
      "catalog/scales.c4v": `propertyScale lifecycle "neu", "im Betrieb", "alt"`,
      "catalog/s.c4v": `system erp "ERP" { properties { lifecycle "im Betrieb" } }\nsystem crm "CRM" { properties { lifecycle "active" } }`,
    };
    expect(await findings(files)).toEqual([
      expect.objectContaining({
        code: "C4V-VAL-003",
        params: expect.objectContaining({ value: "active", property: "lifecycle" }),
        target: "element:crm",
      }),
    ]);
  });
});

describe("who answers for a process", () => {
  test("whatever a workspace has written there already stays without a finding", async () => {
    const long = "Leitung ".repeat(80);
    for (const value of ["Leitung Einkauf", "Eva Beispiel", "", " ", "?", long])
      expect(
        await findings({
          "departments/v/v.c4v": `department v "V" { process p "P" { properties { business_owner "${value}" } } }`,
        }),
        value,
      ).toEqual([]);
    // Written with another letter it is a free property, as before.
    expect(
      await findings({
        "departments/v/v.c4v": `department v "V" { process p "P" { properties { Business_Owner "x" } } }`,
      }),
    ).toEqual([]);
  });
});

describe("where the keys are well-known", () => {
  test("only on their kinds: elsewhere the key is a free property", async () => {
    expect(
      await findings({
        "catalog/org.c4v": `company c "C" { properties { lifecycle "x" contract_end "bald" } }`,
        "catalog/data.c4v": `masterData material "Material" { properties { criticality "sehr" } }`,
        "catalog/cap.c4v": `capability vertrieb "Vertrieb" { properties { hosting "x" cost_per_year "viel" criticality "sehr" } }`,
        "departments/it/it.c4v": `department it "IT" { properties { users "viele" } }`,
      }),
    ).toEqual([
      expect.objectContaining({
        code: "C4V-VAL-006",
        params: expect.objectContaining({ property: "criticality", value: "sehr" }),
        target: "capability:vertrieb",
      }),
    ]);
  });

  test("modules, interfaces, assets and local systems are checked as themselves", async () => {
    const found = await findings({
      "catalog/s.c4v": `system erp "ERP" { module pps "PPS" { properties { users "x" contract_end "x" } } }
system mes "MES"
interface erp_mes erp -> mes "Aufträge" { properties { lifecycle "x" hosting "x" } }
asset presse "Presse" { properties { vendor_support_until "x" users "x" } }`,
      "departments/it/it.c4v": `department it "IT" { local system liste "Liste" { properties { lifecycle "x" } } }`,
    });
    expect(
      found.map((item) => {
        const { code, params, target } = item as {
          code: string;
          params: { property: string };
          target: string;
        };
        return `${code} ${params.property} ${target}`;
      }),
    ).toEqual([
      "C4V-VAL-005 users element:erp.pps",
      "C4V-VAL-006 lifecycle interface:erp_mes",
      "C4V-VAL-005 vendor_support_until element:presse",
      "C4V-VAL-006 lifecycle element:it.liste",
    ]);
  });

  test("a process's lifecycle is checked (spec 1.3, #272); its steps' properties stay free", async () => {
    const found = await findings({
      "departments/v/v.c4v": `department v "V" {
  process p "P" {
    properties { lifecycle "archiviert" lifecycle_until "bald" criticality "x" }
    step s "S" { properties { lifecycle "x" } }
  }
  process q "Q" { properties { lifecycle "end_of_life" lifecycle_until "2026-06-30" } }
}`,
    });
    expect(
      found.map((item) => {
        const { code, params, target } = item as {
          code: string;
          params: { property: string; suggestion?: string };
          target: string;
        };
        return `${code} ${params.property} ${target}`;
      }),
    ).toEqual(["C4V-VAL-006 lifecycle process:p", "C4V-VAL-005 lifecycle_until process:p"]);
  });

  test("a process's review status is checked (#402, #424); on a system it is free", async () => {
    const found = await findings({
      "departments/v/v.c4v": `department v "V" {
  process p "P" { properties { review_status "abgestimmt" } }
  process q "Q" { properties { review_status "in_review" } }
}`,
      "catalog/s.c4v": 'system s "S" { properties { review_status "abgestimmt" } }',
    });
    expect(
      found.map((item) => {
        const { code, params, target } = item as {
          code: string;
          params: { property: string; expected?: readonly string[] };
          target: string;
        };
        return { code, property: params.property, target, expected: params.expected };
      }),
    ).toEqual([
      {
        code: "C4V-VAL-006",
        property: "review_status",
        target: "process:p",
        expected: ["draft", "in_review", "approved", "rework"],
      },
    ]);
  });

  test("only the first value of a key counts, as for scales", async () => {
    expect(
      await findings({ "catalog/s.c4v": system(`lifecycle "active" lifecycle "kaputt"`) }),
    ).toEqual([]);
  });
});

describe("completion inside properties", () => {
  let workspace: LspWorkspace;

  beforeAll(async () => {
    workspace = await lspWorkspace({
      "catalog/scales.c4v": `propertyScale criticality "niedrig", "mittel", "hoch"`,
      "catalog/org.c4v": `company muster "Muster GmbH"`,
    });
  });

  async function labelsAt(text: string, file = "catalog/probe.c4v"): Promise<string[]> {
    await workspace.write(file, text);
    return (await workspace.completion(file)).map((item) => item.label);
  }

  test("at a key: the well-known keys of the kind, without the ones already set", async () => {
    expect(await labelsAt(`system erp "ERP" { properties { <|> } }`)).toEqual([
      "lifecycle",
      "lifecycle_until",
      "criticality",
      "hosting",
      "business_owner",
      "it_owner",
      "vendor_support_until",
      "contract_end",
      "notice_period_months",
      "cost_per_year",
      "users",
      "disposition",
    ]);
    expect(
      await labelsAt(
        `system erp "ERP" { properties { lifecycle "active" hosting "saas" <|> } }\nsystem crm "CRM"`,
      ),
    ).toEqual([
      "lifecycle_until",
      "criticality",
      "business_owner",
      "it_owner",
      "vendor_support_until",
      "contract_end",
      "notice_period_months",
      "cost_per_year",
      "users",
      "disposition",
    ]);
    expect(await labelsAt(`capability vertrieb "Vertrieb" { properties { <|> } }`)).toEqual([
      "lifecycle",
      "lifecycle_until",
      "criticality",
      "business_owner",
    ]);
  });

  test("a process offers its lifecycle and review status keys and values, a step's properties nothing", async () => {
    const file = "departments/v/v.c4v";
    expect(
      await labelsAt(`department v "V" { process p "P" { properties { <|> } } }`, file),
    ).toEqual(["lifecycle", "lifecycle_until", "business_owner", "review_status"]);
    expect(
      await labelsAt(`department v "V" { process p "P" { properties { lifecycle <|> } } }`, file),
    ).toEqual(['"planned"', '"active"', '"phase_out"', '"end_of_life"']);
    expect(
      await labelsAt(
        `department v "V" { process p "P" { properties { review_status <|> } } }`,
        file,
      ),
    ).toEqual(['"draft"', '"in_review"', '"approved"', '"rework"']);
    expect(
      await labelsAt(
        `department v "V" { process p "P" { step s "S" { properties { <|> } } } }`,
        file,
      ),
    ).toEqual([]);
  });

  test("a typed prefix narrows the keys", async () => {
    expect(await labelsAt(`system erp "ERP" { properties { life<|> } }`)).toEqual([
      "lifecycle",
      "lifecycle_until",
    ]);
  });

  test("at the value of a value key: the built-in values, or the declared scale's", async () => {
    expect(await labelsAt(`system erp "ERP" { properties { lifecycle <|> } }`)).toEqual([
      '"planned"',
      '"active"',
      '"phase_out"',
      '"end_of_life"',
    ]);
    expect(await labelsAt(`system erp "ERP" { properties { criticality <|> } }`)).toEqual([
      '"niedrig"',
      '"mittel"',
      '"hoch"',
    ]);
    expect(
      await labelsAt(`system erp "ERP" { properties { lifecycle "active" disposition <|> } }`),
    ).toEqual(['"keep"', '"invest"', '"migrate"', '"retire"']);
  });

  test("dates, numbers, text, free keys and other kinds get nothing", async () => {
    expect(await labelsAt(`system erp "ERP" { properties { contract_end <|> } }`)).toEqual([]);
    expect(await labelsAt(`system erp "ERP" { properties { business_owner <|> } }`)).toEqual([]);
    expect(await labelsAt(`system erp "ERP" { properties { gdpr <|> } }`)).toEqual([]);
    expect(await labelsAt(`company c "C" { properties { <|> } }`)).toEqual([]);
    expect(await labelsAt(`company c "C" { properties { lifecycle <|> } }`)).toEqual([]);
  });
});
