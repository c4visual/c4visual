import { type CompareResponse, diffChangeCount } from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import type { Locale } from "@c4visual/i18n";
import {
  COMPARE_TOOL_NAMES,
  CompareRefsOutputSchema,
  type McpCompareQuery,
  type McpCompareRefused,
  PROPOSAL_TOOL_NAMES,
  READ_TOOL_NAMES,
  WRITE_TOOL_NAMES,
} from "@c4visual/mcp";
import { diagnosticsDelta, diff, type ElementKey } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  addedComment,
  connect,
  createdProposal,
  exampleContext,
  MAIN_COMMIT,
  PROPOSAL_STORE,
  type TestContext,
} from "./helpers";

// compare_refs: a read tool over the host's comparison (the server: `GET /api/v1/compare`,
// apps/server/test/compare.test.ts checks the endpoint's answer against the route's). Here the
// fake host answers a comparison of two tiny compiled workspaces.

const CONFIG = '{ "dslVersion": "0" }\n';
const system = (key: string, name: string) => `system ${key} "${name}" {\n  category erp\n}\n`;
const BEFORE = new Map([
  ["c4visual.json", CONFIG],
  ["catalog/systems.c4v", system("erp", "ERP")],
]);
// MES added, ERP renamed, a second leading system for `material` (C4V-MD-002, an error), and a
// value scale (no element: `diff.propertyScales`).
const AFTER = new Map([
  ["c4visual.json", '{ "dslVersion": "0", "currency": "USD" }\n'],
  ["catalog/scales.c4v", 'propertyScale criticality "niedrig", "hoch"\n'],
  ["catalog/systems.c4v", `${system("erp", "SAP ERP")}${system("mes", "MES")}`],
  ["catalog/material.c4v", 'masterData material "Material" {\n  leading erp\n  leading mes\n}\n'],
]);

const SCENARIO_COMMIT = "9c1e".repeat(10);
const FORK_COMMIT = "3b7d".repeat(10);

let comparison: CompareResponse;
beforeAll(async () => {
  const [before, after] = await Promise.all([compile(BEFORE), compile(AFTER)]);
  const modelDiff = diff(before.model, after.model);
  const { introduced, resolved } = diagnosticsDelta(before.diagnostics, after.diagnostics);
  comparison = {
    mode: "fork",
    base: { ref: "main", commit: MAIN_COMMIT },
    head: { ref: "scenario/erp-2027", commit: SCENARIO_COMMIT },
    mergeBase: FORK_COMMIT,
    from: FORK_COMMIT,
    fromCommittedAt: "2026-11-01T10:00:00.000Z",
    diff: modelDiff,
    diagrams: [],
    changeCount: diffChangeCount(modelDiff),
    diagnosticsDelta: { introduced: [...introduced], resolved: [...resolved] },
    baseCommitsSinceFork: 2,
    names: {
      "element:erp": "SAP ERP",
      "element:mes": "MES",
      "data:material": "Material",
    } as Record<ElementKey, string>,
    parents: {},
    steps: {},
  };
});

/** A host that compares: every query recorded, answered by `answer`. */
function comparingHost(
  answer: (query: McpCompareQuery) => CompareResponse | McpCompareRefused,
  options: { readonly locale?: Locale; readonly allow?: () => boolean } = {},
): TestContext & { readonly queries: McpCompareQuery[] } {
  const queries: McpCompareQuery[] = [];
  return {
    ...exampleContext(options),
    queries,
    async compareRefs(query: McpCompareQuery) {
      queries.push(query);
      return answer(query);
    },
  };
}

describe("compare_refs listing", () => {
  test("is listed only for a host with compareRefs, after the proposal reads, read-only", async () => {
    const plain = await connect(exampleContext());
    const { tools: without } = await plain.client.listTools();
    await plain.close();
    expect(without.map((tool) => tool.name)).not.toContain("compare_refs");

    const host = await connect({
      ...exampleContext({
        propose: createdProposal,
        proposalStore: PROPOSAL_STORE,
        comment: addedComment,
      }),
      compareRefs: async () => comparison,
    });
    const { tools } = await host.client.listTools();
    await host.close();
    expect(tools.map((tool) => tool.name)).toEqual([
      ...READ_TOOL_NAMES,
      ...PROPOSAL_TOOL_NAMES,
      ...COMPARE_TOOL_NAMES,
      ...WRITE_TOOL_NAMES,
    ]);
    const tool = tools.find((entry) => entry.name === "compare_refs");
    expect(tool?.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    });
    expect(tool?.inputSchema.required).toEqual(["head"]);
    expect(tool?.outputSchema).toMatchObject({ type: "object", additionalProperties: false });
    expect([...(tool?.outputSchema?.required ?? [])].sort()).toEqual(
      [
        "base",
        "changeCount",
        "diagnosticsDelta",
        "diff",
        "from",
        "fromCommittedAt",
        "head",
        "mode",
        "names",
      ].sort(),
    );
  });
});

