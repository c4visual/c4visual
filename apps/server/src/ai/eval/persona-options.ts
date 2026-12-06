import { AiEffort, INTERVIEW_FOCUS_AREAS, InterviewFocusArea } from "@c4visual/api-contract";
import { z } from "zod";

export const PERSONA_REPETITIONS = 3 as const;
/**
 * /5: the summary also covers the KPI, report and field populations (`measures`,
 * `reports`, `fields`; identity coverage for `measures` and `reports`), the report records the
 * interview focus the invitations set (`--focus`), and `d4` carried the proposed gates
 * (`interview-d4/7`; binding gates since `interview-d4/8`, which names its own version).
 * /4: each department's `findingsParity` also counts the `leftOutKpiFindings` per
 * repetition.
 * /3: each run keeps its `modelCalls` (tool names and refusal codes per model call),
 * its scorer report keeps the unmatched claims, and each department's `findingsParity` also counts
 * the `remappedStepParams` per repetition. /2: the top-level `d4` is the versioned interview-d4
 * evaluation (/1 reports carry `d4: "pending"`).
 */
export const PERSONA_REPORT_VERSION = "interview-personas/5" as const;
/**
 * Baseline reports whose `summary` metrics this reader compares (unchanged from /1 to /4; /5 adds
 * the KPI, report and field populations, which an older baseline reads as unavailable).
 */
export const PERSONA_BASELINE_VERSIONS: readonly string[] = [
  "interview-personas/1",
  "interview-personas/2",
  "interview-personas/3",
  "interview-personas/4",
  PERSONA_REPORT_VERSION,
];
export const PersonaOptions = z
  .strictObject({
    model: z.string().regex(/^[a-zA-Z][a-zA-Z0-9._:-]{0,127}$/),
    effort: AiEffort,
    interviewTokens: z.int().min(1).max(1_000_000_000),
    totalTokens: z.int().min(1).max(1_000_000_000),
    maxOutputTokens: z.int().min(1).max(128_000),
    maxTurns: z.int().min(1).max(80),
    maxMinutes: z.int().min(1).max(120),
  })
  .refine((o) => o.maxOutputTokens <= o.interviewTokens && o.maxOutputTokens <= o.totalTokens, {
    message: "Output allowance must fit both token caps",
  });
export type PersonaOptions = z.infer<typeof PersonaOptions>;
export interface PersonaCliOptions {
  readonly settings: PersonaOptions;
  readonly keyVariable: string;
  readonly departments: readonly string[];
  /**
   * The focus areas every invitation of the batch sets (`--focus`, ADR-0017 update 2026-11-17),
   * in `INTERVIEW_FOCUS_AREAS` order; empty: the general interview.
   */
  readonly focus: readonly InterviewFocusArea[];
  readonly output?: string;
  readonly baseline?: string;
  /** The report.json of an earlier state of this batch to continue (`--resume`). */
  readonly resume?: string;
}
export const PERSONA_COST_NOTICE =
  "This opt-in evaluation sends fictional fixture answers, the controlled department excerpt and catalog names to Anthropic. Each selected persona runs THREE times. Count requests can transmit data too. Token caps bound application admission, not a provider invoice; overshoot/unknown usage remain explicit. No paid run is enabled in CI. Quality gates in force; this run measures its own live quality.";
const ARGUMENTS = new Set([
  "model",
  "effort",
  "interview-tokens",
  "total-tokens",
  "max-output-tokens",
  "max-turns",
  "max-minutes",
  "key-env",
  "department",
  "focus",
  "out",
  "baseline",
  "resume",
]);
/** Validate acknowledgement/CI/bounds BEFORE the caller can read the named credential. */
export function parsePersonaArguments(args: readonly string[], ci: boolean): PersonaCliOptions {
  if (ci) throw new Error("Live interview evaluation is disabled in CI");
  const values = new Map<string, string>(),
    departments: string[] = [],
    focus: InterviewFocusArea[] = [];
  let acknowledged = false;
  for (let i = 0; i < args.length; i++) {
    const raw = args[i];
    if (raw === "--ack-api-cost") {
      if (acknowledged) throw new Error("Duplicate cost acknowledgement");
      acknowledged = true;
      continue;
    }
    const name = raw?.startsWith("--") ? raw.slice(2) : "";
    if (!ARGUMENTS.has(name) || !args[i + 1] || args[i + 1]?.startsWith("--"))
      throw new Error("Unknown or missing evaluation argument");
    const value = args[++i];
    if (value === undefined) throw new Error("Missing argument");
    if (name === "department") {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value) || departments.includes(value))
        throw new Error("Invalid or duplicate department");
      departments.push(value);
    } else if (name === "focus") {
      const area = InterviewFocusArea.safeParse(value);
      if (!area.success || focus.includes(area.data))
        throw new Error("Invalid or duplicate focus area");
      focus.push(area.data);
    } else {
      if (values.has(name)) throw new Error("Duplicate evaluation argument");
      values.set(name, value);
    }
  }
  if (!acknowledged) throw new Error("Explicit --ack-api-cost is required");
  const required = (name: string): string => {
    const value = values.get(name);
    if (!value) throw new Error(`Missing --${name}`);
    return value;
  };
  const integer = (name: string) => {
    const raw = required(name);
    if (!/^[1-9][0-9]*$/.test(raw)) throw new Error(`Invalid --${name}`);
    return Number(raw);
  };
  const settings = PersonaOptions.parse({
    model: required("model"),
    effort: required("effort"),
    interviewTokens: integer("interview-tokens"),
    totalTokens: integer("total-tokens"),
    maxOutputTokens: integer("max-output-tokens"),
    maxTurns: integer("max-turns"),
    maxMinutes: integer("max-minutes"),
  });
  const keyVariable = required("key-env");
  if (!/^[A-Z][A-Z0-9_]{0,127}$/.test(keyVariable))
    throw new Error("Invalid explicit key variable name");
  return {
    settings,
    keyVariable,
    departments,
    focus: INTERVIEW_FOCUS_AREAS.filter((area) => focus.includes(area)),
    ...(values.has("out") ? { output: values.get("out") } : {}),
    ...(values.has("baseline") ? { baseline: values.get("baseline") } : {}),
    ...(values.has("resume") ? { resume: values.get("resume") } : {}),
  };
}
