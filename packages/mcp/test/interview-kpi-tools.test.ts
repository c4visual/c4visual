import { applyOperations, compile, plannedDeclarations } from "@c4visual/engine";
import {
  createInterviewDraftTools,
  type InterviewDraftHost,
  type InterviewDraftOutcome,
  type InterviewToolResult,
} from "@c4visual/mcp";
import type { InterviewOperation } from "@c4visual/model";
import { beforeAll, expect, test, vi } from "vitest";

// The interview's KPI, report and field operations (ADR-0017 update 2026-11-28):
// the department drafts its own KPIs and reports, may list another department's KPI in a report
// (read as key, name and aliases only) and adds or describes fields of the data it maintains or
// writes in the key-user form of ADR-0041. A tiny fictional fixture, compiled once per file.

const OWN = "departments/d/d.c4v";
const DATA = "catalog/masterdata.c4v";
const BASE = new Map([
  ["c4visual.json", '{"dslVersion":"0"}'],
  ["catalog/org.c4v", 'company c "Company" {}'],
  ["catalog/systems.c4v", 'system erp "ERP" {} system bi "BI" {}'],
  [
    DATA,
    [
      'masterData kunde "Kunde" {',
      '  group vertrieb "Vertriebsdaten" { leading erp maintainedBy d',
      '    field branche "Branche" { type code } }',
      '  group finanz "Finanzdaten" { leading erp maintainedBy other',
      '    field bonitaet "FOREIGN_FIELD_SENTINEL" } }',
      'transactionData auftrag "Auftrag" { origin erp field nummer "Auftragsnummer" { key } }',
      'transactionData mahnung "Mahnung" { origin erp field stufe "Mahnstufe" }',
      "",
    ].join("\n"),
  ],
  [
    OWN,
    'department d "Own" { role staff "Staff" process order "Order" { step erfassen "Erfassen" { system erp writes auftrag } } }',
  ],
  [
    "departments/other/other.c4v",
    'department other "Other" { description "FOREIGN_DEPARTMENT_SENTINEL" role chef "Chef" process mahnen "Mahnen" { step mahnen "Mahnen" { system erp writes mahnung } } measure umsatz "Umsatz" { description "FOREIGN_DEFINITION_SENTINEL" aliases "Erlös" target "FOREIGN_TARGET_SENTINEL" } }',
  ],
]);
let base: ReturnType<typeof compile> | undefined;
beforeAll(async () => {
  base ??= compile(BASE);
  const compiled = await base;
  // The fixture compiles without errors, so every refusal below is the tools' own.
  expect(compiled.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
});

async function setup() {
  base ??= compile(BASE);
  let current = await base;
  let files = new Map(BASE);
  const accepted: InterviewOperation[] = [];
  const apply = async (operations: readonly InterviewOperation[]) => {
    const result = await applyOperations(BASE, [...accepted, ...operations], {
      interview: { department: "org:d" },
      base: await base,
    });
    if (!result.ok) return result;
    if (result.introduced.some((finding) => finding.severity === "error"))
      return { ok: false as const, code: "compile_errors" as const, introduced: result.introduced };
    accepted.push(...operations);
    files = new Map([...BASE, ...result.files]);
    current = result.result;
    return { ok: true as const };
  };
  const applyBatch = vi.fn(
    async (operations: readonly InterviewOperation[]): Promise<InterviewDraftOutcome> =>
      apply(operations),
  );
  const host: InterviewDraftHost = {
    department: "org:d",
    locale: "de",
    authorize: () => true,
    snapshot: async () => ({ compiled: { ref: "main", result: current }, files }),
    applyOperation: async (operation) => apply([operation]),
    applyOperations: applyBatch,
    plannedDeclarations: (operations) =>
      plannedDeclarations(files, operations, { interview: { department: "org:d" } }),
    setProcess: async () => ({ ok: true }),
    drawProcessDiagram: async () => ({ ok: true }),
    noteOpenPoint: async () => ({ ok: true }),
    resolveOpenPoint: async () => ({ ok: true }),
  };
  const tools = createInterviewDraftTools(host);
  const tool = (name: string) => {
    const found = tools.find((entry) => entry.name === name);
    if (!found) throw new Error(`No tool ${name}`);
    return found;
  };
  return { tool, applyBatch, files: () => files };
}
function refusal(result: InterviewToolResult) {
  if (result.ok) throw new Error(`Expected a refusal: ${JSON.stringify(result)}`);
  return result.error;
}

test("one answer drafts an own KPI, a report listing another department's KPI and a field of maintained data", async () => {
  const { tool, applyBatch, files } = await setup();
  const result = await tool("draft_operations").run({
    operations: [
      {
        op: "addMeasure",
        department: "org:d",
        id: "liefertreue",
        name: "Liefertreue",
        description: "Anteil der termingerecht gelieferten Aufträge.",
        unit: "%",
        direction: "up",
        target: "≥ 95 %",
        aliases: ["OTD"],
      },
      {
        op: "addReport",
        department: "org:d",
        id: "wochenbericht",
        name: "Wochenbericht",
        system: "element:bi",
        measures: ["measure:liefertreue", "measure:umsatz"],
        recipients: ["role:d.staff", "role:other.chef"],
        schedule: "wöchentlich",
      },
      {
        op: "setMeasureField",
        measure: "measure:liefertreue",
        caveats: ["Teillieferungen zählen nicht."],
      },
      {
        op: "addField",
        data: "data:kunde.vertrieb",
        id: "region",
        name: "Vertriebsregion",
        description: "Region des zuständigen Außendienstes.",
        values: [
          { code: "N", label: "Nord" },
          { code: "S", label: "Süd" },
        ],
      },
      {
        op: "setElementField",
        element: "field:kunde.branche",
        description: "Branche des Kunden laut Vertrieb.",
      },
      // Transaction data the department's own steps write is its data too (ADR-0041).
      { op: "setElementField", element: "field:auftrag.nummer", aliases: ["Auftrags-Nr."] },
    ],
  });
  expect(result, JSON.stringify(result)).toEqual({
    ok: true,
    data: { accepted: true, operations: 6 },
  });
  expect(applyBatch).toHaveBeenCalledTimes(1);
  const own = files().get(OWN) ?? "";
  expect(own).toContain('measure liefertreue "Liefertreue"');
  expect(own).toContain('report wochenbericht "Wochenbericht"');
  expect(own).toContain("measures liefertreue, umsatz");
  const data = files().get(DATA) ?? "";
  expect(data).toContain('field region "Vertriebsregion"');
  expect(data).toContain('description "Branche des Kunden laut Vertrieb."');
  expect(data).toContain('aliases "Auftrags-Nr."');
  // Nothing of the other department's files changes.
  expect(files().get("departments/other/other.c4v")).toBe(BASE.get("departments/other/other.c4v"));
});

test("a report of the same answer lists a KPI drafted without an id by the id its name gives", async () => {
  const { tool, files } = await setup();
  const result = await tool("draft_operations").run({
    operations: [
      { op: "addMeasure", department: "org:d", name: "Liefertreue" },
      {
        op: "addReport",
        department: "org:d",
        name: "Wochenbericht",
        measures: ["measure:liefertreue"],
      },
    ],
  });
  expect(result).toEqual({ ok: true, data: { accepted: true, operations: 2 } });
  expect(files().get(OWN)).toContain('measure liefertreue "Liefertreue"');
});

test("another department's KPI is read as key, name and aliases only and never a target", async () => {
  const { tool, applyBatch } = await setup();
  const search = await tool("search_elements").run({ query: "umsatz" });
  expect(search).toMatchObject({
    ok: true,
    data: { items: [{ key: "measure:umsatz", kind: "measure", name: "Umsatz" }] },
  });
  expect(JSON.stringify(search)).not.toMatch(/FOREIGN_(DEFINITION|TARGET)_SENTINEL/);
  for (const operation of [
    { op: "setMeasureField", measure: "measure:umsatz", unit: "EUR" },
    { op: "setDescription", element: "measure:umsatz", description: "Fremd" },
    { op: "addMeasure", department: "org:other", name: "Fremde Kennzahl" },
    { op: "addReport", department: "org:d", name: "Bericht", measures: ["measure:fehlt"] },
  ])
    expect(refusal(await tool("draft_operations").run({ operations: [operation] })).code).toBe(
      "forbidden",
    );
  expect(applyBatch).not.toHaveBeenCalled();
});

test("a report goes to an own role and another department, read as key and name only and never another reference", async () => {
  const { tool, applyBatch, files } = await setup();
  const search = await tool("search_elements").run({ query: "other", kinds: ["department"] });
  expect(search).toMatchObject({
    ok: true,
    data: { items: [{ key: "org:other", kind: "department", name: "Other" }] },
  });
  expect(JSON.stringify(search)).not.toContain("FOREIGN_DEPARTMENT_SENTINEL");
  // Another department is a report's recipient only: never a performer, a target or a parent.
  for (const operation of [
    { op: "linkStep", process: "process:order", step: "erfassen", performer: "org:other" },
    { op: "setDescription", element: "org:other", description: "Fremd" },
    { op: "addRole", department: "org:other", name: "Fremde Rolle" },
  ])
    expect(refusal(await tool("draft_operations").run({ operations: [operation] })).code).toBe(
      "forbidden",
    );
  expect(applyBatch).not.toHaveBeenCalled();
  const result = await tool("draft_operations").run({
    operations: [
      {
        op: "addReport",
        department: "org:d",
        id: "schichtbericht",
        name: "Schichtbericht",
        recipients: ["role:d.staff", "org:other"],
        schedule: "wöchentlich",
      },
    ],
  });
  expect(result, JSON.stringify(result)).toEqual({
    ok: true,
    data: { accepted: true, operations: 1 },
  });
  expect(files().get(OWN)).toContain("recipients staff, other");
  expect(files().get("departments/other/other.c4v")).toBe(BASE.get("departments/other/other.c4v"));
});

test("a field change outside ADR-0041 is refused: other data, an attribute that stays with IT, a data link", async () => {
  const { tool, applyBatch } = await setup();
  // Not this department's data: a group another department maintains, a record only its steps write.
  for (const operation of [
    { op: "addField", data: "data:kunde.finanz", name: "Rating" },
    { op: "setElementField", element: "field:kunde.bonitaet", description: "Fremd" },
    { op: "setElementField", element: "field:mahnung.stufe", aliases: ["Stufe"] },
  ])
    expect(refusal(await tool("draft_operations").run({ operations: [operation] })).code).toBe(
      "forbidden",
    );
  // Attributes that stay with IT and a KPI's data link have no form in the interview's schema.
  for (const operation of [
    { op: "addField", data: "data:kunde.vertrieb", name: "Umsatz", type: "amount" },
    { op: "addField", data: "data:kunde.vertrieb", name: "Kundennr", keyField: true },
    { op: "setElementField", element: "field:kunde.branche", type: "text" },
    { op: "setElementField", element: "field:kunde.branche", name: "Sektor" },
    { op: "setElementField", element: "field:kunde.branche", references: "data:kunde" },
    { op: "setElementField", element: "data:kunde.vertrieb", consumers: [] },
    { op: "attributesToFields", data: "data:kunde.vertrieb" },
    { op: "setGrain", data: "data:auftrag", grain: "Ein Auftrag" },
    { op: "setMeasureField", measure: "measure:umsatz", from: "field:auftrag.nummer" },
  ])
    expect(refusal(await tool("draft_operations").run({ operations: [operation] })).code).toBe(
      "invalid_input",
    );
  expect(applyBatch).not.toHaveBeenCalled();
  // The catalog summary names fields only of the department's data.
  const fields = await tool("search_elements").run({ kinds: ["field"], limit: 50 });
  expect(JSON.stringify(fields)).not.toContain("FOREIGN_FIELD_SENTINEL");
  expect(fields).toMatchObject({
    ok: true,
    data: {
      items: [{ key: "field:auftrag.nummer" }, { key: "field:kunde.branche" }],
    },
  });
});