describe("compare_refs", () => {
  test("answers the host's diff as it is, in both modes, base defaulting to the default ref", async () => {
    const host = comparingHost((query) => ({
      ...comparison,
      mode: query.mode,
      base: { ref: query.base, commit: MAIN_COMMIT },
      ...(query.mode === "direct" ? { from: MAIN_COMMIT } : {}),
    }));
    const session = await connect(host);
    const fork = await session.call("compare_refs", { head: "scenario/erp-2027" });
    const direct = await session.call("compare_refs", {
      base: " snapshot/ist-2026-q3 ",
      head: "scenario/erp-2027",
      mode: "direct",
    });
    await session.close();
    expect(host.queries).toEqual([
      { base: "main", head: "scenario/erp-2027", mode: "fork" },
      { base: "snapshot/ist-2026-q3", head: "scenario/erp-2027", mode: "direct" },
    ]);
    // Read permission, once per call, before the host compares; no ref (both are read).
    expect(host.requests).toEqual([
      { permission: "read", tool: "compare_refs" },
      { permission: "read", tool: "compare_refs" },
    ]);
    for (const answer of [fork, direct]) {
      expect(answer.isError, answer.text).toBe(false);
      CompareRefsOutputSchema.parse(answer.structured);
      expect(answer.json.diff).toEqual(JSON.parse(JSON.stringify(comparison.diff)));
      expect(answer.json.changeCount).toBe(comparison.changeCount);
    }
    expect(fork.json).toMatchObject({
      mode: "fork",
      base: { ref: "main", commit: MAIN_COMMIT },
      head: { ref: "scenario/erp-2027", commit: SCENARIO_COMMIT },
      mergeBase: FORK_COMMIT,
      from: FORK_COMMIT,
      baseCommitsSinceFork: 2,
      names: { "element:mes": "MES" },
    });
    expect(direct.json).toMatchObject({ mode: "direct", from: MAIN_COMMIT });
    expect(direct.json.base.ref).toBe("snapshot/ist-2026-q3");
    expect(fork.json.diff.added.map((entry: { key: string }) => entry.key)).toContain(
      "element:mes",
    );
    // The value scale the head adds counts as a change beside the elements.
    expect(fork.json.diff.propertyScales).toEqual([
      { property: "criticality", change: "added", after: ["niedrig", "hoch"] },
    ]);
    expect(fork.json.diff.workspaceSettings).toEqual([
      { setting: "currency", before: "EUR", after: "USD" },
    ]);
    expect(fork.json.changeCount).toBe(
      fork.json.diff.added.length + fork.json.diff.changed.length + 2,
    );
    // Nothing empty: no `steps`.
    expect(fork.json).not.toHaveProperty("steps");
    expect(fork.json).not.toHaveProperty("parents");
  });

  test("renders the findings delta in the ctx locale with the comparison's names", async () => {
    const messages: string[] = [];
    for (const locale of ["de", "en"] as const) {
      const session = await connect(comparingHost(() => comparison, { locale }));
      const answer = await session.call("compare_refs", { head: "scenario/erp-2027" });
      await session.close();
      expect(answer.isError, answer.text).toBe(false);
      const { introduced, resolved } = answer.json.diagnosticsDelta;
      expect(introduced.map((d: { code: string }) => d.code)).toEqual(
        comparison.diagnosticsDelta.introduced.map((d) => d.code),
      );
      expect(resolved).toHaveLength(comparison.diagnosticsDelta.resolved.length);
      const leading = introduced.find((d: { code: string }) => d.code === "C4V-MD-002");
      expect(leading).toMatchObject({ severity: "error", target: "data:material" });
      messages.push(leading.message);
    }
    // Display names, not keys, in each language.
    for (const message of messages) {
      expect(message).toContain("MES");
      expect(message).not.toContain("element:mes");
    }
    expect(messages[0]).not.toBe(messages[1]);
  });

  test("leaves out a missing merge base and its commit count (direct, unrelated histories)", async () => {
    const session = await connect(
      comparingHost(() => ({
        ...comparison,
        mode: "direct",
        mergeBase: null,
        from: MAIN_COMMIT,
        baseCommitsSinceFork: null,
        steps: { "process:o2c": { Task_check: "Prüfen" } } as CompareResponse["steps"],
      })),
    );
    const answer = await session.call("compare_refs", {
      base: "scenario/orphan",
      head: "main",
      mode: "direct",
    });
    await session.close();
    expect(answer.isError, answer.text).toBe(false);
    expect(answer.json).not.toHaveProperty("mergeBase");
    expect(answer.json).not.toHaveProperty("baseCommitsSinceFork");
    expect(answer.json.steps).toEqual({ "process:o2c": { Task_check: "Prüfen" } });
  });

  test("an unknown ref and unrelated histories are tool errors with stable codes", async () => {
    const answers = [];
    for (const locale of ["de", "en"] as const) {
      const session = await connect(
        comparingHost(
          (query) =>
            query.head === "scenario/fehlt"
              ? { refused: "unknown_ref", ref: query.head }
              : { refused: "unrelated_histories" },
          { locale },
        ),
      );
      answers.push(await session.call("compare_refs", { head: "scenario/fehlt" }));
      answers.push(await session.call("compare_refs", { head: "scenario/orphan" }));
      await session.close();
    }
    expect(answers.map((answer) => answer.json.error)).toEqual([
      {
        code: "unknown_ref",
        message: "Unbekannte Ref „scenario/fehlt“. list_refs nennt die Refs.",
      },
      {
        code: "unrelated_histories",
        message:
          "„main“ und „scenario/orphan“ haben keine gemeinsame Geschichte und damit keinen Abzweig; vergleichen Sie sie mit mode „direct“.",
      },
      {
        code: "unknown_ref",
        message: 'Unknown ref "scenario/fehlt". Call list_refs for the refs.',
      },
      {
        code: "unrelated_histories",
        message:
          '"main" and "scenario/orphan" share no history, so there is no branch point; compare them with mode "direct".',
      },
    ]);
  });

  test("a denied call compares nothing; a failing host is an internal error", async () => {
    const denied = comparingHost(() => comparison, { allow: () => false });
    const session = await connect(denied);
    const forbidden = await session.call("compare_refs", { head: "scenario/erp-2027" });
    await session.close();
    expect(forbidden.json.error.code).toBe("forbidden");
    expect(denied.queries).toEqual([]);

    const failing = exampleContext();
    const broken = await connect({
      ...failing,
      compareRefs: () => Promise.reject(new Error("git down: secret detail")),
    });
    const internal = await broken.call("compare_refs", { head: "scenario/erp-2027" });
    await broken.close();
    expect(internal.json.error.code).toBe("internal_error");
    expect(internal.text).not.toContain("secret detail");
    expect(failing.errors).toHaveLength(1);
  });

  test("rejects an empty head and an unknown mode in the input schema", async () => {
    const host = comparingHost(() => comparison);
    const session = await connect(host);
    const empty = await session.call("compare_refs", { head: " " });
    const mode = await session.call("compare_refs", { head: "main", mode: "sideways" });
    await session.close();
    expect(empty.isError).toBe(true);
    expect(mode.isError).toBe(true);
    expect(host.queries).toEqual([]);
  });
});

