import { merge, runRules } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  buildPartialModel,
  buildPartialModels,
  linkWorkspace,
  propertyValueDiagnostics,
} from "../src/index.js";
import { resolveRelativePath } from "../src/model-builder.js";
import { at, type Built, build, buildClean, elementOf, elementsOf } from "./build-helpers.js";
import { only } from "./link-helpers.js";

// The AST → model builder (spec §14 step 3), construct by construct (spec §6–§13). The snapshots of
// the example workspace are in `model-builder-example.test.ts`.

const ORGANIZATION = `company muster "Muster GmbH" {
  legalEntity mm "MM GmbH"
  site werk_a "Werk A" {
    city "Musterstadt"
    legalEntity mm
  }
  site werk_b "Werk B"
}`;

/**
 * Like `buildClean`, but the closed-set values in `dropped` (as written, in source order) are
 * reported as C4V-VAL-001 and nothing else: the builder drops them.
 */
async function buildDropping(
  files: Readonly<Record<string, string>>,
  dropped: readonly string[],
): Promise<Built> {
  const built = await build(files);
  expect(built.workspace.diagnostics.map((d) => `${d.code} ${String(d.params.value)}`)).toEqual(
    dropped.map((value) => `C4V-VAL-001 ${value}`),
  );
  return built;
}

/** Departments referenced by the fixtures (`owner it`, `maintainedBy produktion`, …). */
const DEPARTMENTS = {
  "departments/it/it.c4v": 'department it "IT" {}',
  "departments/produktion/produktion.c4v": 'department produktion "Produktion" {}',
  "departments/einkauf/einkauf.c4v": 'department einkauf "Einkauf" {}',
};

const SYSTEMS = `system erp "ERP" {
  module vertrieb "Vertrieb"
}
system mes "MES" { category mes }
system wms "WMS" { category wms }
system edi "EDI" {}
system crm "CRM" {}`;

describe("organization and actors (spec §6)", () => {
  test("company, legal entities and sites", async () => {
    const built = await buildClean({ "catalog/organization.c4v": ORGANIZATION });
    expect(elementsOf(built).map((element) => [element.kind, element.key, element.name])).toEqual([
      ["company", "org:muster", "Muster GmbH"],
      ["legalEntity", "org:mm", "MM GmbH"],
      ["site", "org:werk_a", "Werk A"],
      ["site", "org:werk_b", "Werk B"],
    ]);
    const werk_a = elementOf(built, "org:werk_a", "site");
    expect(werk_a).toMatchObject({ id: "werk_a", city: "Musterstadt", legalEntity: "org:mm" });
    expect(elementOf(built, "org:werk_b", "site")).not.toHaveProperty("city");
  });

  test("actor with uses and a purpose for every target of the statement", async () => {
    const built = await buildClean({
      "catalog/actors.c4v": 'actor kunde "Kunde" {\n  uses erp, crm "Bestellen"\n  uses mes\n}',
      "catalog/systems.c4v": SYSTEMS,
    });
    expect(elementOf(built, "element:kunde", "actor").uses).toEqual([
      { target: "element:erp", purpose: "Bestellen" },
      { target: "element:crm", purpose: "Bestellen" },
      { target: "element:mes" },
    ]);
  });
});

describe("systems (spec §7)", () => {
  test("attributes, parts and their parents", async () => {
    const built = await buildClean({
      ...DEPARTMENTS,
      "catalog/organization.c4v": ORGANIZATION,
      "catalog/capabilities.c4v": 'capability planung "Planung"\ncapability fibu "FiBu"',
      "catalog/systems.c4v": `system erp "ERP" {
  category erp
  vendor "Beispiel AG"
  owner it
  level 4
  sites werk_a, werk_b
  supports planung
  module pps "PPS" { supports planung, fibu }
  container app "App" {
    technology "Java"
    component api "API" { technology "REST" }
  }
}
system portal "Portal" { external }`,
    });
    expect(elementOf(built, "element:erp", "system")).toMatchObject({
      category: "erp",
      vendor: "Beispiel AG",
      owner: "org:it",
      level: 4,
      sites: ["org:werk_a", "org:werk_b"],
      supports: ["capability:planung"],
      external: false,
      relationships: [],
    });
    expect(elementOf(built, "element:erp.pps", "module")).toMatchObject({
      id: "pps",
      parent: "element:erp",
      supports: ["capability:planung", "capability:fibu"],
    });
    expect(elementOf(built, "element:erp.app", "container")).toMatchObject({
      parent: "element:erp",
      technology: "Java",
    });
    expect(elementOf(built, "element:erp.app.api", "component")).toMatchObject({
      id: "api",
      parent: "element:erp.app",
      technology: "REST",
    });
    const portal = elementOf(built, "element:portal", "system");
    expect(portal.external).toBe(true);
    expect(portal).not.toHaveProperty("owner");
    expect(portal).not.toHaveProperty("category");
  });

  test("relationships between parts, with the system's provenance at their own range", async () => {
    const built = await buildClean({
      "catalog/systems.c4v": `system erp "ERP" {
  container app "App" { component api "API" }
  container db "DB"
  app -> db "liest" { technology "JDBC" description "d" }
  app.api -> db
}`,
    });
    const [first, second] = elementOf(built, "element:erp", "system").relationships;
    expect(first).toMatchObject({
      source: "element:erp.app",
      target: "element:erp.db",
      label: "liest",
      technology: "JDBC",
      description: "d",
      tags: [],
      properties: {},
    });
    expect(second).toMatchObject({ source: "element:erp.app.api", target: "element:erp.db" });
    expect(second).not.toHaveProperty("label");
    expect(first?.provenance).toMatchObject({ file: "catalog/systems.c4v", local: false });
    expect(
      [first, second].map((r) => r && [at(r.provenance.range), at(r.provenance.selectionRange)]),
    ).toEqual([
      ["3:2-3:57", "3:2-3:11"],
      ["4:2-4:15", "4:2-4:15"],
    ]);
  });

  test("level: declared, else by category (mes/wms → 3, scada → 2, else 4); only 0–4", async () => {
    const built = await buildDropping(
      {
        "catalog/systems.c4v": `system a "A" { category mes }
system b "B" { category wms }
system c "C" { category scada }
system d "D" { category erp }
system e "E" { category eigenbau }
system f "F" {}
system g "G" { category mes level 4 }
system h "H" { category mes level 0 }
system i "I" { category mes level 7 }`,
      },
      ["7"],
    );
    expect(
      elementsOf(built).map((element) => element.kind === "system" && [element.id, element.level]),
    ).toEqual([
      ["a", 3],
      ["b", 3],
      ["c", 2],
      ["d", 4],
      ["e", 4],
      ["f", 4],
      ["g", 4],
      ["h", 0],
      ["i", 3],
    ]);
  });
});

