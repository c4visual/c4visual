import { type CompileResult, classifyFile, compile } from "@c4visual/engine";
import {
  compareDependents,
  type Diagnostic,
  dependentsOf,
  diff,
  type FileSet,
  fieldPathText,
  findSource,
  joinPaths,
  type Measure,
  type ModelElement,
  type Process,
  portfolioDateFindings,
  processCallers,
  processHandOffs,
  processJourney,
  type Report,
  type SchemaKey,
  type System,
  semanticModel,
  sequenceOf,
  valueStreamMaturities,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  expectAgreesWithAdditivity,
  metricFlowShape,
} from "../../model/test/analysis/metricflow-shape";
import {
  applyPatch,
  changedPaths,
  type DemoManifest,
  demoFile,
  demoFiles,
  parsePatch,
  readDemoCompany,
  readManifest,
} from "./demo-layer";
import { documentsOf } from "./helpers";

// The demo company and its layer, tested like the golden test: `main` (the
// demo company, examples/demo-company) compiles with exactly the diagnostics its README lists,
// and each ref the manifest builds on top of it with exactly what the layer's README says. One
// compile per ref, so the test stays fast although the company is large.
const manifest = readManifest();
const company = readDemoCompany();
// What a commit step writes: the company's workspace files (c4visual.json, *.c4v, *.bpmn) and the
// texts of its documents. Its README.md stays out: in the root it is no workspace file.
const workspace: FileSet = new Map(
  [...company].filter(([path]) => classifyFile(path).kind !== "ignored"),
);
const refs = replay(manifest, workspace);

const PREDECESSOR = "snapshot/ist-2026-q3";
const SCENARIO = "scenario/soll-2027";
const [predecessor, main, scenario] = await Promise.all(
  [PREDECESSOR, "main", SCENARIO].map((ref) => {
    const files = refs.get(ref) as FileSet;
    return compile(files, documentsOf(files));
  }),
);
if (predecessor === undefined || main === undefined || scenario === undefined) {
  throw new Error("Expected three compiles");
}

/**
 * The files of every ref after the manifest's steps, as the demo loader leaves them: a commit
 * overlays the company's workspace files on the ref's head (the upload write path cannot delete),
 * a snapshot or a scenario starts at the head of its source.
 */
function replay(demo: DemoManifest, base: FileSet): ReadonlyMap<string, FileSet> {
  const heads = new Map<string, FileSet>();
  for (const step of demo.steps) {
    if (step.kind === "commit") {
      const files = step.patch === undefined ? base : applyPatch(base, demoFile(step.patch));
      heads.set(step.ref, new Map([...(heads.get(step.ref) ?? []), ...files]));
    } else {
      const source = heads.get(step.kind === "snapshot" ? step.ref : step.from);
      if (source === undefined) throw new Error(`${step.kind} ${step.name} has no source yet`);
      heads.set(`${step.kind}/${step.name}`, source);
    }
  }
  return heads;
}

/** Code, target and severity of a diagnostic, for order-independent comparisons. */
function identity(d: Pick<Diagnostic, "severity" | "code" | "target">): string {
  return `${d.severity} ${d.code} ${d.target ?? "-"}`;
}

/** The identities of a compile's diagnostics, sorted. */
function identities(result: CompileResult): readonly string[] {
  return result.diagnostics.map(identity).sort();
}