test("drawing-only process metadata explains the count in strict structured and text MCP output", async () => {
  const diagrams: CompareResponse["diagrams"] = [
    {
      process: "process:order",
      bpmnFile: "departments/sales/flow.bpmn",
      file: "modified",
      comparison: "available",
    },
  ];
  const host = comparingHost(() => ({
    ...comparison,
    diff: { added: [], removed: [], changed: [] },
    diagrams,
    changeCount: 1,
    names: { "process:order": "Order flow" },
    parents: {},
    steps: {},
  }));
  const session = await connect(host);
  try {
    const answer = await session.call("compare_refs", { head: "scenario/erp-2027" });
    expect(answer.isError, answer.text).toBe(false);
    expect(answer.json.diagrams).toEqual(diagrams);
    expect(answer.json.changeCount).toBe(1);
    expect(answer.text).toContain("departments/sales/flow.bpmn");
    CompareRefsOutputSchema.parse(answer.structured);
  } finally {
    await session.close();
  }
});

// KPIs, reports and fields are diffed like every element; their values (field paths, a
// formula, a code list) pass the strict output schema as plain JSON.
test("covers KPIs, reports and fields: added, removed and changed field by field", async () => {
  const data = (fields: string) =>
    `system erp "ERP" {\n  category erp\n}\ntransactionData rechnung "Rechnung" {\n  origin erp\n${fields}}\n`;
  const department = (body: string) => `department controlling "Controlling" {\n${body}}\n`;
  const before = new Map([
    ["c4visual.json", CONFIG],
    [
      "catalog/data.c4v",
      data(
        '  field datum "Datum" { type date }\n  field wert "Wert" { type amount }\n  field art "Art" { type code  value "RE" }\n',
      ),
    ],
    [
      "departments/controlling/controlling.c4v",
      department(
        '  measure umsatz "Umsatz" {\n    from rechnung.wert\n    aggregation sum\n  }\n  measure alt "Alt"\n',
      ),
    ],
  ]);
  const after = new Map([
    ["c4visual.json", CONFIG],
    [
      "catalog/data.c4v",
      data(
        '  field datum "Datum" { type date }\n  field wert "Wert" { type amount }\n  field art "Art" { type code  value "RE"  value "GU" "Gutschrift" }\n',
      ),
    ],
    [
      "departments/controlling/controlling.c4v",
      department(
        '  measure umsatz "Umsatz" {\n    aliases "Net sales"\n    from rechnung.wert\n    aggregation sum\n    where rechnung.art in "RE"\n  }\n  measure quote "Quote" {\n    formula umsatz / 100\n  }\n  report monat "Monatsbericht" {\n    system erp\n    measures umsatz, quote\n  }\n',
      ),
    ],
  ]);
  const [from, to] = await Promise.all([compile(before), compile(after)]);
  const modelDiff = diff(from.model, to.model);
  const host = comparingHost(() => ({
    ...comparison,
    diff: modelDiff,
    changeCount: diffChangeCount(modelDiff),
    diagnosticsDelta: { introduced: [], resolved: [] },
    names: { "measure:umsatz": "Umsatz", "report:monat": "Monatsbericht" } as Record<
      ElementKey,
      string
    >,
  }));
  const session = await connect(host);
  try {
    const answer = await session.call("compare_refs", { head: "scenario/erp-2027" });
    expect(answer.isError, answer.text).toBe(false);
    const json = CompareRefsOutputSchema.parse(answer.structured);
    expect(json.diff.added.map((entry) => [entry.key, entry.kind])).toEqual([
      ["measure:quote", "measure"],
      ["report:monat", "report"],
    ]);
    expect(json.diff.removed.map((entry) => [entry.key, entry.kind])).toEqual([
      ["measure:alt", "measure"],
    ]);
    const changed = Object.fromEntries(json.diff.changed.map((entry) => [entry.key, entry]));
    expect(changed["field:rechnung.art"]).toMatchObject({ kind: "field" });
    expect(changed["measure:umsatz"]).toMatchObject({
      kind: "measure",
      department: "org:controlling",
    });
    expect(changed["measure:umsatz"]?.fields.map((field) => field.path[0])).toEqual([
      "aliases",
      "where",
    ]);
    expect(json.changeCount).toBe(5);
  } finally {
    await session.close();
  }
});

