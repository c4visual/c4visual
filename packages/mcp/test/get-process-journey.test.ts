import type { FileSet } from "@c4visual/model";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { compiledExample, compiledModel, connect, exampleContext } from "./helpers";

/**
 * Two pools: the reader `Task_Lesen` sits in the first pool, the writer `Task_Schreiben`
 * in the pool drawn below, and a message flow leads from the writer to the reader's start event.
 */
const WRITER_BELOW: FileSet = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/org.c4v", 'company muster "Muster GmbH" { }\n'],
  [
    "catalog/systems.c4v",
    'system crm "CRM" { owner vertrieb }\nsystem erp "ERP" { owner vertrieb }\n',
  ],
  ["catalog/data.c4v", 'transactionData angebot "Angebot" { origin crm }\n'],
  [
    "departments/vertrieb/vertrieb.c4v",
    [
      'department vertrieb "Vertrieb" {',
      "  uses crm, erp",
      '  process o2c "Order-to-Cash" {',
      '    bpmn "processes/o2c.bpmn"',
      "    step Task_Schreiben { system crm writes angebot }",
      "    step Task_Lesen { system erp reads angebot }",
      "  }",
      "}",
      "",
    ].join("\n"),
  ],
  [
    "departments/vertrieb/processes/o2c.bpmn",
    `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="urn:test">
  <bpmn:collaboration id="C">
    <bpmn:participant id="Pool_A" processRef="PA" />
    <bpmn:participant id="Pool_B" processRef="PB" />
    <bpmn:messageFlow id="M" sourceRef="Task_Schreiben" targetRef="SA" />
  </bpmn:collaboration>
  <bpmn:process id="PA">
    <bpmn:startEvent id="SA" />
    <bpmn:task id="Task_Lesen" />
    <bpmn:sequenceFlow id="FA" sourceRef="SA" targetRef="Task_Lesen" />
  </bpmn:process>
  <bpmn:process id="PB">
    <bpmn:startEvent id="SB" />
    <bpmn:task id="Task_Schreiben" />
    <bpmn:sequenceFlow id="FB" sourceRef="SB" targetRef="Task_Schreiben" />
  </bpmn:process>
</bpmn:definitions>
`,
  ],
]);

/**
 * An integration hub modelled as two interfaces: the ERP writes, the MES reads, and no step
 * runs on the hub `esb`. The chain's interfaces are named against their chain order
 * (`a_esb_mes` < `b_erp_esb`), and a manual interface leads from the ERP to the MES directly. The
 * second process hands over along one interface with the hub as its middleware.
 */
const HUB: FileSet = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/org.c4v", 'company muster "Muster GmbH" { }\n'],
  [
    "catalog/systems.c4v",
    [
      'system erp "ERP" { owner fertigung }',
      'system esb "Integrationsplattform" { owner fertigung }',
      'system mes "MES" { owner fertigung }',
      "",
    ].join("\n"),
  ],
  [
    "catalog/data.c4v",
    [
      'transactionData auftrag "Fertigungsauftrag" { origin erp }',
      'transactionData meldung "Rückmeldung" { origin mes }',
      "",
    ].join("\n"),
  ],
  [
    "catalog/interfaces.c4v",
    [
      'interface a_esb_mes esb -> mes "Aufträge an MES" { protocol rest carries auftrag }',
      'interface b_erp_esb erp -> esb "Aufträge aus ERP" { protocol rest carries auftrag }',
      'interface erp_mes_excel erp -> mes "Auftragsliste" { protocol manual carries auftrag }',
      'interface mes_erp mes -> erp "Rückmeldungen" {',
      "  middleware esb",
      "  protocol rest",
      "  carries meldung",
      "}",
      "",
    ].join("\n"),
  ],
  [
    "departments/fertigung/fertigung.c4v",
    [
      'department fertigung "Fertigung" {',
      "  uses erp, mes",
      '  process freigabe "Auftragsfreigabe" {',
      '    step freigeben "Auftrag freigeben" { system erp writes auftrag }',
      '    step fertigen "Fertigen" { system mes reads auftrag }',
      "  }",
      '  process rueckmeldung "Rückmeldung" {',
      '    step melden "Rückmelden" { system mes writes meldung }',
      '    step buchen "Buchen" { system erp reads meldung }',
      "  }",
      "}",
      "",
    ].join("\n"),
  ],
]);

// The example is compiled once for the file before the first test: on a loaded CI
// runner the first case would otherwise pay for it, and no test gets a higher timeout.
beforeAll(async () => {
  await Promise.all([compiledExample(), compiledModel(WRITER_BELOW), compiledModel(HUB)]);
});

const session = await connect();
afterAll(() => session.close());