describe("shop floor (spec §11)", () => {
  test("zone and asset attributes", async () => {
    const built = await buildClean({
      "catalog/organization.c4v": ORGANIZATION,
      "catalog/ot.c4v": `zone ot "OT" { site werk_b level 2 }
asset cnc "CNC" { kind machine zone ot vendor "V" }`,
    });
    expect(elementOf(built, "element:ot", "zone")).toMatchObject({ site: "org:werk_b", level: 2 });
    expect(elementOf(built, "element:cnc", "asset")).toMatchObject({
      assetKind: "machine",
      zone: "element:ot",
      level: 1,
      vendor: "V",
    });
  });

  test("asset level: declared, else by kind; no default for `other`, none or unknown kinds", async () => {
    const kinds = [
      "machine",
      "plc",
      "sensor",
      "robot",
      "agv",
      "hmi",
      "scada",
      "terminal",
      "gateway",
      "other",
      "teleporter",
    ];
    const assets = kinds.map((kind) => `asset ${kind}_1 "A" { kind ${kind} }`);
    const built = await buildDropping(
      {
        "catalog/ot.c4v": [
          ...assets,
          'asset plain "A"',
          'asset declared "A" { kind machine level 2 }',
          'asset invalid "A" { kind plc level 5 }',
        ].join("\n"),
      },
      ["teleporter", "5"],
    );
    expect(
      Object.fromEntries(
        elementsOf(built).map((e) => [e.id, e.kind === "asset" && [e.assetKind, e.level]]),
      ),
    ).toEqual({
      machine_1: ["machine", 1],
      plc_1: ["plc", 1],
      sensor_1: ["sensor", 1],
      robot_1: ["robot", 1],
      agv_1: ["agv", 1],
      hmi_1: ["hmi", 2],
      scada_1: ["scada", 2],
      terminal_1: ["terminal", 2],
      gateway_1: ["gateway", 2],
      other_1: ["other", undefined],
      teleporter_1: [undefined, undefined],
      plain: [undefined, undefined],
      declared: ["machine", 2],
      invalid: ["plc", 1],
    });
    expect(elementOf(built, "element:plain", "asset")).not.toHaveProperty("level");
  });
});

describe("Stammdaten and transaction data (spec §8)", () => {
  const files = {
    ...DEPARTMENTS,
    "catalog/systems.c4v": SYSTEMS,
    "catalog/masterdata.c4v": `masterData material "Material" {
  key "Materialnummer"
  owner produktion
  group dispo "Dispo" {
    leading erp
    maintainedBy produktion, einkauf
    consumers mes
    consumers wms
    attributes "a", "b"
    attributes "c"
  }
  consumers wms
}

masterData plan "Arbeitsplan" {
  leading erp
  maintainedBy produktion
  consumers mes
  attributes "Arbeitsgang"
}

masterData mixed "Gemischt" {
  leading erp
  group g "G" { leading mes leading wms }
}

transactionData auftrag "Auftrag" { origin erp.vertrieb }`,
  };

  test("groups are elements of their own with the object as parent", async () => {
    const built = await buildClean(files);
    expect(elementOf(built, "data:material", "masterData")).toMatchObject({
      businessKey: "Materialnummer",
      owner: "org:produktion",
      leadingSystems: [],
      maintainedBy: [],
      consumers: ["element:wms"],
      attributes: [],
    });
    expect(elementOf(built, "data:material.dispo", "attributeGroup")).toMatchObject({
      id: "dispo",
      name: "Dispo",
      parent: "data:material",
      leadingSystems: ["element:erp"],
      maintainedBy: ["org:produktion", "org:einkauf"],
      consumers: ["element:mes", "element:wms"],
      attributes: ["a", "b", "c"],
    });
  });

  test("implicit group: without groups the object-level statements are the object's group", async () => {
    const built = await buildClean(files);
    expect(elementOf(built, "data:plan", "masterData")).toMatchObject({
      leadingSystems: ["element:erp"],
      maintainedBy: ["org:produktion"],
      consumers: ["element:mes"],
      attributes: ["Arbeitsgang"],
    });
    const groupsOfPlan = elementsOf(built).filter(
      (element) => element.kind === "attributeGroup" && element.parent === "data:plan",
    );
    expect(groupsOfPlan).toEqual([]);
  });

  test("the model rules see the implicit group (no MD-001), every `leading` (MD-002) and mixing (MD-005)", async () => {
    const built = await buildClean(files);
    const { model, diagnostics } = merge(built.partials);
    expect(diagnostics).toEqual([]);
    const findings = runRules(model)
      .filter((d) => d.code.startsWith("C4V-MD-00") && d.code !== "C4V-MD-003")
      .map((d) => `${d.code} ${d.target}`);
    expect(findings.sort()).toEqual(["C4V-MD-002 data:mixed.g", "C4V-MD-005 data:mixed"]);
  });

  test("transaction data with origin", async () => {
    const built = await buildClean(files);
    expect(elementOf(built, "data:auftrag", "transactionData")).toMatchObject({
      origin: "element:erp.vertrieb",
    });
  });
});

