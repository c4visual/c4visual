import {
  type CompanyModel,
  compareDependents,
  contractEndReports,
  dependentsOf,
  type ModelElement,
  type StepSequences,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { MAX_KPI_OPERANDS, MAX_REPLACEMENTS } from "../../src/analysis/system-dependents";
import {
  column,
  container,
  field,
  group,
  iface,
  masterData,
  measure,
  model,
  module,
  process,
  report,
  role,
  schema,
  system,
  table,
  transactionData,
} from "../builders";

// What depends on a system: an ERP creating the invoices, a CRM leading the
// customers, the parent's BI platform with a contract end holding the DWH, a new platform
// `bi_neu` for the scenario, an integration bus, and Einkauf's Excel file fed from the BI.
function systems(): ModelElement[] {
  return [
    system("erp"),
    module("erp.fibu"),
    system("crm"),
    system("esb"),
    system("bi", { properties: { contract_end: "2027-12-31" } }),
    container("bi.dwh"),
    system("bi_neu"),
    container("bi_neu.dwh"),
    system("einkauf.bewertung", { local: true, category: "spreadsheet" }),
    masterData("kunde"),
    group("kunde.stamm", { leading: "crm", consumers: ["erp"] }),
    field("kunde.nummer", { group: "stamm", key: true }),
    transactionData("rechnung", { origin: "erp.fibu" }),
    field("rechnung.nummer", { key: true }),
    field("rechnung.betrag", { type: "amount" }),
    field("rechnung.kunde", { references: "kunde" }),
    measure("umsatz", {
      department: "controlling",
      from: "field:rechnung.betrag",
      aggregation: "sum",
    }),
    measure("kunden", { department: "vertrieb", from: "kunde", aggregation: "count" }),
    measure("quote", {
      department: "controlling",
      formula: {
        operands: [{ measure: "measure:umsatz" }, { measure: "measure:kunden" }],
        operators: ["/"],
      },
    }),
    measure("bewertet", { department: "einkauf" }),
    schema("erp_dbo", { system: "erp" }),
    table("erp_dbo.rechnung", { holds: ["rechnung"] }),
    column("erp_dbo.rechnung.nummer", { key: true, maps: "rechnung.nummer" }),
    column("erp_dbo.rechnung.betrag", { maps: "rechnung.betrag" }),
    schema("crm_dbo", { system: "crm" }),
    table("crm_dbo.kunde", { holds: ["kunde"] }),
    column("crm_dbo.kunde.nummer", { key: true, maps: "kunde.nummer" }),
    role("vertrieb.sachbearbeiter"),
    role("controlling.analyst"),
    report("liste", { department: "controlling", system: "erp.fibu", measures: ["umsatz"] }),
    report("bewertung", {
      department: "einkauf",
      system: "einkauf.bewertung",
      measures: ["bewertet"],
    }),
    iface("crm_erp", "crm", "erp", { bidirectional: true, carries: ["kunde"] }),
    iface("crm_erp_bus", "crm", "erp.fibu", { middleware: "esb", carries: ["kunde.stamm"] }),
    iface("crm_bi", "crm", "bi.dwh", { carries: ["kunde"] }),
  ];
}

/** The parent's DWH on the BI platform, its reports and the steps on it (main). */
function mainModel(): CompanyModel {
  return model(
    systems(),
    schema("bi_mart", { system: "bi.dwh" }),
    table("bi_mart.fact_rechnung", {
      holds: ["rechnung"],
      loadsFrom: ["erp_dbo.rechnung"],
      dbt: "fct_rechnung",
    }),
    column("bi_mart.fact_rechnung.nummer", { key: true, maps: "rechnung.nummer" }),
    column("bi_mart.fact_rechnung.betrag", { maps: "rechnung.betrag" }),
    table("bi_mart.dim_kunde", {
      holds: ["kunde"],
      loadsFrom: ["crm_dbo.kunde"],
      dbt: "dim_kunde",
    }),
    column("bi_mart.dim_kunde.nummer", { maps: "kunde.nummer" }),
    table("bi_mart.aggregat", { loadsFrom: ["erp_dbo.rechnung"] }),
    report("monatsbericht", {
      department: "controlling",
      system: "bi",
      measures: ["umsatz", "quote"],
    }),
    report("altbericht", { department: "controlling", system: "bi.dwh" }),
    iface("erp_bi", "erp", "bi.dwh", { carries: ["rechnung"] }),
    iface("bi_bewertung", "bi", "einkauf.bewertung", { carries: ["rechnung"] }),
    process("o2c", {
      department: "vertrieb",
      lanes: [{ id: "lane_ctrl", role: "controlling.analyst" }],
      steps: [
        { id: "fakturieren", system: "erp.fibu", writes: ["rechnung"], role: "sachbearbeiter" },
        { id: "auswerten", name: "Umsatz auswerten", system: "bi" },
        { id: "ablegen", manual: true },
      ],
    }),
  );
}

/**
 * Soll: the own platform `bi_neu` takes the invoice fact (same dbt name), its load, the monthly
 * report, the evaluation step and the Excel feed; the customer dimension stays on the old BI (the
 * remainder), `altbericht` and the aggregate go.
 */
function scenarioModel(): CompanyModel {
  return model(
    systems(),
    schema("bi_mart", { system: "bi.dwh" }),
    table("bi_mart.dim_kunde", {
      holds: ["kunde"],
      loadsFrom: ["crm_dbo.kunde"],
      dbt: "dim_kunde",
    }),
    column("bi_mart.dim_kunde.nummer", { maps: "kunde.nummer" }),
    schema("neu_mart", { system: "bi_neu.dwh" }),
    table("neu_mart.fact_rechnung", {
      holds: ["rechnung"],
      loadsFrom: ["erp_dbo.rechnung"],
      dbt: "fct_rechnung",
    }),
    column("neu_mart.fact_rechnung.nummer", { key: true, maps: "rechnung.nummer" }),
    column("neu_mart.fact_rechnung.betrag", { maps: "rechnung.betrag" }),
    report("monatsbericht", {
      department: "controlling",
      system: "bi_neu",
      measures: ["umsatz", "quote"],
    }),
    iface("erp_bi_neu", "erp", "bi_neu.dwh", { carries: ["rechnung"] }),
    iface("bi_bewertung", "bi_neu", "einkauf.bewertung", { carries: ["rechnung"] }),
    process("o2c", {
      department: "vertrieb",
      lanes: [{ id: "lane_ctrl", role: "controlling.analyst" }],
      steps: [
        { id: "fakturieren", system: "erp.fibu", writes: ["rechnung"], role: "sachbearbeiter" },
        { id: "auswerten", name: "Umsatz auswerten", system: "bi_neu" },
        { id: "ablegen", manual: true },
      ],
    }),
  );
}

const lanes: StepSequences = {
  "process:o2c": {
    order: ["fakturieren", "auswerten", "ablegen"],
    lanes: { auswerten: "lane_ctrl" },
  },
};

const main = mainModel();
const scenario = scenarioModel();
const onBi = dependentsOf(main, "element:bi", { stepSequences: lanes });
const compared = compareDependents(main, scenario, "element:bi.dwh", {
  main: { stepSequences: lanes },
  scenario: { stepSequences: lanes },
});

describe("dependentsOf: each kind of dependent", () => {
  test("reports whose tool is the system, a part counting for its system", () => {
    expect(onBi.system).toBe("element:bi");
    expect(onBi.reports).toStrictEqual([
      { report: "report:altbericht", system: "element:bi.dwh", measures: [] },
      {
        report: "report:monatsbericht",
        system: "element:bi",
        measures: ["measure:quote", "measure:umsatz"],
      },
    ]);
    expect(dependentsOf(main, "element:erp").reports.map((r) => r.report)).toStrictEqual([
      "report:liste",
    ]);
  });

  test("KPIs: their facts' origin and leading system, their DWH tables, a formula's operands", () => {
    expect(onBi.measures).toStrictEqual([
      { measure: "measure:kunden", data: [], tables: ["schema:bi_mart.dim_kunde"] },
      {
        measure: "measure:quote",
        data: [],
        tables: ["schema:bi_mart.dim_kunde", "schema:bi_mart.fact_rechnung"],
      },
      { measure: "measure:umsatz", data: [], tables: ["schema:bi_mart.fact_rechnung"] },
    ]);
    // The ERP creates the invoices (through its module), the CRM leads the customers' group.
    expect(dependentsOf(main, "element:erp").measures).toStrictEqual([
      { measure: "measure:quote", data: ["data:rechnung"], tables: [] },
      { measure: "measure:umsatz", data: ["data:rechnung"], tables: [] },
    ]);
    expect(dependentsOf(main, "element:crm").measures).toStrictEqual([
      { measure: "measure:kunden", data: ["data:kunde.stamm"], tables: [] },
      { measure: "measure:quote", data: ["data:kunde.stamm"], tables: [] },
    ]);
  });

  test("process steps on the system, in written order; a step by hand is on none", () => {
    expect(onBi.steps).toStrictEqual([
      { process: "process:o2c", step: "auswerten", name: "Umsatz auswerten", system: "element:bi" },
    ]);
    expect(dependentsOf(main, "element:erp.fibu").steps).toStrictEqual([
      { process: "process:o2c", step: "fakturieren", system: "element:erp.fibu" },
    ]);
  });

  test("roles via those steps: the step's role, else its BPMN lane's performer", () => {
    expect(onBi.roles).toStrictEqual([
      { role: "role:controlling.analyst", steps: [{ process: "process:o2c", step: "auswerten" }] },
    ]);
    // Without the step sequences only a step's own role counts.
    expect(dependentsOf(main, "element:bi").roles).toStrictEqual([]);
    expect(dependentsOf(main, "element:erp").roles).toStrictEqual([
      {
        role: "role:vertrieb.sachbearbeiter",
        steps: [{ process: "process:o2c", step: "fakturieren" }],
      },
    ]);
  });

  test("incoming interfaces: as target, as source of a bidirectional one, as middleware", () => {
    expect(onBi.interfaces).toStrictEqual([
      {
        interface: "interface:crm_bi",
        source: "element:crm",
        target: "element:bi.dwh",
        end: "target",
      },
      {
        interface: "interface:erp_bi",
        source: "element:erp",
        target: "element:bi.dwh",
        end: "target",
      },
    ]);
    expect(dependentsOf(main, "element:crm").interfaces).toStrictEqual([
      {
        interface: "interface:crm_erp",
        source: "element:crm",
        target: "element:erp",
        end: "source",
      },
    ]);
    expect(dependentsOf(main, "element:esb").interfaces).toStrictEqual([
      {
        interface: "interface:crm_erp_bus",
        source: "element:crm",
        target: "element:erp.fibu",
        end: "middleware",
      },
    ]);
  });

  test("DWH tables on the system, and DWH tables elsewhere loading from its tables", () => {
    expect(onBi.tables).toStrictEqual([
      {
        table: "schema:bi_mart.aggregat",
        system: "element:bi",
        role: "dwh",
        on: true,
        loadsFrom: [],
      },
      {
        table: "schema:bi_mart.dim_kunde",
        system: "element:bi",
        role: "dimension",
        on: true,
        loadsFrom: [],
      },
      {
        table: "schema:bi_mart.fact_rechnung",
        system: "element:bi",
        role: "fact",
        on: true,
        loadsFrom: [],
      },
    ]);
    // The ERP's own source table is no dependent; the tables loading from it are.
    expect(dependentsOf(main, "element:erp").tables).toStrictEqual([
      {
        table: "schema:bi_mart.aggregat",
        system: "element:bi",
        role: "dwh",
        on: false,
        loadsFrom: ["schema:erp_dbo.rechnung"],
      },
      {
        table: "schema:bi_mart.fact_rechnung",
        system: "element:bi",
        role: "fact",
        on: false,
        loadsFrom: ["schema:erp_dbo.rechnung"],
      },
    ]);
  });

  test("local Excel reports fed from the system, with their KPIs and the sources' caveat", () => {
    expect(onBi.localReports).toStrictEqual([
      {
        report: "report:bewertung",
        system: "element:einkauf.bewertung",
        via: ["interface:bi_bewertung"],
        measures: ["measure:bewertet"],
        caveat: "sourcesNotModelled",
      },
    ]);
    // On its own tool the report is a report, not a local report.
    const onTool = dependentsOf(main, "element:einkauf.bewertung");
    expect(onTool.reports.map((r) => r.report)).toStrictEqual(["report:bewertung"]);
    expect(onTool.localReports).toStrictEqual([]);
    expect(dependentsOf(main, "element:erp").localReports).toStrictEqual([]);
  });

  test("a system nothing depends on, and an unknown key, have empty lists", () => {
    const empty = {
      reports: [],
      measures: [],
      steps: [],
      roles: [],
      interfaces: [],
      tables: [],
      localReports: [],
      archivedProcesses: [],
    };
    expect(dependentsOf(main, "element:bi_neu")).toStrictEqual({
      system: "element:bi_neu",
      ...empty,
    });
    expect(dependentsOf(main, "element:nirgends")).toStrictEqual({
      system: "element:nirgends",
      ...empty,
    });
  });
});

describe("archived processes (#851)", () => {
  const step = { id: "a", system: "erp.fibu", role: "sachbearbeiter" };
  const running = process("neu", { department: "vertrieb", steps: [step] });
  const archived = process("alt", {
    department: "vertrieb",
    properties: { lifecycle: "end_of_life" },
    steps: [step, { id: "b", system: "erp" }],
  });
  const base = [system("erp"), module("erp.fibu"), role("vertrieb.sachbearbeiter")];

  test("a system only an archived process names: nothing depends on it, and the process is named", () => {
    const found = dependentsOf(model(base, archived), "element:erp");
    expect([found.steps, found.roles, found.archivedProcesses]).toEqual([[], [], ["process:alt"]]);
  });

  test("beside a process in use only that one counts, with its step and role", () => {
    const found = dependentsOf(model(base, archived, running), "element:erp.fibu");
    expect(found.steps.map(({ process: key }) => key)).toEqual(["process:neu"]);
    expect(found.roles).toEqual([
      { role: "role:vertrieb.sachbearbeiter", steps: [{ process: "process:neu", step: "a" }] },
    ]);
    expect(found.archivedProcesses).toEqual(["process:alt"]);
  });

  test("compared: main's archived ones do not count, and what the scenario archives is removed", () => {
    const now = model(base, archived, running);
    const later = model(base, archived, {
      ...running,
      properties: { lifecycle: "end_of_life" },
    } as ModelElement);
    const { steps, counts, archivedProcesses } = compareDependents(now, later, "element:erp");
    expect(steps.map(({ process: key, scenario: { mark } }) => [key, mark])).toEqual([
      ["process:neu", "removed"],
    ]);
    expect(counts.steps).toEqual({ total: 1, moved: 0, removed: 1 });
    expect(archivedProcesses).toEqual(["process:alt"]);
  });
});

describe("compareDependents: what a scenario moved („im Szenario umgezogen“)", () => {
  const marks = (list: readonly { readonly scenario: { readonly mark: string } }[]) =>
    list.map((item) => item.scenario.mark);

  test("main's dependents, the system asked for by a part collapsing to its system", () => {
    expect(compared.system).toBe("element:bi");
    const { counts: _, ...lists } = compared;
    const plain = Object.fromEntries(
      Object.entries(lists).map(([kind, value]) => [
        kind,
        Array.isArray(value) && kind !== "archivedProcesses"
          ? value.map(({ scenario: _s, ...rest }) => rest)
          : value,
      ]),
    );
    expect(plain).toStrictEqual(onBi);
  });

  test("a report on another tool moved there; a report the scenario lacks is removed", () => {
    expect(compared.reports.map((r) => [r.report, r.scenario])).toStrictEqual([
      ["report:altbericht", { mark: "removed", to: [], replacedBy: [] }],
      ["report:monatsbericht", { mark: "moved", to: ["element:bi_neu"], replacedBy: [] }],
    ]);
  });

  test("a KPI moves when nothing of it is left on the system; one table left keeps it", () => {
    expect(compared.measures.map((m) => [m.measure, m.scenario])).toStrictEqual([
      ["measure:kunden", { mark: "stays", to: [], replacedBy: [] }],
      // The formula still reads the customers on the old platform.
      ["measure:quote", { mark: "stays", to: [], replacedBy: [] }],
      ["measure:umsatz", { mark: "moved", to: ["element:bi_neu"], replacedBy: [] }],
    ]);
  });

  test("a step, and the role through its lane, moved to the new platform", () => {
    expect(compared.steps.map((s) => [s.step, s.scenario])).toStrictEqual([
      ["auswerten", { mark: "moved", to: ["element:bi_neu"], replacedBy: [] }],
    ]);
    expect(compared.roles.map((r) => [r.role, r.scenario])).toStrictEqual([
      ["role:controlling.analyst", { mark: "moved", to: ["element:bi_neu"], replacedBy: [] }],
    ]);
  });

  test("a gone interface replaced by one from the same source carrying the same data", () => {
    expect(compared.interfaces.map((i) => [i.interface, i.scenario])).toStrictEqual([
      ["interface:crm_bi", { mark: "stays", to: [], replacedBy: [] }],
      [
        "interface:erp_bi",
        { mark: "moved", to: ["element:bi_neu"], replacedBy: ["interface:erp_bi_neu"] },
      ],
    ]);
  });

  test("DWH tables: replaced by dbt name elsewhere, the remainder stays, the rest removed", () => {
    expect(compared.tables.map((t) => [t.table, t.scenario])).toStrictEqual([
      ["schema:bi_mart.aggregat", { mark: "removed", to: [], replacedBy: [] }],
      ["schema:bi_mart.dim_kunde", { mark: "stays", to: [], replacedBy: [] }],
      [
        "schema:bi_mart.fact_rechnung",
        { mark: "moved", to: ["element:bi_neu"], replacedBy: ["schema:neu_mart.fact_rechnung"] },
      ],
    ]);
  });

  test("a table replaced by what it holds, and one whose replacement is on the system stays", () => {
    const renamed = (tableOn: string) =>
      compareDependents(
        model(
          systems(),
          schema("alt", { system: "bi" }),
          table("alt.f", { holds: ["rechnung"], loadsFrom: ["erp_dbo.rechnung"] }),
        ),
        model(
          systems(),
          schema("neu", { system: tableOn }),
          table("neu.g", { holds: ["rechnung"], loadsFrom: ["erp_dbo.rechnung"] }),
        ),
        "element:bi",
      ).tables.map((t) => t.scenario);
    expect(renamed("bi_neu")).toStrictEqual([
      { mark: "moved", to: ["element:bi_neu"], replacedBy: ["schema:neu.g"] },
    ]);
    expect(renamed("bi")).toStrictEqual([{ mark: "stays", to: [], replacedBy: ["schema:neu.g"] }]);
  });

  test("a look-alike main already had is no replacement: the gone element is removed", () => {
    const main = model(
      systems(),
      iface("erp_bi", "erp", "bi", { carries: ["rechnung"] }),
      iface("erp_crm", "erp", "crm", { carries: ["rechnung"] }),
      schema("alt", { system: "bi" }),
      table("alt.f", { holds: ["rechnung"], loadsFrom: ["erp_dbo.rechnung"] }),
      schema("fremd", { system: "crm" }),
      table("fremd.g", { holds: ["rechnung"], loadsFrom: ["erp_dbo.rechnung"] }),
    );
    const scenario = model(
      systems(),
      iface("erp_crm", "erp", "crm", { carries: ["rechnung"] }),
      schema("fremd", { system: "crm" }),
      table("fremd.g", { holds: ["rechnung"], loadsFrom: ["erp_dbo.rechnung"] }),
    );
    const found = compareDependents(main, scenario, "element:bi");
    expect(found.interfaces.map((i) => [i.interface, i.scenario.mark])).toContainEqual([
      "interface:erp_bi",
      "removed",
    ]);
    expect(found.tables.map((t) => [t.table, t.scenario])).toStrictEqual([
      ["schema:alt.f", { mark: "removed", to: [], replacedBy: [] }],
    ]);
  });

  test("a table loading from the system moves when its loads come from another one", () => {
    const loading = (from: string) =>
      model(
        systems(),
        schema("neu_dbo", { system: "bi_neu" }),
        table("neu_dbo.rechnung", { holds: ["rechnung"] }),
        schema("mart", { system: "crm" }),
        table("mart.f", { holds: ["rechnung"], loadsFrom: [from] }),
      );
    const tables = compareDependents(
      loading("erp_dbo.rechnung"),
      loading("neu_dbo.rechnung"),
      "element:erp",
    ).tables;
    expect(tables.map((t) => [t.table, t.on, t.scenario])).toStrictEqual([
      ["schema:mart.f", false, { mark: "moved", to: ["element:bi_neu"], replacedBy: [] }],
    ]);
  });

  test("the Excel report moved with its feed; the counts per kind", () => {
    expect(compared.localReports.map((r) => [r.report, r.scenario])).toStrictEqual([
      ["report:bewertung", { mark: "moved", to: ["element:bi_neu"], replacedBy: [] }],
    ]);
    expect(marks(compared.steps)).toStrictEqual(["moved"]);
    expect(compared.counts).toStrictEqual({
      reports: { total: 2, moved: 1, removed: 1 },
      measures: { total: 3, moved: 1, removed: 0 },
      steps: { total: 1, moved: 1, removed: 0 },
      roles: { total: 1, moved: 1, removed: 0 },
      interfaces: { total: 2, moved: 1, removed: 0 },
      tables: { total: 3, moved: 1, removed: 1 },
      localReports: { total: 1, moved: 1, removed: 0 },
    });
  });

  test("a report switching between a local tool and a system keeps the system it depends on", () => {
    // The BI feeds Einkauf's Excel; the report runs on the Excel, on the BI or on bi_neu.
    const on = (tool: string) =>
      model(
        system("bi"),
        system("bi_neu"),
        system("einkauf.bewertung", { local: true, category: "spreadsheet" }),
        transactionData("rechnung"),
        iface("bi_bewertung", "bi", "einkauf.bewertung", { carries: ["rechnung"] }),
        report("bewertung", { department: "einkauf", system: tool }),
      );
    const excel = on("einkauf.bewertung");
    const scenarioOf = (main: CompanyModel, scenario: CompanyModel) => {
      const found = compareDependents(main, scenario, "element:bi");
      return [...found.reports, ...found.localReports].map((r) => [r.report, r.scenario]);
    };
    const stays = { mark: "stays", to: [], replacedBy: [] };
    // The Excel report rebuilt on the BI itself, and the reverse move onto the Excel it feeds.
    expect(scenarioOf(excel, on("bi"))).toStrictEqual([["report:bewertung", stays]]);
    expect(scenarioOf(on("bi"), excel)).toStrictEqual([["report:bewertung", stays]]);
    // Off the Excel onto another platform: moved there.
    expect(scenarioOf(excel, on("bi_neu"))).toStrictEqual([
      ["report:bewertung", { mark: "moved", to: ["element:bi_neu"], replacedBy: [] }],
    ]);
  });

  test("a model compared with itself: everything stays", () => {
    const same = compareDependents(main, main, "element:bi", {
      main: { stepSequences: lanes },
      scenario: { stepSequences: lanes },
    });
    expect(Object.values(same.counts).every((c) => c.moved === 0 && c.removed === 0)).toBe(true);
    expect(same.counts.tables.total).toBe(3);
  });
});

describe("contractEndReports: the Berichtswesen tile", () => {
  test("reports on a platform with a contract end, and what the scenario moves or removes", () => {
    expect(contractEndReports(main, scenario)).toStrictEqual({
      reports: 4,
      onContractEnd: 2,
      moved: 1,
      removed: 1,
      platforms: [
        {
          system: "element:bi",
          contractEnd: "2027-12-31",
          reports: ["report:altbericht", "report:monatsbericht"],
          moved: ["report:monatsbericht"],
          removed: ["report:altbericht"],
        },
      ],
    });
  });

  test("without a scenario nothing is moved; a malformed date is no contract end", () => {
    expect(contractEndReports(main)).toMatchObject({ onContractEnd: 2, moved: 0, removed: 0 });
    const malformed = model(
      system("bi", { properties: { contract_end: "Ende 2027" } }),
      report("r", { department: "controlling", system: "bi" }),
    );
    expect(contractEndReports(malformed)).toStrictEqual({
      reports: 1,
      onContractEnd: 0,
      moved: 0,
      removed: 0,
      platforms: [],
    });
  });
});

describe("dependents: determinism and caps against hostile files", () => {
  test("the same models give the same output twice, as plain JSON", () => {
    const again = compareDependents(mainModel(), scenarioModel(), "element:bi", {
      main: { stepSequences: lanes },
      scenario: { stepSequences: lanes },
    });
    expect(again).toStrictEqual(compared);
    expect(JSON.parse(JSON.stringify(compared))).toStrictEqual(compared);
  });

  test("a KPI's formula walk visits at most MAX_KPI_OPERANDS measures", () => {
    const count = MAX_KPI_OPERANDS + 36;
    const id = (n: number) => `m${String(n).padStart(3, "0")}`;
    const chain = Array.from({ length: count }, (_, n) =>
      n === count - 1
        ? measure(id(n), {
            department: "controlling",
            from: "field:rechnung.betrag",
            aggregation: "sum",
          })
        : measure(id(n), {
            department: "controlling",
            formula: { measure: `measure:${id(n + 1)}` },
          }),
    );
    const measures = dependentsOf(model(systems(), chain), "element:erp").measures.filter((m) =>
      m.measure.startsWith("measure:m"),
    );
    // m_i reaches the last one when it is within MAX_KPI_OPERANDS measures of it.
    expect(measures.map((m) => m.measure)).toStrictEqual(
      Array.from(
        { length: MAX_KPI_OPERANDS },
        (_, n) => `measure:${id(count - MAX_KPI_OPERANDS + n)}`,
      ),
    );
  });

  test("a gone table lists at most MAX_REPLACEMENTS replacements, the first by key", () => {
    const many = Array.from({ length: MAX_REPLACEMENTS + 10 }, (_, n) =>
      table(`neu.t${String(n).padStart(3, "0")}`, {
        holds: ["rechnung"],
        loadsFrom: ["erp_dbo.rechnung"],
      }),
    );
    const [moved] = compareDependents(
      model(
        systems(),
        schema("alt", { system: "bi" }),
        table("alt.f", { holds: ["rechnung"], loadsFrom: ["erp_dbo.rechnung"] }),
      ),
      model(systems(), schema("neu", { system: "bi_neu" }), many),
      "element:bi",
    ).tables;
    expect(moved?.scenario.mark).toBe("moved");
    expect(moved?.scenario.replacedBy).toHaveLength(MAX_REPLACEMENTS);
    expect(moved?.scenario.replacedBy[0]).toBe("schema:neu.t000");
  });
});
