import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseBpmnFiles } from "@c4visual/bpmn";
import { compile } from "@c4visual/engine";
import type { Diagnostic, FileSet, OrgKey } from "@c4visual/model";
import { beforeAll, expect, test } from "vitest";
import { DEPARTMENT_PERSONAS } from "../src/ai/eval/department-personas.ts";
import { findingsParity } from "../src/ai/eval/findings-parity.ts";
import { applyD4 } from "../src/ai/eval/interview-d4.ts";
import { scoreInterview } from "../src/ai/eval/interview-score.ts";
import {
  findingsParityCheck,
  INTERVIEW_WORKFLOW_VERSION,
  type InterviewWorkflowReport,
  type WorkflowCheck,
} from "../src/ai/eval/interview-workflow.ts";
import { controlledPersonaBase, readPersonaFixture } from "../src/ai/eval/persona-fixture.ts";
import { summarizePersonaRuns } from "../src/ai/eval/persona-report.ts";
import { writeGate } from "../src/write/gate.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const LOGISTIK = "departments/logistik/logistik.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";

/**
 * The golden Logistik file with other role and process IDs (and optionally another role name) than
 * the golden, without its KPI.
 */
const logistik = (lager: string, lagerName: string) => `department logistik "Logistik" {
  description "Wareneingang, Lager und Versand (Werk A)"
  partOf geschaeftsfuehrung
  sites werk_a

  role ${lager} "${lagerName}" {
    count 9
    uses wms
  }
  role versandmitarbeiter "Versandmitarbeiter/in" {
    count 5
    uses wms, speditionsportal
  }

  process ware_annehmen_und_einlagern "Ware annehmen und einlagern" {
    category core

    step lieferung_annehmen "Lieferung annehmen" {
      system wms
      reads bestellung
      role ${lager}
    }
    step ware_einlagern "Ware einlagern" {
      system wms
      writes wareneingang
      role ${lager}
    }
  }
}
`;

/**
 * The golden Vertrieb file as a DSL-only interview draft writes it: the agent's own process and
 * step IDs, the golden display names (the BPMN task names) and no BPMN. The quote is still re-typed
 * from the CRM into the ERP, so the Medienbruch C4V-PR-003 stays, now between the agent's steps.
 * Without the golden's KPI `umsatz`, as parity leaves the KPI findings out, unless
 * `kpi` adds one.
 */
const vertrieb = (auftrag: string, kpi = "") => `department vertrieb "Vertrieb" {
  description "Vertrieb von Komponenten und Ersatzteilen"
  partOf geschaeftsfuehrung
  sites werk_a

  role aussendienst "Außendienst" {
    count 5
    uses crm
  }
  role innendienst "Vertriebsinnendienst" {
    count 7
    uses crm, erp.vertrieb, erp.fibu, dms
  }

  uses dms "Angebote und Auftragsbestätigungen ablegen"

  process order_to_cash "Order-to-Cash" {
    description "Von der Kundenanfrage bis zur Rechnung."
    category core
    capabilities angebotserstellung, auftragsabwicklung, versandabwicklung

    step angebot_erstellen "Angebot erstellen" {
      role innendienst
      system crm
      reads kunde
      writes angebot
    }
    step auftrag_erfassen "${auftrag}" {
      role innendienst
      system erp.vertrieb
      reads angebot, kunde
      writes kundenauftrag
    }
    step auftragsbestaetigung_senden "Auftragsbestätigung senden" {
      role innendienst
      system erp.vertrieb
      reads kundenauftrag
    }
    step kommissionieren "Kommissionieren" {
      role logistik.versand
      system wms
      reads kundenauftrag
      writes lieferschein
    }
    step versand_uebergeben "Versand an Spediteur übergeben" {
      role logistik.versand
      system wms
      reads lieferschein
      via wms_spedition
    }
    step rechnung_stellen "Rechnung stellen" {
      role innendienst
      system erp.fibu
      reads lieferschein, kundenauftrag
      writes rechnung
      via erp_dms_belege
    }
  }
${kpi}}
`;

type Compiled = Awaited<ReturnType<typeof compile>>;
let golden: FileSet, expected: Compiled;
const controlled = new Map<OrgKey, { files: FileSet; baseline: Compiled }>();
beforeAll(async () => {
  golden = await readPersonaFixture(join(ROOT, "examples/muster-fertigung"));
  expected = await compile(golden);
  for (const department of ["org:geschaeftsfuehrung", "org:logistik", "org:vertrieb"] as const) {
    const persona = DEPARTMENT_PERSONAS.find((p) => p.department === department);
    if (!persona) throw new Error(`Missing persona ${department}`);
    const files = controlledPersonaBase(golden, persona).files;
    controlled.set(department, { files, baseline: await compile(files) });
  }
});