describe("interfaces (spec §9)", () => {
  test("header, statements and triggers", async () => {
    const built = await buildDropping(
      {
        ...DEPARTMENTS,
        "catalog/systems.c4v": SYSTEMS,
        "catalog/masterdata.c4v":
          'masterData material "M" { leading erp }\ntransactionData fa "FA"',
        "catalog/interfaces.c4v": `interface erp_mes erp -> mes "FA" {
  protocol rest
  format json
  trigger event
  middleware edi
  carries fa, material
  carries material
  owner it
}
interface both erp <-> mes "B" { trigger schedule "alle 15 Minuten" }
interface by_hand erp -> mes "M" { protocol manual trigger manual }
interface on_demand erp.vertrieb -> mes "O" { trigger ondemand protocol eigen format eigen }
interface unknown_trigger erp -> mes "X" { trigger manchmal }`,
      },
      ["manchmal"],
    );
    expect(elementOf(built, "interface:erp_mes", "interface")).toMatchObject({
      source: "element:erp",
      target: "element:mes",
      bidirectional: false,
      protocol: "rest",
      format: "json",
      trigger: { kind: "event" },
      middleware: "element:edi",
      carries: ["data:fa", "data:material", "data:material"],
      owner: "org:it",
    });
    expect(elementOf(built, "interface:both", "interface")).toMatchObject({
      bidirectional: true,
      trigger: { kind: "schedule", schedule: "alle 15 Minuten" },
      carries: [],
    });
    expect(elementOf(built, "interface:by_hand", "interface")).toMatchObject({
      protocol: "manual",
      trigger: { kind: "manual" },
    });
    expect(elementOf(built, "interface:on_demand", "interface")).toMatchObject({
      source: "element:erp.vertrieb",
      protocol: "eigen",
      format: "eigen",
      trigger: { kind: "ondemand" },
    });
    expect(elementOf(built, "interface:unknown_trigger", "interface")).not.toHaveProperty(
      "trigger",
    );
  });
});

describe("capabilities (spec §10)", () => {
  test("nested capabilities keep global ids and point to their parent", async () => {
    const built = await buildClean({
      "catalog/capabilities.c4v": `capability l1 "L1" {
  capability l2 "L2" {
    capability l3 "L3"
  }
  capability l2b "L2b"
}`,
    });
    expect(
      elementsOf(built).map((element) => [
        element.key,
        element.kind === "capability" ? element.parent : "?",
      ]),
    ).toEqual([
      ["capability:l1", undefined],
      ["capability:l2", "capability:l1"],
      ["capability:l3", "capability:l2"],
      ["capability:l2b", "capability:l1"],
    ]);
  });
});

describe("departments (spec §12)", () => {
  test("declaration, roles and department-level uses", async () => {
    const built = await buildClean({
      "catalog/organization.c4v": ORGANIZATION,
      "catalog/systems.c4v": SYSTEMS,
      "departments/gf/gf.c4v": 'department gf "GF" {}',
      "departments/einkauf/einkauf.c4v": `department einkauf "Einkauf" {
  partOf gf
  sites werk_a, werk_b
  description "Einkauf beider Werke"
  role einkaeufer "Einkäufer/in" {
    count 6
    uses erp.vertrieb, crm
  }
  uses erp "Bestellungen"
}`,
    });
    expect(elementOf(built, "org:einkauf", "department")).toMatchObject({
      id: "einkauf",
      name: "Einkauf",
      partOf: "org:gf",
      sites: ["org:werk_a", "org:werk_b"],
      uses: [{ target: "element:erp", purpose: "Bestellungen" }],
      description: "Einkauf beider Werke",
    });
    expect(elementOf(built, "role:einkauf.einkaeufer", "role")).toMatchObject({
      id: "einkaeufer",
      name: "Einkäufer/in",
      department: "org:einkauf",
      count: 6,
      uses: [{ target: "element:erp.vertrieb" }, { target: "element:crm" }],
    });
  });

  test("a block without a display name is a contribution; the merge folds it in", async () => {
    const built = await buildClean({
      "catalog/systems.c4v": SYSTEMS,
      "departments/einkauf/einkauf.c4v": 'department einkauf "Einkauf" {\n  uses erp\n}',
      "departments/einkauf/more.c4v": `department einkauf {
  uses crm "Lieferanten"
  role disponent "Disponent/in"
}`,
    });
    const more = built.partials.find((partial) => partial.file === "departments/einkauf/more.c4v");
    expect(more?.contributions).toEqual([
      {
        department: "org:einkauf",
        sites: [],
        uses: [{ target: "element:crm", purpose: "Lieferanten" }],
        tags: [],
        properties: {},
        provenance: {
          file: "departments/einkauf/more.c4v",
          range: { start: { line: 0, character: 0 }, end: { line: 3, character: 1 } },
          selectionRange: { start: { line: 0, character: 11 }, end: { line: 0, character: 18 } },
          department: "org:einkauf",
          local: false,
        },
      },
    ]);
    expect(more?.elements.map((element) => element.key)).toEqual(["role:einkauf.disponent"]);
    const { model, diagnostics } = merge(built.partials);
    expect(diagnostics).toEqual([]);
    expect(model.elements["org:einkauf"]).toMatchObject({
      uses: [{ target: "element:erp" }, { target: "element:crm", purpose: "Lieferanten" }],
    });
  });

  test("local elements: department-scoped keys, `local`, owner defaults to the department", async () => {
    const built = await buildClean({
      ...DEPARTMENTS,
      "catalog/systems.c4v": `${SYSTEMS}\nsystem catalog_only "Ohne Owner" {}`,
      "departments/einkauf/einkauf.c4v": `department einkauf "Einkauf" {
  local system tool "Tool.xlsx" {
    category spreadsheet
    module bewertung "Bewertung"
  }
  local system owned "Owned" { owner it }
  local masterData liste "Liste" { leading tool }
  local interface export erp -> tool "Export" { carries liste }
  local transactionData notiz "Notiz" { origin tool }
}`,
    });
    const tool = elementOf(built, "element:einkauf.tool", "system");
    expect(tool).toMatchObject({ id: "tool", owner: "org:einkauf", level: 4 });
    expect(tool.provenance).toMatchObject({ department: "org:einkauf", local: true });
    expect(elementOf(built, "element:einkauf.tool.bewertung", "module")).toMatchObject({
      parent: "element:einkauf.tool",
      provenance: { department: "org:einkauf", local: true },
    });
    expect(elementOf(built, "element:einkauf.owned", "system").owner).toBe("org:it");
    expect(elementOf(built, "data:einkauf.liste", "masterData")).toMatchObject({
      owner: "org:einkauf",
      leadingSystems: ["element:einkauf.tool"],
      provenance: { local: true },
    });
    expect(elementOf(built, "interface:einkauf.export", "interface")).toMatchObject({
      source: "element:erp",
      target: "element:einkauf.tool",
      carries: ["data:einkauf.liste"],
      owner: "org:einkauf",
      provenance: { local: true },
    });
    expect(elementOf(built, "data:einkauf.notiz", "transactionData")).toMatchObject({
      origin: "element:einkauf.tool",
      provenance: { local: true },
    });
    expect(elementOf(built, "org:einkauf", "department").provenance.local).toBe(false);
    expect(elementOf(built, "element:catalog_only", "system")).not.toHaveProperty("owner");

    // The rules see the default: local systems never lack an owner (C4V-SYS-001).
    const { model } = merge(built.partials);
    const findings = runRules(model)
      .filter((d) => ["C4V-SYS-001", "C4V-LOC-001"].includes(d.code))
      .map((d) => `${d.code} ${d.target}`);
    expect(findings.sort()).toEqual([
      "C4V-LOC-001 data:einkauf.liste",
      "C4V-LOC-001 data:einkauf.notiz",
      "C4V-LOC-001 element:einkauf.owned",
      "C4V-LOC-001 element:einkauf.tool",
      "C4V-LOC-001 interface:einkauf.export",
      "C4V-SYS-001 element:catalog_only",
      "C4V-SYS-001 element:crm",
      "C4V-SYS-001 element:edi",
      "C4V-SYS-001 element:erp",
      "C4V-SYS-001 element:mes",
      "C4V-SYS-001 element:wms",
    ]);
  });
});

