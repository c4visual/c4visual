/** Private opt-in developer command. No production route, secret discovery or default paid run. */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { INTERVIEW_FOCUS_AREAS } from "@c4visual/api-contract";
import type { FileSet } from "@c4visual/model";
import { DEPARTMENT_PERSONAS, PERSONA_SET_VERSION } from "./department-personas.ts";
import { INTERVIEW_D4_VERSION } from "./interview-d4.ts";
import { INTERVIEW_SCORE_VERSION } from "./interview-score.ts";
import {
  controlledPersonaBase,
  type DepartmentPersona,
  fixtureHash,
  readPersonaFixture,
} from "./persona-fixture.ts";
import {
  PERSONA_COST_NOTICE,
  PERSONA_REPORT_VERSION,
  type PersonaOptions,
  parsePersonaArguments,
} from "./persona-options.ts";
import { evaluationHash, PersonaResumeMismatch, personaResume } from "./persona-resume.ts";
import type { PersonaRuntime } from "./persona-runtime.ts";
import { INTERVIEW_WORKFLOW_VERSION } from "./workflow-version.ts";

const REPOSITORY_ROOT = fileURLToPath(new URL("../../../../../", import.meta.url));
export const PERSONA_HELP = `pnpm eval-interview --ack-api-cost --key-env EXPLICIT_ENV_NAME --model MODEL --effort medium --interview-tokens N --total-tokens N --max-output-tokens N --max-turns N --max-minutes N [--department ID] [--focus AREA] [--out NEW_DIRECTORY] [--baseline REPORT_JSON] [--resume REPORT_JSON]

${PERSONA_COST_NOTICE}

Default fixture/personas: examples/muster-fertigung (fictional, seven departments). Each selected persona runs exactly three times. --focus (repeatable: ${INTERVIEW_FOCUS_AREAS.join(", ")}) sets that focus on every invitation; without it the general interview runs. No endpoint override or automatic key search. Reports retain scores and ledger evidence, never credentials, cookies, transcripts, native thinking or signatures. --resume continues a batch that ended early (a crash of Node, a kill, the time limit) from the report.json it left, with the same source, arguments and fixture: its measured and stopped runs are kept, every other run runs again, into a new --out directory; their tokens count against --total-tokens, and when the batch ended without its final report one more --interview-tokens for the run that was going. Exit codes: 0 = every requested measurement finished and every automated ${INTERVIEW_D4_VERSION} gate passed (the Freitext padding review stays manual; this is no acceptance of the interview); 1 = measurements finished but a quality gate failed or is not_run; a --department subset is always blocked and exits 1 (all seven personas are required); 2 = preflight error or incomplete execution.`;
/** A `--max-turns` below a selected persona's answer count: the batch needs `required` turns. */
export class PersonaTurnCapError extends Error {
  readonly required: number;
  constructor(cap: number, required: number, persona: string) {
    super(
      `--max-turns ${cap} is below the ${required} answers of persona ${persona}: the selected personas need --max-turns ${required} or more`,
    );
    this.required = required;
  }
}
/**
 * The CLI's line for a failed evaluation: a too low turn cap names the required count, anything
 * else only the generic hint (no secret or upstream error).
 */
export function personaFailureMessage(error: unknown): string {
  return error instanceof PersonaTurnCapError || error instanceof PersonaResumeMismatch
    ? `Interview evaluation did not start. ${error.message}.`
    : "Interview evaluation did not complete. Use --help; check explicit acknowledgement/bounds, fixture/output access and the named key variable. No secret or upstream error is printed.";
}
export interface PersonaCliDependencies {
  /** In-process test seam still constructs the real runtime with concrete SDK/local HTTP. */
  readonly runtime?: (settings: PersonaOptions, key: string) => Promise<PersonaRuntime>;
  readonly fixture?: FileSet;
  readonly personas?: readonly DepartmentPersona[];
  readonly versions?: Readonly<Record<string, string>>;
  readonly print?: (text: string) => void;
}
const FIXTURE = "examples/muster-fertigung";
/**
 * Whether the checkout at `root` is no clean versioned source for an evaluation of `fixture`: a
 * tracked file differs from HEAD, or the fixture folder holds an untracked or ignored file (the
 * fixture reader reads the working tree, tracked or not).
 */
