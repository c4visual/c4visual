import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { OrgKey } from "@c4visual/model";
import { processGitRunner } from "@c4visual/workspace";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { expireBudgetReservations } from "../src/ai/budget.ts";
import { DEPARTMENT_PERSONAS } from "../src/ai/eval/department-personas.ts";
import { executePersonaCli } from "../src/ai/eval/persona-cli.ts";
import {
  controlledPersonaBase,
  type DepartmentPersona,
  fixtureHash,
} from "../src/ai/eval/persona-fixture.ts";
import { PersonaOptions } from "../src/ai/eval/persona-options.ts";
import { createPersonaRuntime, type PersonaRuntime } from "../src/ai/eval/persona-runtime.ts";
import { workflowAccounting } from "../src/ai/eval/workflow-accounting.ts";
import { InterviewAnthropic } from "../src/ai/interview-anthropic.ts";
import { InterviewSessionStore } from "../src/ai/session-store.ts";
import {
  aiBudgetCalls,
  interviewSessions,
  interviewSubmissionAttempts,
  interviews,
  proposalOperations,
  proposals,
} from "../src/db/schema.ts";
import { refsFollowed, repeatsAnswered } from "./git-seed.ts";
import { emptyTables, type TestDatabase, useTestDatabases } from "./helpers.ts";
import { UPLOAD_TIMEOUT } from "./model-fixtures.ts";
import {
  anthropicEvents,
  scriptedAnthropic,
  scriptedEvents,
  sendAnthropicEvents,
} from "./scripted-anthropic.ts";

const KEY = "fictional-local-persona-key",
  secret = "EXPECTED_ONLY_ROLE_CANARY",
  TOOL_INPUT_CANARY = "TOOL_INPUT_CANARY";