describe("processes (spec §13)", () => {
  const files = {
    "catalog/actors.c4v": 'actor kunde "Kunde"',
    "catalog/systems.c4v": SYSTEMS,
    "catalog/masterdata.c4v":
      'masterData kunde "Kunde" { leading crm }\ntransactionData auftrag "A"',
    "catalog/interfaces.c4v": 'interface erp_crm erp -> crm "X" { carries auftrag }',
    "catalog/capabilities.c4v": 'capability verkauf "Verkauf"\ncapability service "Service"',
    "departments/vertrieb/vertrieb.c4v": `department vertrieb "Vertrieb" {
  role innendienst "Innendienst"
  process o2c "Order-to-Cash" {
    category core
    bpmn "processes/../processes/o2c.bpmn"
    capabilities verkauf
    capabilities service
    lane Lane_A { role innendienst }
    lane Lane_B { actor kunde }
    lane "Lane-C" { department vertrieb }
    step Task_1 {
      system erp.vertrieb
      reads kunde
      writes auftrag
      via erp_crm
      role kunde
      manual
      description "Erfassen"
    }
    step "sid-4F2A" "Benannt"
  }
  process ohne "Ohne BPMN" {
    category unbekannt
    step erfassen "Erfassen" { role innendienst }
    step pruefen "Prüfen" { role vertrieb }
  }
}`,
  };

  test("attributes, lanes and steps", async () => {
    const built = await buildDropping(files, ["unbekannt"]);
    const o2c = elementOf(built, "process:o2c", "process");
    expect(o2c).toMatchObject({
      department: "org:vertrieb",
      category: "core",
      bpmnFile: "departments/vertrieb/processes/o2c.bpmn",
      capabilities: ["capability:verkauf", "capability:service"],
    });
    expect(o2c.lanes.map((lane) => [lane.id, lane.performer])).toEqual([
      ["Lane_A", "role:vertrieb.innendienst"],
      ["Lane_B", "element:kunde"],
      ["Lane-C", "org:vertrieb"],
    ]);
    expect(o2c.steps.map(({ provenance, ...step }) => step)).toEqual([
      {
        id: "Task_1",
        system: "element:erp.vertrieb",
        reads: ["data:kunde"],
        writes: ["data:auftrag"],
        via: ["interface:erp_crm"],
        performer: "element:kunde",
        manual: true,
        description: "Erfassen",
        tags: [],
        properties: {},
      },
      {
        id: "sid-4F2A",
        name: "Benannt",
        reads: [],
        writes: [],
        via: [],
        manual: false,
        tags: [],
        properties: {},
      },
    ]);
    const ohne = elementOf(built, "process:ohne", "process");
    expect(ohne).not.toHaveProperty("category");
    expect(ohne).not.toHaveProperty("bpmnFile");
    expect(ohne.steps.map((step) => [step.id, step.name, step.performer])).toEqual([
      ["erfassen", "Erfassen", "role:vertrieb.innendienst"],
      ["pruefen", "Prüfen", "org:vertrieb"],
    ]);
  });

  test("steps and lanes carry the process's provenance at their own range", async () => {
    const built = await buildDropping(files, ["unbekannt"]);
    const o2c = elementOf(built, "process:o2c", "process");
    const places = [...o2c.lanes, ...o2c.steps].map((item) => ({
      range: at(item.provenance.range),
      selection: at(item.provenance.selectionRange),
      file: item.provenance.file,
      department: item.provenance.department,
      local: item.provenance.local,
    }));
    const vertrieb = {
      file: "departments/vertrieb/vertrieb.c4v",
      department: "org:vertrieb",
      local: false,
    };
    expect(places).toEqual([
      { range: "7:4-7:36", selection: "7:9-7:15", ...vertrieb },
      { range: "8:4-8:31", selection: "8:9-8:15", ...vertrieb },
      { range: "9:4-9:41", selection: "9:9-9:17", ...vertrieb },
      { range: "10:4-18:5", selection: "10:9-10:15", ...vertrieb },
      { range: "19:4-19:29", selection: "19:9-19:19", ...vertrieb },
    ]);
  });
});