// A process's `stage` lines in another order (the first per value stream is its place) are an
// order change of stage keys; the schema and the description say so, not "step ids".
test("swapped stages of a process are an order change at `stages`, described as such", async () => {
  const files = (stages: readonly string[]) =>
    new Map([
      ["c4visual.json", CONFIG],
      [
        "catalog/value-streams.c4v",
        'valueStream o2c "Order to Cash" {\n  stage auftrag "Auftrag"\n  stage versand "Versand"\n}\n',
      ],
      [
        "departments/vertrieb/vertrieb.c4v",
        `department vertrieb "Vertrieb" {\n  process abwicklung "Abwicklung" {\n${stages.map((stage) => `    stage o2c.${stage}\n`).join("")}  }\n}\n`,
      ],
    ]);
  const [from, to] = await Promise.all([
    compile(files(["auftrag", "versand"])),
    compile(files(["versand", "auftrag"])),
  ]);
  const modelDiff = diff(from.model, to.model);
  const host = comparingHost(() => ({
    ...comparison,
    diff: modelDiff,
    changeCount: diffChangeCount(modelDiff),
    diagnosticsDelta: { introduced: [], resolved: [] },
    names: { "process:abwicklung": "Abwicklung" } as Record<ElementKey, string>,
  }));
  const session = await connect(host);
  try {
    const answer = await session.call("compare_refs", { head: "scenario/erp-2027" });
    expect(answer.isError, answer.text).toBe(false);
    const json = CompareRefsOutputSchema.parse(answer.structured);
    expect(json.diff.changed).toEqual([
      {
        key: "process:abwicklung",
        kind: "process",
        department: "org:vertrieb",
        fields: [
          {
            type: "order",
            path: ["stages"],
            before: ["stage:o2c.auftrag", "stage:o2c.versand"],
            after: ["stage:o2c.versand", "stage:o2c.auftrag"],
          },
        ],
      },
    ]);
    const { tools } = await session.client.listTools();
    const tool = tools.find((entry) => entry.name === "compare_refs");
    expect(tool?.description).toContain("a process's stage keys at path stages");
    expect(JSON.stringify(tool?.outputSchema)).toContain("stage keys at path ['stages']");
    expect(JSON.stringify(tool)).not.toMatch(/order with the step ids|Step ids in the written/);
  } finally {
    await session.close();
  }
});