async function evaluate(content: string, department: OrgKey = "org:logistik", path = LOGISTIK) {
  const base = controlled.get(department);
  if (!base) throw new Error(`Missing controlled base ${department}`);
  // Main is the controlled base, so the merged tree equals the actual initial tree.
  const files = new Map(base.files).set(path, content),
    actual = await compile(files);
  const scored = scoreInterview({
    department,
    expected: { compiled: expected, bpmn: await parseBpmnFiles(golden, []) },
    actual: { compiled: actual, bpmn: await parseBpmnFiles(files, []) },
    activeOperations: [],
  });
  const parity = await findingsParity({
    department,
    expected: expected.diagnostics,
    baseline: base.baseline.diagnostics,
    mergedFiles: files,
    merged: actual.diagnostics,
    expectedModel: expected.model,
    mergedModel: actual.model,
    matches: scored.matching.elements.matches,
    steps: scored.matching.steps,
    compile,
  });
  return { files, actual, scored, parity, baseline: base.baseline };
}

/** A measured workflow report around one findings-parity check, as the quality-gate evaluator reads it. */
function reportOf(
  department: OrgKey,
  scored: Awaited<ReturnType<typeof evaluate>>["scored"],
  parityCheck: WorkflowCheck,
): InterviewWorkflowReport {
  const { integration: _unrun, ...scoring } = scored;
  const verified = { status: "verified" } as const;
  return {
    version: INTERVIEW_WORKFLOW_VERSION,
    interviewId: "00000000-0000-4000-8000-000000000001",
    department,
    status: "measured",
    checks: {
      association: verified,
      retainedEvidence: verified,
      initialContent: verified,
      workerReplay: verified,
      ownership: verified,
      initialGate: { status: "verified", evidence: { introducedErrors: [] } },
      bpmn: { status: "not_run", reason: "no_referenced_bpmn" },
      mergeSimulation: verified,
      findingsParityAfterMerge: parityCheck,
      refsUnchanged: verified,
    },
    scoring,
    d4: "applied_by_interview_d4",
    realModelQuality: "not_run",
  };
}
const runsOf = (department: OrgKey, report: InterviewWorkflowReport) =>
  [1, 2, 3].map((repetition) => ({
    department,
    repetition,
    state: "measured" as const,
    workflow: report,
    turns: 1,
    recoveries: 0,
    promptHashes: [],
    resolvedModels: [],
  }));

// Review wf_579db833-60f: Einkauf and Vertrieb reference `logistik.lager`/`logistik.versand`,
// IDs the Logistik interview never shows, and Einkauf's goods receipt step calls the process
// `ware_annehmen` (spec 1.5), whose ID it does not show either. A faithful result with other IDs must not fail parity.
test("findings parity after merge does not require the hidden golden role and process IDs", async () => {
  const { files, actual, scored, parity, baseline } = await evaluate(
    logistik("lagermitarbeiter", "Lagermitarbeiter/in"),
  );
  expect(scored.categories.roles).toMatchObject({ tp: 2, fp: 0, fn: 0 });
  expect(scored.categories.usages).toMatchObject({ fp: 0, fn: 0 });
  expect(writeGate(baseline, actual, { renamedKeys: {} }).passes).toBe(true);
  expect(parity.introduced).toEqual([]);
  expect(parity.missing).toEqual([]);
  // The rewritten references are a separate, disclosed population.
  expect(parity.aliasedForeignReferences).toMatchObject([
    {
      file: "departments/einkauf/einkauf.c4v",
      from: "logistik.lager",
      to: "logistik.lagermitarbeiter",
      expected: "role:logistik.lager",
      actual: "role:logistik.lagermitarbeiter",
    },
    {
      file: "departments/einkauf/einkauf.c4v",
      from: "ware_annehmen",
      to: "ware_annehmen_und_einlagern",
      expected: "process:ware_annehmen",
      actual: "process:ware_annehmen_und_einlagern",
    },
    {
      file: "departments/vertrieb/vertrieb.c4v",
      from: "logistik.versand",
      to: "logistik.versandmitarbeiter",
    },
  ]);
  expect(parity.remappedStepParams).toEqual([]);
  // Parity only: the scored files keep the foreign references unchanged.
  expect(files.get("departments/einkauf/einkauf.c4v")).toContain("role logistik.lager");
  expect(parity.parityFiles.get("departments/einkauf/einkauf.c4v")).toContain(
    "role logistik.lagermitarbeiter",
  );
  expect(parity.parityFiles.get(LOGISTIK)).toBe(files.get(LOGISTIK));
});