describe("common attributes (spec §5) and repeated statements", () => {
  test("description (text block), tags, url and properties", async () => {
    const built = await buildClean({
      "catalog/systems.c4v": `system erp "ERP" {
  description """
    Zeile 1
      Zeile 2
    """
  tags "kritisch", "cloud"
  url "https://erp.example"
  properties {
    lifecycle "active"
    "contract end" "2028-12-31"
  }
}`,
    });
    expect(elementOf(built, "element:erp", "system")).toMatchObject({
      description: "Zeile 1\n  Zeile 2",
      tags: ["kritisch", "cloud"],
      url: "https://erp.example",
      properties: { lifecycle: "active", "contract end": "2028-12-31" },
    });
  });

  test("absent attributes: empty lists and records, no undefined properties", async () => {
    const built = await buildClean({ "catalog/systems.c4v": 'system erp "ERP" {}' });
    expect(elementOf(built, "element:erp", "system")).toStrictEqual({
      kind: "system",
      key: "element:erp",
      id: "erp",
      name: "ERP",
      tags: [],
      properties: {},
      provenance: {
        file: "catalog/systems.c4v",
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 19 } },
        selectionRange: { start: { line: 0, character: 7 }, end: { line: 0, character: 10 } },
        local: false,
      },
      level: 4,
      sites: [],
      supports: [],
      external: false,
      relationships: [],
    });
  });

  test("scalars take the first statement, lists concatenate in source order", async () => {
    const built = await build({
      ...DEPARTMENTS,
      "catalog/organization.c4v": ORGANIZATION,
      "catalog/capabilities.c4v": 'capability a "A"\ncapability b "B"',
      "catalog/systems.c4v": `system erp "ERP" {
  category erp
  category mes
  owner it
  owner produktion
  level 3
  level 4
  vendor "A"
  vendor "B"
  description "erste"
  description "zweite"
  url "https://a"
  url "https://b"
  sites werk_a
  sites werk_b
  supports a
  supports b, a
  tags "x"
  tags "y", "x"
  properties { lifecycle "active" }
  properties { lifecycle "retired" __proto__ "kein Prototyp" }
}`,
    });
    // Each ignored scalar is C4V-SYN-002 (spec §5); lists and `properties` are not reported.
    expect(built.workspace.diagnostics.map((d) => `${d.code} ${String(d.params.keyword)}`)).toEqual(
      ["category", "owner", "level", "vendor", "description", "url"].map(
        (keyword) => `C4V-SYN-002 ${keyword}`,
      ),
    );
    const erp = elementOf(built, "element:erp", "system");
    expect(erp).toMatchObject({
      category: "erp",
      owner: "org:it",
      level: 3,
      vendor: "A",
      description: "erste",
      url: "https://a",
      sites: ["org:werk_a", "org:werk_b"],
      supports: ["capability:a", "capability:b", "capability:a"],
      tags: ["x", "y", "x"],
    });
    expect(Object.entries(erp.properties)).toEqual([
      ["lifecycle", "active"],
      ["__proto__", "kein Prototyp"],
    ]);
    expect(Object.getPrototypeOf(erp.properties)).toBe(Object.prototype);
  });
});

describe("provenance (spec §14 step 3)", () => {
  test("file, range, identifier, folder department and `local` (from the `local` keyword)", async () => {
    const built = await buildClean({
      "departments/einkauf/einkauf.c4v": `department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in"
  local system tool "Tool.xlsx" {
    module bewertung "Bewertung"
  }
}`,
    });
    expect(
      elementsOf(built).map((element) => [
        element.key,
        at(element.provenance.range),
        at(element.provenance.selectionRange),
        element.provenance.department,
        element.provenance.local,
      ]),
    ).toEqual([
      ["org:einkauf", "0:0-5:1", "0:11-0:18", "org:einkauf", false],
      ["role:einkauf.einkaeufer", "1:2-1:32", "1:7-1:17", "org:einkauf", false],
      ["element:einkauf.tool", "2:2-4:3", "2:15-2:19", "org:einkauf", true],
      ["element:einkauf.tool.bewertung", "3:4-3:32", "3:11-3:20", "org:einkauf", true],
    ]);
  });

  test("catalog files have no department", async () => {
    const built = await buildClean({ "catalog/systems.c4v": SYSTEMS });
    for (const element of elementsOf(built)) {
      expect(element.provenance).not.toHaveProperty("department");
      expect(element.provenance.local).toBe(false);
    }
  });

  test("the folder decides the department, also for misplaced blocks (C4V-FILE-001/002)", async () => {
    const built = await build({
      "departments/einkauf/fremd.c4v": `department vertrieb "Vertrieb" {
  role r "R"
}
system misplaced "Falsch platziert" {}`,
    });
    expect(only(built.workspace, "C4V-FILE-001")).toHaveLength(1);
    expect(only(built.workspace, "C4V-FILE-002")).toHaveLength(1);
    expect(
      elementsOf(built).map((e) => [
        e.key,
        e.provenance.department,
        e.kind === "role" && e.department,
      ]),
    ).toEqual([
      ["org:vertrieb", "org:einkauf", false],
      ["role:vertrieb.r", "org:einkauf", "org:vertrieb"],
      ["element:misplaced", "org:einkauf", false],
    ]);
  });

  test("outside the layout, the enclosing department block is the department", async () => {
    const built = await buildClean({
      "test.c4v": `department einkauf "Einkauf" {
  local system tool "Tool" {}
}
system erp "ERP" {}`,
    });
    expect(
      elementsOf(built).map((e) => [e.key, e.provenance.department, e.provenance.local]),
    ).toEqual([
      ["org:einkauf", "org:einkauf", false],
      ["element:einkauf.tool", "org:einkauf", true],
      ["element:erp", undefined, false],
    ]);
  });
});

