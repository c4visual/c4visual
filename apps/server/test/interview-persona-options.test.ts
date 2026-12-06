import { randomUUID } from "node:crypto";
import { access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import {
  executePersonaCli,
  PersonaTurnCapError,
  personaFailureMessage,
} from "../src/ai/eval/persona-cli.ts";
import { controlledPersonaBase, fixtureHash } from "../src/ai/eval/persona-fixture.ts";
import { parsePersonaArguments } from "../src/ai/eval/persona-options.ts";
import {
  metricStatistics,
  type PersonaRun,
  personaBaselineDiff,
  summarizePersonaRuns,
} from "../src/ai/eval/persona-report.ts";

const ARGUMENTS = [
  "--ack-api-cost",
  "--key-env",
  "EXPLICIT_FAKE_EVAL_KEY",
  "--model",
  "fixture-model",
  "--effort",
  "medium",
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
const persona = {
  department: "org:sales" as const,
  name: "Sales",
  locale: "en" as const,
  version: "fixture/1",
  answers: ["One known fact"],
};
const golden = new Map([
  ["c4visual.json", '{"dslVersion":"0"}'],
  ["catalog/core.c4v", 'company demo "Demo" {}'],
  ["departments/sales/sales.c4v", 'department sales "Sales" {role hidden "GOLDEN_ONLY_SECRET" {}}'],
  ["departments/sales/extra.c4v", "// GOLDEN_EXTRA_SECRET"],
  ["departments/sales/processes/p.bpmn", "GOLDEN_XML_SECRET"],
]);
const pending: PersonaRun[] = [1, 2, 3].map((repetition) => ({
  department: "org:sales",
  repetition,
  state: "not_run",
  reason: "fixture",
  turns: 0,
  recoveries: 0,
  promptHashes: [],
  resolvedModels: [],
}));

test("explicit valid cost limits select only the named key and fixed three-run harness", () => {
  const parsed = parsePersonaArguments(ARGUMENTS, false);
  expect(parsed.settings).toMatchObject({
    model: "fixture-model",
    interviewTokens: 10000,
    totalTokens: 30000,
    maxOutputTokens: 128,
    maxTurns: 3,
    maxMinutes: 1,
  });
  expect(parsed.keyVariable).toBe("EXPLICIT_FAKE_EVAL_KEY");
  // Without --focus the general interview runs.
  expect(parsed.focus).toEqual([]);
  expect(parsed.resume).toBeUndefined();
  // --resume names the report.json of the batch to continue.
  expect(parsePersonaArguments([...ARGUMENTS, "--resume", "old/report.json"], false).resume).toBe(
    "old/report.json",
  );
  expect(() => parsePersonaArguments([...ARGUMENTS, "--resume"], false)).toThrow("missing");
  expect(() => parsePersonaArguments(ARGUMENTS.slice(1), false)).toThrow("ack-api-cost");
  expect(() => parsePersonaArguments(ARGUMENTS, true)).toThrow("disabled in CI");
});
test.each(
  [
    [...ARGUMENTS, "--endpoint", "http://example.invalid"],
    [...ARGUMENTS, "--max-turns", "4"],
    ARGUMENTS.map((v, i) => (ARGUMENTS[i - 1] === "--max-output-tokens" ? "999999" : v)),
    ARGUMENTS.map((v, i) => (ARGUMENTS[i - 1] === "--total-tokens" ? "1" : v)),
    ARGUMENTS.map((v, i) => (ARGUMENTS[i - 1] === "--max-minutes" ? "-1" : v)),
    ARGUMENTS.map((v, i) => (ARGUMENTS[i - 1] === "--key-env" ? "../.env" : v)),
  ].map((args) => ({ args })),
)("invalid arguments/endpoint override refuse before execution (%#)", ({ args }) => {
  expect(() => parsePersonaArguments(args, false)).toThrow();
});

test("--focus sets the invitations' focus areas in their fixed order, each once", () => {
  expect(
    parsePersonaArguments(
      [...ARGUMENTS, "--focus", "kpis-and-reports", "--focus", "master-data"],
      false,
    ).focus,
  ).toEqual(["master-data", "kpis-and-reports"]);
  for (const args of [
    [...ARGUMENTS, "--focus", "unknown-area"],
    [...ARGUMENTS, "--focus", "kpis-and-reports", "--focus", "kpis-and-reports"],
    [...ARGUMENTS, "--focus"],
  ])
    expect(() => parsePersonaArguments(args, false)).toThrow();
});
test("CI refusal, missing acknowledgement and help never inspect a credential", async () => {
  let keyReads = 0,
    launches = 0;
  const env = new Proxy<Record<string, string | undefined>>(
    { CI: "true" },
    {
      get(target, key) {
        if (key === "EXPLICIT_FAKE_EVAL_KEY") {
          keyReads++;
          throw new Error("Credential must not be read");
        }
        return Reflect.get(target, key);
      },
    },
  );
  const deps = {
    print: () => {},
    runtime: async () => {
      launches++;
      throw new Error("Must not launch");
    },
  };
  await expect(executePersonaCli(ARGUMENTS, env, deps)).rejects.toThrow("disabled in CI");
  expect(await executePersonaCli(["--help"], env, deps)).toEqual({ exitCode: 0, report: null });
  await expect(executePersonaCli(ARGUMENTS.slice(1), {}, deps)).rejects.toThrow("ack-api-cost");
  expect(keyReads).toBe(0);
  expect(launches).toBe(0);
});
test("missing named key is looked up once after fixture validation and creates no output", async () => {
  let reads = 0;
  const output = join(tmpdir(), `c4visual-persona-no-output-${randomUUID()}`);
  const env = new Proxy<Record<string, string | undefined>>(
    {},
    {
      get(_target, key) {
        if (key === "EXPLICIT_FAKE_EVAL_KEY") reads++;
        return undefined;
      },
    },
  );
  await expect(
    executePersonaCli([...ARGUMENTS, "--out", output], env, {
      fixture: golden,
      personas: [persona],
      versions: { fixture: "unit" },
      runtime: async () => {
        throw new Error("Missing key must not launch a runtime");
      },
      print: () => {},
    }),
  ).rejects.toThrow("key variable is missing");
  expect(reads).toBe(1);
  await expect(access(output)).rejects.toThrow();
});
test("a turn cap below a persona's answers refuses before the key is read", async () => {
  let reads = 0;
  const env = new Proxy<Record<string, string | undefined>>(
    {},
    {
      get(_target, key) {
        if (key !== "EXPLICIT_FAKE_EVAL_KEY") return undefined;
        reads++;
        return "fictional-key";
      },
    },
  );
  const answers = ["One", "Two", "Three", "Four"];
  const failure = await executePersonaCli(ARGUMENTS, env, {
    fixture: golden,
    personas: [{ ...persona, answers }],
    versions: { fixture: "unit" },
    runtime: async () => {
      throw new Error("A refused turn cap must not launch a runtime");
    },
    print: () => {},
  }).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(PersonaTurnCapError);
  expect((failure as PersonaTurnCapError).required).toBe(4);
  expect(reads).toBe(0);
  // The CLI prints the required turn count, not the generic hint.
  expect(personaFailureMessage(failure)).toBe(
    "Interview evaluation did not start. --max-turns 3 is below the 4 answers of persona sales: the selected personas need --max-turns 4 or more.",
  );
  expect(personaFailureMessage(new Error("upstream detail"))).not.toContain("upstream detail");
});
test("target control removes every own DSL/comment/diagram while expected golden bytes remain unchanged", () => {
  const before = fixtureHash(golden),
    controlled = controlledPersonaBase(golden, persona);
  expect(controlled.removed).toHaveLength(3);
  expect(controlled.files.get("departments/sales/sales.c4v")).toBe('department sales "Sales" {}\n');
  expect(JSON.stringify([...controlled.files])).not.toContain("GOLDEN_");
  expect(controlled.files.get("catalog/core.c4v")).toBe(golden.get("catalog/core.c4v"));
  expect(fixtureHash(golden)).toBe(before);
  expect(controlled.goldenHash).toBe(before);
  expect(() => controlledPersonaBase(golden, { ...persona, department: "org:missing" })).toThrow(
    "missing",
  );
});
test("undefined categories and failed runs are not zeroed or averaged into a passing grade", () => {
  expect(metricStatistics([1, null, 0])).toMatchObject({
    mean: 0.5,
    minimum: 0,
    maximum: 1,
    spread: 1,
    observedRuns: 2,
    complete: false,
  });
  expect(metricStatistics([null, null, null])).toMatchObject({
    mean: null,
    minimum: null,
    spread: null,
    observedRuns: 0,
  });
  expect(() => metricStatistics([Number.NaN, null, null])).toThrow();
  const summary = summarizePersonaRuns(pending);
  expect(summary.departments[0]).toMatchObject({ allRunsMeasured: false });
  expect(summary).not.toHaveProperty("passed");
  expect(summary).not.toHaveProperty("d4");
  expect(() => summarizePersonaRuns(pending.slice(1))).toThrow("three");
});
test("department summary discloses the parity populations per repetition", () => {
  const parity = (
    aliased?: readonly unknown[],
    remapped?: readonly unknown[],
    leftOut?: readonly unknown[],
  ) =>
    ({
      checks: {
        findingsParityAfterMerge: {
          status: "verified",
          ...(aliased
            ? {
                evidence: {
                  aliasedForeignReferences: aliased,
                  ...(remapped ? { remappedStepParams: remapped } : {}),
                  ...(leftOut ? { leftOutKpiFindings: leftOut } : {}),
                },
              }
            : {}),
        },
      },
    }) as unknown as PersonaRun["workflow"];
  const runs: PersonaRun[] = [
    {
      ...pending[0],
      state: "measured",
      workflow: parity(
        [{ from: "a" }, { from: "b" }],
        [{ from: "Task_Angebot" }],
        [{ side: "expected" }, { side: "merged" }, { side: "merged" }],
      ),
    },
    { ...pending[1], state: "measured", workflow: parity([]) },
    pending[2],
  ].map((r) => r as PersonaRun);
  expect(summarizePersonaRuns(runs).departments[0]?.findingsParity).toEqual([
    {
      repetition: 1,
      status: "verified",
      aliasedForeignReferences: 2,
      remappedStepParams: 1,
      leftOutKpiFindings: 3,
    },
    // An interview-workflow/2 evidence without the populations: unknown, not zero.
    {
      repetition: 2,
      status: "verified",
      aliasedForeignReferences: 0,
      remappedStepParams: null,
      leftOutKpiFindings: null,
    },
    {
      repetition: 3,
      status: "not_run",
      aliasedForeignReferences: null,
      remappedStepParams: null,
      leftOutKpiFindings: null,
    },
  ]);
});
test("baseline projection emits finite metric deltas and never copies arbitrary report data", () => {
  const summary = summarizePersonaRuns(pending),
    roles = summary.departments[0]?.categories.roles;
  const precision = roles?.precision;
  if (!precision) throw new Error("Metric fixture missing");
  precision.mean = 0.5;
  const baseline = {
    version: "interview-personas/1",
    summary: {
      departments: [
        {
          department: "org:sales",
          categories: { roles: { precision: { mean: 0.25, raw: "DO_NOT_COPY_SECRET" } } },
          transcript: "DO_NOT_COPY_SECRET",
          // A /1 summary's runs carry interview-workflow/1 and interview-score/1 reports.
          runs: [
            {
              workflow: {
                version: "interview-workflow/1",
                d4: "pending",
                scoring: { version: "interview-score/1" },
              },
            },
          ],
        },
      ],
    },
  };
  const compared = personaBaselineDiff(summary, baseline);
  expect(compared).toMatchObject({
    status: "measured",
    departments: [{ deltas: { roles: { precision: { mean: 0.25 } } } }],
  });
  expect(JSON.stringify(compared)).not.toContain("DO_NOT_COPY_SECRET");
  for (const version of ["interview-personas/2", "interview-personas/3", "interview-personas/4"])
    expect(personaBaselineDiff(summary, { ...baseline, version })).toMatchObject({
      status: "measured",
    });
  expect(personaBaselineDiff(summary, { version: "old" })).toMatchObject({ status: "unavailable" });
});
