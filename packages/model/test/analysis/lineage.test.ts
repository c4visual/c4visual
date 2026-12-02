import {
  type CompanyModel,
  type DataKey,
  type LineageMatrixRow,
  lineageMatrix,
  type MasterDataLineage,
  masterDataLineage,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { container, group, iface, masterData, model, module, system } from "../builders";
import { musterMasterData } from "../fixtures/muster-master-data";

function lineageOf(m: CompanyModel, object: DataKey): MasterDataLineage {
  const found = masterDataLineage(m).find((l) => l.object === object);
  if (found === undefined) throw new Error(`No lineage for ${object}`);
  return found;
}

const systems = (...ids: string[]) => ids.map((id) => system(id));

describe("masterDataLineage on the example's master data", () => {
  const m = musterMasterData();

  test("lists every object by key", () => {
    expect(masterDataLineage(m).map((l) => l.object)).toEqual([
      "data:arbeitsplan",
      "data:kunde",
      "data:lieferant",
      "data:material",
      "data:stueckliste",
    ]);
  });

  test("Materialstamm: PLM leads Konstruktion, ERP the rest; MES, WMS, webshop consume", () => {
    const material = lineageOf(m, "data:material");
    expect(material.owner).toBe("org:produktion");
    expect(
      material.groups.map((g) => ({
        data: g.data,
        leading: g.leading,
        maintainedBy: g.maintainedBy,
      })),
    ).toEqual([
      {
        data: "data:material.dispo",
        leading: [{ element: "element:erp", system: "element:erp", local: false }],
        maintainedBy: ["org:produktion"],
      },
      {
        data: "data:material.einkauf",
        leading: [{ element: "element:erp", system: "element:erp", local: false }],
        maintainedBy: ["org:einkauf"],
      },
      {
        data: "data:material.konstruktion",
        leading: [{ element: "element:plm", system: "element:plm", local: false }],
        maintainedBy: ["org:konstruktion"],
      },
      {
        data: "data:material.vertrieb",
        leading: [{ element: "element:erp", system: "element:erp", local: false }],
        maintainedBy: ["org:vertrieb"],
      },
    ]);
    expect(material.groups.every((g) => !g.implicit)).toBe(true);
    // Object level: "consumes at least one group". The webshop gets just Vertrieb, by hand.
    expect(material.consumers).toEqual([
      {
        element: "element:mes",
        system: "element:mes",
        status: "interface",
        interfaces: ["interface:erp_mes_fa"],
      },
      {
        element: "element:webshop",
        system: "element:webshop",
        status: "manual",
        interfaces: ["interface:erp_webshop_preise"],
      },
      {
        element: "element:wms",
        system: "element:wms",
        status: "interface",
        interfaces: ["interface:erp_wms"],
      },
    ]);
    expect(material.gaps).toEqual([]);
  });

  test("a group receives interfaces carrying the group or the whole object", () => {
    const material = lineageOf(m, "data:material");
    const vertrieb = material.groups.find((g) => g.data === "data:material.vertrieb");
    expect(vertrieb?.receivers).toEqual([
      {
        element: "element:mes",
        system: "element:mes",
        interface: "interface:erp_mes_fa",
        endpoint: "target",
        carries: ["data:material"],
        manual: false,
      },
      {
        element: "element:webshop",
        system: "element:webshop",
        interface: "interface:erp_webshop_preise",
        endpoint: "target",
        carries: ["data:material.vertrieb"],
        manual: true,
      },
      {
        element: "element:wms",
        system: "element:wms",
        interface: "interface:erp_wms",
        endpoint: "target",
        carries: ["data:material"],
        manual: false,
      },
    ]);
    const konstruktion = material.groups.find((g) => g.data === "data:material.konstruktion");
    expect(konstruktion?.consumers).toEqual([
      {
        element: "element:erp",
        system: "element:erp",
        status: "interface",
        interfaces: ["interface:plm_erp_freigabe"],
      },
    ]);
    expect(konstruktion?.receivers.map((r) => r.interface)).toEqual([
      "interface:erp_mes_fa",
      "interface:erp_wms",
      "interface:plm_erp_freigabe",
    ]);
  });

  test("the object receives interfaces carrying the object or any group", () => {
    expect(lineageOf(m, "data:material").receivers.map((r) => [r.interface, r.carries])).toEqual([
      ["interface:erp_mes_fa", ["data:material"]],
      ["interface:erp_webshop_preise", ["data:material.vertrieb"]],
      ["interface:erp_wms", ["data:material"]],
      ["interface:plm_erp_freigabe", ["data:material.konstruktion"]],
    ]);
  });

  test("Kundenstamm: the webshop is the only gap", () => {
    const kunde = lineageOf(m, "data:kunde");
    expect(
      kunde.groups.map((g) => [g.data, g.consumers.map((c) => [c.element, c.status])]),
    ).toEqual([
      ["data:kunde.kaufmaennisch", [["element:crm", "interface"]]],
      ["data:kunde.kontakt", [["element:erp", "interface"]]],
    ]);
    expect(kunde.consumers).toEqual([
      { element: "element:webshop", system: "element:webshop", status: "missing", interfaces: [] },
    ]);
    expect(kunde.gaps).toEqual([{ data: "data:kunde", consumer: "element:webshop" }]);
    expect(masterDataLineage(m).flatMap((l) => l.gaps)).toEqual(kunde.gaps);
  });

  test("an object without groups has one implicit group addressed by the object", () => {
    const arbeitsplan = lineageOf(m, "data:arbeitsplan");
    expect(arbeitsplan).toEqual({
      object: "data:arbeitsplan",
      groups: [
        {
          data: "data:arbeitsplan",
          implicit: true,
          leading: [{ element: "element:erp", system: "element:erp", local: false }],
          maintainedBy: ["org:produktion"],
          consumers: [
            {
              element: "element:mes",
              system: "element:mes",
              status: "interface",
              interfaces: ["interface:erp_mes_fa"],
            },
          ],
          receivers: [
            {
              element: "element:mes",
              system: "element:mes",
              interface: "interface:erp_mes_fa",
              endpoint: "target",
              carries: ["data:arbeitsplan"],
              manual: false,
            },
          ],
        },
      ],
      consumers: [],
      receivers: [
        {
          element: "element:mes",
          system: "element:mes",
          interface: "interface:erp_mes_fa",
          endpoint: "target",
          carries: ["data:arbeitsplan"],
          manual: false,
        },
      ],
      gaps: [],
    });
  });

  test("undeclared receivers show up, including local manual interfaces", () => {
    expect(lineageOf(m, "data:lieferant").receivers.map((r) => [r.element, r.manual])).toEqual([
      ["element:einkauf.lieferantenbewertung", true],
      ["element:dms", false],
    ]);
  });

  test("bidirectional interfaces deliver to both ends", () => {
    const stueckliste = lineageOf(m, "data:stueckliste");
    const konstruktion = stueckliste.groups.find((g) => g.data === "data:stueckliste.konstruktion");
    expect(konstruktion?.receivers.map((r) => [r.interface, r.endpoint, r.element])).toEqual([
      ["interface:cad_plm", "target", "element:plm"],
      ["interface:cad_plm", "source", "element:cad"],
      ["interface:plm_erp_freigabe", "target", "element:erp"],
    ]);
    // Object-level consumer MES gets the Fertigungsstückliste.
    expect(stueckliste.consumers.map((c) => [c.element, c.interfaces])).toEqual([
      ["element:mes", ["interface:erp_mes_fa"]],
    ]);
  });

  test("is plain JSON", () => {
    const lineage = masterDataLineage(m);
    expect(JSON.parse(JSON.stringify(lineage))).toStrictEqual(lineage);
  });
});

describe("masterDataLineage matching rules", () => {
  test("a group consumer is not served by an interface carrying only a sibling group", () => {
    const m = model(
      systems("erp", "plm", "mes"),
      masterData("material"),
      group("material.konstruktion", { leading: "plm" }),
      group("material.dispo", { leading: "erp", consumers: ["mes"] }),
      iface("erp_mes", "erp", "mes", { carries: ["material.konstruktion"] }),
    );
    expect(lineageOf(m, "data:material").gaps).toEqual([
      { data: "data:material.dispo", consumer: "element:mes" },
    ]);
  });

  test("the middleware receives the data passing through", () => {
    const m = model(
      systems("erp", "edi", "crm"),
      masterData("kunde", { leading: "crm", consumers: ["edi"] }),
      iface("crm_erp", "crm", "erp", { middleware: "edi", carries: ["kunde"] }),
    );
    const kunde = lineageOf(m, "data:kunde");
    expect(kunde.groups[0]?.receivers.map((r) => [r.endpoint, r.element])).toEqual([
      ["target", "element:erp"],
      ["middleware", "element:edi"],
    ]);
    expect(kunde.groups[0]?.consumers[0]?.status).toBe("interface");
    expect(kunde.gaps).toEqual([]);
  });

  test("consumers and receivers are compared at system level", () => {
    const m = model(
      systems("erp", "plm", "mes"),
      module("erp.pps"),
      container("mes.app"),
      masterData("material", { leading: "plm", consumers: ["erp.pps", "mes"] }),
      iface("plm_erp", "plm", "erp", { carries: ["material"] }),
      iface("plm_mes", "plm", "mes.app", { carries: ["material"] }),
    );
    expect(lineageOf(m, "data:material").groups[0]?.consumers).toEqual([
      {
        element: "element:erp.pps",
        system: "element:erp",
        status: "interface",
        interfaces: ["interface:plm_erp"],
      },
      {
        element: "element:mes",
        system: "element:mes",
        status: "interface",
        interfaces: ["interface:plm_mes"],
      },
    ]);
  });

  test("a consumer inside a leading system needs no interface", () => {
    const m = model(
      systems("erp", "plm"),
      module("erp.einkauf"),
      module("erp.pps"),
      masterData("material", { consumers: ["erp"] }),
      group("material.konstruktion", { leading: "plm" }),
      group("material.dispo", { leading: "erp.einkauf", consumers: ["erp.pps"] }),
    );
    const material = lineageOf(m, "data:material");
    expect(material.groups.find((g) => g.data === "data:material.dispo")?.consumers).toEqual([
      { element: "element:erp.pps", system: "element:erp", status: "internal", interfaces: [] },
    ]);
    expect(material.consumers).toEqual([
      { element: "element:erp", system: "element:erp", status: "internal", interfaces: [] },
    ]);
    expect(material.gaps).toEqual([]);
  });

  test("one non-manual interface is enough; manual-only is reported as manual", () => {
    const m = model(
      systems("erp", "webshop", "crm"),
      masterData("kunde", { leading: "crm", consumers: ["webshop", "erp"] }),
      iface("crm_webshop_excel", "crm", "webshop", { protocol: "manual", carries: ["kunde"] }),
      iface("crm_erp", "crm", "erp", { protocol: "rest", carries: ["kunde"] }),
      iface("crm_erp_excel", "crm", "erp", { protocol: "manual", carries: ["kunde"] }),
    );
    expect(
      lineageOf(m, "data:kunde").groups[0]?.consumers.map((c) => [c.element, c.status]),
    ).toEqual([
      ["element:erp", "interface"],
      ["element:webshop", "manual"],
    ]);
  });

  test("marks local leading systems, including parts of local systems", () => {
    const m = model(
      system("einkauf.bewertung", { local: true }),
      module("einkauf.bewertung.auswertung", { local: true }),
      masterData("lieferant"),
      group("lieferant.bewertung", { leading: "einkauf.bewertung.auswertung" }),
    );
    expect(lineageOf(m, "data:lieferant").groups[0]?.leading).toEqual([
      {
        element: "element:einkauf.bewertung.auswertung",
        system: "element:einkauf.bewertung",
        local: true,
      },
    ]);
  });

  test("dedupes repeated references and keeps every distinct leading system", () => {
    const m = model(
      systems("erp", "plm", "mes"),
      masterData("material", {
        leading: ["plm", "erp", "plm"],
        maintainedBy: ["produktion", "konstruktion", "produktion"],
        consumers: ["mes", "mes"],
      }),
    );
    const group = lineageOf(m, "data:material").groups[0];
    expect(group?.leading.map((l) => l.element)).toEqual(["element:erp", "element:plm"]);
    expect(group?.maintainedBy).toEqual(["org:konstruktion", "org:produktion"]);
    expect(group?.consumers.map((c) => c.element)).toEqual(["element:mes"]);
  });

  test("ignores object-level leading and maintainedBy next to groups (C4V-MD-005)", () => {
    const m = model(
      systems("erp", "plm"),
      masterData("material", { leading: "erp", maintainedBy: ["produktion"] }),
      group("material.konstruktion", { leading: "plm" }),
    );
    const material = lineageOf(m, "data:material");
    expect(material.groups.map((g) => [g.data, g.leading.map((l) => l.element)])).toEqual([
      ["data:material.konstruktion", ["element:plm"]],
    ]);
  });

  test("keeps unresolved references, without failing", () => {
    const m = model(
      systems("erp"),
      masterData("material", { leading: "pml", consumers: ["mes"] }),
      iface("erp_mes", "erp", "mes", { carries: ["material"] }),
    );
    const material = lineageOf(m, "data:material");
    expect(material.groups[0]?.leading).toEqual([
      { element: "element:pml", system: "element:pml", local: false },
    ]);
    expect(material.groups[0]?.consumers[0]?.status).toBe("interface");
  });

  test("does not depend on the order of references", () => {
    const build = (reverse: boolean) => {
      const order = <T>(values: T[]) => (reverse ? [...values].reverse() : values);
      return model(
        order([...systems("erp", "plm", "mes", "wms")]),
        masterData("material", { consumers: order(["wms", "mes"]) }),
        group("material.dispo", { leading: "erp", maintainedBy: order(["einkauf", "produktion"]) }),
        group("material.konstruktion", { leading: "plm" }),
        iface("erp_all", "erp", "wms", {
          carries: order(["material.konstruktion", "material", "material.dispo"]),
        }),
        iface("erp_mes", "erp", "mes", { carries: order(["material.dispo"]) }),
      );
    };
    expect(masterDataLineage(build(true))).toEqual(masterDataLineage(build(false)));
    expect(lineageOf(build(true), "data:material").receivers[0]?.carries).toEqual([
      "data:material",
      "data:material.dispo",
      "data:material.konstruktion",
    ]);
  });
});

describe("lineageMatrix", () => {
  test("projects the example's master data onto objects/groups × systems", () => {
    const matrix = lineageMatrix(masterDataLineage(musterMasterData()));
    expect(matrix.systems).toEqual([
      "element:crm",
      "element:dms",
      "element:erp",
      "element:mes",
      "element:plm",
      "element:webshop",
      "element:wms",
    ]);
    const compact = (row: LineageMatrixRow) => [
      row.data,
      row.level,
      row.cells.map((c) => `${c.system.slice("element:".length)}=${c.kind}`).join(" "),
    ];
    expect(matrix.rows.map(compact)).toEqual([
      ["data:arbeitsplan", "object", "erp=leading mes=consumer"],
      ["data:kunde", "object", "webshop=consumerMissing"],
      ["data:kunde.kaufmaennisch", "group", "crm=consumer erp=leading"],
      ["data:kunde.kontakt", "group", "crm=leading erp=consumer"],
      ["data:lieferant", "object", "dms=consumer erp=leading"],
      ["data:material", "object", "mes=consumer webshop=consumerManual wms=consumer"],
      ["data:material.dispo", "group", "erp=leading"],
      ["data:material.einkauf", "group", "erp=leading"],
      ["data:material.konstruktion", "group", "erp=consumer plm=leading"],
      ["data:material.vertrieb", "group", "erp=leading"],
      ["data:stueckliste", "object", "mes=consumer"],
      ["data:stueckliste.fertigung", "group", "erp=leading"],
      ["data:stueckliste.konstruktion", "group", "erp=consumer plm=leading"],
    ]);
    expect(matrix.rows.every((r) => r.object === r.data.split(".")[0])).toBe(true);
  });

  test("rows carry maintaining departments, cells the declared elements and interfaces", () => {
    const matrix = lineageMatrix(masterDataLineage(musterMasterData()));
    const row = (data: string) => matrix.rows.find((r) => r.data === data);
    expect(row("data:material")?.maintainedBy).toEqual([]);
    expect(row("data:material.konstruktion")).toEqual({
      data: "data:material.konstruktion",
      object: "data:material",
      level: "group",
      maintainedBy: ["org:konstruktion"],
      cells: [
        {
          system: "element:erp",
          kind: "consumer",
          leading: [],
          consumers: ["element:erp"],
          interfaces: ["interface:plm_erp_freigabe"],
        },
        {
          system: "element:plm",
          kind: "leading",
          leading: ["element:plm"],
          consumers: [],
          interfaces: [],
        },
      ],
    });
    expect(row("data:arbeitsplan")?.maintainedBy).toEqual(["org:produktion"]);
  });

  test("collapses modules into their system's column; leading wins over consumer", () => {
    const m = model(
      systems("erp", "plm"),
      module("erp.einkauf"),
      module("erp.pps"),
      masterData("material", { consumers: ["erp.einkauf"] }),
      group("material.dispo", { leading: "erp.pps", consumers: ["erp.einkauf"] }),
      group("material.konstruktion", { leading: "plm" }),
    );
    const matrix = lineageMatrix(masterDataLineage(m));
    expect(matrix.systems).toEqual(["element:erp", "element:plm"]);
    expect(matrix.rows.map((r) => [r.data, r.cells])).toEqual([
      [
        "data:material",
        [
          // Internal object-level consumer: the ERP leads a group.
          {
            system: "element:erp",
            kind: "consumer",
            leading: [],
            consumers: ["element:erp.einkauf"],
            interfaces: [],
          },
        ],
      ],
      [
        "data:material.dispo",
        [
          {
            system: "element:erp",
            kind: "leading",
            leading: ["element:erp.pps"],
            consumers: ["element:erp.einkauf"],
            interfaces: [],
          },
        ],
      ],
      [
        "data:material.konstruktion",
        [
          {
            system: "element:plm",
            kind: "leading",
            leading: ["element:plm"],
            consumers: [],
            interfaces: [],
          },
        ],
      ],
    ]);
  });

  test("is empty without master data", () => {
    expect(lineageMatrix(masterDataLineage(model(system("erp"))))).toEqual({
      systems: [],
      rows: [],
    });
  });
});