describe("references", () => {
  test("a resolved target of the wrong kind (C4V-REF-002) keeps its key", async () => {
    const built = await build({
      "catalog/actors.c4v": 'actor kunde "Kunde"',
      "catalog/masterdata.c4v": 'masterData m "M" { leading kunde }',
    });
    expect(only(built.workspace, "C4V-REF-002")).toHaveLength(1);
    expect(elementOf(built, "data:m", "masterData").leadingSystems).toEqual(["element:kunde"]);
  });

  test("unresolved references become dangling keys of the position's namespace", async () => {
    const built = await build({
      "catalog/systems.c4v": 'system erp "ERP" { owner itt }',
      "catalog/masterdata.c4v": 'masterData m "M" { leading plmm consumers erp, mess }',
      "departments/einkauf/einkauf.c4v": `department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in" { uses einkaeufer }
  process p "P" {
    lane Lane_X { role einkaeuferr }
    step s "S" { role kundee reads materiall }
  }
}`,
    });
    expect(only(built.workspace, "C4V-REF-001")).toHaveLength(6);
    expect(only(built.workspace, "C4V-REF-002")).toHaveLength(1);
    expect(elementOf(built, "element:erp", "system").owner).toBe("org:itt");
    expect(elementOf(built, "data:m", "masterData")).toMatchObject({
      leadingSystems: ["element:plmm"],
      consumers: ["element:erp", "element:mess"],
    });
    // A role is no `uses` target: the text names an element that does not exist.
    expect(elementOf(built, "role:einkauf.einkaeufer", "role").uses).toEqual([
      { target: "element:einkaeufer" },
    ]);
    const p = elementOf(built, "process:p", "process");
    expect(p.lanes.map((lane) => lane.performer)).toEqual(["role:einkaeuferr"]);
    expect(p.steps.map((step) => [step.performer, step.reads])).toEqual([
      ["role:kundee", ["data:materiall"]],
    ]);

    // The typo is reported once (REF-001), not again as a missing leading system or owner.
    const { model } = merge(built.partials);
    const findings = runRules(model).map((d) => d.code);
    expect(findings).not.toContain("C4V-MD-001");
    expect(findings).not.toContain("C4V-SYS-001");
  });
});