test("covers schemas, tables and columns: added, removed and changed field by field", async () => {
  const catalog = [
    'system erp "ERP" {\n  category erp\n  container db "ERP-DB" {\n    technology "Microsoft SQL Server"\n  }\n}\n',
    'transactionData rechnung "Rechnung" {\n  origin erp\n  field nummer "Nummer" { key }\n  field wert "Wert" { type amount }\n}\n',
  ].join("");
  const schema = (tables: string) =>
    `schema erp_dbo "dbo" {\n  system erp.db\n  database "ERPDB"\n${tables}}\n`;
  const before = new Map([
    ["c4visual.json", CONFIG],
    ["catalog/data.c4v", catalog],
    [
      "catalog/schemas/erp.c4v",
      schema(
        '  table kopf "KOPF" {\n    holds rechnung\n    column nummer "NR" { key  maps rechnung.nummer }\n    column wert "WERT" { datatype "DECIMAL(15,2)"  maps rechnung.wert }\n    column alt "ALT"\n  }\n  table archiv "ARCHIV" {\n    holds rechnung\n  }\n',
      ),
    ],
  ]);
  const after = new Map([
    ["c4visual.json", CONFIG],
    ["catalog/data.c4v", catalog],
    [
      "catalog/schemas/erp.c4v",
      schema(
        '  table kopf "RECHNUNGSKOPF" {\n    holds rechnung\n    column nummer "NR" { key  maps rechnung.nummer }\n    column wert "NETTO" { datatype "DECIMAL(17,2)"  maps rechnung.wert }\n    column waehrung "WAEHRUNG"\n  }\n',
      ),
    ],
  ]);
  const [from, to] = await Promise.all([compile(before), compile(after)]);
  const modelDiff = diff(from.model, to.model);
  const host = comparingHost(() => ({
    ...comparison,
    diff: modelDiff,
    changeCount: diffChangeCount(modelDiff),
    diagnosticsDelta: { introduced: [], resolved: [] },
    names: {
      "schema:erp_dbo.kopf": "RECHNUNGSKOPF",
      "schema:erp_dbo.kopf.wert": "NETTO",
    } as Record<ElementKey, string>,
  }));
  const session = await connect(host);
  try {
    const answer = await session.call("compare_refs", { head: "scenario/erp-2027" });
    expect(answer.isError, answer.text).toBe(false);
    const json = CompareRefsOutputSchema.parse(answer.structured);
    expect(json.diff.added.map((entry) => [entry.key, entry.kind])).toEqual([
      ["schema:erp_dbo.kopf.waehrung", "column"],
    ]);
    expect(json.diff.removed.map((entry) => [entry.key, entry.kind])).toEqual([
      ["schema:erp_dbo.archiv", "table"],
      ["schema:erp_dbo.kopf.alt", "column"],
    ]);
    const changed = Object.fromEntries(json.diff.changed.map((entry) => [entry.key, entry]));
    // A physical rename edits the name and keeps the key (spec 1.2).
    expect(changed["schema:erp_dbo.kopf"]).toMatchObject({
      kind: "table",
      fields: [{ type: "value", path: ["name"], before: "KOPF", after: "RECHNUNGSKOPF" }],
    });
    expect(changed["schema:erp_dbo.kopf.wert"]).toMatchObject({
      kind: "column",
      fields: [
        { type: "value", path: ["datatype"], before: "DECIMAL(15,2)", after: "DECIMAL(17,2)" },
        { type: "value", path: ["name"], before: "WERT", after: "NETTO" },
      ],
    });
    expect(changed["schema:erp_dbo.kopf.wert"]).not.toHaveProperty("department");
    expect(json.names["schema:erp_dbo.kopf.wert"]).toBe("NETTO");
  } finally {
    await session.close();
  }
});