test("an unmatched role keeps its foreign unresolved reference as a finding", async () => {
  // Another name: no unambiguous identity match, so no alias and no guessed credit.
  const { scored, parity } = await evaluate(logistik("lagerkraft", "Kommissionierer/in"));
  expect(scored.categories.roles).toMatchObject({ tp: 1, fp: 1, fn: 1 });
  expect(parity.introduced.map((d) => [d.code, d.source?.file, d.params.reference])).toEqual([
    ["C4V-REF-001", "departments/einkauf/einkauf.c4v", "logistik.lager"],
  ]);
  expect(parity.aliasedForeignReferences.map((r) => r.from)).toEqual([
    "ware_annehmen",
    "logistik.versand",
  ]);
});

// A parity reached only through aliasing stays visible in the gates' verdict, per run.
test("the findings-parity gate carries the Logistik aliased references", async () => {
  const { files, scored, parity } = await evaluate(
    logistik("lagermitarbeiter", "Lagermitarbeiter/in"),
  );
  const parityCheck = findingsParityCheck(golden, files, parity);
  expect(parityCheck.status).toBe("verified");
  const d4 = applyD4({
    runs: runsOf("org:logistik", reportOf("org:logistik", scored, parityCheck)),
    requiredDepartments: ["org:logistik"],
  });
  const department = d4.departments[0];
  const gate = department?.gates.find((g) => g.id === "merge.findingsParity");
  // The golden's C4V-SRC-011 names Logistik's KPI Lagerbestand, which this run does not draft:
  // it is left out with the KPI.
  const reason = "verified_with_aliases:3,kpi_findings_left_out:1";
  expect(gate).toMatchObject({
    status: "pass",
    runs: [1, 2, 3].map((repetition) => ({ repetition, status: "pass", reason })),
  });
  expect(department?.runs.map((r) => r.gates.find((g) => g.id === "merge.findingsParity"))).toEqual(
    Array(3).fill(expect.objectContaining({ status: "pass", reason })),
  );
});

const medienbruch = (list: readonly Diagnostic[]) =>
  list
    .filter((d) => d.code === "C4V-PR-003")
    .map((d) => [d.params.process, d.params.fromStep, d.params.toStep]);

// A DSL-only process gets the agent's own process and step IDs: both the process key and the bare step params are remapped.
test("findings parity remaps the golden step ids of a Medienbruch through the step matches", async () => {
  const { actual, scored, parity } = await evaluate(
    vertrieb("Auftrag erfassen"),
    "org:vertrieb",
    VERTRIEB,
  );
  expect(scored.matching.elements.matches).toContainEqual({
    expected: "process:o2c",
    actual: "process:order_to_cash",
    method: "normalized_name",
  });
  // The merged tree reports the Medienbruch between the agent's own steps.
  expect(medienbruch(actual.diagnostics)).toEqual([
    ["process:order_to_cash", "angebot_erstellen", "auftrag_erfassen"],
  ]);
  expect(parity.introduced).toEqual([]);
  expect(parity.missing).toEqual([]);
  expect(parity.aliasedForeignReferences).toEqual([]);
  // The rewritten step params are a separate, disclosed population.
  expect(parity.remappedStepParams).toEqual([
    {
      code: "C4V-PR-003",
      process: "process:o2c",
      param: "fromStep",
      from: "Task_Angebot",
      to: "angebot_erstellen",
    },
    {
      code: "C4V-PR-003",
      process: "process:o2c",
      param: "toStep",
      from: "Task_Auftrag",
      to: "auftrag_erfassen",
    },
  ]);
});

test("an unmatched step keeps its golden id, so the Medienbruch stays a difference", async () => {
  // Another name for the second step: no unambiguous step match, so no guessed credit.
  const { parity } = await evaluate(vertrieb("Auftrag anlegen"), "org:vertrieb", VERTRIEB);
  expect(medienbruch(parity.introduced)).toEqual([
    ["process:order_to_cash", "angebot_erstellen", "auftrag_erfassen"],
  ]);
  // `missing` names the expected finding as authored, not its partly remapped copy.
  expect(medienbruch(parity.missing)).toEqual([["process:o2c", "Task_Angebot", "Task_Auftrag"]]);
  expect(parity.remappedStepParams.map((r) => [r.param, r.from, r.to])).toEqual([
    ["fromStep", "Task_Angebot", "angebot_erstellen"],
  ]);
});