const GOLDEN = new Map([
  ["c4visual.json", '{"dslVersion":"0"}'],
  ["catalog/core.c4v", 'company demo "Demo" {} system crm "CRM" {owner sales}'],
  [
    "departments/sales/sales.c4v",
    `// GOLDEN_DSL_CANARY\ndepartment sales "Sales" {role clerk "Clerk" {count 2 uses crm "Capture orders"} role hidden "${secret}" {count 1}}`,
  ],
]);
const PERSONA = {
  department: "org:sales" as const,
  name: "Sales",
  locale: "en" as const,
  version: "scripted-persona/1",
  answers: ["We have two people in the Clerk role. They use CRM to Capture orders."],
};
// The focus „Kennzahlen und Berichte“: a golden with a KPI, a report and a field of a group
// the department maintains, and a scripted provider that drafts the KPI and the report faithfully
// and describes the field, which the golden leaves undescribed.
const KPI_GOLDEN = new Map([
  ["c4visual.json", '{"dslVersion":"0"}'],
  [
    "catalog/core.c4v",
    'company demo "Demo" {} system crm "CRM" {owner sales} masterData kunde "Kunde" { group vertrieb "Vertriebsdaten" { leading crm maintainedBy sales field branche "Branche" { type code } } }',
  ],
  [
    "departments/sales/sales.c4v",
    'department sales "Sales" { measure auftragseingang "Auftragseingang" { description "Summe der im Monat erfassten Aufträge." unit "EUR" direction up } report vertriebsbericht "Vertriebsbericht" { system crm measures auftragseingang recipients sales trigger schedule "monatlich" } }',
  ],
]);
const KPI_PERSONA = {
  ...PERSONA,
  version: "scripted-kpi-persona/1",
  answers: [
    "Wir verantworten den „Auftragseingang“: „Summe der im Monat erfassten Aufträge.“ in EUR, höher ist besser. Der „Vertriebsbericht“ läuft im CRM, monatlich, für den Vertrieb.",
  ],
};
const KPI_OPERATIONS = [
  {
    op: "addMeasure",
    department: "org:sales",
    id: "auftragseingang",
    name: "Auftragseingang",
    description: "Summe der im Monat erfassten Aufträge.",
    unit: "EUR",
    direction: "up",
  },
  {
    op: "addReport",
    department: "org:sales",
    id: "vertriebsbericht",
    name: "Vertriebsbericht",
    system: "element:crm",
    measures: ["measure:auftragseingang"],
    recipients: ["org:sales"],
    schedule: "monatlich",
  },
  { op: "setElementField", element: "field:kunde.branche", description: "Branche laut Vertrieb." },
];
// Report recipients as the person names them: a golden shaped like the muster company's,
// where „Geschäftsführung“ is a department and the name people use for its role. Geschäftsführung's
// report goes to its role and to the department Vertrieb, Produktion's to its role and to the
// department Geschäftsführung. The personas answer with their muster persona's report answer.
const RECIPIENT_GOLDEN = new Map([
  ["c4visual.json", '{"dslVersion":"0"}'],
  ["catalog/core.c4v", 'company demo "Demo" {} system erp "ERP" {}'],
  [
    "departments/geschaeftsfuehrung/geschaeftsfuehrung.c4v",
    'department geschaeftsfuehrung "Geschäftsführung" { role gf "Geschäftsführer/in" { count 2 } report monatsbericht "Monatsbericht Geschäftsführung" { system erp recipients gf, vertrieb trigger schedule "monatlich, 3. Werktag" } }',
  ],
  [
    "departments/vertrieb/vertrieb.c4v",
    'department vertrieb "Vertrieb" { role innendienst "Vertriebsinnendienst" { count 7 } }',
  ],
  [
    "departments/produktion/produktion.c4v",
    'department produktion "Produktion" { role fertigungsplaner "Fertigungsplaner/in" { count 3 } report schichtbericht "Schichtbericht" { system erp recipients fertigungsplaner, geschaeftsfuehrung trigger schedule "wöchentlich" } }',
  ],
]);
function recipientCase(
  department: OrgKey,
  role: { id: string; name: string; count: number },
  report: Record<string, unknown>,
) {
  const muster = DEPARTMENT_PERSONAS.find((p) => p.department === department);
  const answer = muster?.answers.find((a) => a.includes("zwei Empfänger"));
  if (!muster || !answer) throw new Error(`Missing muster report answer of ${department}`);
  return {
    persona: {
      ...PERSONA,
      department,
      name: muster.name,
      locale: "de" as const,
      version: "scripted-recipient-persona/1",
      answers: [answer],
    },
    operations: [
      { op: "addRole", department, ...role },
      { op: "addReport", department, system: "element:erp", ...report },
    ],
  };
}
const RECIPIENT_CASES = [
  recipientCase(
    "org:geschaeftsfuehrung",
    { id: "gf", name: "Geschäftsführer/in", count: 2 },
    {
      id: "monatsbericht",
      name: "Monatsbericht Geschäftsführung",
      recipients: ["role:geschaeftsfuehrung.gf", "org:vertrieb"],
      schedule: "monatlich, 3. Werktag",
    },
  ),
  recipientCase(
    "org:produktion",
    { id: "fertigungsplaner", name: "Fertigungsplaner/in", count: 3 },
    {
      id: "schichtbericht",
      name: "Schichtbericht",
      recipients: ["role:produktion.fertigungsplaner", "org:geschaeftsfuehrung"],
      schedule: "wöchentlich",
    },
  ),
];
const SETTINGS = PersonaOptions.parse({
  model: "fictional-requested-model",
  effort: "medium",
  interviewTokens: 10000,
  totalTokens: 30000,
  maxOutputTokens: 128,
  maxTurns: 3,
  maxMinutes: 1,
});
const ARGS = [
  "--ack-api-cost",
  "--key-env",
  "EXPLICIT_FAKE_EVAL_KEY",
  "--model",
  SETTINGS.model,
  "--effort",
  SETTINGS.effort,
  "--interview-tokens",
  "10000",
  "--total-tokens",
  "30000",
  "--max-output-tokens",
  "128",
  "--max-turns",
  "3",
  "--max-minutes",
  "1",
];
const database = useTestDatabases();
let runtime: PersonaRuntime,
  shared: TestDatabase,
  provider: Awaited<ReturnType<typeof scriptedAnthropic>>,
  outputRoot: string,
  generations: number,
  unknown: boolean,
  refuseFirst: boolean,
  /** The operations a scripted KPI-focus run drafts in its one answer, `null` otherwise. */
  kpiDraft: readonly unknown[] | null;
