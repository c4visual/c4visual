import { compile } from "@c4visual/engine";
import {
  activeProcesses,
  capabilityCoverage,
  contractEndReports,
  type Diagnostic,
  dependentsOf,
  documentsByElement,
  elementsOfKind,
  findSource,
  isArchivedProcess,
  masterDataLineage,
  type Process,
  processCallers,
  processHandOffs,
  processJourney,
  semanticModel,
  sequenceOf,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { metricFlowShape } from "../../model/test/analysis/metricflow-shape";
import { musterKpis } from "../../model/test/fixtures/muster-kpis";
import { compactRanges, documentsOf, exampleFile, readExample, reordered } from "./helpers";

// The golden test (root CLAUDE.md, packages/engine/CLAUDE.md): the example workspace compiles
// with exactly the diagnostics its README lists, and the model is pinned by a snapshot. Update
// both deliberately, never blindly: `pnpm --filter @c4visual/engine exec vitest run -u`.
const files = readExample();
const documents = documentsOf(files);
const result = await compile(files, documents);

/** The README's expected diagnostics, with the params of spec §15 / packages/i18n. */
const EXPECTED: readonly Omit<Diagnostic, "source">[] = [
  // The value stream's Versand stage has no process yet (spec 1.3).
  {
    severity: "info",
    code: "C4V-VS-005",
    params: {
      stage: "stage:auftragsabwicklung.versand",
      valueStream: "valueStream:auftragsabwicklung",
    },
    target: "stage:auftragsabwicklung.versand",
  },
  // Two processes on a stage have no work instruction; the third calls one that has (spec 1.6).
  {
    severity: "warning",
    code: "C4V-DOC-006",
    params: { process: "process:o2c", stage: "stage:auftragsabwicklung.auftrag" },
    target: "process:o2c",
  },
  {
    severity: "warning",
    code: "C4V-DOC-006",
    params: { process: "process:plan_to_produce", stage: "stage:auftragsabwicklung.fertigung" },
    target: "process:plan_to_produce",
  },
  // The Auftrag stage expects the ERP and the warehouse system; the quote is written in the CRM
  // (spec 1.4).
  {
    severity: "info",
    code: "C4V-VS-010",
    target: "process:o2c",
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
    severity: "warning",
    code: "C4V-PR-003",
    target: "process:o2c",
    params: {
      process: "process:o2c",
      data: "data:angebot",
      fromStep: "Task_Angebot",
      fromSystem: "element:crm",
      toStep: "Task_Auftrag",
      toSystem: "element:erp",
    },
  },
  {
    severity: "warning",
    code: "C4V-MD-003",
    target: "data:kunde",
    params: { data: "data:kunde", consumer: "element:webshop" },
  },
  {
    severity: "warning",
    code: "C4V-OT-001",
    target: "interface:sps_erp_direkt",
    params: {
      interface: "interface:sps_erp_direkt",
      element: "element:sps_montage",
      level: 1,
      system: "element:erp",
    },
  },
  {
    severity: "warning",
    code: "C4V-LOC-001",
    target: "element:einkauf.lieferantenbewertung",
    params: { element: "element:einkauf.lieferantenbewertung", department: "org:einkauf" },
  },
  {
    severity: "warning",
    code: "C4V-LOC-001",
    target: "interface:einkauf.erp_bewertung",
    params: { element: "interface:einkauf.erp_bewertung", department: "org:einkauf" },
  },
  {
    severity: "warning",
    code: "C4V-LOC-001",
    target: "element:produktion.schichtplan",
    params: { element: "element:produktion.schichtplan", department: "org:produktion" },
  },
  {
    severity: "warning",
    code: "C4V-KPI-001",
    target: "measure:umsatz",
    params: { measure: "measure:umsatz" },
  },
  {
    severity: "warning",
    code: "C4V-KPI-008",
    target: "measure:nettoumsatz",
    params: {
      measure: "measure:nettoumsatz",
      name: "Umsatz",
      otherMeasure: "measure:umsatz",
      otherDepartment: "org:vertrieb",
    },
  },
  {
    severity: "warning",
    code: "C4V-KPI-008",
    target: "measure:umsatz",
    params: {
      measure: "measure:umsatz",
      name: "Umsatz",
      otherMeasure: "measure:nettoumsatz",
      otherDepartment: "org:geschaeftsfuehrung",
    },
  },
  {
    severity: "warning",
    code: "C4V-SRC-001",
    target: "schema:wms_dbo.kunde",
    params: { table: "schema:wms_dbo.kunde", data: "data:kunde.kontakt", system: "element:wms" },
  },
  {
    severity: "warning",
    code: "C4V-SRC-003",
    target: "schema:erp_report.dim_kunde",
    params: {
      table: "schema:erp_report.dim_kunde",
      from: "schema:wms_dbo.kunde",
      data: "data:kunde.kontakt",
      system: "element:wms",
    },
  },
  {
    severity: "warning",
    code: "C4V-SRC-004",
    target: "schema:erp_report.dim_kunde",
    params: {
      table: "schema:erp_report.dim_kunde",
      from: "schema:wms_dbo.kunde",
      data: "data:kunde",
      fields: ["field:kunde.nummer"],
    },
  },
  {
    severity: "warning",
    code: "C4V-SRC-005",
    target: "schema:erp_report.dim_kunde",
    params: {
      table: "schema:erp_report.dim_kunde",
      from: "schema:wms_dbo.kunde",
      data: "data:kunde.kontakt",
      fromSystem: "element:wms",
      toSystem: "element:erp",
    },
  },
  {
    severity: "warning",
    code: "C4V-SRC-016",
    target: "schema:erp_report.dim_kunde.branche",
    params: {
      column: "schema:erp_report.dim_kunde.branche",
      field: "field:kunde.branche",
      columns: ["schema:erp_dbo.kunde.branche", "schema:wms_dbo.kunde.branche"],
    },
  },
  {
    severity: "warning",
    code: "C4V-SRC-011",
    target: "schema:erp_report.bestand",
    params: {
      table: "schema:erp_report.bestand",
      measure: "measure:bestandsmenge",
      field: "field:lagerbestand.stichtag",
    },
  },
  {
    severity: "info",
    code: "C4V-IF-002",
    target: "interface:erp_webshop_preise",
    params: { interface: "interface:erp_webshop_preise" },
  },
  {
    severity: "info",
    code: "C4V-IF-002",
    target: "interface:einkauf.erp_bewertung",
    params: { interface: "interface:einkauf.erp_bewertung" },
  },
  {
    severity: "info",
    code: "C4V-CAP-001",
    target: "capability:qualitaetspruefung",
    params: { capability: "capability:qualitaetspruefung" },
  },
  {
    severity: "info",
    code: "C4V-KPI-002",
    target: "measure:umsatz",
    params: { measure: "measure:umsatz" },
  },
  {
    severity: "info",
    code: "C4V-KPI-010",
    target: "report:schichtbericht",
    params: { report: "report:schichtbericht", system: "element:produktion.schichtplan" },
  },
  {
    severity: "info",
    code: "C4V-SRC-009",
    target: "data:rechnung",
    params: {
      data: "data:rechnung",
      field: "field:rechnung.waehrung",
      measure: "measure:nettoumsatz",
    },
  },
  {
    severity: "info",
    code: "C4V-SRC-009",
    target: "data:rechnungsposition",
    params: {
      data: "data:rechnungsposition",
      field: "field:rechnungsposition.material",
      measure: "measure:nettoumsatz",
    },
  },
  {
    severity: "info",
    code: "C4V-SRC-003",
    target: "schema:erp_report.dim_kunde",
    params: {
      table: "schema:erp_report.dim_kunde",
      from: "schema:erp_dbo.kunde",
      data: "data:kunde.kontakt",
      system: "element:erp",
    },
  },
  {
    severity: "info",
    code: "C4V-SRC-007",
    target: "schema:erp_report.umsatz_tag",
    params: {
      table: "schema:erp_report.umsatz_tag",
      data: "data:rechnung",
      fields: ["field:rechnung.nummer"],
    },
  },
  {
    severity: "info",
    code: "C4V-SRC-010",
    target: "schema:erp_report.umsatz",
    params: {
      table: "schema:erp_report.umsatz",
      data: "data:rechnungsposition",
      role: "rechnung.werk",
    },
  },
  {
    severity: "info",
    code: "C4V-SRC-010",
    target: "schema:erp_report.umsatz",
    params: {
      table: "schema:erp_report.umsatz",
      data: "data:rechnungsposition",
      role: "rechnungsposition.material",
    },
  },
];

/** Code, target and severity of a diagnostic, for order-independent comparisons. */
function identity(d: Pick<Diagnostic, "severity" | "code" | "target">): string {
  return `${d.severity} ${d.code} ${d.target ?? "-"}`;
}

describe("examples/muster-fertigung: golden test", () => {
  test("compiles with exactly the expected diagnostics", () => {
    const withoutSource = result.diagnostics.map(({ source: _, ...rest }) => rest);
    expect(withoutSource).toHaveLength(EXPECTED.length);
    expect(withoutSource).toEqual(expect.arrayContaining([...EXPECTED]));
  });

  test("the expected diagnostics are the README's table and counts", () => {
    const readme = exampleFile("README.md");
    const rows = [
      ...readme.matchAll(/^\| (error|warning|info) \| (C4V-[A-Z]+-\d{3}) \| `([^`]+)`/gm),
    ].map(([, severity, code, target]) => `${severity} ${code} ${target}`);
    expect(rows.sort()).toEqual(EXPECTED.map(identity).sort());

    const counts = readme.match(/(\d+) errors, (\d+) warnings, (\d+) infos/);
    expect(counts?.slice(1).map(Number)).toEqual([
      result.stats.diagnostics.error,
      result.stats.diagnostics.warning,
      result.stats.diagnostics.info,
    ]);
    expect(result.stats.diagnostics).toEqual({ error: 0, warning: 17, info: 13 });
  });

  test("each finding points at the element it is about", () => {
    expect(
      result.diagnostics.map((d) => [identity(d), d.source?.file, compactRanges(d.source?.range)]),
    ).toEqual([
      ["info C4V-CAP-001 capability:qualitaetspruefung", "catalog/capabilities.c4v", "25:13-25:31"],
      ["info C4V-IF-002 interface:erp_webshop_preise", "catalog/interfaces.c4v", "110:10-110:28"],
      ["warning C4V-MD-003 data:kunde", "catalog/masterdata.c4v", "57:11-57:16"],
      ["info C4V-SRC-009 data:rechnung", "catalog/masterdata.c4v", "133:16-133:24"],
      ["info C4V-SRC-009 data:rechnungsposition", "catalog/masterdata.c4v", "162:16-162:33"],
      ["warning C4V-OT-001 interface:sps_erp_direkt", "catalog/ot.c4v", "76:10-76:24"],
      ["info C4V-SRC-010 schema:erp_report.umsatz", "catalog/schemas/erp.c4v", "55:8-55:14"],
      ["info C4V-SRC-010 schema:erp_report.umsatz", "catalog/schemas/erp.c4v", "55:8-55:14"],
      ["info C4V-SRC-003 schema:erp_report.dim_kunde", "catalog/schemas/erp.c4v", "77:8-77:17"],
      ["warning C4V-SRC-003 schema:erp_report.dim_kunde", "catalog/schemas/erp.c4v", "77:8-77:17"],
      ["warning C4V-SRC-004 schema:erp_report.dim_kunde", "catalog/schemas/erp.c4v", "77:8-77:17"],
      ["warning C4V-SRC-005 schema:erp_report.dim_kunde", "catalog/schemas/erp.c4v", "77:8-77:17"],
      [
        "warning C4V-SRC-016 schema:erp_report.dim_kunde.branche",
        "catalog/schemas/erp.c4v",
        "83:11-83:18",
      ],
      ["info C4V-SRC-007 schema:erp_report.umsatz_tag", "catalog/schemas/erp.c4v", "90:8-90:18"],
      ["warning C4V-SRC-011 schema:erp_report.bestand", "catalog/schemas/erp.c4v", "101:8-101:15"],
      ["warning C4V-SRC-001 schema:wms_dbo.kunde", "catalog/schemas/wms.c4v", "12:8-12:13"],
      [
        "info C4V-VS-005 stage:auftragsabwicklung.versand",
        "catalog/value-streams.c4v",
        "18:8-18:15",
      ],
      [
        "warning C4V-LOC-001 element:einkauf.lieferantenbewertung",
        "departments/einkauf/einkauf.c4v",
        "12:15-12:35",
      ],
      [
        "info C4V-IF-002 interface:einkauf.erp_bewertung",
        "departments/einkauf/einkauf.c4v",
        "18:18-18:31",
      ],
      [
        "warning C4V-LOC-001 interface:einkauf.erp_bewertung",
        "departments/einkauf/einkauf.c4v",
        "18:18-18:31",
      ],
      [
        "warning C4V-KPI-008 measure:nettoumsatz",
        "departments/geschaeftsfuehrung/geschaeftsfuehrung.c4v",
        "10:10-10:21",
      ],
      [
        "warning C4V-LOC-001 element:produktion.schichtplan",
        "departments/produktion/produktion.c4v",
        "15:15-15:26",
      ],
      [
        "warning C4V-DOC-006 process:plan_to_produce",
        "departments/produktion/produktion.c4v",
        "20:10-20:25",
      ],
      [
        "info C4V-KPI-010 report:schichtbericht",
        "departments/produktion/produktion.c4v",
        "51:9-51:23",
      ],
      ["warning C4V-DOC-006 process:o2c", "departments/vertrieb/vertrieb.c4v", "17:10-17:13"],
      ["info C4V-VS-010 process:o2c", "departments/vertrieb/vertrieb.c4v", "17:10-17:13"],
      ["warning C4V-PR-003 process:o2c", "departments/vertrieb/vertrieb.c4v", "40:9-40:21"],
      ["warning C4V-KPI-001 measure:umsatz", "departments/vertrieb/vertrieb.c4v", "70:10-70:16"],
      ["info C4V-KPI-002 measure:umsatz", "departments/vertrieb/vertrieb.c4v", "70:10-70:16"],
      ["warning C4V-KPI-008 measure:umsatz", "departments/vertrieb/vertrieb.c4v", "70:10-70:16"],
    ]);
  });

  test("model snapshot", () => {
    expect(compactRanges(result.model)).toMatchSnapshot();
  });

  test("the archived process stays in the model but relates to nothing (#272)", () => {
    const archived = result.model.elements["process:auftrag_fax"];
    expect(archived?.kind).toBe("process");
    if (archived === undefined) return;
    expect(isArchivedProcess(result.model, archived)).toBe(true);
    expect(activeProcesses(result.model).map((process) => process.key)).toEqual([
      "process:o2c",
      "process:p2p",
      "process:plan_to_produce",
      "process:ware_annehmen",
    ]);
    const handOffs = processHandOffs(result.model);
    expect(handOffs["process:auftrag_fax"]).toEqual({
      places: [],
      followUps: [],
      predecessors: [],
      declined: [],
      hints: [],
    });
    expect(handOffs["process:o2c"]?.hints).toEqual([]);
  });

  test("Procure-to-Pay's goods receipt step calls Logistik's process (spec 1.5)", async () => {
    const callers = processCallers(result.model);
    expect(callers["process:ware_annehmen"]).toEqual([
      {
        process: "process:p2p",
        department: "org:einkauf",
        step: "wareneingang",
        name: "Wareneingang buchen",
      },
    ]);
    expect(Object.values(callers).flat()).toHaveLength(1);
    // The call is what keeps C4V-VS-006 silent; without it the process is a core one without a place.
    const einkauf = "departments/einkauf/einkauf.c4v";
    const without = await compile(
      new Map(files).set(einkauf, exampleFile(einkauf).replace("      calls ware_annehmen\n", "")),
    );
    // It also gives Procure-to-Pay its work instruction (spec 1.6).
    expect(without.diagnostics.map(identity).sort()).toEqual(
      [
        ...result.diagnostics.map(identity),
        "info C4V-VS-006 process:ware_annehmen",
        "warning C4V-DOC-006 process:p2p",
      ].sort(),
    );
  });

  test("Logistik's process gives no hand-off hint: it has no stage, and the call answers it (spec 1.5)", async () => {
    const einkauf = "departments/einkauf/einkauf.c4v";
    const logistik = "departments/logistik/logistik.c4v";
    const hints = (diagnostics: typeof result.diagnostics) =>
      diagnostics.map(identity).filter((id) => id.includes("C4V-VS-004"));
    const uncalled = exampleFile(einkauf).replace("      calls ware_annehmen\n", "");
    const placed = exampleFile(logistik).replace(
      "    category core\n",
      "    category core\n    stage auftragsabwicklung.beschaffung\n",
    );
    expect(uncalled).not.toBe(exampleFile(einkauf));
    expect(placed).not.toBe(exampleFile(logistik));
    // Each reason of the README is enough alone; without both, the two exchange data both ways.
    expect(hints(result.diagnostics)).toEqual([]);
    const withoutCall = await compile(new Map(files).set(einkauf, uncalled));
    expect(hints(withoutCall.diagnostics)).toEqual([]);
    const withStage = await compile(new Map(files).set(logistik, placed));
    expect(hints(withStage.diagnostics)).toEqual([]);
    const neither = await compile(new Map(files).set(einkauf, uncalled).set(logistik, placed));
    expect(hints(neither.diagnostics).sort()).toEqual([
      "info C4V-VS-004 process:p2p",
      "info C4V-VS-004 process:ware_annehmen",
    ]);
  });

  test("a call on a step of the BPMN process changes no order or coverage, and answers C4V-DOC-006 only", async () => {
    const vertrieb = "departments/vertrieb/vertrieb.c4v";
    const text = exampleFile(vertrieb);
    // On both ends of the Medienbruch (C4V-PR-003).
    const linked = text.replace(
      /^( +)step (Task_Angebot|Task_Auftrag) (?:"[^"]*" )?\{\n/gm,
      (line, indent: string) => `${line}${indent}  calls ware_annehmen\n`,
    );
    expect(linked.match(/calls ware_annehmen/g)).toHaveLength(2);
    const called = await compile(new Map(files).set(vertrieb, linked));
    expect(called.bpmnCoverage).toEqual(result.bpmnCoverage);
    expect(called.stepSequences).toEqual(result.stepSequences);
    // The called process has a work instruction (spec 1.6).
    const others = result.diagnostics.filter(
      (d) => identity(d) !== "warning C4V-DOC-006 process:o2c",
    );
    expect(others).toHaveLength(result.diagnostics.length - 1);
    expect(called.diagnostics.map((d) => [d.code, d.target, d.params])).toEqual(
      others.map((d) => [d.code, d.target, d.params]),
    );
  });

  test("documents belong to a step, a process, a system and an interface (spec 1.6)", () => {
    expect(documentsByElement(result.model)).toEqual({
      "element:edi": [{ document: "document:edi_stoerungen" }],
      "interface:erp_edi_bestellung": [{ document: "document:edi_stoerungen" }],
      "process:ware_annehmen": [
        { document: "document:logistik.lieferung_annehmen", step: "annehmen" },
        { document: "document:logistik.wareneingang_testen" },
      ],
    });
    // Each names a text that exists, and no text is left over.
    const named = elementsOfKind(result.model, "document").map((d) => [d.file, d.content]);
    expect(named.sort()).toEqual(documents.map(({ path, id }) => [path, id]));
  });

  test("stats count every file and element", () => {
    expect(result.stats).toEqual({
      files: { config: 1, catalog: 11, department: 7, bpmn: 1, document: 3, ignored: 1 },
      elements: Object.keys(result.model.elements).length,
      diagnostics: { error: 0, warning: 17, info: 13 },
    });
  });

  test("the BPMN process gets its step order, lanes, flow graph and full coverage", () => {
    const innendienst = "Lane_Innendienst";
    const versand = "Lane_Versand";
    expect(result.stepSequences).toEqual({
      "process:o2c": {
        order: [
          "StartEvent_Anfrage",
          "Task_Angebot",
          "Task_Auftrag",
          "Task_Auftragsbestaetigung",
          "Task_Kommissionieren",
          "Task_Versand",
          "Task_Rechnung",
          "EndEvent_Abgeschlossen",
        ],
        lanes: {
          EndEvent_Abgeschlossen: innendienst,
          StartEvent_Anfrage: innendienst,
          Task_Angebot: innendienst,
          Task_Auftrag: innendienst,
          Task_Auftragsbestaetigung: innendienst,
          Task_Kommissionieren: versand,
          Task_Rechnung: innendienst,
          Task_Versand: versand,
        },
        // One linear chain (ADR-0030: the golden findings do not move).
        flow: {
          successors: {
            StartEvent_Anfrage: ["Task_Angebot"],
            Task_Angebot: ["Task_Auftrag"],
            Task_Auftrag: ["Task_Auftragsbestaetigung"],
            Task_Auftragsbestaetigung: ["Task_Kommissionieren"],
            Task_Kommissionieren: ["Task_Versand"],
            Task_Rechnung: ["EndEvent_Abgeschlossen"],
            Task_Versand: ["Task_Rechnung"],
          },
          pools: {
            EndEvent_Abgeschlossen: "Process_O2C",
            StartEvent_Anfrage: "Process_O2C",
            Task_Angebot: "Process_O2C",
            Task_Auftrag: "Process_O2C",
            Task_Auftragsbestaetigung: "Process_O2C",
            Task_Kommissionieren: "Process_O2C",
            Task_Rechnung: "Process_O2C",
            Task_Versand: "Process_O2C",
          },
          unreached: [],
        },
      },
    });
    expect(result.bpmnCoverage).toEqual([
      {
        process: "process:o2c",
        total: 6,
        mapped: [
          "Task_Angebot",
          "Task_Auftrag",
          "Task_Auftragsbestaetigung",
          "Task_Kommissionieren",
          "Task_Versand",
          "Task_Rechnung",
        ],
        unmapped: [],
      },
    ]);
  });
});

// "What the analyses should show" in the README, on the compiled model.
describe("examples/muster-fertigung: analyses", () => {
  test("Order-to-Cash journey: CRM → ERP (Medienbruch) → WMS → carrier portal → ERP → DMS", () => {
    const o2c = result.model.elements["process:o2c"] as Process;
    const journey = processJourney(result.model, o2c, sequenceOf(result, o2c.key));
    expect(journey.steps.map((step) => [step.id, step.system, step.performer])).toEqual([
      ["Task_Angebot", "element:crm", "role:vertrieb.innendienst"],
      ["Task_Auftrag", "element:erp", "role:vertrieb.innendienst"],
      ["Task_Auftragsbestaetigung", "element:erp", "role:vertrieb.innendienst"],
      ["Task_Kommissionieren", "element:wms", "role:logistik.versand"],
      ["Task_Versand", "element:wms", "role:logistik.versand"],
      ["Task_Rechnung", "element:erp", "role:vertrieb.innendienst"],
    ]);
    // The DSL names none of the steps: they come from order-to-cash.bpmn (the journey view's
    // `ViewJourneyStep.name` is this name).
    expect(journey.steps.map((step) => step.name)).toEqual([
      "Angebot erstellen",
      "Auftrag erfassen",
      "Auftragsbestätigung senden",
      "Kommissionieren",
      "Versand an Spediteur übergeben",
      "Rechnung stellen",
    ]);
    expect(
      journey.handovers.map((h) => [h.data, h.fromSystem, h.toSystem, h.interfaces, h.medienbruch]),
    ).toEqual([
      ["data:angebot", "element:crm", "element:erp", [], true],
      ["data:kundenauftrag", "element:erp", "element:wms", ["interface:erp_wms"], false],
      ["data:lieferschein", "element:wms", "element:erp", ["interface:wms_erp"], false],
    ]);
    expect(journey.interfaces).toEqual([
      "interface:erp_dms_belege",
      "interface:erp_wms",
      "interface:wms_erp",
      "interface:wms_spedition",
    ]);
    expect(journey.elements).toEqual([
      "element:crm",
      "element:dms",
      "element:erp",
      "element:speditionsportal",
      "element:wms",
    ]);
  });

  test("Materialstamm: PLM leads Konstruktionsdaten, the ERP the rest; the webshop only manually", () => {
    const material = masterDataLineage(result.model).find((l) => l.object === "data:material");
    expect(
      material?.groups.map((group) => [group.data, group.leading.map((l) => l.system)]),
    ).toEqual([
      ["data:material.dispo", ["element:erp"]],
      ["data:material.einkauf", ["element:erp"]],
      ["data:material.konstruktion", ["element:plm"]],
      ["data:material.vertrieb", ["element:erp"]],
    ]);
    expect(material?.consumers.map((c) => [c.system, c.status])).toEqual([
      ["element:mes", "interface"],
      ["element:webshop", "manual"],
      ["element:wms", "interface"],
    ]);
  });

  test("capability heatmap: a gap at Qualitätsprüfung, Bestandsführung supported twice", () => {
    const coverage = capabilityCoverage(result.model);
    const of = (key: string) => coverage.find((c) => c.capability === key);
    expect(coverage.filter((c) => c.status === "gap").map((c) => c.capability)).toEqual([
      "capability:qualitaetspruefung",
    ]);
    expect(of("capability:bestandsfuehrung")).toMatchObject({
      status: "overlap",
      supportedBy: ["element:erp.einkauf", "element:wms"],
      systems: ["element:erp", "element:wms"],
    });
  });

  test("KPIs on data: Nettoumsatz by the header's date, the stock's time its only date field", () => {
    expect(result.model.elements["measure:nettoumsatz"]).toMatchObject({
      from: "field:rechnungsposition.nettowert",
      aggregation: "sum",
      time: ["field:rechnung.datum"],
      // Field paths (spec 1.1): two hops through the line's header, the header segment left out.
      by: [
        ["field:rechnung.kunde", "field:kunde.branche"],
        ["field:rechnungsposition.material"],
        ["field:rechnung.waehrung"],
      ],
      where: [
        {
          path: ["field:rechnung.kunde", "field:kunde.branche"],
          operator: "notIn",
          values: ["SO"],
        },
      ],
    });
    // No `time` written: the snapshot's only date field, its Stichtag (`withMeasureTimes`).
    expect(result.model.elements["measure:bestandsmenge"]).toMatchObject({
      from: "field:lagerbestand.menge",
      aggregation: "sum",
      time: ["field:lagerbestand.stichtag"],
      overTime: "last",
    });
    expect(result.model.elements["measure:umsatz"]).not.toHaveProperty("from");
    // A formula over two KPIs of two departments (spec 1.1): linked to data, no fact, no `time`.
    const quote = result.model.elements["measure:gutschriftenquote"];
    expect(quote).toMatchObject({
      formula: {
        operands: [
          {
            operands: [{ measure: "measure:umsatz" }, { measure: "measure:nettoumsatz" }],
            operators: ["-"],
          },
          { measure: "measure:umsatz" },
          { number: "100" },
        ],
        operators: ["/", "*"],
      },
    });
    expect(quote).not.toHaveProperty("from");
    expect(quote).not.toHaveProperty("time");
    expect(result.diagnostics.filter((d) => d.target === "measure:gutschriftenquote")).toEqual([]);
    // The example sets no fiscal year: the calendar year.
    expect(result.model).not.toHaveProperty("fiscalYearStart");
  });
  test("the derived business model: the invoice lines reach the customer, conformed", () => {
    const derived = semanticModel(result.model);
    expect(derived.facts.map((f) => f.fact)).toEqual([
      "data:lagerbestand",
      "data:rechnung",
      "data:rechnungsposition",
    ]);
    const lines = derived.facts.find((f) => f.fact === "data:rechnungsposition");
    expect(lines).toMatchObject({
      keyFields: ["field:rechnung.nummer", "field:rechnungsposition.position"],
      degenerateDimensions: ["field:rechnung.nummer", "field:rechnungsposition.position"],
      header: "data:rechnung",
      // Created with its header, by the Order-to-Cash's invoice step.
      origin: "element:erp",
      writtenBy: [
        {
          process: "process:o2c",
          step: "Task_Rechnung",
          system: "element:erp.fibu",
          data: "data:rechnung",
        },
      ],
      roles: [
        { dimension: "data:kunde", path: ["field:rechnung.kunde"] },
        { dimension: "data:material", path: ["field:rechnungsposition.material"] },
        { dimension: "site", path: ["field:rechnung.werk"] },
      ],
      timeRoles: [["field:rechnung.datum"]],
      relatedFacts: [{ fact: "data:kundenauftrag", path: ["field:rechnung.auftrag"] }],
      measures: ["measure:nettoumsatz"],
    });
    const of = (key: string) => derived.dimensions.find((d) => d.dimension === key);
    // The ERP creates the invoices and consumes the CRM's group with the customer number.
    expect(of("data:kunde")).toMatchObject({
      keyGroups: ["data:kunde.kontakt"],
      facts: ["data:rechnung", "data:rechnungsposition"],
      conformed: true,
    });
    // The stock snapshot has no origin: the Materialstamm is not conformed (and has no key field).
    expect(of("data:material")).toMatchObject({
      facts: ["data:lagerbestand", "data:rechnungsposition"],
      conformed: false,
    });
    expect(
      derived.measures.map((m) => [m.measure, m.additivity ?? null, m.origin.reports]),
    ).toEqual([
      ["measure:bestandsmenge", "semiAdditive", []],
      ["measure:gutschriftenquote", "nonAdditive", []],
      ["measure:nettoumsatz", "additive", ["report:monatsbericht"]],
      ["measure:umsatz", null, ["report:monatsbericht"]],
    ]);
    expect(derived.coverage).toMatchObject({
      defined: ["measure:bestandsmenge", "measure:gutschriftenquote", "measure:nettoumsatz"],
      linked: ["measure:bestandsmenge", "measure:gutschriftenquote", "measure:nettoumsatz"],
      timed: ["measure:bestandsmenge", "measure:nettoumsatz"],
    });
    // The same model gives the same business model twice.
    expect(semanticModel(result.model)).toStrictEqual(derived);
  });

  test("every KPI has the MetricFlow shape of the model test's copy (ADR-0040 §8)", () => {
    const compiled = Object.fromEntries(
      Object.values(result.model.elements)
        .filter((element) => element.kind === "measure")
        .map((measure) => [measure.key, metricFlowShape(measure)]),
    );
    const copy = Object.fromEntries(musterKpis().map((m) => [m.key, metricFlowShape(m)]));
    expect(compiled).toStrictEqual(copy);
  });

  test("the physical layer: Nettoumsatz from RECHNUNGSPOS.NETTO into UMSATZ.NETTO", () => {
    const { physical } = semanticModel(result.model);
    const nettoumsatz = physical.measures.find((m) => m.measure === "measure:nettoumsatz");
    // The source column of the ERP's database (its container rolls up to the ERP, which creates
    // the invoices), then the reporting schema's fact table that loads it.
    expect(nettoumsatz?.sourceColumns.map((c) => [c.column, c.system, c.leading])).toEqual([
      ["schema:erp_dbo.rechnungsposition.nettowert", "element:erp", true],
    ]);
    expect(nettoumsatz?.dwhColumns.map((c) => [c.column, c.role])).toEqual([
      ["schema:erp_report.umsatz.nettowert", "fact"],
    ]);
    expect(findSource(result.model, "field:rechnungsposition.nettowert").lineage).toStrictEqual([
      {
        column: "schema:erp_report.umsatz.nettowert",
        table: "schema:erp_report.umsatz",
        field: "field:rechnungsposition.nettowert",
        sources: ["schema:erp_dbo.rechnungsposition.nettowert"],
        ambiguous: false,
        origins: ["schema:erp_dbo.rechnungsposition.nettowert"],
      },
    ]);
    // A references column maps the role its key stands for: never storage, never lineage.
    const stored = physical.storage.fields.flatMap((f) => f.columns.map((c) => c.column));
    expect(stored).not.toContain("schema:erp_report.umsatz.kunde_key");
    expect(stored).not.toContain("schema:erp_report.umsatz.datum_key");
    expect(physical.columns.map((c) => c.column)).not.toContain(
      "schema:erp_report.umsatz.kunde_key",
    );
    // Lineage only along loadsFrom: the header's key comes from the header table, not from the
    // line table that carries it. Only the customer dimension's Branche is ambiguous: the ERP's
    // copy and the warehouse system's table both have it, and neither is the CRM's (C4V-SRC-016).
    expect(physical.columns.filter((c) => c.ambiguous).map((c) => c.column)).toEqual([
      "schema:erp_report.dim_kunde.branche",
    ]);
    expect(
      physical.columns.filter((c) => c.sources.length > 0).map((c) => [c.column, c.sources]),
    ).toEqual([
      [
        "schema:erp_report.dim_kunde.branche",
        ["schema:erp_dbo.kunde.branche", "schema:wms_dbo.kunde.branche"],
      ],
      ["schema:erp_report.dim_kunde.nummer", ["schema:erp_dbo.kunde.nummer"]],
      ["schema:erp_report.umsatz.datum", ["schema:erp_dbo.rechnungskopf.datum"]],
      ["schema:erp_report.umsatz.nettowert", ["schema:erp_dbo.rechnungsposition.nettowert"]],
      ["schema:erp_report.umsatz.position", ["schema:erp_dbo.rechnungsposition.position"]],
      ["schema:erp_report.umsatz.rechnung", ["schema:erp_dbo.rechnungskopf.nummer"]],
      ["schema:erp_report.umsatz_tag.datum", ["schema:erp_dbo.rechnungskopf.datum"]],
    ]);
    expect(physical.tables.map((t) => [t.table, t.role, t.sources])).toEqual([
      ["schema:erp_dbo.kunde", "source", []],
      ["schema:erp_dbo.rechnungskopf", "source", []],
      ["schema:erp_dbo.rechnungsposition", "source", []],
      ["schema:erp_dbo.werk", "source", []],
      ["schema:erp_report.bestand", "fact", []],
      ["schema:erp_report.dim_datum", "dimension", []],
      [
        "schema:erp_report.dim_kunde",
        "dimension",
        ["schema:erp_dbo.kunde", "schema:wms_dbo.kunde"],
      ],
      [
        "schema:erp_report.umsatz",
        "fact",
        ["schema:erp_dbo.rechnungskopf", "schema:erp_dbo.rechnungsposition"],
      ],
      ["schema:erp_report.umsatz_tag", "fact", ["schema:erp_dbo.rechnungskopf"]],
      ["schema:wms_dbo.kunde", "source", []],
    ]);
    expect(physical.coverage).toStrictEqual({
      sourced: ["measure:nettoumsatz"],
      facts: [
        { fact: "data:lagerbestand", tables: ["schema:erp_report.bestand"] },
        { fact: "data:rechnung", tables: ["schema:erp_report.umsatz_tag"] },
        { fact: "data:rechnungsposition", tables: ["schema:erp_report.umsatz"] },
      ],
      // The plant table WERK is a source table of the ERP, no dimension table.
      dimensions: [
        { dimension: "data:kunde", tables: ["schema:erp_report.dim_kunde"] },
        { dimension: "data:material", tables: [] },
        { dimension: "site", tables: [] },
      ],
    });
  });
});

// What depends on a system on the compiled example.
describe("examples/muster-fertigung: what depends on the ERP", () => {
  const erp = dependentsOf(result.model, "element:erp", { stepSequences: result.stepSequences });

  test("its report, the KPIs on its invoices and its reporting tables, its own DWH tables", () => {
    expect(erp.reports).toStrictEqual([
      {
        report: "report:monatsbericht",
        system: "element:erp",
        measures: ["measure:nettoumsatz", "measure:umsatz"],
      },
    ]);
    // Nettoumsatz: the ERP creates the invoices (the lines through their header) and holds
    // UMSATZ; the Gutschriftenquote through its operand. Vertrieb's `umsatz` has no data.
    // Logistik's Bestandsmenge: the month-end stock table of the DWH, no ERP data.
    expect(erp.measures).toStrictEqual([
      { measure: "measure:bestandsmenge", data: [], tables: ["schema:erp_report.bestand"] },
      {
        measure: "measure:gutschriftenquote",
        data: ["data:rechnungsposition"],
        tables: ["schema:erp_report.umsatz"],
      },
      {
        measure: "measure:nettoumsatz",
        data: ["data:rechnungsposition"],
        tables: ["schema:erp_report.umsatz"],
      },
    ]);
    expect(erp.tables.map((t) => [t.table, t.role, t.on, t.loadsFrom])).toStrictEqual([
      ["schema:erp_report.bestand", "fact", true, []],
      ["schema:erp_report.dim_datum", "dimension", true, []],
      ["schema:erp_report.dim_kunde", "dimension", true, ["schema:erp_dbo.kunde"]],
      [
        "schema:erp_report.umsatz",
        "fact",
        true,
        ["schema:erp_dbo.rechnungskopf", "schema:erp_dbo.rechnungsposition"],
      ],
      ["schema:erp_report.umsatz_tag", "fact", true, ["schema:erp_dbo.rechnungskopf"]],
    ]);
    // Einkauf's Excel file is fed from the ERP, but no report runs on it.
    expect(erp.localReports).toStrictEqual([]);
  });

  test("its steps through its modules, the roles performing them, the interfaces into it", () => {
    expect(erp.steps.map((s) => [s.process, s.step, s.system])).toStrictEqual([
      ["process:o2c", "Task_Auftrag", "element:erp.vertrieb"],
      ["process:o2c", "Task_Auftragsbestaetigung", "element:erp.vertrieb"],
      ["process:o2c", "Task_Rechnung", "element:erp.fibu"],
      ["process:p2p", "bedarf", "element:erp.pps"],
      ["process:p2p", "bestellen", "element:erp.einkauf"],
      ["process:p2p", "rechnungspruefung", "element:erp.fibu"],
      ["process:plan_to_produce", "planen", "element:erp.pps"],
      ["process:plan_to_produce", "abschliessen", "element:erp.pps"],
    ]);
    // The BPMN process's steps have no role of their own: the Innendienst comes from its lane.
    expect(erp.roles.map((r) => [r.role, r.steps.length])).toStrictEqual([
      ["role:einkauf.einkaeufer", 3],
      ["role:produktion.fertigungsplaner", 2],
      ["role:vertrieb.innendienst", 3],
    ]);
    expect(erp.interfaces.map((i) => [i.interface, i.end])).toStrictEqual([
      ["interface:crm_erp_kunde", "target"],
      ["interface:mes_erp_rm", "target"],
      ["interface:plm_erp_freigabe", "target"],
      ["interface:sps_erp_direkt", "target"],
      ["interface:wms_erp", "target"],
    ]);
  });

  test("the Berichtswesen tile: the one report on a platform with a contract end", () => {
    expect(contractEndReports(result.model)).toStrictEqual({
      reports: 2,
      onContractEnd: 1,
      moved: 0,
      removed: 0,
      platforms: [
        {
          system: "element:erp",
          contractEnd: "2030-12-31",
          reports: ["report:monatsbericht"],
          moved: [],
          removed: [],
        },
      ],
    });
  });
});

describe("determinism", () => {
  test("two compiles are deep-equal (idempotent)", async () => {
    expect(await compile(files, documents)).toStrictEqual(result);
  });

  test("the result does not depend on the order of the files", async () => {
    const shuffled = reordered(files);
    expect([...shuffled.keys()]).not.toEqual([...files.keys()]);
    expect(await compile(shuffled, [...documents].reverse())).toStrictEqual(result);
  });

  test("the result is plain JSON: it survives a round trip unchanged", () => {
    expect(JSON.parse(JSON.stringify(result))).toStrictEqual(result);
  });
});