test("the parity gate's reason and the batch summary count the remapped step params", async () => {
  const { files, scored, parity } = await evaluate(
    vertrieb("Auftrag erfassen"),
    "org:vertrieb",
    VERTRIEB,
  );
  const parityCheck = findingsParityCheck(golden, files, parity);
  expect(parityCheck).toMatchObject({
    status: "verified",
    evidence: { remappedStepParams: parity.remappedStepParams },
  });
  const runs = runsOf("org:vertrieb", reportOf("org:vertrieb", scored, parityCheck));
  const gate = applyD4({ runs, requiredDepartments: ["org:vertrieb"] }).departments[0]?.gates.find(
    (g) => g.id === "merge.findingsParity",
  );
  expect(gate).toMatchObject({
    status: "pass",
    runs: [1, 2, 3].map((repetition) => ({
      repetition,
      status: "pass",
      reason: "verified_with_remapped_steps:2,kpi_findings_left_out:7",
    })),
  });
  expect(summarizePersonaRuns(runs).departments[0]?.findingsParity).toEqual(
    [1, 2, 3].map((repetition) => ({
      repetition,
      status: "verified",
      aliasedForeignReferences: 0,
      remappedStepParams: 2,
      leftOutKpiFindings: 7,
    })),
  );
  // With both populations, the reason names both counts.
  const both = reportOf("org:vertrieb", scored, {
    ...parityCheck,
    evidence: {
      ...(parityCheck.evidence as object),
      aliasedForeignReferences: [{ from: "logistik.versand" }],
    },
  });
  const combined = applyD4({
    runs: runsOf("org:vertrieb", both),
    requiredDepartments: ["org:vertrieb"],
  }).departments[0]?.runs[0]?.gates.find((g) => g.id === "merge.findingsParity");
  expect(combined).toMatchObject({
    status: "pass",
    reason: "verified_with_aliases:1,remapped_steps:2,kpi_findings_left_out:7",
  });
});

const leftOut = (parity: Awaited<ReturnType<typeof evaluate>>["parity"]) =>
  parity.leftOutKpiFindings.map((f) => [
    f.side,
    f.diagnostic.code,
    f.subject,
    f.diagnostic.source?.file.split("/")[1],
  ]);

// The interview does not draft a
// KPI's data links (ADR-0017, update of 2026-11-28). A faithful Vertrieb run without the golden's
// `measure umsatz` must not fail parity on its findings or on the formula and report naming it.
test("a Vertrieb run without the golden KPI passes parity with the KPI findings left out", async () => {
  const { files, actual, scored, parity } = await evaluate(
    vertrieb("Auftrag erfassen"),
    "org:vertrieb",
    VERTRIEB,
  );
  // Without the left-out population the merged tree introduces the unresolved `umsatz` of
  // Geschäftsführung's formula (twice) and report.
  expect(
    actual.diagnostics
      .filter((d) => d.code === "C4V-REF-001")
      .map((d) => [d.target, d.params.reference]),
  ).toEqual([
    ["measure:gutschriftenquote", "umsatz"],
    ["measure:gutschriftenquote", "umsatz"],
    ["report:monatsbericht", "umsatz"],
  ]);
  expect(parity.introduced).toEqual([]);
  expect(parity.missing).toEqual([]);
  expect(leftOut(parity)).toEqual([
    ["expected", "C4V-KPI-008", "measure:umsatz", "geschaeftsfuehrung"],
    ["expected", "C4V-KPI-001", "measure:umsatz", "vertrieb"],
    ["expected", "C4V-KPI-002", "measure:umsatz", "vertrieb"],
    ["expected", "C4V-KPI-008", "measure:umsatz", "vertrieb"],
    ["merged", "C4V-REF-001", "measure:umsatz", "geschaeftsfuehrung"],
    ["merged", "C4V-REF-001", "measure:umsatz", "geschaeftsfuehrung"],
    ["merged", "C4V-REF-001", "measure:umsatz", "geschaeftsfuehrung"],
  ]);
  // The scored files are unchanged: leaving out is parity only.
  expect(parity.parityFiles).toBe(files);
  const parityCheck = findingsParityCheck(golden, files, parity);
  expect(parityCheck).toMatchObject({
    status: "verified",
    evidence: { leftOutKpiFindings: parity.leftOutKpiFindings },
  });
  const gate = applyD4({
    runs: runsOf("org:vertrieb", reportOf("org:vertrieb", scored, parityCheck)),
    requiredDepartments: ["org:vertrieb"],
  }).departments[0]?.gates.find((g) => g.id === "merge.findingsParity");
  expect(gate).toMatchObject({ status: "pass" });
});