// One runtime (app, repository, compile worker) and one provider for the file: a runtime per test
// started a compile worker each time, seconds of a loaded CI machine. Each test gets the
// emptied database, a new admin login and a repository without proposals.
beforeAll(async () => {
  provider = await scriptedAnthropic((request, response) => {
    if (request.path.endsWith("count_tokens")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end('{"input_tokens":50}');
      return;
    }
    generations++;
    const messages = (request.body as { messages: { role: string; content: unknown }[] }).messages;
    const last = messages.at(-1)?.content;
    if (unknown) {
      sendAnthropicEvents(response, anthropicEvents({ terminal: false }));
      return;
    }
    const results = (Array.isArray(last) ? last : []).filter(
      (block) => block && typeof block === "object" && Reflect.get(block, "type") === "tool_result",
    );
    const afterTool = results.length > 0,
      afterRefusal = results.some((block) => Reflect.get(block, "is_error") === true);
    if (kpiDraft) {
      sendAnthropicEvents(
        response,
        afterTool
          ? scriptedEvents([], "Danke, das ist im Entwurf.")
          : scriptedEvents([{ name: "draft_operations", input: { operations: kpiDraft } }]),
      );
      return;
    }
    // With refuseFirst, the batch's first call sends an input the tool refuses; the next corrects it.
    const operation =
      refuseFirst && generations === 1
        ? { op: "addRole", department: "org:sales", id: "clerk", name: TOOL_INPUT_CANARY, extra: 1 }
        : {
            op: "addRole",
            department: "org:sales",
            id: "clerk",
            name: "Clerk",
            count: 2,
            uses: [{ target: "element:crm", purpose: "Capture orders" }],
          };
    const events =
      afterTool && !afterRefusal
        ? anthropicEvents()
        : anthropicEvents({
            toolJson: JSON.stringify({ operation }),
          }).map((event) => {
            const item = event as { type: string; content_block?: object };
            return item.type === "content_block_start"
              ? {
                  ...item,
                  content_block: {
                    type: "tool_use",
                    id: `toolu_persona_${generations}`,
                    name: "draft_operation",
                    input: {},
                  },
                }
              : event;
          });
    sendAnthropicEvents(response, events);
  });
  shared = await database();
  runtime = await createPersonaRuntime({
    apiKey: KEY,
    settings: SETTINGS,
    database: shared.db,
    anthropic: new InterviewAnthropic({ apiKey: KEY, fetch: provider.fetch }),
    // Repeated reads of objects come from memory, and every read of refs from one listing
    // that follows the refs this runner moves (git-seed.ts): 46 git processes for a run's three
    // interviews, where there were 343 and then 71, seconds of a loaded CI
    // machine. Only this runner writes the runtime's private repository.
    gitRunner: refsFollowed(repeatsAnswered(processGitRunner)),
  });
});
// A hook of its own (its own timeout): the worker's first compile loads the compiler, and the
// batch runner the CLI imports lazily is loaded (transformed) once for the file, not inside the
// first test. This is a warmed workflow test, not a cold-start claim.
beforeAll(async () => {
  await import("../src/ai/eval/persona-runner.ts");
  await runtime.pool.compileInterview(
    "persona-fixture-ready",
    controlledPersonaBase(GOLDEN, PERSONA).files,
    [],
  );
});
afterAll(async () => {
  await runtime?.close();
  await provider?.close();
});
beforeEach(async () => {
  generations = 0;
  unknown = false;
  refuseFirst = false;
  kpiDraft = null;
  provider.requests.splice(0);
  outputRoot = await mkdtemp(join(tmpdir(), "c4visual-persona-report-test-"));
});
afterEach(async () => {
  // The emptied database numbers proposals from 1 again: their branches go with them.
  for (const branch of await runtime.workspace.listBranches())
    if (branch.name !== "main") await runtime.workspace.deleteBranch(branch.name, branch.commit);
  await emptyTables(shared.client);
  if (outputRoot) {
    if (!basename(outputRoot).startsWith("c4visual-persona-report-test-"))
      throw new Error("Unsafe report cleanup");
    await rm(outputRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
/** The file's runtime for one CLI run: a live admin login, and kept open after the run. */
async function current(): Promise<PersonaRuntime> {
  return { ...runtime, admin: await runtime.identity(true), close: async () => {} };
}
async function run(
  factory: () => Promise<PersonaRuntime> = current,
  batch: {
    args?: readonly string[];
    fixture?: typeof GOLDEN;
    persona?: DepartmentPersona;
    /** The report folder below the test's output root (a new one per batch). */
    out?: string;
  } = {},
) {
  return executePersonaCli(
    [...ARGS, ...(batch.args ?? []), "--out", join(outputRoot, batch.out ?? "result")],
    { EXPLICIT_FAKE_EVAL_KEY: KEY },
    {
      runtime: factory,
      fixture: batch.fixture ?? GOLDEN,
      personas: [batch.persona ?? PERSONA],
      versions: {
        sourceCommit: "scripted-fixture",
        sdk: "1.6.0",
        providerMode: "concrete_sdk_owned_http",
        fixture: "independent-golden/1",
      },
      print: () => {},
    },
  );
}

// The two short cases run first: the code the batches share (routes, turn, submit, evaluator)
// runs for the first time in them, not inside the complete batches.
test(
  "incomplete actual streams keep conservative unknown charges and unavailable scores rather than passing zeros",
  async () => {
    unknown = true;
    const result = await run(async () => ({
      ...(await current()),
      http: async (request) => {
        const response = await runtime.http(request);
        if (request.url.endsWith("/turn") && response.statusCode === 200) {
          const pending = await runtime.db
            .select()
            .from(aiBudgetCalls)
            .where(eq(aiBudgetCalls.state, "reserved"));
          expect(pending).toHaveLength(1);
          const call = pending[0];
          if (!call) throw new Error("Missing real reservation");
          expect(request.url).toContain(call.interviewId);
          expect(call).toMatchObject({ state: "reserved", chargedTokens: 0, actualUsage: null });
          expect(call.reservedTokens).toBeGreaterThan(0);
          const before = await workflowAccounting(runtime.db, call.interviewId);
          expect(before.totals).toMatchObject({
            unknownCalls: 0,
            reservedCalls: 1,
            callsWithoutKnownUsage: 1,
            completeUsage: false,
            outstandingReservedTokens: String(call.reservedTokens),
          });
          expect(
            await expireBudgetReservations(runtime.db, new Date(call.expiresAt.getTime() - 1)),
          ).toBe(0);
          expect(await expireBudgetReservations(runtime.db, call.expiresAt)).toBe(1);
        }
        return response;
      },
    }));
    expect(result.exitCode).toBe(2);
    expect(result.report?.d4.automatedOutcome).toBe("blocked");
    const department = result.report?.summary.departments[0];
    expect(department?.allRunsMeasured).toBe(false);
    expect(department?.runs).toHaveLength(3);
    for (const run of department?.runs ?? []) {
      expect({
        state: run.state,
        reason: run.reason,
        turns: run.turns,
        completedTurns: run.completedTurns,
        usage: run.usage,
      }).toMatchObject({
        state: "stopped",
        turns: 1,
        completedTurns: 0,
        usage: { unknownCalls: 1, callsWithoutKnownUsage: 1, completeUsage: false },
      });
      expect(BigInt(run.usage?.chargedTokens ?? "-1")).toBeGreaterThan(0n);
      // The stopped call is kept, without a response or tool.
      expect(run.modelCalls).toEqual([{ turn: 1, ordinal: 0, answered: false, tools: [] }]);
    }
    expect(department?.categories.roles?.recall).toMatchObject({
      mean: null,
      minimum: null,
      spread: null,
      observedRuns: 0,
    });
    expect(await runtime.db.select().from(proposals)).toHaveLength(0);
    const calls = await runtime.db.select().from(aiBudgetCalls);
    expect(calls).toHaveLength(3);
    expect(
      calls.every(
        (c) =>
          c.state === "unknown" && c.actualUsage === null && c.chargedTokens === c.reservedTokens,
      ),
    ).toBe(true);
    expect(generations).toBe(3);
  },
  UPLOAD_TIMEOUT,
);

test(
  "an actual invitation followed by forced begin503 still reports all three failed runs without inventing sessions",
  async () => {
    let beginFailures = 0;
    const outcome = await run(async () => ({
      ...(await current()),
      http: async (request) => {
        if (request.url.endsWith("/begin")) {
          const rows = await runtime.db.select().from(interviews);
          expect(rows.length).toBeGreaterThan(0); // Actual authenticated invitation already persisted.
          expect(await runtime.db.select().from(interviewSessions)).toHaveLength(0);
          beginFailures++;
          return {
            statusCode: 503,
            body: JSON.stringify({
              code: "service_unavailable",
              message: "Fictional begin unavailable",
            }),
          };
        }
        return runtime.http(request);
      },
    })).then(
      (result) => ({ kind: "report" as const, result }),
      () => ({ kind: "threw" as const }),
    );
    expect(beginFailures).toBeGreaterThan(0);
    expect(await runtime.db.select().from(interviewSessions)).toHaveLength(0);
    expect(await runtime.db.select().from(interviewSubmissionAttempts)).toHaveLength(0);
    expect(provider.requests).toHaveLength(0);
    expect(outcome.kind).toBe("report");
    if (outcome.kind !== "report") throw new Error("Pre-session failure escaped structured report");
    expect(outcome.result.exitCode).toBe(2);
    const runs = outcome.result.report?.summary.departments[0]?.runs;
    expect(runs).toHaveLength(3);
    expect(
      runs?.every((r) => r.state === "stopped" && r.reason === "http_503" && r.turns === 0),
    ).toBe(true);
    expect(await runtime.db.select().from(interviews)).toHaveLength(3);
  },
  UPLOAD_TIMEOUT,
);

test(
  "full opt-in mock path runs three real interviews, preserves hidden golden data, and reports partial quality honestly",
  async ({ task }) => {
    refuseFirst = true;
    // Every locked session transaction of the batch (`locked` and `lockedLean` both run through
    // `transact`). The turn's checks around worker waits are fence probes and the history
    // publication reads its content under its own lock; the review's checks around the
    // confirmation and submit worker waits are fence probes too: 134. The bound lies below 152,
    // so a check that becomes locked again fails here. Of those, 69 select the session row with
    // its content (`read` 9, `submission` 12, the writer checks of `checkWriter` 6, `begin` and
    // `acquire` 3 each are lean), bounded at 72, so a read that loads its content again fails here.
    const transactions = vi.spyOn(
      InterviewSessionStore.prototype as unknown as Record<"transact", () => Promise<unknown>>,
      "transact",
    );
    const expectedHash = fixtureHash(GOLDEN);
    let result: Awaited<ReturnType<typeof run>>, locked: number, withContent: number;
    try {
      result = await run();
    } finally {
      // Read before the restore, which clears the recorded calls.
      locked = transactions.mock.calls.length;
      // `transact`'s third argument: `true` for `locked`, which selects the row with its content.
      withContent = transactions.mock.calls.filter((call: unknown[]) => call[2] === true).length;
      transactions.mockRestore();
    }
    expect(locked).toBeGreaterThan(0);
    expect(locked).toBeLessThanOrEqual(144);
    expect(withContent).toBeLessThanOrEqual(72);
    // Every run was measured, but roles recall 0.5 fails the quality gates' bar: exit 1, not 0.
    expect(result.exitCode).toBe(1);
    if (!result.report) throw new Error("Missing real report");
    const department = result.report.summary.departments[0];
    expect(department?.runs).toHaveLength(3);
    expect(department?.allRunsMeasured).toBe(true);
    expect(department?.categories.roles?.recall).toMatchObject({
      mean: 0.5,
      minimum: 0.5,
      spread: 0,
      observedRuns: 3,
    });
    expect(department?.runs.map((r) => r.workflow?.scoring?.categories.roles)).toEqual(
      Array(3).fill(expect.objectContaining({ tp: 1, fp: 0, fn: 1 })),
    );
    expect(
      department?.runs.every(
        (r) =>
          r.workflow?.checks.initialContent.status === "verified" &&
          r.workflow.checks.workerReplay.status === "verified" &&
          r.workflow.checks.refsUnchanged.status === "verified",
      ),
    ).toBe(true);
    expect(
      department?.runs.every(
        (r) => r.resolvedModels.includes("claude-opus-5-5") && r.promptHashes.length === 1,
      ),
    ).toBe(true);
    expect(result.report.d4).toMatchObject({
      version: "interview-d4/11",
      grade: "none",
      automatedOutcome: "failed",
    });
    const d4 = result.report.d4.departments[0];
    expect(d4?.gates.find((g) => g.id === "fidelity.roles.recall")).toMatchObject({
      status: "fail",
      value: 0.5,
      observedRuns: 3,
    });
    expect(d4?.gates.find((g) => g.id === "bpmn.coverage")).toMatchObject({
      status: "not_applicable",
    });
    expect(
      d4?.gates.filter((g) => g.id.startsWith("provenance.")).every((g) => g.status === "pass"),
    ).toBe(true);
    expect(result.report).not.toHaveProperty("passed");
    expect(await runtime.db.select().from(proposals)).toHaveLength(3);
    expect(
      (await runtime.db.select().from(interviewSubmissionAttempts)).every(
        (a) => a.state === "completed",
      ),
    ).toBe(true);
    // Each run's calls keep their tool names and refusal codes. The first interview's
    // first call was refused and corrected in the same turn.
    const accepted = {
        turn: 1,
        answered: true,
        tools: [{ tool: "draft_operation", outcome: "accepted" }],
      },
      done = { turn: 1, answered: true, tools: [] };
    expect(department?.runs.map((r) => r.modelCalls)).toEqual([
      [
        {
          turn: 1,
          ordinal: 0,
          answered: true,
          tools: [
            {
              tool: "draft_operation",
              outcome: "refused",
              code: "invalid_input",
              reasons: [],
              fields: ["operation"],
            },
          ],
        },
        { ...accepted, ordinal: 1 },
        { ...done, ordinal: 2 },
      ],
      [
        { ...accepted, ordinal: 0 },
        { ...done, ordinal: 1 },
      ],
      [
        { ...accepted, ordinal: 0 },
        { ...done, ordinal: 1 },
      ],
    ]);
    expect(generations).toBe(7);
    expect(fixtureHash(GOLDEN)).toBe(expectedHash);
    for (const request of provider.requests) {
      const sent = JSON.stringify(request.body);
      expect(sent).not.toContain(secret);
      expect(sent).not.toContain("GOLDEN_DSL_CANARY");
    }
    const saved = await readFile(join(outputRoot, "result/report.json"), "utf8");
    expect(saved).not.toContain(KEY);
    expect(saved).not.toContain("providerHistory");
    expect(saved).not.toContain('"transcript"');
    // No participant answer, assistant text or tool input: only scored claim literals remain.
    expect(saved).not.toContain(PERSONA.answers[0]);
    expect(saved).not.toContain("two people");
    expect(saved).not.toContain("Hello");
    expect(saved).not.toContain(TOOL_INPUT_CANARY);
    expect(JSON.parse(saved).summary.departments[0].runs).toHaveLength(3);
    Object.assign(task.meta, { interviewEvalExample: JSON.parse(saved) });
  },
  UPLOAD_TIMEOUT,
);

test(
  "an abort while a persona is prepared cancels the batch and still writes its final report",
  async () => {
    const { runPersonaBatch } = await import("../src/ai/eval/persona-runner.ts");
    const controller = new AbortController(),
      base = await current();
    const reports: unknown[] = [];
    // The time limit or SIGINT lands once the controlled base is installed, before its compiles.
    const report = await runPersonaBatch({
      runtime: {
        ...base,
        installBase: async (files) => {
          const commit = await base.installBase(files);
          controller.abort();
          return commit;
        },
      },
      golden: GOLDEN,
      personas: [PERSONA],
      settings: SETTINGS,
      signal: controller.signal,
      versions: { sourceCommit: "scripted-fixture" },
      providerMode: "scripted_owned_http",
      progress: (snapshot) => {
        reports.push(snapshot);
      },
    });
    const runs = report.summary.departments[0]?.runs ?? [];
    expect(runs.map((r) => [r.state, r.reason])).toEqual(
      Array(3).fill(["not_run", "batch_cancelled"]),
    );
    // The first and the final progress report; the final one is the returned report (each
    // snapshot has its own creation time).
    expect(reports).toHaveLength(2);
    expect(reports.at(-1)).toEqual({ ...report, createdAt: expect.any(String) });
    expect(await runtime.db.select().from(interviews)).toHaveLength(0);
    expect(generations).toBe(0);
  },
  UPLOAD_TIMEOUT,
);

test(
  "a lost actual submit response retries identical consent and never creates a fourth proposal or paid turn",
  async () => {
    let lost = false;
    const consent: string[] = [];
    const result = await run(async () => ({
      ...(await current()),
      http: async (request) => {
        const response = await runtime.http(request);
        if (request.url.endsWith("/submit")) {
          consent.push(JSON.stringify(request.payload));
          if (!lost && response.statusCode === 200) {
            lost = true;
            throw new Error("Fictional lost actual response");
          }
        }
        return response;
      },
    }));
    expect(lost).toBe(true);
    expect(result.exitCode).toBe(1);
    expect(result.report?.d4.automatedOutcome).toBe("failed");
    expect(consent).toHaveLength(4);
    expect(consent[0]).toBe(consent[1]);
    expect(result.report?.summary.departments[0]?.runs.reduce((n, r) => n + r.recoveries, 0)).toBe(
      1,
    );
    expect(await runtime.db.select().from(proposals)).toHaveLength(3);
    expect(await runtime.db.select().from(proposalOperations)).toHaveLength(3);
    expect(
      await runtime.db
        .select()
        .from(interviewSubmissionAttempts)
        .where(eq(interviewSubmissionAttempts.state, "completed")),
    ).toHaveLength(3);
    expect(generations).toBe(6);
  },
  UPLOAD_TIMEOUT,
);

test(
  "--resume continues a batch that crashed during a run: the ended runs stay, only the lost one runs",
  async () => {
    const first = await run();
    const ended = first.report?.summary.departments[0]?.runs ?? [];
    expect(ended.map((r) => r.state)).toEqual(["measured", "measured", "measured"]);
    // The report as a crash of Node during the third interview leaves it (#262): rewritten after
    // the second run, the third still pending.
    const crashed = JSON.parse(await readFile(join(outputRoot, "result", "report.json"), "utf8"));
    crashed.summary.departments[0].runs[2] = {
      department: PERSONA.department,
      repetition: 3,
      state: "not_run",
      reason: "pending",
      turns: 0,
      recoveries: 0,
      promptHashes: [],
      resolvedModels: [],
    };
    const crashedPath = join(outputRoot, "crashed-report.json");
    await writeFile(crashedPath, JSON.stringify(crashed));
    generations = 0;
    const resumed = await run(current, { args: ["--resume", crashedPath], out: "resumed" });
    expect(generations).toBe(2);
    const runs = resumed.report?.summary.departments[0]?.runs ?? [];
    expect(runs.slice(0, 2)).toEqual(ended.slice(0, 2));
    expect(runs[2]?.state).toBe("measured");
    // The two kept runs' tokens and the lost run's interview limit count against --total-tokens.
    const prior = ended
      .slice(0, 2)
      .reduce(
        (n, r) =>
          n + BigInt(r.usage?.chargedTokens ?? "0") + BigInt(r.usage?.reservedTokens ?? "0"),
        BigInt(SETTINGS.interviewTokens),
      );
    expect(resumed.report?.resumed).toEqual({
      keptRuns: 2,
      priorTokens: String(prior),
      interruptedTokens: String(SETTINGS.interviewTokens),
      interrupted: true,
    });
    // The persona was prepared again: one control record, the new one.
    expect(resumed.report?.controls).toHaveLength(1);
    // Interrupt the same slot again until the conservative budget is exhausted.
    // Every checkpoint comes from the actual runner, with the two ended runs retained.
    for (const [index, expectedCalls] of [2, 0].entries()) {
      const currentPath =
        index === 0
          ? join(outputRoot, "resumed", "report.json")
          : join(outputRoot, "repeat0", "report.json");
      const checkpoint = JSON.parse(await readFile(currentPath, "utf8"));
      checkpoint.summary.departments[0].runs[2] = crashed.summary.departments[0].runs[2];
      await writeFile(crashedPath, JSON.stringify(checkpoint));
      generations = 0;
      const next = await run(current, { args: ["--resume", crashedPath], out: `repeat${index}` });
      expect(generations).toBe(expectedCalls);
      expect(next.report?.resumed?.interruptedTokens).toBe(
        String((index + 2) * SETTINGS.interviewTokens),
      );
      if (expectedCalls === 0)
        expect(next.report?.summary.departments[0]?.runs[2]?.reason).toBe("batch_budget_exhausted");
    }
    // A report of another batch (here another focus) is refused before anything is sent.
    generations = 0;
    provider.requests.splice(0);
    await expect(
      run(current, {
        args: ["--resume", crashedPath, "--focus", "kpis-and-reports"],
        out: "refused",
      }),
    ).rejects.toThrow("The report to resume has another focus");
    expect(provider.requests).toHaveLength(0);
  },
  UPLOAD_TIMEOUT,
);

test(
  "a scripted run with the KPI focus is scored on its drafted KPIs, reports and fields",
  async () => {
    kpiDraft = KPI_OPERATIONS;
    const result = await run(current, {
      args: ["--focus", "kpis-and-reports"],
      fixture: KPI_GOLDEN,
      persona: KPI_PERSONA,
    });
    if (!result.report) throw new Error("Missing real report");
    // Every invitation carries the focus, and the provider reads it as the second system block.
    expect(result.report.focus).toEqual(["kpis-and-reports"]);
    const rows = await runtime.db.select().from(interviews);
    expect(rows.map((row) => row.focusAreas)).toEqual(Array(3).fill(["kpis-and-reports"]));
    const generation = provider.requests.find((request) => request.path === "/v1/messages");
    const system = (generation?.body as { system?: { text: string }[] } | undefined)?.system;
    expect(system?.[1]?.text).toContain('"kpis-and-reports"');
    const department = result.report.summary.departments[0];
    expect(department?.allRunsMeasured).toBe(true);
    for (const r of department?.runs ?? []) {
      // The described field's catalog file is the key-user field exception, not out of scope.
      expect(r.workflow?.checks.ownership).toMatchObject({
        status: "verified",
        evidence: {
          maintenance: [{ path: "catalog/core.c4v", departments: [], fields: [["sales"]] }],
          forbidden: [],
        },
      });
      const categories = r.workflow?.scoring?.categories;
      expect(categories?.measures).toMatchObject({ tp: 1, fp: 0, fn: 0 });
      expect(categories?.reports).toMatchObject({ tp: 1, fp: 0, fn: 0 });
      // The golden leaves the field undescribed: the drafted meaning is an invented claim.
      expect(categories?.fields).toMatchObject({ expected: 1, actual: 1, tp: 0, fp: 1, fn: 1 });
      expect(categories?.fields.unmatchedClaims?.differences).toEqual([
        {
          expected: "field:kunde.branche",
          actual: "field:kunde.branche",
          fields: ["description"],
        },
      ]);
    }
    expect(department?.categories.measures?.recall).toMatchObject({ minimum: 1, observedRuns: 3 });
    // The KPI, report and field gates are binding since interview-d4/8: the invented field
    // meaning fails its quality gate, and the CLI exits 1.
    expect(result.report.d4.automatedOutcome).toBe("failed");
    expect(result.exitCode).toBe(1);
    expect(result.report.d4).not.toHaveProperty("proposed");
    // The quality-gate evaluation records the focus and the completeness populations it binds.
    expect(result.report.d4).toMatchObject({
      focus: ["kpis-and-reports"],
      completenessPopulations: ["measures", "reports", "fields"],
    });
    const gates = result.report.d4.departments[0]?.gates ?? [];
    const status = (id: string) => gates.find((g) => g.id === id)?.status;
    expect(status("fidelity.measures.recall")).toBe("pass");
    expect(status("claims.reports.falsePositives")).toBe("pass");
    expect(status("claims.fields.falsePositives")).toBe("fail");
    expect(gates.filter((g) => g.status === "fail").map((g) => g.id)).toEqual([
      "claims.fields.falsePositives",
      "claims.fields.precision",
      "fidelity.fields.recall",
      "fidelity.fields.f1",
    ]);
    expect(generations).toBe(6);
  },
  UPLOAD_TIMEOUT,
);

for (const { persona, operations } of RECIPIENT_CASES)
  test(
    `a scripted KPI-focus run for ${persona.name} drafts the golden's report recipients, a department as the department`,
    async () => {
      kpiDraft = operations;
      const result = await run(current, {
        args: ["--focus", "kpis-and-reports"],
        fixture: RECIPIENT_GOLDEN,
        persona,
      });
      const department = result.report?.summary.departments[0];
      expect(department?.allRunsMeasured).toBe(true);
      expect(department?.runs).toHaveLength(3);
      for (const r of department?.runs ?? []) {
        const categories = r.workflow?.scoring?.categories;
        expect(categories?.roles).toMatchObject({ tp: 1, fp: 0, fn: 0 });
        expect(categories?.reports).toMatchObject({ tp: 1, fp: 0, fn: 0 });
      }
      expect(generations).toBe(6);
    },
    UPLOAD_TIMEOUT,
  );