describe("get_process_journey", () => {
  // The Order-to-Cash journey of the example returns the ordered
  // systems and interfaces and the gap, the CRM -> ERP Medienbruch (C4V-PR-003).
  test("o2c: ordered systems and interfaces, and the CRM -> ERP Medienbruch", async () => {
    const outcome = await session.call("get_process_journey", { process: "o2c" });
    expect(outcome.isError, outcome.text).toBe(false);
    const json = outcome.json;

    expect(json.process).toEqual({
      key: "process:o2c",
      department: "org:vertrieb",
      bpmnFile: "departments/vertrieb/processes/order-to-cash.bpmn",
      order: "bpmn",
    });
    // README: CRM -> ERP (Medienbruch) -> ERP -> WMS (erp_wms) -> carrier portal (wms_spedition)
    // -> ERP FiBu (wms_erp) -> DMS (erp_dms_belege).
    expect(json.systems).toEqual([
      "element:crm",
      "element:erp",
      "element:wms",
      "element:speditionsportal",
      "element:dms",
    ]);
    expect(json.interfaces).toEqual([
      "interface:erp_wms",
      "interface:wms_spedition",
      "interface:wms_erp",
      "interface:erp_dms_belege",
    ]);

    expect(json.flows).toEqual([
      {
        type: "handover",
        step: "Task_Auftrag",
        fromStep: "Task_Angebot",
        from: "element:crm",
        to: "element:erp",
        data: ["data:angebot"],
        interfaces: [],
        medienbruch: true,
      },
      {
        type: "handover",
        step: "Task_Kommissionieren",
        fromStep: "Task_Auftrag",
        from: "element:erp",
        to: "element:wms",
        data: ["data:kundenauftrag"],
        interfaces: ["interface:erp_wms"],
      },
      {
        type: "via",
        step: "Task_Versand",
        from: "element:wms",
        to: "element:speditionsportal",
        interfaces: ["interface:wms_spedition"],
      },
      {
        type: "handover",
        step: "Task_Rechnung",
        fromStep: "Task_Kommissionieren",
        from: "element:wms",
        to: "element:erp",
        data: ["data:lieferschein"],
        interfaces: ["interface:wms_erp"],
      },
      {
        type: "via",
        step: "Task_Rechnung",
        from: "element:erp",
        to: "element:dms",
        interfaces: ["interface:erp_dms_belege"],
      },
    ]);

    expect(json.diagnostics).toEqual([
      {
        code: "C4V-DOC-006",
        severity: "warning",
        message: expect.stringMatching(
          /^The process “Order-to-Cash” on the stage “Auftrag” has no work/,
        ),
        target: "process:o2c",
        file: "departments/vertrieb/vertrieb.c4v",
        line: expect.any(Number),
        params: { process: "process:o2c", stage: "stage:auftragsabwicklung.auftrag" },
      },
      {
        code: "C4V-VS-010",
        severity: "info",
        message: expect.stringMatching(
          /^The step “Task_Angebot” of the process “Order-to-Cash” .*\(expected: ERP, /,
        ),
        target: "process:o2c",
        file: "departments/vertrieb/vertrieb.c4v",
        line: expect.any(Number),
        params: {
          process: "process:o2c",
          step: "Task_Angebot",
          stage: "stage:auftragsabwicklung.auftrag",
          system: "element:crm",
          targetMiss: "outside",
          targets: ["element:erp", "element:wms"],
        },
      },
      {
        code: "C4V-PR-003",
        severity: "warning",
        message: expect.stringMatching(
          /^Manual handover \(Medienbruch\) in the process “Order-to-Cash”/,
        ),
        target: "process:o2c",
        file: "departments/vertrieb/vertrieb.c4v",
        line: expect.any(Number),
        params: {
          process: "process:o2c",
          data: "data:angebot",
          fromStep: "Task_Angebot",
          fromSystem: "element:crm",
          toStep: "Task_Auftrag",
          toSystem: "element:erp",
        },
      },
    ]);
    expect(json.names).toMatchObject({
      "element:crm": "CRM",
      "element:erp": "ERP",
      "element:speditionsportal": "Speditionsportal",
      "interface:erp_wms": "Lageraufträge",
      "data:angebot": "Angebot",
      "process:o2c": "Order-to-Cash",
    });
  });

  test("o2c: steps in BPMN order with names, systems, modules and lane performers", async () => {
    const { json } = await session.call("get_process_journey", { process: "process:o2c" });
    expect(json.steps).toEqual([
      {
        n: 1,
        id: "Task_Angebot",
        name: "Angebot erstellen",
        system: "element:crm",
        performer: "role:vertrieb.innendienst",
        reads: ["data:kunde"],
        writes: ["data:angebot"],
      },
      {
        n: 2,
        id: "Task_Auftrag",
        name: "Auftrag erfassen",
        system: "element:erp",
        element: "element:erp.vertrieb",
        performer: "role:vertrieb.innendienst",
        reads: ["data:angebot", "data:kunde"],
        writes: ["data:kundenauftrag"],
      },
      {
        n: 3,
        id: "Task_Auftragsbestaetigung",
        name: "Auftragsbestätigung senden",
        system: "element:erp",
        element: "element:erp.vertrieb",
        performer: "role:vertrieb.innendienst",
        reads: ["data:kundenauftrag"],
      },
      {
        n: 4,
        id: "Task_Kommissionieren",
        name: "Kommissionieren",
        system: "element:wms",
        performer: "role:logistik.versand",
        reads: ["data:kundenauftrag"],
        writes: ["data:lieferschein"],
      },
      {
        n: 5,
        id: "Task_Versand",
        name: "Versand an Spediteur übergeben",
        system: "element:wms",
        performer: "role:logistik.versand",
        reads: ["data:lieferschein"],
        via: ["interface:wms_spedition"],
      },
      {
        n: 6,
        id: "Task_Rechnung",
        name: "Rechnung stellen",
        system: "element:erp",
        element: "element:erp.fibu",
        performer: "role:vertrieb.innendienst",
        reads: ["data:lieferschein", "data:kundenauftrag"],
        writes: ["data:rechnung"],
        via: ["interface:erp_dms_belege"],
      },
    ]);
  });

  test("p2p without BPMN: written order, manual step, no via flow twice", async () => {
    const { json } = await session.call("get_process_journey", { process: "p2p" });
    expect(json.process).toEqual({
      key: "process:p2p",
      department: "org:einkauf",
      order: "written",
    });
    expect(json.steps.map((step: { id: string }) => step.id)).toEqual([
      "bedarf",
      "bestellen",
      "freigabe",
      "versenden",
      "wareneingang",
      "rechnungspruefung",
    ]);
    expect(json.steps[2]).toMatchObject({ id: "freigabe", manual: true });
    expect(json.steps[2]).not.toHaveProperty("system");
    expect(json.systems).toEqual([
      "element:erp",
      "element:edi",
      "element:lieferant",
      "element:wms",
    ]);
    // erp_edi_bestellung is both the handover into `versenden` and one of its `via` interfaces.
    expect(
      json.flows.map((flow: { type: string; interfaces: string[] }) => [
        flow.type,
        flow.interfaces,
      ]),
    ).toEqual([
      ["handover", ["interface:erp_edi_bestellung"]],
      ["via", ["interface:edi_lieferant_bestellung"]],
      ["handover", ["interface:erp_wms"]],
      ["handover", ["interface:wms_erp"]],
    ]);
    expect(json).not.toHaveProperty("diagnostics");
  });

  test("the German locale renders the Medienbruch in German", async () => {
    const german = await connect(exampleContext({ locale: "de" }));
    const { json } = await german.call("get_process_journey", { process: "o2c" });
    await german.close();
    const medienbruch = json.diagnostics.find((d: { code: string }) => d.code === "C4V-PR-003");
    expect(medienbruch.message).toMatch(/^Medienbruch im Prozess „Order-to-Cash“/);
  });

  // A writer in a pool drawn below the reader's counts along a message flow. The steps keep
  // the drawn order, so the handover's `fromStep` has the higher `n`; it is listed at the reader.
  test("two pools: a handover from a later step is listed at the reading step", async () => {
    const pools = await connect(exampleContext({ model: WRITER_BELOW }));
    const outcome = await pools.call("get_process_journey", { process: "o2c" });
    await pools.close();
    expect(outcome.isError, outcome.text).toBe(false);
    const json = outcome.json;
    expect(json.steps.map((step: { n: number; id: string }) => [step.n, step.id])).toEqual([
      [1, "Task_Lesen"],
      [2, "Task_Schreiben"],
    ]);
    expect(json.flows).toEqual([
      {
        type: "handover",
        step: "Task_Lesen",
        fromStep: "Task_Schreiben",
        from: "element:crm",
        to: "element:erp",
        data: ["data:angebot"],
        interfaces: [],
        medienbruch: true,
      },
    ]);
    // The route follows the handover into the first step: the writer's system, then the reader's.
    expect(json.systems).toEqual(["element:crm", "element:erp"]);
    expect(json.interfaces).toEqual([]);
    expect(
      json.diagnostics.map((d: { code: string; params: Record<string, unknown> }) => [
        d.code,
        d.params.fromStep,
        d.params.toStep,
      ]),
    ).toEqual([["C4V-PR-003", "Task_Schreiben", "Task_Lesen"]]);
  });

  // A chain of automated interfaces through a hub resolves the handover. `interfaces` is
  // sorted by key, so the hub in `systems` (and `names`) is what tells a client the way.
  test("a chain through an integration hub: the hub stands between the two systems", async () => {
    const hub = await connect(exampleContext({ model: HUB }));
    const outcome = await hub.call("get_process_journey", { process: "freigabe" });
    const direct = await hub.call("get_process_journey", { process: "rueckmeldung" });
    await hub.close();
    expect(outcome.isError, outcome.text).toBe(false);
    const json = outcome.json;
    expect(json.flows).toEqual([
      {
        type: "handover",
        step: "fertigen",
        fromStep: "freigeben",
        from: "element:erp",
        to: "element:mes",
        data: ["data:auftrag"],
        interfaces: ["interface:a_esb_mes", "interface:b_erp_esb", "interface:erp_mes_excel"],
      },
    ]);
    expect(json.systems).toEqual(["element:erp", "element:esb", "element:mes"]);
    expect(json.interfaces).toEqual([
      "interface:a_esb_mes",
      "interface:b_erp_esb",
      "interface:erp_mes_excel",
    ]);
    expect(json.names).toMatchObject({ "element:esb": "Integrationsplattform" });
    expect(json).not.toHaveProperty("diagnostics");

    // One interface with the hub as its middleware carries the data directly: the middleware is
    // no stop of the route, as before.
    expect(direct.isError, direct.text).toBe(false);
    expect(direct.json.flows).toMatchObject([
      {
        type: "handover",
        from: "element:mes",
        to: "element:erp",
        interfaces: ["interface:mes_erp"],
      },
    ]);
    expect(direct.json.systems).toEqual(["element:mes", "element:erp"]);
    expect(direct.json.names).not.toHaveProperty("element:esb");
  });

  test("the description: every reaching writer, also a later step over a loop or of another pool", async () => {
    const { tools } = await session.client.listTools();
    const tool = tools.find((listed) => listed.name === "get_process_journey");
    expect(tool?.description).toContain(
      "when a step reads data another step wrote on another system, from every step whose write reaches it along the flows: after a join one per branch, and over a loop flow or from another pool along a message flow the writer can have a higher n (medienbruch:",
    );
    expect(tool?.description).not.toContain("an earlier step wrote");
    const flows = tool?.outputSchema?.properties?.flows as {
      items: { oneOf: { properties: Record<string, { const?: string; description?: string }> }[] };
    };
    const handover = flows.items.oneOf.find(
      (variant) => variant.properties.type?.const === "handover",
    );
    expect(handover?.properties.fromStep?.description).toBe(
      "The step that wrote the data: an earlier step, or a step of another pool that reaches the reading step along a message flow (it can have a higher n).",
    );
  });

  // A handover carried only by a `protocol manual` interface stays a Medienbruch
  // and `interfaces` lists that interface; the description says so to MCP clients.
  test("the description: a manual interface documents a Medienbruch, it does not resolve it", async () => {
    const { tools } = await session.client.listTools();
    const tool = tools.find((listed) => listed.name === "get_process_journey");
    expect(tool?.description).toContain(
      "(medienbruch: true when no interface other than a protocol `manual` one carries the data, finding C4V-PR-003; `interfaces` then lists the manual interfaces that document it; a step without a system, done by hand, is passed through, and `interfaces` can be a chain through an integration hub, whose systems `systems` lists between `from` and `to`)",
    );
    expect(tool?.description).not.toContain("no interface carries it");
    const flows = tool?.outputSchema?.properties?.flows as {
      items: { oneOf: { properties: Record<string, { const?: string; description?: string }> }[] };
    };
    const handover = flows.items.oneOf.find(
      (variant) => variant.properties.type?.const === "handover",
    );
    expect(handover?.properties.medienbruch?.description).toBe(
      "True when no interface other than a protocol `manual` one carries the data: re-typed by hand (C4V-PR-003). `interfaces` then lists the manual interfaces that document it.",
    );
    expect(handover?.properties.interfaces?.description).toBe(
      "Interfaces carrying the data from `from` to `to`, protocol `manual` ones included; when none of them is automated, also the chain of automated interfaces through intermediate systems (an integration hub) that carries it.",
    );
    const systems = tool?.outputSchema?.properties?.systems as { description?: string };
    expect(systems.description).toBe(
      "Systems in the order the journey first reaches them; the intermediate systems of a handover's interface chain (an integration hub) stand between its `from` and `to`.",
    );
  });

  test("only processes are accepted", async () => {
    const wrong = await session.call("get_process_journey", { process: "element:erp" });
    expect(wrong.json.error.code).toBe("wrong_kind");
    const unknown = await session.call("get_process_journey", { process: "o2x" });
    expect(unknown.json.error.code).toBe("not_found");
  });
});