test("a KPI the interview drafts under another id is left out on the merged side too", async () => {
  // The focus "Kennzahlen und Berichte" drafts a KPI with its statements but no data link.
  const { parity } = await evaluate(
    vertrieb(
      "Auftrag erfassen",
      `
  measure umsatz_vertrieb "Umsatz" {
    description "Fakturierter Umsatz des Vertriebs."
  }
`,
    ),
    "org:vertrieb",
    VERTRIEB,
  );
  expect(parity.introduced).toEqual([]);
  expect(parity.missing).toEqual([]);
  expect(leftOut(parity).filter(([side]) => side === "merged")).toEqual([
    ["merged", "C4V-KPI-008", "measure:umsatz_vertrieb", "geschaeftsfuehrung"],
    ["merged", "C4V-REF-001", "measure:umsatz", "geschaeftsfuehrung"],
    ["merged", "C4V-REF-001", "measure:umsatz", "geschaeftsfuehrung"],
    ["merged", "C4V-REF-001", "measure:umsatz", "geschaeftsfuehrung"],
    ["merged", "C4V-KPI-002", "measure:umsatz_vertrieb", "vertrieb"],
    ["merged", "C4V-KPI-008", "measure:umsatz_vertrieb", "vertrieb"],
  ]);
});

test("another department's KPI finding about the evaluated department's KPI is left out", async () => {
  // Geschäftsführung's persona states its role only: no Nettoumsatz, Gutschriftenquote or report.
  const { parity } = await evaluate(
    `department geschaeftsfuehrung "Geschäftsführung" {
  description "Leitung des Unternehmens"
  sites werk_a

  role gf "Geschäftsführer/in" {
    count 2
  }
}
`,
    "org:geschaeftsfuehrung",
    "departments/geschaeftsfuehrung/geschaeftsfuehrung.c4v",
  );
  expect(parity.introduced).toEqual([]);
  expect(parity.missing).toEqual([]);
  // Vertrieb's C4V-KPI-008 names Nettoumsatz as the other measure of its pair; the storage
  // check C4V-SRC-009 names it as the KPI that uses the fields without a column.
  expect(leftOut(parity)).toEqual([
    ["expected", "C4V-SRC-009", "measure:nettoumsatz", "masterdata.c4v"],
    ["expected", "C4V-SRC-009", "measure:nettoumsatz", "masterdata.c4v"],
    ["expected", "C4V-KPI-008", "measure:nettoumsatz", "geschaeftsfuehrung"],
    ["expected", "C4V-KPI-008", "measure:nettoumsatz", "vertrieb"],
  ]);
});

// The storage checks that name a KPI carry its key as the param `measure`, so a run that
// does not draft the department's KPI leaves them out with it (C4V-SRC-009 at the data, C4V-SRC-011
// at the fact table), never as a missing finding.
test("the storage checks about the department's KPI are left out with it", async () => {
  const logistikRun = await evaluate(logistik("lagermitarbeiter", "Lagermitarbeiter/in"));
  expect(logistikRun.parity.missing).toEqual([]);
  expect(
    logistikRun.parity.leftOutKpiFindings.map((f) => [
      f.side,
      f.diagnostic.code,
      f.diagnostic.target,
      f.diagnostic.params.measure,
    ]),
  ).toEqual([["expected", "C4V-SRC-011", "schema:erp_report.bestand", "measure:bestandsmenge"]]);
  const geschaeftsfuehrung = await evaluate(
    `department geschaeftsfuehrung "Geschäftsführung" {
  description "Leitung des Unternehmens"
  sites werk_a

  role gf "Geschäftsführer/in" {
    count 2
  }
}
`,
    "org:geschaeftsfuehrung",
    "departments/geschaeftsfuehrung/geschaeftsfuehrung.c4v",
  );
  expect(geschaeftsfuehrung.parity.missing).toEqual([]);
  expect(
    geschaeftsfuehrung.parity.leftOutKpiFindings
      .filter((f) => f.diagnostic.code === "C4V-SRC-009")
      .map((f) => [f.diagnostic.target, f.diagnostic.params.field, f.subject]),
  ).toEqual([
    ["data:rechnung", "field:rechnung.waehrung", "measure:nettoumsatz"],
    ["data:rechnungsposition", "field:rechnungsposition.material", "measure:nettoumsatz"],
  ]);
});
