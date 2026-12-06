import { createHash } from "node:crypto";
import type { InterviewFocusArea } from "@c4visual/api-contract";
import {
  PERSONA_REPETITIONS,
  PERSONA_REPORT_VERSION,
  type PersonaOptions,
} from "./persona-options.ts";
import type { PersonaRun } from "./persona-report.ts";

/** The hash of the evaluation's reports (settings, focus, personas): JSON as written, SHA-256. */
export const evaluationHash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

/**
 * What a batch continued with `--resume` keeps of the report of the batch it continues (#262: a
 * native crash of Node ended two live batches after 15 and 20 of 21 interviews; the report is
 * rewritten after every run, so the finished runs were on disk).
 */
export interface PersonaResume {
  /** The runs that ended (`measured` or `stopped`); every `not_run` slot runs again. */
  readonly runs: readonly PersonaRun[];
  /** The control records of the departments whose runs all ended: they are not prepared again. */
  readonly controls: readonly unknown[];
  /**
   * The tokens the kept runs charged or still held reserved, plus the cumulative allowance
   * for every interrupted run whose usage never reached a report.
   */
  readonly priorTokens: bigint;
  /** Cumulative allowance for interrupted runs whose usage never reached a report. */
  readonly interruptedTokens: bigint;
  /** Whether the earlier batch ended without its final report (a crash, a kill). */
  readonly interrupted: boolean;
}

/** The batch a resume continues must be this one: same source, settings, focus, fixture, personas. */
export interface PersonaResumeContext {
  readonly providerMode: string;
  readonly settings: PersonaOptions;
  readonly focus: readonly InterviewFocusArea[];
  readonly versions: Readonly<Record<string, string>>;
  readonly goldenHash: string;
  readonly personaHashes: Readonly<Record<string, string>>;
}

/** A report that is no earlier state of this batch; the message names the first difference. */
export class PersonaResumeMismatch extends Error {}

/** JSON with sorted object keys: the comparison does not depend on the order a report wrote. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(Reflect.get(value, key))}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;

/** The earlier report's runs and spend, after checking that it is an earlier state of this batch. */
export function personaResume(previous: unknown, current: PersonaResumeContext): PersonaResume {
  const expect = (what: string, before: unknown, now: unknown) => {
    if (canonical(before) !== canonical(now))
      throw new PersonaResumeMismatch(`The report to resume has another ${what}`);
  };
  expect("report version", field(previous, "version"), PERSONA_REPORT_VERSION);
  expect("provider mode", field(previous, "providerMode"), current.providerMode);
  expect("settings", field(previous, "settings"), current.settings);
  expect("focus", field(previous, "focus"), current.focus);
  expect("source or tool versions", field(previous, "versions"), current.versions);
  expect("fixture", field(previous, "goldenHash"), current.goldenHash);
  expect("personas", field(previous, "personaHashes"), current.personaHashes);
  const departments = field(field(previous, "summary"), "departments");
  if (!Array.isArray(departments))
    throw new PersonaResumeMismatch("The report to resume has no runs");
  const all = departments.flatMap((d) => {
    const runs = field(d, "runs");
    return Array.isArray(runs) ? (runs as PersonaRun[]) : [];
  });
  const selected = Object.keys(current.personaHashes);
  expect(
    "set of runs",
    all.map((r) => `${r.department}#${r.repetition}`).sort(),
    selected
      .flatMap((d) => Array.from({ length: PERSONA_REPETITIONS }, (_, i) => `${d}#${i + 1}`))
      .sort(),
  );
  const runs = all.filter((r) => r.state === "measured" || r.state === "stopped");
  const done = new Set(
    selected.filter((d) => runs.filter((r) => r.department === d).length === PERSONA_REPETITIONS),
  );
  const controls = field(previous, "controls");
  const interrupted = all.some((r) => r.state === "not_run" && r.reason === "pending");
  const resumed = field(previous, "resumed");
  const carried = resumed === undefined ? "0" : field(resumed, "interruptedTokens");
  if (typeof carried !== "string" || !/^\d+$/.test(carried))
    throw new PersonaResumeMismatch(
      "The report to resume lacks cumulative interruption accounting",
    );
  const interruptedTokens =
    BigInt(carried) + (interrupted ? BigInt(current.settings.interviewTokens) : 0n);
  const spent = runs.reduce(
    (n, r) => n + BigInt(r.usage?.chargedTokens ?? "0") + BigInt(r.usage?.reservedTokens ?? "0"),
    0n,
  );
  return {
    runs,
    controls: Array.isArray(controls)
      ? controls.filter((c) => done.has(String(field(c, "department"))))
      : [],
    priorTokens: spent + interruptedTokens,
    interruptedTokens,
    interrupted,
  };
}
