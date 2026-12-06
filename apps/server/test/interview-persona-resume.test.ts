import { expect, test } from "vitest";
import { PERSONA_REPORT_VERSION, PersonaOptions } from "../src/ai/eval/persona-options.ts";
import type { PersonaRun } from "../src/ai/eval/persona-report.ts";
import {
  type PersonaResumeContext,
  PersonaResumeMismatch,
  personaResume,
} from "../src/ai/eval/persona-resume.ts";

const SETTINGS = PersonaOptions.parse({
  model: "claude-fictional-1",
  effort: "medium",
  interviewTokens: 10_000,
  totalTokens: 100_000,
  maxOutputTokens: 128,
  maxTurns: 3,
  maxMinutes: 1,
});
const CONTEXT: PersonaResumeContext = {
  providerMode: "live_anthropic",
  settings: SETTINGS,
  focus: [],
  versions: { sourceCommit: "a".repeat(40), compiler: "c1" },
  goldenHash: "golden",
  personaHashes: { "org:sales": "s", "org:purchasing": "p" },
};
const run = (
  department: string,
  repetition: number,
  state: PersonaRun["state"],
  reason?: string,
  charged = "0",
): PersonaRun => ({
  department,
  repetition,
  state,
  ...(reason ? { reason } : {}),
  turns: 1,
  recoveries: 0,
  promptHashes: [],
  resolvedModels: [],
  ...(state === "not_run"
    ? {}
    : {
        usage: {
          chargedTokens: charged,
          reservedTokens: "5",
          unknownCalls: 0,
          callsWithoutKnownUsage: 0,
          completeUsage: true,
        },
      }),
});
/** A report as the runner rewrites it after each run: here written while purchasing's second run was going. */
function report(runs: readonly PersonaRun[], overrides: Record<string, unknown> = {}) {
  return {
    version: PERSONA_REPORT_VERSION,
    providerMode: "live_anthropic",
    // Another key order than the parsed settings: the comparison ignores it.
    settings: Object.fromEntries(Object.entries(SETTINGS).reverse()),
    focus: [],
    versions: { compiler: "c1", sourceCommit: "a".repeat(40) },
    goldenHash: "golden",
    personaHashes: { "org:purchasing": "p", "org:sales": "s" },
    controls: [{ department: "org:sales" }, { department: "org:purchasing" }],
    summary: {
      departments: ["org:purchasing", "org:sales"].map((department) => ({
        department,
        runs: runs.filter((r) => r.department === department),
      })),
    },
    ...overrides,
  };
}
const CRASHED = [
  run("org:sales", 1, "measured", undefined, "100"),
  run("org:sales", 2, "measured", undefined, "200"),
  run("org:sales", 3, "stopped", "writer_lost", "300"),
  run("org:purchasing", 1, "measured", undefined, "400"),
  run("org:purchasing", 2, "not_run", "pending"),
  run("org:purchasing", 3, "not_run", "pending"),
];

test("a crashed batch keeps its ended runs and counts their tokens plus one interview for the lost run", () => {
  const resume = personaResume(report(CRASHED), CONTEXT);
  expect(resume.runs.map((r) => `${r.department}#${r.repetition}`)).toEqual([
    "org:purchasing#1",
    "org:sales#1",
    "org:sales#2",
    "org:sales#3",
  ]);
  // Sales ended all three runs and is not prepared again; purchasing is, with a new control.
  expect(resume.controls).toEqual([{ department: "org:sales" }]);
  // Charged 1000 and reserved 4 × 5, plus --interview-tokens for the run that was going.
  expect(resume.priorTokens).toBe(1000n + 20n + 10_000n);
  expect(resume.interrupted).toBe(true);
});

test("a batch that wrote its final report (the time limit) adds no allowance for a lost run", () => {
  const cancelled = CRASHED.map((r) =>
    r.state === "not_run" ? { ...r, reason: "batch_cancelled" } : r,
  );
  const resume = personaResume(report(cancelled), CONTEXT);
  expect(resume.priorTokens).toBe(1020n);
  expect(resume.interrupted).toBe(false);
});

test("a later cancellation preserves the lost-run allowance and counts newly recorded usage once", () => {
  const first = personaResume(report(CRASHED), CONTEXT);
  const later = [
    ...CRASHED.slice(0, 4),
    run("org:purchasing", 2, "measured", undefined, "200"),
    run("org:purchasing", 3, "not_run", "batch_cancelled"),
  ];
  const next = personaResume(
    report(later, { resumed: { interruptedTokens: String(first.interruptedTokens) } }),
    CONTEXT,
  );
  expect(next.interrupted).toBe(false);
  expect(next.priorTokens).toBe(first.priorTokens + 205n);
});

test("a report of another batch is refused, naming the difference", () => {
  const refused = (overrides: Record<string, unknown>, runs = CRASHED) =>
    expect(() => personaResume(report(runs, overrides), CONTEXT)).toThrow(PersonaResumeMismatch);
  refused({ version: "interview-personas/4" });
  refused({ providerMode: "scripted_owned_http" });
  refused({ settings: { ...SETTINGS, totalTokens: 200_000 } });
  refused({ focus: ["kpis-and-reports"] });
  refused({ versions: { sourceCommit: "b".repeat(40), compiler: "c1" } });
  refused({ goldenHash: "other" });
  refused({ personaHashes: { "org:sales": "s" } });
  refused({}, CRASHED.slice(1));
  refused({ summary: null });
  refused({ resumed: { priorTokens: "10000" } });
  refused({ resumed: { interruptedTokens: "-1" } });
  expect(() => personaResume(report(CRASHED, { focus: ["kpis-and-reports"] }), CONTEXT)).toThrow(
    "The report to resume has another focus",
  );
});