export async function sourceDirty(root: string, fixture: string): Promise<boolean> {
  const run = promisify(execFile);
  const status = async (...args: string[]) =>
    (await run("git", ["status", "--porcelain", ...args], { cwd: root })).stdout.trim();
  return (
    (await status("--untracked-files=no")) !== "" ||
    (await status("--untracked-files=all", "--ignored", "--", fixture)) !== ""
  );
}
async function sourceVersions(): Promise<Readonly<Record<string, string>>> {
  const { engineVersion } = await import("../../model/engine-version.ts");
  const serverPackage = JSON.parse(
    await readFile(new URL("../../../package.json", import.meta.url), "utf8"),
  ) as { dependencies: Record<string, string> };
  const installedSdk = JSON.parse(
    await readFile(
      new URL("../../../node_modules/@anthropic-ai/sdk/package.json", import.meta.url),
      "utf8",
    ),
  ) as { version: string };
  if (installedSdk.version !== serverPackage.dependencies["@anthropic-ai/sdk"])
    throw new Error("Install the locked SDK before evaluation");
  let source = "unavailable",
    dirty = "unavailable";
  try {
    const run = promisify(execFile);
    source = (await run("git", ["rev-parse", "HEAD"], { cwd: REPOSITORY_ROOT })).stdout.trim();
    dirty = (await sourceDirty(REPOSITORY_ROOT, FIXTURE)) ? "true" : "false";
  } catch {}
  return {
    sourceCommit: source,
    sourceDirty: dirty,
    compiler: await engineVersion(),
    sdk: installedSdk.version,
    scorer: INTERVIEW_SCORE_VERSION,
    workflow: INTERVIEW_WORKFLOW_VERSION,
    personas: PERSONA_SET_VERSION,
    report: PERSONA_REPORT_VERSION,
    d4: INTERVIEW_D4_VERSION,
  };
}
/** Credential lookup happens only after explicit acknowledgement, bounds, CI refusal and fixture validation. */
export async function executePersonaCli(
  args: readonly string[],
  environment: Readonly<Record<string, string | undefined>>,
  deps: PersonaCliDependencies = {},
) {
  const print = deps.print ?? ((text: string) => console.log(text));
  if (args.length === 1 && args[0] === "--help") {
    print(PERSONA_HELP);
    return { exitCode: 0 as const, report: null };
  }
  const options = parsePersonaArguments(
    args,
    Boolean(
      environment.CI ||
        environment.GITHUB_ACTIONS ||
        environment.GITLAB_CI ||
        environment.BUILD_BUILDID,
    ),
  );
  print(PERSONA_COST_NOTICE);
  const all = deps.personas ?? DEPARTMENT_PERSONAS;
  if (options.departments.some((id) => !all.some((p) => p.department === `org:${id}`)))
    throw new Error("Unknown requested fixture persona");
  const personas = options.departments.length
    ? all.filter((p) => options.departments.includes(p.department.slice(4)))
    : all;
  const fixture = deps.fixture ?? (await readPersonaFixture(join(REPOSITORY_ROOT, FIXTURE)));
  for (const persona of personas) controlledPersonaBase(fixture, persona);
  // Each persona gives its fixed answers, one participant turn each: a lower turn cap stops every
  // run of that persona before submission, after its turns were paid, so it is refused here.
  const longest = personas.reduce<DepartmentPersona | undefined>(
    (most, persona) =>
      most === undefined || persona.answers.length > most.answers.length ? persona : most,
    undefined,
  );
  if (longest !== undefined && longest.answers.length > options.settings.maxTurns)
    throw new PersonaTurnCapError(
      options.settings.maxTurns,
      longest.answers.length,
      longest.department.slice(4),
    );
  const readReport = async (path: string) => {
    const bytes = await readFile(resolve(path));
    if (bytes.length > 20_000_000) throw new Error("Report capacity exceeded");
    return JSON.parse(bytes.toString("utf8")) as unknown;
  };
  const baseline = options.baseline ? await readReport(options.baseline) : undefined;
  const earlier = options.resume ? await readReport(options.resume) : undefined;
  const output = resolve(
    options.output ??
      join(
        ".data",
        "eval-interview",
        `${new Date().toISOString().replaceAll(":", "-")}-${randomUUID()}`,
      ),
  );
  const versions = deps.versions ?? (await sourceVersions());
  if (
    !deps.runtime &&
    (versions.sourceDirty !== "false" || !/^[0-9a-f]{40}$/.test(versions.sourceCommit ?? ""))
  )
    throw new Error("Live evaluation requires clean versioned source");
  const providerMode = deps.runtime ? "scripted_owned_http" : "live_anthropic";
  // Checked before the key is read: a report of another batch starts nothing.
  const resume =
    earlier === undefined
      ? undefined
      : personaResume(earlier, {
          providerMode,
          settings: options.settings,
          focus: options.focus,
          versions,
          goldenHash: fixtureHash(new Map(fixture)),
          personaHashes: Object.fromEntries(personas.map((p) => [p.department, evaluationHash(p)])),
        });
  // No key is read from the server/demo configuration or from any other environment name.
  const key = environment[options.keyVariable];
  if (typeof key !== "string" || !key.trim())
    throw new Error("Explicit evaluation key variable is missing");
  await mkdir(dirname(output), { recursive: true, mode: 0o700 });
  await mkdir(output, { recursive: false, mode: 0o700 });
  const { createPersonaRuntime } = await import("./persona-runtime.ts");
  const { runPersonaBatch } = await import("./persona-runner.ts");
  const runtime = await (deps.runtime
    ? deps.runtime(options.settings, key)
    : createPersonaRuntime({ apiKey: key, settings: options.settings }));
  const controller = new AbortController(),
    timer = setTimeout(() => controller.abort(), options.settings.maxMinutes * 60_000);
  const abort = () => controller.abort();
  process.once("SIGINT", abort);
  process.once("SIGTERM", abort);
  const reportPath = join(output, "report.json"),
    partial = join(output, "report.partial.json");
  let finalReport: Awaited<ReturnType<typeof runPersonaBatch>> | null = null;
  try {
    finalReport = await runPersonaBatch({
      runtime,
      golden: fixture,
      personas,
      // A --department subset runs, but the quality gates still need every fixture persona: it stays blocked.
      requiredDepartments: all.map((p) => p.department),
      settings: options.settings,
      focus: options.focus,
      signal: controller.signal,
      versions,
      providerMode,
      ...(baseline === undefined ? {} : { baseline }),
      ...(resume === undefined ? {} : { resume }),
      progress: async (report) => {
        await writeFile(partial, `${JSON.stringify(report, null, 2)}\n`, {
          encoding: "utf8",
          mode: 0o600,
        });
        await rename(partial, reportPath);
      },
    });
    print(`Evaluation report: ${reportPath}`);
    print(`Quality gates (${finalReport.d4.version}): ${finalReport.d4.automatedOutcome}`);
    return {
      exitCode: !finalReport.summary.departments.every((p) => p.allRunsMeasured)
        ? (2 as const)
        : finalReport.d4.automatedOutcome === "awaiting_manual_review"
          ? (0 as const)
          : (1 as const),
      report: finalReport,
    };
  } finally {
    clearTimeout(timer);
    process.off("SIGINT", abort);
    process.off("SIGTERM", abort);
    await runtime.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  executePersonaCli(process.argv.slice(2), process.env)
    .then((result) => {
      process.exitCode = result.exitCode;
    })
    .catch((error: unknown) => {
      console.error(personaFailureMessage(error));
      process.exitCode = 2;
    });
}