/** The rows of a README table of findings (`| severity | code | target …`), as identities. */
function tableRows(text: string): readonly string[] {
  return [...text.matchAll(/^\| (error|warning|info) \| (C4V-[A-Z]+-\d{3}) \| `([^`]+)`/gm)]
    .map(([, severity, code, target]) => `${severity} ${code} ${target}`)
    .sort();
}

/** The `N errors, N warnings, N infos` a text states first. */
function writtenCounts(text: string): { error: number; warning: number; info: number } {
  const [error, warning, info] = (
    text.match(/(\d+) errors, (\d+) warnings, (\d+) infos/)?.slice(1) ?? []
  ).map(Number);
  return { error: error ?? -1, warning: warning ?? -1, info: info ?? -1 };
}

/** The layer README's section of a ref: from its `### <ref>` heading to the next heading. */
function readmeSection(ref: string): string {
  const readme = demoFile("README.md");
  const start = readme.indexOf(`\n### \`${ref}\``);
  expect(start, `README section for ${ref}`).toBeGreaterThan(-1);
  const end = readme.indexOf("\n#", start + 1);
  return readme.slice(start, end === -1 ? undefined : end);
}

/** The demo company README's "Expected diagnostics" section. */
function companyExpected(): string {
  const readme = company.get("README.md") ?? "";
  const start = readme.indexOf("## Expected diagnostics");
  expect(start, "the demo company README's expected diagnostics").toBeGreaterThan(-1);
  return readme.slice(start, readme.indexOf("\n## ", start + 1));
}

/** The interface keys of a compiled model, sorted. */
function interfacesOf(result: CompileResult): readonly string[] {
  return Object.keys(result.model.elements)
    .filter((key) => key.startsWith("interface:"))
    .sort();
}

/** The elements of `kind` in a compiled model, by key. */
function elementsOf<K extends ModelElement["kind"]>(
  result: CompileResult,
  kind: K,
): readonly Extract<ModelElement, { kind: K }>[] {
  return Object.values(result.model.elements)
    .filter((element): element is Extract<ModelElement, { kind: K }> => element.kind === kind)
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * The bus matrix of the demo company README's "The data model" table: the dimensions of its
 * header (each column's code span), and per fact row the roles of each cell (its code spans), as
 * `fact dimension role, role` lines.
 */
function readmeBusMatrix(): {
  facts: readonly string[];
  dimensions: readonly string[];
  cells: readonly string[];
} {
  const readme = company.get("README.md") ?? "";
  const start = readme.indexOf("\n| Fact |");
  expect(start, "the demo company README's bus matrix").toBeGreaterThan(-1);
  const lines = readme.slice(start + 1).split("\n");
  const end = lines.findIndex((line) => !line.startsWith("|"));
  const [header = "", , ...rows] = lines.slice(0, end === -1 ? undefined : end);
  const spans = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map(([, span]) => span ?? "");
  const columns = (row: string) => row.split(" | ").map((cell) => cell.replace(/^\| |\s*\|$/g, ""));
  const dimensions = columns(header)
    .slice(1)
    .map((cell) => spans(cell)[0] ?? "");
  const facts: string[] = [];
  const cells: string[] = [];
  for (const row of rows) {
    const [fact = "", ...roles] = columns(row);
    const factKey = spans(fact)[0] ?? "";
    facts.push(factKey);
    roles.forEach((cell, index) => {
      if (spans(cell).length > 0) {
        cells.push(`${factKey} ${dimensions[index]} ${spans(cell).join(", ")}`);
      }
    });
  }
  return { facts, dimensions, cells };
}

/** The findings of `main` that the scenario resolves (the layer README's table). */
const RESOLVED = [
  "warning C4V-LOC-001 element:montage.werksbericht",
  "warning C4V-OT-001 interface:pruefstand_erp_direkt",
  "warning C4V-PR-003 process:o2c",
  "warning C4V-PR-005 process:montage",
];

describe("examples/demo-company: the demo's main", () => {
  test("compiles with exactly the expected diagnostics and counts of its README", () => {
    const expected = companyExpected();
    expect(identities(main)).toEqual(tableRows(expected));
    expect(main.stats.diagnostics).toEqual(writtenCounts(expected));
    expect(main.stats.diagnostics).toEqual({ error: 0, warning: 33, info: 25 });
  });

  test("end-to-end processes lead beyond their final step on both demo streams", () => {
    const handOffs = processHandOffs(main.model);
    expect(handOffs["process:o2c"]?.followUps).toEqual(["process:mahnwesen"]);
    expect(handOffs["process:p2p"]?.followUps).toEqual([]);
    expect(handOffs["process:austauschauftrag"]?.followUps).toEqual(["process:ersatzteilauftrag"]);
    expect(handOffs["process:ersatzteilauftrag"]?.followUps).toEqual(["process:mahnwesen"]);
    const hints = Object.entries(handOffs).flatMap(([from, entry]) =>
      entry.hints.map((hint) => [from, hint.process]),
    );
    expect(hints.sort()).toEqual([
      ["process:angebot_kalkulieren", "process:beschaffung_komponenten"],
      ["process:reklamation", "process:serviceeinsatz"],
    ]);
  });

  test("the o2c Medienbruch: the customer order typed into the assembly plant's own ERP", () => {
    expect(
      main.diagnostics
        .filter((d) => d.code === "C4V-PR-003" && d.target === "process:o2c")
        .map((d) => d.params),
    ).toEqual([
      {
        process: "process:o2c",
        data: "data:kundenauftrag",
        fromStep: "Task_Auftrag",
        fromSystem: "element:erp",
        toStep: "Task_Fertigung",
        toSystem: "element:erp_montage",
      },
    ]);
  });

  test("its size: departments, processes with and without BPMN, systems, Stammdaten", () => {
    const kinds = new Map<string, number>();
    for (const element of Object.values(main.model.elements)) {
      kinds.set(element.kind, (kinds.get(element.kind) ?? 0) + 1);
    }
    expect({
      department: kinds.get("department"),
      process: kinds.get("process"),
      bpmn: [...workspace.keys()].filter((path) => path.endsWith(".bpmn")).length,
      system: kinds.get("system"),
      masterData: kinds.get("masterData"),
      transactionData: kinds.get("transactionData"),
      capability: kinds.get("capability"),
      measure: kinds.get("measure"),
      report: kinds.get("report"),
    }).toEqual({
      department: 20,
      process: 79,
      bpmn: 22,
      system: 48,
      masterData: 15,
      transactionData: 40,
      capability: 44,
      measure: 19,
      report: 3,
    });
  });

  test("its documents: the README's table, the links to document control, and two processes without", () => {
    const section = (company.get("README.md") ?? "").split("\n## Documents\n")[1] ?? "";
    const written = [...(section.split("\n## ")[0] ?? "").matchAll(/^\| `([^`]+)` „/gm)].map(
      ([, id]) => `document:${id}`,
    );
    const documents = elementsOf(main, "document");
    const withText = documents.filter((document) => document.file !== undefined);
    expect(withText.map(({ key }) => key)).toEqual(written.sort());
    const kinds = withText.map((document) => document.documentKind).sort();
    expect(kinds.filter((kind) => kind === "work_instruction")).toHaveLength(6);
    expect(kinds.filter((kind) => kind === "test_case")).toHaveLength(2);
    expect(kinds.filter((kind) => kind === "system_guide")).toHaveLength(1);
    expect(documents.length - withText.length).toBe(23);
    expect(
      main.diagnostics.filter((d) => d.code.startsWith("C4V-DOC")).map((d) => d.target),
    ).toEqual(["process:fernwartung", "process:anfrage_klaeren"]);
  });

  test("the review statuses the README's process map line and its size table name (#430)", () => {
    const statuses = new Map<string, Map<string, number>>();
    const total = new Map<string, number>();
    for (const element of Object.values(main.model.elements)) {
      if (element.kind !== "process") continue;
      const status = String(element.properties.review_status ?? "none");
      const department = element.department.slice("org:".length);
      const own = statuses.get(department) ?? new Map<string, number>();
      own.set(status, (own.get(status) ?? 0) + 1);
      statuses.set(department, own);
      total.set(status, (total.get(status) ?? 0) + 1);
    }
    const of = (department: string) => Object.fromEntries(statuses.get(department) ?? []);
    // „41 approved, 14 in review, 14 drafts, 3 to rework, 7 without a status“
    expect(Object.fromEntries(total)).toEqual({
      approved: 41,
      in_review: 14,
      draft: 14,
      rework: 3,
      none: 7,
    });
    // „Marketing's processes are drafts, Service's are mostly still open (three „In Abstimmung“,
    // one draft, one to rework), Außendienst's are mixed (one of each)“
    expect(of("marketing")).toEqual({ draft: 3 });
    expect(of("service")).toMatchObject({ in_review: 3, draft: 1, rework: 1 });
    expect(of("aussendienst")).toEqual({ approved: 1, in_review: 1, draft: 1 });
  });
});

// Linked processes (spec 1.5, ADR-0048): the four calls the company's README names.
describe("examples/demo-company: linked processes", () => {
  const calls = (result: CompileResult) =>
    elementsOf(result, "process").flatMap((process) =>
      process.steps.flatMap((step) =>
        step.calls === undefined ? [] : [[process.key, step.id, step.calls]],
      ),
    );

  test("the same four calls on main, the predecessor and the scenario, one inside a department", () => {
    expect(calls(main)).toEqual([
      ["process:artikel_anlegen", "Task_Arbeitsplan", "process:arbeitsplan_anlegen"],
      ["process:lohnarbeit", "ruecklieferung", "process:wareneingang"],
      ["process:p2p", "wareneingang", "process:wareneingang"],
      ["process:wareneingang", "pruefung", "process:wareneingangspruefung"],
    ]);
    expect(calls(predecessor)).toEqual(calls(main));
    expect(calls(scenario)).toEqual(calls(main));
    const department = (key: string) =>
      (main.model.elements[key as "process:p2p"] as Process).department;
    const own = calls(main).filter(
      ([caller = "", , called = ""]) => department(caller) === department(called),
    );
    expect(own.map(([caller]) => caller)).toEqual(["process:artikel_anlegen"]);
  });

  test("used by: two departments call the goods receipt, the goods receipt the inspection", () => {
    const callers = processCallers(main.model);
    expect(callers["process:wareneingang"]).toEqual([
      {
        process: "process:lohnarbeit",
        department: "org:arbeitsvorbereitung",
        step: "ruecklieferung",
        name: "Rücklieferung vereinnahmen",
      },
      {
        process: "process:p2p",
        department: "org:einkauf",
        step: "wareneingang",
        name: "Wareneingang buchen",
      },
    ]);
    expect(callers["process:wareneingangspruefung"]?.map((c) => [c.process, c.step])).toEqual([
      ["process:wareneingang", "pruefung"],
    ]);
  });

  test("the goods receipt has its goods inspected between accepting and storing them", () => {
    const process = main.model.elements["process:wareneingang"] as Process;
    const journey = processJourney(main.model, process, sequenceOf(main, process.key));
    expect(journey.steps.map((step) => step.id)).toEqual([
      "annehmen",
      "pruefung",
      "einlagern",
      "buchen",
    ]);
    // The calling step keeps its own links (ADR-0048 §3).
    expect(journey.steps[1]).toMatchObject({
      name: "Ware prüfen lassen",
      element: "element:wms",
      performer: "role:logistik.wareneingang",
      reads: ["data:pruefbefund"],
      writes: [],
      via: ["interface:qms_wms"],
      calls: "process:wareneingangspruefung",
    });
    // The inspection writes what the step reads; data is not followed there, so no handover.
    expect(journey.handovers.filter((h) => h.toStep === "pruefung")).toEqual([]);
    const inspection = main.model.elements["process:wareneingangspruefung"] as Process;
    expect(inspection.steps.map((step) => [step.id, step.writes])).toEqual([
      ["umfang", []],
      ["pruefen", []],
      ["befund", ["data:pruefbefund"]],
      ["freigeben", []],
    ]);
  });

  test("the linked step of artikel_anlegen is drawn as a call activity and stays mapped", () => {
    const file = workspace.get("departments/arbeitsvorbereitung/processes/artikel-anlegen.bpmn");
    expect(file).toContain('<bpmn:callActivity id="Task_Arbeitsplan" name="Arbeitsplan zuordnen">');
    // The link is the DSL's: a drawing names no called process (ADR-0048 §2).
    expect(file).not.toContain("calledElement");
    const coverage = main.bpmnCoverage.find((c) => c.process === "process:artikel_anlegen");
    expect(coverage?.unmapped).toEqual([]);
    expect(coverage?.mapped).toContain("Task_Arbeitsplan");
  });

  test("a call adds no finding and moves no score: without the four, every ref has the same ones", async () => {
    for (const [ref, result] of [
      ["main", main],
      [PREDECESSOR, predecessor],
      [SCENARIO, scenario],
    ] as const) {
      const uncalled = new Map(
        [...(refs.get(ref) as FileSet)].map(([path, text]) => [
          path,
          path.endsWith(".c4v") ? text.replace(/^ +calls \w+\n/gm, "") : text,
        ]),
      );
      const without = await compile(uncalled);
      expect(calls(without)).toEqual([]);
      expect(identities(without)).toEqual(identities(result));
      // Nor does a call move a score: only the new step `pruefung` did (#493).
      expect(valueStreamMaturities(without.model, without)).toEqual(
        valueStreamMaturities(result.model, result),
      );
    }
  });
});

// The KPI story of the demo company: Controlling's management report
// with its KPIs, the fields behind them, the findings worth showing.
describe("examples/demo-company: KPIs, reports and the data model", () => {
  const semantic = semanticModel(main.model);
  const measures = elementsOf(main, "measure");

  test("the intentional KPI findings: two „Umsatz“, an Excel report, a KPI without data", () => {
    expect(
      main.diagnostics
        .filter((d) => d.code.startsWith("C4V-KPI-"))
        .map((d) => [d.code, d.target, d.params])
        .sort(),
    ).toEqual([
      ["C4V-KPI-002", "measure:kundenzufriedenheit", { measure: "measure:kundenzufriedenheit" }],
      [
        "C4V-KPI-008",
        "measure:nettoumsatz",
        {
          measure: "measure:nettoumsatz",
          name: "Umsatz",
          otherMeasure: "measure:umsatz",
          otherDepartment: "org:vertrieb",
        },
      ],
      [
        "C4V-KPI-008",
        "measure:umsatz",
        {
          measure: "measure:umsatz",
          name: "Umsatz",
          otherMeasure: "measure:nettoumsatz",
          otherDepartment: "org:controlling",
        },
      ],
      [
        "C4V-KPI-010",
        "report:lieferantenbericht",
        {
          report: "report:lieferantenbericht",
          system: "element:einkauf.lieferantenbewertung",
        },
      ],
    ]);
  });

  test("Controlling's Monatsbericht Geschäftsführung shows twelve lead-to-cash KPIs on the BI", () => {
    const report = main.model.elements["report:monatsbericht"] as Report;
    expect(report).toMatchObject({
      name: "Monatsbericht Geschäftsführung",
      department: "org:controlling",
      system: "element:bi",
      trigger: { kind: "schedule", schedule: "monatlich, 4. Werktag" },
    });
    expect(report.measures).toHaveLength(12);
    const byDepartment = Object.fromEntries(
      ["controlling", "vertrieb", "einkauf", "service"].map((id) => [
        id,
        measures.filter((m) => m.department === `org:${id}`).length,
      ]),
    );
    expect(byDepartment).toEqual({ controlling: 14, vertrieb: 1, einkauf: 3, service: 1 });
    // Every KPI has a definition; all but the survey are linked to data and have a time field.
    expect(semantic.coverage.defined).toHaveLength(19);
    expect(semantic.coverage.measures.filter((m) => !semantic.coverage.linked.includes(m))).toEqual(
      ["measure:kundenzufriedenheit"],
    );
    expect(semantic.coverage.timed).toEqual(semantic.coverage.linked);
  });

  test("Woher kommt die Zahl: Nettoumsatz from the invoice lines of the ERP and the steps that invoice", () => {
    const nettoumsatz = semantic.measures.find((m) => m.measure === "measure:nettoumsatz");
    expect(nettoumsatz).toMatchObject({
      additivity: "additive",
      fact: "data:rechnungsposition",
      time: "field:rechnung.rechnungsdatum",
      origin: {
        field: "field:rechnungsposition.nettowert",
        data: "data:rechnungsposition",
        origin: "element:erp.vertrieb",
        reports: ["report:monatsbericht"],
      },
    });
    expect(nettoumsatz?.breakdowns.map((b) => [fieldPathText(b.path), b.dimension])).toEqual([
      ["rechnung.rechnungsempfaenger -> kundengruppe", "data:kunde"],
      ["rechnungsposition.material -> sparte", "data:material"],
      ["rechnung.gesellschaft", "legalEntity"],
    ]);
    expect(nettoumsatz?.origin.writtenBy.map((step) => `${step.process} ${step.step}`)).toContain(
      "process:faktura Task_Rechnung",
    );
  });

  test("every demo-company KPI projects onto the MetricFlow shape (ADR-0040 §8)", () => {
    expect(
      measures.map((m: Measure) => {
        const shape = metricFlowShape(m);
        return [m.key, shape?.type ?? null, shape?.measure?.agg ?? null];
      }),
    ).toEqual([
      ["measure:aktive_lieferanten", "simple", "count_distinct"],
      ["measure:auftragseingang", "simple", "sum"],
      ["measure:ausschussmenge", "simple", "sum"],
      ["measure:ausschussquote", "derived", null],
      ["measure:bestandsreichweite", "derived", null],
      ["measure:bestandswert", "simple", "sum"],
      ["measure:bestellvolumen", "simple", "sum"],
      ["measure:deckungsbeitrag", "derived", null],
      ["measure:dso", "derived", null],
      ["measure:gutmenge", "simple", "sum"],
      ["measure:herstellkosten", "simple", "sum"],
      // No data yet (C4V-KPI-002): no MetricFlow form.
      ["measure:kundenzufriedenheit", null, null],
      // Record counts sum 1 at the grain (ADR-0040 §8, update 2026-11-29).
      ["measure:lieferpositionen", "simple", "sum"],
      ["measure:liefertreue", "derived", null],
      ["measure:lieferverzug", "simple", "average"],
      ["measure:nettoumsatz", "simple", "sum"],
      ["measure:offene_forderungen", "simple", "sum"],
      ["measure:termingerechte_positionen", "simple", "sum"],
      ["measure:umsatz", "simple", "sum"],
    ]);
    for (const m of measures) expectAgreesWithAdditivity(m);
    // The two snapshot KPIs keep their month-end value: a non-additive time dimension.
    expect(
      measures
        .filter((m) => metricFlowShape(m)?.measure?.non_additive_dimension !== undefined)
        .map((m) => [m.key, metricFlowShape(m)?.measure?.non_additive_dimension]),
    ).toEqual([
      ["measure:bestandswert", { name: "lagerbestand.stichtag", window_choice: "max" }],
      ["measure:offene_forderungen", { name: "offene_posten.stichtag", window_choice: "max" }],
    ]);
  });

  test("the bus matrix is the one the README states; lines reach their header's dimensions", () => {
    const stated = readmeBusMatrix();
    const { busMatrix } = semantic;
    expect(busMatrix.facts).toEqual(stated.facts);
    expect([...busMatrix.dimensions].sort()).toEqual([...stated.dimensions].sort());
    expect(
      busMatrix.cells
        .map((cell) => `${cell.fact} ${cell.dimension} ${cell.roles.map(fieldPathText).join(", ")}`)
        .sort(),
    ).toEqual([...stated.cells].sort());
    // The README calls every dimension conformed.
    expect(semantic.dimensions).toHaveLength(5);
    expect(semantic.dimensions.every((d) => d.conformed)).toBe(true);
    // A line reaches the dimensions of its header through the header's fields.
    const line = busMatrix.cells.find(
      (cell) => cell.fact === "data:rechnungsposition" && cell.dimension === "data:kunde",
    );
    expect(line?.roles.map(fieldPathText)).toContain("rechnung.rechnungsempfaenger");
    expect(semantic.facts.filter((f) => f.snapshot === "periodic").map((f) => f.fact)).toEqual([
      "data:lagerbestand",
      "data:offene_posten",
    ]);
  });
});

// The demo company's physical sources and the hosted service's DWH on main: the ERP's document
// and master data tables, the CRM's accounts and the declared DWH of the BI platform with its
// seven facts.
describe("examples/demo-company: sources and the hosted service's DWH", () => {
  const semantic = semanticModel(main.model);
  /** A table's or column's physical name (`TABLE`, `TABLE.COLUMN`) by its key. */
  const physical = (key: SchemaKey): string => {
    const element = main.model.elements[key];
    if (element?.kind === "column") {
      return `${main.model.elements[element.parent]?.name}.${element.name}`;
    }
    return element?.name ?? key;
  };

  test("the SRC findings: the demo's one gap, the CRM without a dialect, the ERP's copies and the stock value", () => {
    const copy = (table: string, from: string, data: string) => [
      `info C4V-SRC-003 schema:bi_mart.${table}`,
      {
        table: `schema:bi_mart.${table}`,
        from: `schema:erp_dbo.${from}`,
        data: `data:${data}`,
        system: "element:erp",
      },
    ];
    expect(
      main.diagnostics
        .filter((d) => d.code.startsWith("C4V-SRC-"))
        .map((d) => [identity(d), d.params]),
    ).toEqual([
      // The ERP's month-end stock has quantities only: the DWH values it.
      [
        "info C4V-SRC-009 data:lagerbestand",
        {
          data: "data:lagerbestand",
          field: "field:lagerbestand.wert",
          measure: "measure:bestandswert",
        },
      ],
      // The DWH loads what the MES, the LVS and the PLM create or lead from the ERP's copies.
      copy("fakt_rueckmeldung", "rueckmeldung", "rueckmeldung"),
      copy("fakt_lieferung", "lieferscheinkopf", "lieferschein"),
      copy("fakt_lieferung", "lieferscheinposition", "lieferschein"),
      copy("fakt_lieferung", "lieferscheinposition", "lieferscheinposition"),
      [
        "warning C4V-SRC-005 schema:bi_mart.dim_kunde",
        {
          table: "schema:bi_mart.dim_kunde",
          from: "schema:crm_dbo.kunde",
          data: "data:kunde.kontakt",
          fromSystem: "element:crm",
          toSystem: "element:bi",
        },
      ],
      copy("dim_material", "material", "material.konstruktion"),
      ["info C4V-SRC-020 schema:crm_dbo", { schema: "schema:crm_dbo" }],
    ]);
    // The platform's DWH is a container with a technology, so its schema has a dialect.
    expect(main.model.elements["element:bi.dwh"]).toMatchObject({ kind: "container" });
    expect(
      semantic.physical.tables.map((t) => `${physical(t.table)} ${t.system} ${t.role}`),
    ).toEqual([
      "DIM_DATE element:bi dimension",
      "DIM_CUSTOMER element:bi dimension",
      "DIM_SUPPLIER element:bi dimension",
      "DIM_MATERIAL element:bi dimension",
      "FACT_ORDERS element:bi fact",
      "FACT_STOCK element:bi fact",
      "FACT_PURCHASE_ORDERS element:bi fact",
      "FACT_DELIVERIES element:bi fact",
      "FACT_OPEN_ITEMS element:bi fact",
      "FACT_CONFIRMATIONS element:bi fact",
      "FACT_SALES element:bi fact",
      "DIM_COMPANY element:bi dimension",
      "DIM_PLANT element:bi dimension",
      "ACCOUNT element:crm source",
      "AUFTRAGSKOPF element:erp source",
      "AUFTRAGSPOS element:erp source",
      "BESTELLKOPF element:erp source",
      "BESTELLPOS element:erp source",
      "BESTAND_MONATSENDE element:erp source",
      "LIEFERANT element:erp source",
      "LIEFERSCHEINKOPF element:erp source",
      "LIEFERSCHEINPOS element:erp source",
      "MATERIAL element:erp source",
      "OP_MONATSENDE element:erp source",
      "RECHNUNGSKOPF element:erp source",
      "RECHNUNGSPOS element:erp source",
      "RUECKMELDUNG element:erp source",
      "WARENEINGANG element:erp source",
    ]);
    // Every fact of the bus matrix with a KPI has a fact table, every dimension a dimension table.
    expect(
      semantic.physical.coverage.facts
        .filter((f) => f.tables.length > 0)
        .map((f) => `${f.fact} ${f.tables.map(physical).join(", ")}`),
    ).toEqual([
      "data:bestellposition FACT_PURCHASE_ORDERS",
      "data:kundenauftragsposition FACT_ORDERS",
      "data:lagerbestand FACT_STOCK",
      "data:lieferscheinposition FACT_DELIVERIES",
      "data:offene_posten FACT_OPEN_ITEMS",
      "data:rechnungsposition FACT_SALES",
      "data:rueckmeldung FACT_CONFIRMATIONS",
    ]);
    expect(
      semantic.physical.coverage.dimensions.map(
        (d) => `${d.dimension} ${d.tables.map(physical).join(", ")}`,
      ),
    ).toEqual([
      "data:kunde DIM_CUSTOMER",
      "data:lieferant DIM_SUPPLIER",
      "data:material DIM_MATERIAL",
      "legalEntity DIM_COMPANY",
      "site DIM_PLANT",
    ]);
  });

  test("15 of the 19 KPIs reach a source column; the four the README names stay untraced", () => {
    const measures = elementsOf(main, "measure").map((m) => m.key);
    const { sourced } = semantic.physical.coverage;
    expect(measures).toHaveLength(19);
    expect(sourced).toHaveLength(15);
    // No data (C4V-KPI-002), a delay kept in Einkauf's workbook, a stock value the DWH computes
    // and the reach computed from it.
    expect(measures.filter((m) => !sourced.includes(m))).toEqual([
      "measure:bestandsreichweite",
      "measure:bestandswert",
      "measure:kundenzufriedenheit",
      "measure:lieferverzug",
    ]);
    const readme = company.get("README.md") ?? "";
    for (const name of [
      "Kundenzufriedenheit",
      "Lieferverzug",
      "Bestandswert",
      "Bestandsreichweite",
    ]) {
      expect(readme).toContain(`**${name}`);
    }
    // The Monatsbericht: 8 of its 12 KPIs traced from the source table to the report.
    const report = main.model.elements["report:monatsbericht"] as Report;
    expect(report.measures.filter((m) => sourced.includes(m))).toHaveLength(8);
    // Auftragseingang and Offene Forderungen down to the column, as the README says.
    const columns = (key: string) => {
      const origin = semantic.physical.measures.find((m) => m.measure === key);
      return [...(origin?.sourceColumns ?? []), ...(origin?.dwhColumns ?? [])].map((c) =>
        physical(c.column),
      );
    };
    expect(columns("measure:auftragseingang")).toEqual([
      "AUFTRAGSPOS.NETTO",
      "FACT_ORDERS.NET_AMOUNT",
    ]);
    expect(columns("measure:offene_forderungen")).toEqual([
      "OP_MONATSENDE.OFFEN_BETRAG",
      "FACT_OPEN_ITEMS.OPEN_AMOUNT",
    ]);
    // The stock value is computed in the DWH: a DWH column without a source column.
    expect(columns("measure:bestandswert")).toEqual(["FACT_STOCK.STOCK_VALUE"]);
  });

  test("Woher kommt die Zahl: Nettoumsatz → RECHNUNGSPOS.NETTO (ERP) → FACT_SALES.NET_AMOUNT (DWH)", () => {
    const origin = semantic.physical.measures.find((m) => m.measure === "measure:nettoumsatz");
    expect(origin?.field).toBe("field:rechnungsposition.nettowert");
    expect(origin?.sourceColumns.map((c) => [physical(c.column), c.system, c.leading])).toEqual([
      ["RECHNUNGSPOS.NETTO", "element:erp", true],
    ]);
    expect(origin?.dwhColumns.map((c) => [physical(c.column), c.system, c.role])).toEqual([
      ["FACT_SALES.NET_AMOUNT", "element:bi", "fact"],
    ]);
    // The DWH column is loaded from the ERP's, and only from it.
    const source = findSource(main.model, "field:rechnungsposition.nettowert");
    expect(
      source.lineage.map((l) => [physical(l.column), l.origins.map(physical), l.ambiguous]),
    ).toEqual([["FACT_SALES.NET_AMOUNT", ["RECHNUNGSPOS.NETTO"], false]]);
    // Every KPI on the invoice reaches a source column: the ERP stores every field they use.
    expect(semantic.physical.coverage.sourced).toEqual(
      expect.arrayContaining([
        "measure:deckungsbeitrag",
        "measure:herstellkosten",
        "measure:nettoumsatz",
        "measure:umsatz",
      ]),
    );
  });

  test("the join of every DWH fact × role, and the line → header join in the ERP", () => {
    const { joins, headerJoins } = joinPaths(main.model);
    expect(
      joins
        .filter((j) => j.layer === "dwh")
        .map((j) => [
          `${physical(j.factTable)} ${fieldPathText(j.role)}`,
          j.table === undefined ? null : physical(j.table),
          j.dialect ?? null,
          j.derivable ? j.steps.map((step) => `${step.kind} ${step.fragment}`) : j.blocked,
        ]),
    ).toEqual([
      [
        "FACT_PURCHASE_ORDERS bestellung.lieferant",
        "DIM_SUPPLIER",
        "tsql",
        ["businessKey ON f.SUPPLIER_NO = d.SUPPLIER_NO"],
      ],
      [
        "FACT_PURCHASE_ORDERS bestellposition.material",
        "DIM_MATERIAL",
        "tsql",
        [
          "businessKey ON f.MATERIAL_NO = d.MATERIAL_NO AND f.ORDER_DATE >= d.VALID_FROM AND (d.VALID_TO IS NULL OR f.ORDER_DATE < d.VALID_TO)",
        ],
      ],
      ["FACT_PURCHASE_ORDERS bestellung.werk", "DIM_PLANT", "tsql", ["org ON f.PLANT = d.PLANT"]],
      [
        "FACT_PURCHASE_ORDERS bestellposition.liefertermin",
        "DIM_DATE",
        "tsql",
        ["date ON f.PROMISED_DATE = d.CALENDAR_DATE"],
      ],
      [
        "FACT_PURCHASE_ORDERS bestellung.bestelldatum",
        "DIM_DATE",
        "tsql",
        ["date ON f.ORDER_DATE = d.CALENDAR_DATE"],
      ],
      [
        "FACT_ORDERS kundenauftrag.auftraggeber",
        "DIM_CUSTOMER",
        "tsql",
        ["references ON f.CUSTOMER_KEY = d.CUSTOMER_KEY"],
      ],
      ["FACT_ORDERS kundenauftrag.auftraggeber -> zentrale", "DIM_CUSTOMER", "tsql", "missingPair"],
      [
        "FACT_ORDERS kundenauftragsposition.material",
        "DIM_MATERIAL",
        "tsql",
        [
          "businessKey ON f.MATERIAL_NO = d.MATERIAL_NO AND f.ORDER_DATE >= d.VALID_FROM AND (d.VALID_TO IS NULL OR f.ORDER_DATE < d.VALID_TO)",
        ],
      ],
      ["FACT_ORDERS kundenauftrag.werk", "DIM_PLANT", "tsql", ["org ON f.PLANT = d.PLANT"]],
      [
        "FACT_ORDERS kundenauftrag.auftragsdatum",
        "DIM_DATE",
        "tsql",
        ["date ON f.ORDER_DATE = d.CALENDAR_DATE"],
      ],
      [
        "FACT_ORDERS kundenauftrag.liefertermin",
        "DIM_DATE",
        "tsql",
        ["date ON f.PROMISED_DATE = d.CALENDAR_DATE"],
      ],
      [
        "FACT_STOCK lagerbestand.material",
        "DIM_MATERIAL",
        "tsql",
        [
          "businessKey ON f.MATERIAL_NO = d.MATERIAL_NO AND f.SNAPSHOT_DATE >= d.VALID_FROM AND (d.VALID_TO IS NULL OR f.SNAPSHOT_DATE < d.VALID_TO)",
        ],
      ],
      ["FACT_STOCK lagerbestand.werk", "DIM_PLANT", "tsql", ["org ON f.PLANT = d.PLANT"]],
      [
        "FACT_STOCK lagerbestand.stichtag",
        "DIM_DATE",
        "tsql",
        ["date ON f.SNAPSHOT_DATE = d.CALENDAR_DATE"],
      ],
      [
        "FACT_DELIVERIES lieferscheinposition.material",
        "DIM_MATERIAL",
        "tsql",
        [
          "businessKey ON f.MATERIAL_NO = d.MATERIAL_NO AND f.SHIP_DATE >= d.VALID_FROM AND (d.VALID_TO IS NULL OR f.SHIP_DATE < d.VALID_TO)",
        ],
      ],
      ["FACT_DELIVERIES lieferschein.werk", "DIM_PLANT", "tsql", ["org ON f.PLANT = d.PLANT"]],
      [
        "FACT_DELIVERIES lieferschein.versanddatum",
        "DIM_DATE",
        "tsql",
        ["date ON f.SHIP_DATE = d.CALENDAR_DATE"],
      ],
      [
        "FACT_OPEN_ITEMS offene_posten.kunde",
        "DIM_CUSTOMER",
        "tsql",
        ["references ON f.CUSTOMER_KEY = d.CUSTOMER_KEY"],
      ],
      ["FACT_OPEN_ITEMS offene_posten.kunde -> zentrale", "DIM_CUSTOMER", "tsql", "missingPair"],
      [
        "FACT_OPEN_ITEMS offene_posten.stichtag",
        "DIM_DATE",
        "tsql",
        ["date ON f.SNAPSHOT_DATE = d.CALENDAR_DATE"],
      ],
      [
        "FACT_SALES rechnung.rechnungsempfaenger",
        "DIM_CUSTOMER",
        "tsql",
        ["references ON f.CUSTOMER_KEY = d.CUSTOMER_KEY"],
      ],
      [
        "FACT_SALES rechnung.rechnungsempfaenger -> zentrale",
        "DIM_CUSTOMER",
        "tsql",
        "missingPair",
      ],
      [
        "FACT_SALES rechnungsposition.material",
        "DIM_MATERIAL",
        "tsql",
        [
          "businessKey ON f.MATERIAL_NO = d.MATERIAL_NO AND f.INVOICE_DATE >= d.VALID_FROM AND (d.VALID_TO IS NULL OR f.INVOICE_DATE < d.VALID_TO)",
        ],
      ],
      [
        "FACT_SALES rechnung.gesellschaft",
        "DIM_COMPANY",
        "tsql",
        ["org ON f.COMPANY_CODE = d.COMPANY_CODE"],
      ],
      [
        "FACT_SALES rechnung.faelligkeit",
        "DIM_DATE",
        "tsql",
        ["date ON f.DUE_DATE = d.CALENDAR_DATE"],
      ],
      [
        "FACT_SALES rechnung.rechnungsdatum",
        "DIM_DATE",
        "tsql",
        ["references ON f.DATE_KEY = d.DATE_KEY"],
      ],
      [
        "FACT_CONFIRMATIONS rueckmeldung.material",
        "DIM_MATERIAL",
        "tsql",
        [
          "businessKey ON f.MATERIAL_NO = d.MATERIAL_NO AND f.CONFIRMATION_DATE >= d.VALID_FROM AND (d.VALID_TO IS NULL OR f.CONFIRMATION_DATE < d.VALID_TO)",
        ],
      ],
      ["FACT_CONFIRMATIONS rueckmeldung.werk", "DIM_PLANT", "tsql", ["org ON f.PLANT = d.PLANT"]],
      [
        "FACT_CONFIRMATIONS rueckmeldung.datum",
        "DIM_DATE",
        "tsql",
        ["date ON f.CONFIRMATION_DATE = d.CALENDAR_DATE"],
      ],
    ]);
    // In the ERP the document tables join its material and supplier tables by their numbers, a
    // line through its header for the header's roles, and each line table its header table.
    expect(
      joins
        .filter((j) => j.layer === "source" && j.derivable)
        .map((j) =>
          [
            `${physical(j.factTable)} ${fieldPathText(j.role)}`,
            j.table === undefined ? "" : physical(j.table),
            ...j.steps.map((step) => `${step.kind} ${step.fragment}`),
          ].join(" | "),
        ),
    ).toEqual([
      "BESTELLPOS bestellung.lieferant | LIEFERANT | header ON f.BESTELL_NR = h.BESTELL_NR | businessKey ON h.LIEFERANT_NR = d.LIEFERANT_NR",
      "BESTELLPOS bestellposition.material | MATERIAL | businessKey ON f.MATNR = d.MATNR",
      "BESTELLKOPF bestellung.lieferant | LIEFERANT | businessKey ON f.LIEFERANT_NR = d.LIEFERANT_NR",
      "AUFTRAGSPOS kundenauftragsposition.material | MATERIAL | businessKey ON f.MATNR = d.MATNR",
      "BESTAND_MONATSENDE lagerbestand.material | MATERIAL | businessKey ON f.MATNR = d.MATNR",
      "LIEFERSCHEINPOS lieferscheinposition.material | MATERIAL | businessKey ON f.MATNR = d.MATNR",
      "RECHNUNGSPOS rechnungsposition.material | MATERIAL | businessKey ON f.MATNR = d.MATNR",
      "RUECKMELDUNG rueckmeldung.material | MATERIAL | businessKey ON f.MATNR = d.MATNR",
    ]);
    expect(
      headerJoins.map((h) => [physical(h.factTable), physical(h.headerTable), h.step.fragment]),
    ).toEqual([
      ["BESTELLPOS", "BESTELLKOPF", "ON f.BESTELL_NR = h.BESTELL_NR"],
      ["AUFTRAGSPOS", "AUFTRAGSKOPF", "ON f.AUFTRAG_NR = h.AUFTRAG_NR"],
      ["LIEFERSCHEINPOS", "LIEFERSCHEINKOPF", "ON f.LIEFERSCHEIN_NR = h.LIEFERSCHEIN_NR"],
      ["RECHNUNGSPOS", "RECHNUNGSKOPF", "ON f.RECHNUNG_NR = h.RECHNUNG_NR"],
    ]);
  });

  test("the BI platform's contract-end hint shows from 90 days before the last day to give notice", () => {
    const hint = (today: string) =>
      portfolioDateFindings(main.model, today)
        .filter((d) => d.target === "element:bi")
        .map((d) => [d.code, d.params]);
    // The hosted service's contract ends on 2027-09-30 with twelve months' notice.
    expect(hint("2026-11-29")).toEqual([
      [
        "C4V-VAL-009",
        {
          element: "element:bi",
          date: "2027-09-30",
          months: 12,
          lastDay: "2026-09-30",
          notice: "missed",
        },
      ],
    ]);
    expect(hint("2026-07-02")).toHaveLength(1);
    expect(hint("2026-07-01")).toEqual([]);
    expect(hint("2027-10-01")).toEqual([]);
  });
});

describe("examples/demo-company-layer: manifest", () => {
  test("builds the predecessor snapshot, then the demo company, then the scenario", () => {
    expect(manifest.example).toBe("../demo-company");
    expect(
      manifest.steps.map((step) =>
        step.kind === "commit"
          ? `commit ${step.ref}${step.patch === undefined ? "" : ` + ${step.patch}`}`
          : step.kind === "snapshot"
            ? `snapshot ${step.name} of ${step.ref}`
            : `scenario ${step.name} from ${step.from}`,
      ),
    ).toEqual([
      "commit main + predecessor.patch",
      "snapshot ist-2026-q3 of main",
      "commit main",
      "scenario soll-2027 from main",
      "commit scenario/soll-2027 + scenario.patch",
    ]);
  });

  test("names are ref slugs and every commit has a German message", () => {
    for (const step of manifest.steps) {
      if (step.kind === "commit") {
        expect(step.message.trim().length).toBeGreaterThan(0);
        expect(step.message.length).toBeLessThanOrEqual(4000);
      } else {
        expect(step.name).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      }
    }
  });

  test("the layer holds only the README, the manifest, its patches, the approvals, pictures, knowledge sources, translations and import samples", () => {
    const patches = manifest.steps.flatMap((step) =>
      step.kind === "commit" && step.patch !== undefined ? [step.patch] : [],
    );
    const unexpected = demoFiles().filter(
      (path) =>
        !["README.md", "demo.json", "approvals.json", ...patches].includes(path) &&
        !path.startsWith("import/") &&
        !path.startsWith("knowledge/") &&
        !path.startsWith("translations/") &&
        !path.startsWith("pictures/"),
    );
    expect(unexpected).toEqual([]);
  });

  test("its approvals name documents of the company once, with their text and their department (#853)", () => {
    const approvals = JSON.parse(demoFile("approvals.json")) as readonly {
      document: string;
      file: string;
      department: string;
    }[];
    const keys = approvals.map(({ document }) => document);
    expect(keys.length).toBeGreaterThan(0);
    expect(keys).toEqual([...new Set(keys)]);

    const documents = new Map(
      elementsOf(main, "document").map((document) => [document.key as string, document]),
    );
    const names = new Map(
      elementsOf(main, "department").map(({ key, name }) => [key as string, name]),
    );
    const inCompany = keys.map((key) => {
      const document = documents.get(key);
      const department = names.get(document?.department ?? "");
      return { document: document?.key, file: document?.file, department };
    });
    expect(inCompany).toEqual(approvals);
  });

  test("main ends as the demo company's workspace files, unchanged", () => {
    expect(workspace.has("README.md")).toBe(false);
    expect(workspace.size).toBeGreaterThan(0);
    expect(refs.get("main")).toEqual(workspace);
  });

  test("the patches change workspace files hunk by hunk once, and only the scenario adds one", () => {
    for (const [patch, added] of [
      ["predecessor.patch", []],
      ["scenario.patch", ["catalog/erp-neu.c4v"]],
    ] as const) {
      const changed = [...parsePatch(demoFile(patch)).keys()].sort();
      expect(changed.length).toBeGreaterThan(0);
      for (const path of changed) expect(classifyFile(path).kind).not.toBe("ignored");
      const patched = applyPatch(company, demoFile(patch));
      expect([...patched.keys()]).toEqual([...company.keys(), ...added]);
      expect(changedPaths(company, patched)).toEqual(changed);
    }
  });
});

describe("examples/demo-company-layer: what the refs show", () => {
  test("the predecessor has the findings of main, as its README says", () => {
    expect(identities(predecessor)).toEqual(identities(main));
    expect(predecessor.stats.diagnostics).toEqual(writtenCounts(readmeSection(PREDECESSOR)));
  });

  test("the predecessor differs from main by the WMS → carrier portal interface", () => {
    const before = interfacesOf(predecessor);
    const after = interfacesOf(main);
    expect(after.filter((key) => !before.includes(key))).toEqual(["interface:wms_spedition"]);
    expect(before.filter((key) => !after.includes(key))).toEqual([]);
  });

  test("the scenario fixes C4V-OT-001 and the o2c Medienbruch (C4V-PR-003) of main, two more, none new", () => {
    const section = readmeSection(SCENARIO);
    expect(tableRows(section)).toEqual(RESOLVED);
    // The ERP's copies (C4V-SRC-003) move with their tables onto the own DWH's schema.
    expect(identities(scenario)).toEqual(
      identities(main)
        .filter((d) => !RESOLVED.includes(d))
        .map((d) => (d.includes("C4V-SRC-003") ? d.replace("bi_mart.", "bi_eigen_mart.") : d))
        .sort(),
    );
    expect(scenario.stats.diagnostics).toEqual(writtenCounts(section));
    expect(scenario.stats.diagnostics).toEqual({ error: 0, warning: 29, info: 25 });
  });

  test("the scenario: the assembly plant on the central ERP, the test bench through its software", () => {
    const { elements } = scenario.model;
    expect(main.model.elements["element:erp_montage"]).toBeDefined();
    expect(elements["element:erp_montage"]).toBeUndefined();
    expect(elements["element:montage.werksbericht"]).toBeUndefined();
    expect(elements["interface:pruefstand_erp_direkt"]).toBeUndefined();
    expect(elements["interface:pruefstand_erp"]).toMatchObject({
      source: "element:pruefstand",
      target: "element:erp",
    });
    expect((elements["element:erp"] as System).sites).toEqual(["org:stammwerk", "org:montagewerk"]);
    const o2c = elements["process:o2c"] as Process;
    const journey = processJourney(scenario.model, o2c, sequenceOf(scenario, o2c.key));
    expect(journey.handovers.filter((h) => h.medienbruch)).toEqual([]);
  });

  test("the scenario's new ERP: Einkauf writes its orders there, everything after them stays in the ERP", () => {
    const { elements } = scenario.model;
    expect(main.model.elements["element:erp_neu"]).toBeUndefined();
    expect(elements["element:erp_neu"]).toMatchObject({
      name: "Neues ERP",
      properties: { lifecycle: "planned" },
    });
    expect(elements["interface:erp_neu_erp"]).toMatchObject({
      source: "element:erp_neu",
      target: "element:erp",
      bidirectional: true,
      carries: ["data:lieferant", "data:material", "data:bestellung"],
    });
    // Of today's ERP only the site of the consolidation differs, of p2p only the step that writes the order.
    const erp = (result: CompileResult) => result.model.elements["element:erp"] as System;
    expect(erp(scenario).properties).toEqual(erp(main).properties);
    const systems = (result: CompileResult) =>
      (result.model.elements["process:p2p"] as Process).steps.map(({ id, system }) => [id, system]);
    expect(systems(main).find(([id]) => id === "bestellen")).toEqual([
      "bestellen",
      "element:erp.einkauf",
    ]);
    expect(systems(scenario)).toEqual(
      systems(main).map(([id, system]) => [id, id === "bestellen" ? "element:erp_neu" : system]),
    );
  });

  test("the scenario's step Eigenständiges Berichtswesen: the reports move to the company's own BI", () => {
    const system = (result: CompileResult, key: `element:${string}`) =>
      result.model.elements[key] as System | undefined;
    // main: the hosted service of an external provider, its contract ending in 2027.
    expect(system(main, "element:bi")?.properties).toMatchObject({
      hosting: "external_provider",
      contract_end: "2027-09-30",
      disposition: "migrate",
    });
    expect(system(main, "element:bi_eigen")).toBeUndefined();
    // The scenario: the own platform, fed from the ERP; the old one phases out with the contract.
    expect(system(scenario, "element:bi_eigen")).toMatchObject({ category: "bi" });
    expect(scenario.model.elements["interface:erp_bi_eigen"]).toMatchObject({
      source: "element:erp",
      target: "element:bi_eigen",
    });
    const reportSystems = (result: CompileResult) =>
      elementsOf(result, "report").map((report) => [report.key, report.system]);
    expect(reportSystems(main)).toEqual([
      ["report:lieferantenbericht", "element:einkauf.lieferantenbewertung"],
      ["report:monatsbericht", "element:bi"],
      ["report:wochenbericht", "element:bi"],
    ]);
    expect(reportSystems(scenario)).toEqual([
      ["report:lieferantenbericht", "element:einkauf.lieferantenbewertung"],
      ["report:monatsbericht", "element:bi_eigen"],
      ["report:wochenbericht", "element:bi_eigen"],
    ]);
    // „Vergleichen mit“ main: what the step adds and changes, beside the ERP consolidation's.
    const changes = diff(main.model, scenario.model);
    expect(changes.added.map((entry) => entry.key)).toEqual(
      expect.arrayContaining(["element:bi_eigen", "interface:erp_bi_eigen"]),
    );
    expect(
      changes.changed
        .filter((entry) => entry.key.startsWith("report:") || entry.key === "element:bi")
        .map((entry) => [entry.key, entry.fields.map((field) => field.path.join("."))]),
    ).toEqual([
      [
        "element:bi",
        ["properties.disposition", "properties.lifecycle", "properties.lifecycle_until"],
      ],
      ["report:monatsbericht", ["system"]],
      ["report:wochenbericht", ["system"]],
    ]);
  });

  test("„Was hängt an diesem System?“ against Soll 2027: the loads, reports and steps moved, the customer dimension stays", () => {
    const compared = compareDependents(main.model, scenario.model, "element:bi", {
      main: { stepSequences: main.stepSequences },
      scenario: { stepSequences: scenario.stepSequences },
    });
    const marks = <T extends { readonly scenario: { mark: string; to: readonly string[] } }>(
      dependents: readonly T[],
      name: (dependent: T) => string,
    ) => dependents.map((d) => `${name(d)} ${d.scenario.mark} ${d.scenario.to.join(", ")}`.trim());
    const toOwn = (names: readonly string[]) =>
      names.map((name) => `${name} moved element:bi_eigen`);
    // The loads: the facts and the other dimensions are rebuilt in bi_eigen_mart (the same dbt
    // models), the CRM-loaded customer dimension stays on the hosted service.
    const rebuilt = (table: string) => [
      `schema:bi_mart.${table}`,
      "moved",
      [`schema:bi_eigen_mart.${table}`],
      ["element:bi_eigen"],
    ];
    expect(
      compared.tables.map((t) => [t.table, t.scenario.mark, t.scenario.replacedBy, t.scenario.to]),
    ).toEqual([
      rebuilt("dim_datum"),
      ["schema:bi_mart.dim_kunde", "stays", [], []],
      rebuilt("dim_lieferant"),
      rebuilt("dim_material"),
      rebuilt("fakt_auftrag"),
      rebuilt("fakt_bestand"),
      rebuilt("fakt_bestellung"),
      rebuilt("fakt_lieferung"),
      rebuilt("fakt_offene_posten"),
      rebuilt("fakt_rueckmeldung"),
      rebuilt("fakt_umsatz"),
      rebuilt("gesellschaft"),
      rebuilt("werk"),
    ]);
    // The reports, the KPIs stored in the moved fact table, every step and its role move along.
    expect(marks(compared.reports, (r) => r.report)).toEqual(
      toOwn(["report:monatsbericht", "report:wochenbericht"]),
    );
    expect(marks(compared.measures, (m) => m.measure)).toEqual(
      toOwn([
        "measure:aktive_lieferanten",
        "measure:auftragseingang",
        "measure:ausschussmenge",
        "measure:ausschussquote",
        "measure:bestandsreichweite",
        "measure:bestandswert",
        "measure:bestellvolumen",
        "measure:deckungsbeitrag",
        "measure:dso",
        "measure:gutmenge",
        "measure:herstellkosten",
        "measure:lieferpositionen",
        "measure:liefertreue",
        "measure:nettoumsatz",
        "measure:offene_forderungen",
        "measure:termingerechte_positionen",
        "measure:umsatz",
      ]),
    );
    expect(marks(compared.steps, (s) => `${s.process} ${s.step}`)).toEqual(
      toOwn([
        "process:auftragseingangsprognose auswerten",
        "process:kampagne_planen auswertung",
        "process:kostenstellenbericht daten",
        "process:liefermahnung liste",
        "process:managementbericht kennzahlen",
        "process:managementbericht kommentieren",
        "process:monatsabschluss berichten",
        "process:nachkalkulation vergleichen",
        "process:termintreue_ersatzteile auswerten",
        "process:terminverzug rueckstand",
      ]),
    );
    expect(compared.roles.every((r) => r.scenario.mark === "moved")).toBe(true);
    // The deliveries: erp_bi and crm_bi are replaced by agreed interfaces to the own platform,
    // the marketing automation's interface is redirected to it.
    expect(
      compared.interfaces.map((i) => [i.interface, i.scenario.mark, i.scenario.replacedBy]),
    ).toEqual([
      ["interface:crm_bi", "moved", ["interface:crm_bi_eigen"]],
      ["interface:erp_bi", "moved", ["interface:erp_bi_eigen"]],
      ["interface:ma_bi_lead", "moved", []],
    ]);
    expect(compared.counts).toEqual({
      reports: { total: 2, moved: 2, removed: 0 },
      measures: { total: 17, moved: 17, removed: 0 },
      steps: { total: 10, moved: 10, removed: 0 },
      roles: { total: 6, moved: 6, removed: 0 },
      interfaces: { total: 3, moved: 3, removed: 0 },
      tables: { total: 13, moved: 12, removed: 0 },
      localReports: { total: 0, moved: 0, removed: 0 },
    });
    // In the scenario only the remainder depends on the hosted service.
    expect(
      dependentsOf(scenario.model, "element:bi", { stepSequences: scenario.stepSequences }),
    ).toEqual({
      system: "element:bi",
      reports: [],
      measures: [],
      steps: [],
      roles: [],
      interfaces: [],
      tables: [
        {
          table: "schema:bi_mart.dim_kunde",
          system: "element:bi",
          role: "dimension",
          on: true,
          loadsFrom: [],
        },
      ],
      localReports: [],
      archivedProcesses: [],
    });
    // The remainder keeps the demo's gap with the same identity; the ERP's copies move with their
    // tables; the own DWH adds no other SRC finding.
    const src = (result: CompileResult) =>
      result.diagnostics
        .filter((d) => d.code.startsWith("C4V-SRC-"))
        .map((d) => JSON.stringify([identity(d), d.params]))
        .sort();
    expect(src(scenario)).toEqual(
      src(main)
        .map((d) => (d.includes("C4V-SRC-003") ? d.replaceAll("bi_mart.", "bi_eigen_mart.") : d))
        .sort(),
    );
    // Nettoumsatz reaches the own platform's FACT_SALES from the same ERP column.
    const origin = semanticModel(scenario.model).physical.measures.find(
      (m) => m.measure === "measure:nettoumsatz",
    );
    expect(origin?.dwhColumns.map((c) => [c.column, c.system])).toEqual([
      ["schema:bi_eigen_mart.fakt_umsatz.nettowert", "element:bi_eigen"],
    ]);
    expect(origin?.sourceColumns.map((c) => c.column)).toEqual([
      "schema:erp_dbo.rechnungsposition.nettowert",
    ]);
  });
});

describe("examples/demo-company-layer: value stream maturity (#396)", () => {
  // The scores the docs quote (docs/use/process-map.md, docs/model/value-streams.md): a rule change
  // that moves one changes this test and those examples deliberately.
  const scores = (result: CompileResult) =>
    valueStreamMaturities(result.model, result).map((maturity) =>
      maturity.assessable
        ? [
            maturity.valueStream,
            maturity.score,
            Object.fromEntries(maturity.dimensions.map((entry) => [entry.dimension, entry.score])),
          ]
        : [maturity.valueStream, maturity.reason],
    );

  test("main: Maschinenauftrag 8.6 (8.5 without its target), Aftermarket-Auftrag 8.0", () => {
    expect(scores(main)).toEqual([
      [
        "valueStream:maschinenauftrag",
        8.6,
        {
          coverage: 0.902,
          flow: 0.934,
          systemSupport: 0.914,
          data: 0.608,
          steering: 0.404,
          consistency: 1,
          targetFit: 0.949,
        },
      ],
      [
        "valueStream:aftermarket",
        8,
        {
          coverage: 0.778,
          flow: 0.939,
          systemSupport: 0.926,
          data: 0.55,
          steering: 0.211,
          consistency: 1,
        },
      ],
    ]);
  });

  test("Ist 2026-Q3 → main → Soll 2027: the scenario's fixed Medienbruch raises system support", () => {
    const support = (result: CompileResult) =>
      valueStreamMaturities(result.model, result).flatMap((maturity) =>
        maturity.assessable
          ? [
              maturity.dimensions.find((entry) => entry.dimension === "systemSupport")?.criteria ??
                [],
            ]
          : [],
      )[0];
    // main adds the WMS → carrier portal interface a step calls (a catalog one, no shadow IT);
    // the scenario removes a Medienbruch and one of the steps' systems, and the new ERP adds a
    // system and a handover without a Medienbruch.
    expect(support(predecessor)).toEqual([
      { criterion: "stepsWithSystem", met: 117, total: 117 },
      { criterion: "handoversWithoutMedienbruch", met: 30, total: 35 },
      { criterion: "systemsNotLocal", met: 53, total: 60 },
    ]);
    expect(support(main)).toEqual([
      { criterion: "stepsWithSystem", met: 117, total: 117 },
      { criterion: "handoversWithoutMedienbruch", met: 30, total: 35 },
      { criterion: "systemsNotLocal", met: 54, total: 61 },
    ]);
    expect(support(scenario)).toEqual([
      { criterion: "stepsWithSystem", met: 117, total: 117 },
      { criterion: "handoversWithoutMedienbruch", met: 31, total: 35 },
      { criterion: "systemsNotLocal", met: 54, total: 61 },
    ]);
    expect(scores(predecessor).map((entry) => entry[1])).toEqual([8.6, 8]);
    expect(scores(scenario).map((entry) => entry[1])).toEqual([8.6, 8]);
  });

  test("the Maschinenauftrag's target (spec 1.4): six steps miss it, the score without it is 8.5", async () => {
    const fit = valueStreamMaturities(main.model, main)
      .flatMap((maturity) => (maturity.assessable ? maturity.dimensions : []))
      .find((entry) => entry.dimension === "targetFit");
    expect(fit?.criteria).toEqual([{ criterion: "stepsOnTarget", met: 111, total: 117 }]);
    expect(fit?.losses.map((loss) => [loss.reason, loss.key, loss.step])).toEqual([
      ["stepOutsideTarget", "process:auftrag_anlegen", "Task_Projekt"],
      ["stepOutsideTarget", "process:auftragsklaerung", "Task_Freigabe"],
      ["stepOnAvoidedSystem", "process:auftragsklaerung", "Task_Liste"],
      ["stepOnAvoidedSystem", "process:fertigung_planen", "Task_Kapazitaet"],
      ["stepOnAvoidedSystem", "process:lead_gewinnen", "Task_Messe"],
      ["stepOnAvoidedSystem", "process:teile_fertigen", "Task_Schicht"],
    ]);
    // Without the target lines the stream scores as before the target existed (#396).
    const path = "catalog/value-streams.c4v";
    const untargeted = (workspace.get(path) ?? "")
      .split("\n")
      .filter((line) => !/^\s*(expects|avoids|guideline) /.test(line))
      .join("\n")
      .replace(/ \{ expects [^}]*\}/g, "");
    expect(untargeted).not.toMatch(/\bexpects\b/);
    const result = await compile(new Map([...(refs.get("main") ?? []), [path, untargeted]]));
    expect(scores(result)[0]).toEqual([
      "valueStream:maschinenauftrag",
      8.5,
      {
        coverage: 0.902,
        flow: 0.934,
        systemSupport: 0.914,
        data: 0.608,
        steering: 0.404,
        consistency: 1,
      },
    ]);
  });
});

describe("applyPatch", () => {
  const patch = [
    "diff --git a/catalog/a.c4v b/catalog/a.c4v",
    "--- a/catalog/a.c4v",
    "+++ b/catalog/a.c4v",
    "@@ -2,3 +2,3 @@",
    " zwei",
    "-drei",
    "+DREI",
    "",
    "",
  ].join("\n");
  const files = (content: string): FileSet => new Map([["catalog/a.c4v", content]]);

  test("finds a hunk by its lines, also after lines were added above it", () => {
    expect(applyPatch(files("eins\nzwei\ndrei\n\nvier\n"), patch).get("catalog/a.c4v")).toBe(
      "eins\nzwei\nDREI\n\nvier\n",
    );
    expect(applyPatch(files("neu\nneu\neins\nzwei\ndrei\n\n"), patch).get("catalog/a.c4v")).toBe(
      "neu\nneu\neins\nzwei\nDREI\n\n",
    );
  });

  test("refuses a hunk that is missing or ambiguous, and a file that does not exist", () => {
    expect(() => applyPatch(files("eins\nzwei\nvier\n"), patch)).toThrow(/matches 0 times/);
    expect(() => applyPatch(files("zwei\ndrei\n\nzwei\ndrei\n\n"), patch)).toThrow(
      /matches 2 times/,
    );
    expect(() => applyPatch(new Map(), patch)).toThrow(/does not exist/);
  });

  test("adds a new file, which must not exist and is one hunk of new lines", () => {
    const added = "--- /dev/null\n+++ b/catalog/neu.c4v\n@@ -0,0 +1,2 @@\n+neu\n+zwei\n";
    expect([...applyPatch(files("eins\n"), added)]).toEqual([
      ["catalog/a.c4v", "eins\n"],
      ["catalog/neu.c4v", "neu\nzwei\n"],
    ]);
    expect(() => applyPatch(new Map([["catalog/neu.c4v", "da\n"]]), added)).toThrow(
      /exists already/,
    );
    expect(() => applyPatch(new Map(), `${added}@@ -0,0 +3 @@\n+drei\n`)).toThrow(/one hunk/);
    expect(() =>
      applyPatch(new Map(), "--- /dev/null\n+++ b/catalog/neu.c4v\n@@ -1 +1 @@\n-alt\n+neu\n"),
    ).toThrow(/one hunk/);
  });

  test("refuses deleted and renamed files and wrong line counts", () => {
    for (const [from, to] of [
      ["a/x.c4v", "/dev/null"],
      ["a/x.c4v", "b/y.c4v"],
      ["/dev/null", "/dev/null"],
    ]) {
      expect(() => parsePatch(`--- ${from}\n+++ ${to}\n@@ -1 +1 @@\n-a\n+b\n`)).toThrow(
        /changed and new files/,
      );
    }
    expect(() => parsePatch("--- a/x.c4v\n+++ b/x.c4v\n@@ -1,2 +1,2 @@\n-a\n+b\n")).toThrow(
      /line counts/,
    );
  });
});