describe("syntax errors and order", () => {
  test("declarations without an identifier or endpoints are skipped, the rest is built", async () => {
    const built = await build({
      "catalog/systems.c4v": `system "Ohne Id" { module m "M" }
system erp "ERP" {}
interface kaputt erp -> "Ohne Ziel"
system mes "MES" {}`,
    });
    expect(only(built.workspace, "C4V-SYN-001").length).toBeGreaterThan(0);
    expect(elementsOf(built).map((element) => element.key)).toEqual(["element:erp", "element:mes"]);
  });

  // Error recovery fills in a name the author never wrote; such a declaration is left out
  // like one without an identifier, and the id checks stay silent about it.
  test.each([
    ["an umlaut cuts the id", `system Stück "Stück" { owner it }`, ["C4V-SYN-003"]],
    ["a hyphen cuts the id", `system a-b "AB" {}`, ["C4V-SYN-003", "C4V-SYN-001"]],
    ["a digit is skipped", `system 2fast "x" {}`, ["C4V-SYN-001"]],
    ["a character right before the id", `system §mes "MES" {}`, ["C4V-SYN-003"]],
  ])("an id made up by error recovery declares nothing: %s", async (_, broken, codes) => {
    const built = await build({
      "catalog/org.c4v": 'department it "IT" {}',
      "catalog/systems.c4v": `${broken}\nsystem erp "ERP" { owner it }`,
    });
    const found = built.workspace.diagnostics.map((diagnostic) => diagnostic.code);
    // C4V-FILE-002 is the department in the catalog; nothing is reported about the made-up id.
    expect(found.filter((code) => code !== "C4V-FILE-002")).toEqual(codes);
    expect(elementsOf(built).map((element) => element.key)).toEqual(["org:it", "element:erp"]);
  });

  // An id is an `Id` (spec §2, soft keywords): at a keyword the parser leaves the declaration
  // without one and starts again at the keyword, so `system system mes` declares `mes` once, as the
  // second `system` writes it; the first declares nothing.
  test("a doubled declaration keyword declares the id after the second one", async () => {
    const built = await build({
      "catalog/org.c4v": 'department it "IT" {}',
      "catalog/systems.c4v": `system system mes "MES" {}
system erp "ERP" { owner it }`,
    });
    const found = built.workspace.diagnostics.map((diagnostic) => diagnostic.code);
    expect(found.filter((code) => code !== "C4V-FILE-002")).toEqual(["C4V-SYN-004"]);
    expect(elementsOf(built).map((element) => element.key)).toEqual([
      "org:it",
      "element:mes",
      "element:erp",
    ]);
  });

  // A stray character after a complete id ends the word, it does not cut it: the id is the
  // author's, so the declaration stays and its references resolve to it.
  test.each([
    ["a semicolon", 'system crm; "CRM" {}', ["C4V-SYN-003"]],
    ["a typographic quote", 'system crm“ "CRM" {}', ["C4V-SYN-003"]],
  ])("an id followed by %s stays declared", async (_, written, codes) => {
    const built = await build({
      "catalog/org.c4v": 'department it "IT" {}',
      "catalog/systems.c4v": `${written}\nsystem erp "ERP" { owner it }\ninterface crm_erp crm -> erp "Kunden" {}`,
      "catalog/data.c4v": 'masterData customer "Kunde" { leading crm }',
    });
    const found = built.workspace.diagnostics.map((diagnostic) => diagnostic.code);
    expect(found.filter((code) => code !== "C4V-FILE-002")).toEqual(codes);
    expect(elementsOf(built).map((element) => element.key)).toContain("element:crm");
    const { model } = merge(built.partials);
    expect(model.elements["interface:crm_erp"]).toMatchObject({ source: "element:crm" });
    expect(model.elements["data:customer"]).toMatchObject({ leadingSystems: ["element:crm"] });
  });

  // An unknown letter that ends the word belongs to it: `menü` declares no `men`.
  test.each([
    ["menü", "men"],
    ["café", "caf"],
    ["gruß", "gru"],
  ])("an id ending in an unknown letter (%s) declares no %s", async (written, fragment) => {
    const built = await build({
      "catalog/org.c4v": 'department it "IT" {}',
      "catalog/systems.c4v": `system ${written} "M" {}
system erp "ERP" { owner it }`,
    });
    const keys = elementsOf(built).map((element) => element.key);
    expect(keys).not.toContain(`element:${fragment}`);
    expect(keys).toContain("element:erp");
  });

  test("a lone keyword does not take the next declaration's id", async () => {
    const built = await build({
      "catalog/systems.c4v": `system
masterData material "Material" {
}
system erp "ERP" {}`,
    });
    // The keyword starts a new line: the id of `system` is missing (C4V-SYN-001, not -004). The
    // parser starts again at the keyword, so the next declaration keeps its own id.
    expect(built.workspace.diagnostics.map(({ code, params }) => [code, params])).toEqual([
      ["C4V-SYN-001", { found: "masterData", expected: "ID" }],
    ]);
    expect(elementsOf(built).map((element) => element.key)).toEqual([
      "data:material",
      "element:erp",
    ]);
    const { model } = merge(built.partials);
    expect(runRules(model).map(({ code, target }) => [code, target])).not.toContainEqual([
      "C4V-SYS-001",
      "element:material",
    ]);
  });

  test("made-up ids of parts, steps, lanes, departments and scales are left out, the rest stays", async () => {
    const built = await build({
      "catalog/scales.c4v": `propertyScale kritikalität "niedrig", "hoch"
propertyScale stufe "a", "b"`,
      "catalog/systems.c4v": `system erp "ERP" {
  module büro "Büro"
  module fi "FI"
}`,
      "departments/it/it.c4v": `department it "IT" {
  process p "P" {
    lane Lane-1 { department it }
    lane Lane_2 { department it }
    step 2go "Los" { manual }
    step fertig "Fertig" { manual }
  }
  process q "Q" {
    step ok "Ok" { manual }
    step prüfen "Prüfen" { manual }
  }
}`,
      "departments/ops/ops.c4v": `department it-ops {
  description "Betrieb"
}`,
    });
    expect(elementsOf(built).map((element) => element.key)).toEqual([
      "element:erp",
      "element:erp.fi",
      "org:it",
      "process:p",
      "process:q",
    ]);
    const process = elementOf(built, "process:p", "process");
    expect(process.lanes.map((lane) => lane.id)).toEqual(["Lane_2"]);
    expect(process.steps.map((step) => step.id)).toEqual(["fertig"]);
    // Not `pr`, the start of `prüfen`.
    expect(elementOf(built, "process:q", "process").steps.map((step) => step.id)).toEqual(["ok"]);
    const partials = new Map(built.partials.map((partial) => [partial.file, partial]));
    expect(partials.get("catalog/scales.c4v")?.propertyScales?.map((s) => s.property)).toEqual([
      "stufe",
    ]);
    // `department it` cut out of `it-ops` contributes nothing to the department it.
    expect(partials.get("departments/ops/ops.c4v")?.contributions).toEqual([]);
    // No C4V-FILE-001 for `it` in the folder ops and no C4V-ID-002: the syntax errors say it.
    // (C4V-REF-001 is the `ro` left of `büro`, read as the start of a relationship.)
    const codes = new Set(built.workspace.diagnostics.map((diagnostic) => diagnostic.code));
    expect([...codes].sort()).toEqual(["C4V-REF-001", "C4V-SYN-001", "C4V-SYN-003"]);
  });

  test("a made-up id in a department folder is not reported as misplaced (C4V-FILE-002)", async () => {
    const folder = (system: string, scale: string) =>
      build({
        "departments/ek/ek.c4v": 'department ek "Einkauf" {}',
        "departments/ek/more.c4v": `system ${system} "S" {}\npropertyScale ${scale} "a", "b"`,
      });
    const codes = async (built: Promise<Built>) =>
      (await built).workspace.diagnostics.map((diagnostic) => diagnostic.code);
    // Written without the umlauts, both are reported: a department folder declares neither.
    expect(await codes(folder("stueck", "kritikalitaet"))).toEqual([
      "C4V-FILE-002",
      "C4V-FILE-002",
    ]);
    expect(await codes(folder("stück", "kritikalität"))).toEqual(["C4V-SYN-003", "C4V-SYN-003"]);
  });

  test("a made-up department id is not compared with the top-level element ids (C4V-ID-003)", async () => {
    const beside = (department: string) =>
      build({
        "catalog/systems.c4v": 'system it "IT-System" {}',
        "departments/ops/ops.c4v": `department ${department} {\n  description "Betrieb"\n}`,
      });
    const codes = async (built: Promise<Built>) =>
      (await built).workspace.diagnostics.map((diagnostic) => diagnostic.code);
    expect(await codes(beside("it"))).toContain("C4V-ID-003");
    // `it` is only the start of `it-ops`: no C4V-ID-003, no C4V-FILE-001 for the folder ops.
    const found = await codes(beside("it-ops"));
    expect(found.every((code) => code === "C4V-SYN-001" || code === "C4V-SYN-003")).toBe(true);
    expect(found).toContain("C4V-SYN-003");
  });

  test("a finding inside a declaration with a made-up id has no target", async () => {
    const files = (id: string) => ({
      "catalog/scales.c4v": 'propertyScale stufe "a", "b"',
      "catalog/systems.c4v": `system ${id} "S" {
  owner it
  owner nix
  category erpp
  properties { stufe "c" lifecycle "invented" contract_end "tomorrow" }
  module Fi "FI"
}`,
      "departments/it/it.c4v": 'department it "IT" {}',
    });
    const findings = async (id: string) => {
      const built = await build(files(id));
      const { model } = merge(built.partials);
      const all = [
        ...built.workspace.diagnostics,
        ...propertyValueDiagnostics(built.workspace.files, model),
      ];
      return all
        .filter(({ code }) => !code.startsWith("C4V-SYN-00") || code === "C4V-SYN-002")
        .map(({ code, target }) => [code, target]);
    };
    // The findings are about text the author wrote, so they stay; `element:st` names no element.
    expect(await findings("stueck")).toEqual([
      ["C4V-SYN-002", "element:stueck"],
      ["C4V-REF-001", "element:stueck"],
      ["C4V-VAL-002", "element:stueck"],
      ["C4V-ID-002", "element:stueck.Fi"],
      ["C4V-VAL-003", "element:stueck"],
      ["C4V-VAL-006", "element:stueck"],
      ["C4V-VAL-005", "element:stueck"],
    ]);
    expect(await findings("stück")).toEqual([
      ["C4V-SYN-002", undefined],
      ["C4V-REF-001", undefined],
      ["C4V-VAL-002", undefined],
      ["C4V-ID-002", undefined],
      ["C4V-VAL-003", undefined],
      ["C4V-VAL-006", undefined],
      ["C4V-VAL-005", undefined],
    ]);
  });

  test("an id the author wrote survives an error elsewhere in its declaration", async () => {
    const built = await build({
      "catalog/systems.c4v": `system mes “MES” {
}
system erp {
}
actor kunde "Kunde" {
  description "Käufer" §
}
system crm "CRM" { owner it; }`,
    });
    expect(elementsOf(built).map((element) => [element.key, element.name])).toEqual([
      ["element:mes", "mes"],
      ["element:erp", "erp"],
      ["element:kunde", "Kunde"],
      ["element:crm", "CRM"],
    ]);
  });

  test("elements are in source order, each declaration before its parts", async () => {
    const built = await buildClean({
      "catalog/systems.c4v": `system b "B" {
  container c "C"
  module m "M"
}
system a "A" {}`,
    });
    expect(elementsOf(built).map((element) => element.key)).toEqual([
      "element:b",
      "element:b.c",
      "element:b.m",
      "element:a",
    ]);
  });

  test("partial models are sorted by file and independent of the input order", async () => {
    const files: [string, string][] = [
      ["departments/einkauf/einkauf.c4v", 'department einkauf "Einkauf" { uses erp }'],
      ["catalog/systems.c4v", SYSTEMS],
      ["catalog/actors.c4v", 'actor kunde "Kunde" { uses erp }'],
    ];
    const forward = buildPartialModels(await linkWorkspace(files));
    const backward = buildPartialModels(await linkWorkspace([...files].reverse()));
    expect(forward.map((partial) => partial.file)).toEqual([
      "catalog/actors.c4v",
      "catalog/systems.c4v",
      "departments/einkauf/einkauf.c4v",
    ]);
    expect(backward).toStrictEqual(forward);
    // Plain JSON: a round trip changes nothing (no undefined, no class instances).
    expect(JSON.parse(JSON.stringify(forward))).toStrictEqual(forward);
  });

  test("buildPartialModel builds one linked file", async () => {
    const workspace = await linkWorkspace([["catalog/systems.c4v", SYSTEMS]]);
    const [file] = workspace.files;
    if (file === undefined) throw new Error("no file");
    expect(buildPartialModel(file)).toStrictEqual(buildPartialModels(workspace)[0]);
  });
});

describe("resolveRelativePath (`bpmn` paths)", () => {
  test.each([
    ["departments/v/v.c4v", "processes/o2c.bpmn", "departments/v/processes/o2c.bpmn"],
    ["departments/v/sub/v.c4v", "../o2c.bpmn", "departments/v/o2c.bpmn"],
    ["departments/v/v.c4v", "./a/./b.bpmn", "departments/v/a/b.bpmn"],
    ["departments/v/v.c4v", "a//b.bpmn", "departments/v/a/b.bpmn"],
    ["test.c4v", "o2c.bpmn", "o2c.bpmn"],
    ["test.c4v", "../o2c.bpmn", "../o2c.bpmn"],
    ["departments/v/v.c4v", "../../../../a.bpmn", "../../a.bpmn"],
  ])("%s + %s → %s", (file, path, expected) => {
    expect(resolveRelativePath(file, path)).toBe(expected);
  });
});
