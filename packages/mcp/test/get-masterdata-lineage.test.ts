import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { compiledExample, connect } from "./helpers";

// The example is compiled once for the file before the first test: on a loaded CI
// runner the first case would otherwise pay for it, and no test gets a higher timeout.
beforeAll(async () => {
  await compiledExample();
});

const session = await connect();
afterAll(() => session.close());

describe("get_masterdata_lineage", () => {
  test("the overview lists every object with its groups and leading systems", async () => {
    const { json } = await session.call("get_masterdata_lineage");
    expect(json.objects.map((object: { key: string }) => object.key)).toEqual([
      "data:arbeitsplan",
      "data:kunde",
      "data:lieferant",
      "data:material",
      "data:stueckliste",
    ]);
    const material = json.objects.find((object: { key: string }) => object.key === "data:material");
    expect(material).toEqual({
      key: "data:material",
      owner: "org:produktion",
      groups: [
        { data: "data:material.dispo", leading: ["element:erp"], consumers: [] },
        { data: "data:material.einkauf", leading: ["element:erp"], consumers: [] },
        {
          data: "data:material.konstruktion",
          leading: ["element:plm"],
          consumers: ["element:erp"],
        },
        { data: "data:material.vertrieb", leading: ["element:erp"], consumers: [] },
      ],
      consumers: ["element:mes", "element:webshop", "element:wms"],
    });
    const kunde = json.objects.find((object: { key: string }) => object.key === "data:kunde");
    expect(kunde.gaps).toBe(1);
    expect(json.names["data:material.konstruktion"]).toBe("Konstruktionsdaten");
  });

  test("Materialstamm: PLM leads Konstruktionsdaten, the webshop only gets data by hand", async () => {
    const { json } = await session.call("get_masterdata_lineage", { data: "material" });
    expect(json.object).toBe("data:material");
    expect(
      Object.fromEntries(
        json.groups.map((group: { data: string; leading: { element: string }[] }) => [
          group.data,
          group.leading.map((leading) => leading.element),
        ]),
      ),
    ).toEqual({
      "data:material.dispo": ["element:erp"],
      "data:material.einkauf": ["element:erp"],
      "data:material.konstruktion": ["element:plm"],
      "data:material.vertrieb": ["element:erp"],
    });
    expect(json.consumers).toEqual([
      { element: "element:mes", status: "interface", interfaces: ["interface:erp_mes_fa"] },
      {
        element: "element:webshop",
        status: "manual",
        interfaces: ["interface:erp_webshop_preise"],
      },
      { element: "element:wms", status: "interface", interfaces: ["interface:erp_wms"] },
    ]);
    expect(json.gaps).toEqual([]);
    expect(json).not.toHaveProperty("diagnostics");
  });

  test("Kundenstamm: the webshop gap comes with C4V-MD-003", async () => {
    const { json } = await session.call("get_masterdata_lineage", { data: "data:kunde" });
    expect(json.gaps).toEqual([{ data: "data:kunde", consumer: "element:webshop" }]);
    expect(json.consumers).toEqual([
      { element: "element:webshop", status: "missing", interfaces: [] },
    ]);
    expect(json.diagnostics.map((d: { code: string }) => d.code)).toEqual(["C4V-MD-003"]);
  });

  test("a group key focuses on that group", async () => {
    const { json } = await session.call("get_masterdata_lineage", { data: "kunde.kontakt" });
    expect(json.focus).toBe("data:kunde.kontakt");
    expect(json.groups).toEqual([
      {
        data: "data:kunde.kontakt",
        leading: [{ element: "element:crm" }],
        maintainedBy: ["org:vertrieb"],
        consumers: [
          { element: "element:erp", status: "interface", interfaces: ["interface:crm_erp_kunde"] },
        ],
        receivers: [
          { element: "element:erp", interface: "interface:crm_erp_kunde", endpoint: "target" },
        ],
      },
    ]);
  });

  test("an object without groups has one implicit group", async () => {
    const { json } = await session.call("get_masterdata_lineage", { data: "arbeitsplan" });
    expect(json.groups).toHaveLength(1);
    expect(json.groups[0]).toMatchObject({ data: "data:arbeitsplan", implicit: true });
  });

  test("only Stammdaten are accepted", async () => {
    const transaction = await session.call("get_masterdata_lineage", { data: "angebot" });
    expect(transaction.json.error.code).toBe("wrong_kind");
    const system = await session.call("get_masterdata_lineage", { data: "element:erp" });
    expect(system.json.error.code).toBe("wrong_kind");
  });
});
