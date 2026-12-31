// The CI workflow (.github/workflows/ci.yml), run on the self-hosted runners of .github/runner
// in the private repository and on GitHub-hosted runners in the public one (ADR-0020):
// - one run per commit: pushes to `main`, pull requests and manual runs, not every branch push;
// - every Linux job takes its runner from the repository variable CI_RUNNER: the runners' labels
//   (compose.yaml registers them) with `self-hosted`, `ubuntu-latest` otherwise;
// - on hosted runners only, the job `windows` checks the generated code and the script tests on
//   `windows-latest` and runs the command line's tests there, and `e2e` installs the browsers'
//   system packages;
// - on pull requests to the public repository only, the job `dco` checks that every commit is
//   signed off by its author (scripts/dco.mjs, CONTRIBUTING.md);
// - on `main`, the jobs `verify`, `web` and `server` together run what `pnpm typecheck` and `pnpm test`
//   run: the web app's and the server's tests in jobs of their own, everything else in `verify`;
// - `verified`, the required check "Lint, typecheck, test, licenses", is green only when `verify` and
//   `web` are;
// - `server` runs its test files in two halves, each file in exactly one, and `server-tests`, the
//   required check "Server tests", is green only when both halves are;
// - every test step is capped at one runner's share of the machine: turbo's `--concurrency`
//   times Vitest's `--maxWorkers` stays within its 32 threads divided by the runners;
// - a pull request runs what scripts/ci-scope.mjs decides: the affected packages through
//   `turbo --affected` against its base, the packages whose turbo.json names a changed file outside
//   them through the scope's `filter`, and no web, server, docker and e2e when it changes only
//   docs;
// - the jobs `docker` and `e2e` build the image themselves through the root scripts `docker-smoke`
//   and `e2e`, with each runner's Docker daemon keeping the layer cache, which their last step
//   trims to the size of the daemon's own garbage collection;
// - `docker` also upgrades an install of each tested release to the image it built
//   (scripts/docker-smoke.mjs --upgrade-from tested) on `main` and on the pull requests
//   scripts/ci-scope.mjs names (`upgrade`);
// - `docker` also runs `dbt parse` on the dbt export's fixture project in the CI-only image of
//   ci-images/dbt (scripts/dbt-parse.mjs, ADR-0016);
// - `kubernetes` renders, validates and smoke-tests the Kubernetes base in a kind cluster
//   (scripts/k8s-smoke.mjs) on `main` and on the pull requests scripts/ci-scope.mjs names
//   (`kubernetes`), and ends by deleting the cluster and trimming the build cache;
// - `extension` installs the built .vsix in a real VS Code (apps/vscode/smoke/extension-host.mjs) on
//   `main` and on the pull requests scripts/ci-scope.mjs names (`extension`);
// - on `main`, `verify` builds the VS Code extension and uploads its `.vsix` as the artifact
//   `c4visual-vscode`, then the command line with its notices and npm
//   inventory as the artifact `c4visual-cli`;
// - every artifact of ci.yml and images.yml counts against the account's Actions storage also on
//   self-hosted runners: builds are kept 7 days, a failure's files 5 days and only on failure, the
//   weekly scan's reports 30 days (docs/process/ci-runner.md, "Artifacts");
// - `server` runs the real-PostgreSQL server tests against a disposable postgres:17 service that
//   `C4V_TEST_DATABASE_URL` points them at, instead of skipping them.

import { execFile, execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, matchesGlob } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test } from "vitest";
import { DEFAULTS as SMOKE } from "./docker-smoke.mjs";
import { DEFAULTS as K8S } from "./k8s-smoke.mjs";
import { knowledgeImageOf } from "./knowledge-smoke.mjs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

const ci = read(".github/workflows/ci.yml");
const root = JSON.parse(read("package.json"));
const lines = ci.split("\n");

/** The keys of a top-level block (`on:`, `jobs:`): its lines without comments and blank lines. */
function block(key) {
  const start = lines.indexOf(`${key}:`);
  expect(start, key).toBeGreaterThan(-1);
  const end = lines.findIndex((line, i) => i > start && /^[^\s#]/.test(line));
  return lines
    .slice(start + 1, end === -1 ? undefined : end)
    .filter((line) => /^ +[^ #]/.test(line));
}

/** The job ids: the keys of `jobs:` indented by two spaces. */
const jobIds = block("jobs")
  .map((line) => /^ {2}([a-z0-9-]+):$/.exec(line)?.[1])
  .filter(Boolean);

/** The jobs that test the scope of a run on Linux; `windows` and `dco` are extra checks. */
const LINUX_JOBS = ["verify", "web", "server", "docker", "e2e", "kubernetes", "extension"];

/** The required check "Server tests": it judges the two halves of `server` and tests nothing itself. */
const SERVER_CHECK = "server-tests";

/** The required check "Lint, typecheck, test, licenses": it judges `verify` and `web` and tests nothing itself. */
const VERIFY_CHECK = "verified";

/** The lines of one job: from its key up to the next job or comment. */
function job(id) {
  const start = lines.indexOf(`  ${id}:`);
  expect(start, `job ${id}`).toBeGreaterThan(-1);
  const end = lines.findIndex((line, i) => i > start && /^ {0,2}\S/.test(line));
  return lines.slice(start, end === -1 ? undefined : end).join("\n");
}

/** The step with this name: its lines up to the next step. */
function step(text, name) {
  const found = text
    .split(/\n(?= {6}- )/)
    .find((chunk) => chunk.startsWith(`      - name: ${name}\n`));
  expect(found, `step ${name}`).toBeDefined();
  return found;
}

/** The `run:` command of the step with this name. */
const run = (text, name) => /^ {8}run: (.+)$/m.exec(step(text, name))?.[1];

/** The `if:` condition of the step with this name. */
const condition = (text, name) => /^ {8}if: (.+)$/m.exec(step(text, name))?.[1];

/** A GitHub expression: `text` in dollar sign and double braces. */
const expression = (text) => `$${"{{"} ${text} }}`;

/** A job's runner: the self-hosted runners' labels while CI_RUNNER says so. */
const RUNNER = expression(
  "vars.CI_RUNNER == 'self-hosted' && fromJSON('[\"self-hosted\", \"c4visual\"]') || 'ubuntu-latest'",
);

test("CI runs once per commit: main, pull requests and manual runs, never for a tag", () => {
  // The release waits for the run on `main` of the tagged commit (REQUIRED_CI); a run of the tag gated nothing.
  expect(block("on")).toEqual([
    "  push:",
    "    branches: [main]",
    "  pull_request:",
    "    types: [opened, synchronize, reopened, ready_for_review]",
    "  workflow_dispatch:",
  ]);
});

test("a newer push cancels a pull request's run, and every commit on main keeps its own", () => {
  // One group per ref; on main per commit, since a shared group keeps only the newest run of a
  // batch of merges (also with cancel-in-progress off, which still drops all but one waiting run).
  expect(block("concurrency")).toEqual([
    `  group: ci-${expression("github.ref")}${expression("github.ref == 'refs/heads/main' && format('-{0}', github.sha) || ''")}`,
    "  cancel-in-progress: true",
  ]);
});

const DRAFT_SKIP = "github.event_name != 'pull_request' || !github.event.pull_request.draft";

test("a draft pull request runs no job until it is marked ready for review", () => {
  const conditions = Object.fromEntries(
    jobIds.map((id) => [id, /^ {4}if: (.+)$/m.exec(job(id))?.[1]]),
  );
  expect(conditions).toEqual({
    ...Object.fromEntries(LINUX_JOBS.map((id) => [id, DRAFT_SKIP])),
    // Also after a failed or cancelled half, but not on a draft.
    [SERVER_CHECK]: `always() && (${DRAFT_SKIP})`,
    [VERIFY_CHECK]: `always() && (${DRAFT_SKIP})`,
    // Only on GitHub-hosted runners.
    windows: `vars.CI_RUNNER != 'self-hosted' && (${DRAFT_SKIP})`,
    // Only on a ready pull request to the public repository.
    dco: "github.event_name == 'pull_request' && !github.event.pull_request.draft && github.repository == 'c4visual/c4visual'",
  });
});

test("every Linux job runs where CI_RUNNER says: the self-hosted runners or ubuntu-latest", () => {
  expect(jobIds.toSorted()).toEqual(
    [...LINUX_JOBS, SERVER_CHECK, VERIFY_CHECK, "windows", "dco"].sort(),
  );
  for (const id of [...LINUX_JOBS, SERVER_CHECK, VERIFY_CHECK, "dco"]) {
    expect(/^ {4}runs-on: (.+)$/m.exec(job(id))?.[1], id).toBe(RUNNER);
  }
  // The Windows check needs a Windows machine, which only GitHub hosts.
  expect(/^ {4}runs-on: (.+)$/m.exec(job("windows"))?.[1]).toBe("windows-latest");
  // The labels the self-hosted runners register with (.github/runner/compose.yaml).
  expect(read(".github/runner/compose.yaml")).toMatch(/^ {2}RUNNER_LABELS: c4visual$/m);
  // The other workflows choose the same way (scripts/ci-runner.test.mjs checks every job).
});

test("windows installs, generates and checks the generated code, then runs the script and the CLI tests", () => {
  const windows = job("windows");
  // bash, so every command's exit status counts (PowerShell would check only the last one).
  expect(windows).toMatch(/^ {4}defaults:\n {6}run:\n {8}shell: bash$/m);
  expect(run(windows, "Install")).toBe("pnpm install --frozen-lockfile");
  const check = step(windows, "Generated code is up to date")
    .split("\n")
    .filter((line) => line.startsWith("          "))
    .map((line) => line.trim());
  expect(check).toEqual([
    "pnpm generate",
    "git add --intent-to-add .",
    "git diff --exit-code",
    "status=$(git status --porcelain)",
    'echo "$status"',
    'test -z "$status"',
  ]);
  expect(run(windows, "Test scripts")).toBe(TEST_SCRIPTS);
  // The command line is a release asset people run on Windows, and the one package with tests that
  // run only there: on Linux they are skipped.
  expect(run(windows, "Test the command line")).toBe(TEST_CLI_WINDOWS);
  const windowsOnly = ["packages", "apps"].flatMap((area) =>
    readdirSync(new URL(`../${area}/`, import.meta.url)).filter((name) => {
      const tests = new URL(`../${area}/${name}/test/`, import.meta.url);
      return (
        existsSync(tests) &&
        readdirSync(tests).some(
          (file) =>
            file.endsWith(".test.ts") &&
            readFileSync(new URL(file, tests), "utf8").includes(
              'runIf(process.platform === "win32")',
            ),
        )
      );
    }),
  );
  expect(windowsOnly).toEqual(["cli"]);
  // Lean: no other package's tests, no lint, no images.
  expect(windows).not.toMatch(/turbo run|pnpm lint|docker/);
});

test("dco checks the sign-off of every commit between the pull request's base and head", () => {
  const dco = job("dco");
  expect(dco).toMatch(
    /- uses: actions\/checkout@[0-9a-f]{40} # v[\d.]+\n {8}with:\n {10}fetch-depth: 0\n/,
  );
  const name = "Every commit is signed off by its author";
  // The range comes from the checked-out merge commit (base tip and pull request head), not from
  // the event payload's base SHA, which can be older than the base the merge was made on.
  expect(run(dco, name)).toBe("node scripts/dco.mjs HEAD^1 HEAD^2");
  expect(step(dco, name)).not.toContain("github.event.pull_request.base.sha");
  expect(dco).not.toContain("pnpm");
});

const SCOPE = 'node scripts/ci-scope.mjs "$GITHUB_EVENT_NAME" | tee -a "$GITHUB_OUTPUT"';
const FULL = "steps.scope.outputs.scope != 'affected' && steps.scope.outputs.scope != 'docs'";
const AFFECTED = "steps.scope.outputs.scope == 'affected'";
const NOT_DOCS = "steps.scope.outputs.scope != 'docs'";
/** The scope's filter selects the packages that read a changed file outside them. */
const FILTERED = `${AFFECTED} && steps.scope.outputs.filter != ''`;
const SERVER_READS = "contains(steps.scope.outputs.filter, '--filter=@c4visual/server')";
const WEB_READS = "contains(steps.scope.outputs.filter, '--filter=@c4visual/web')";

/** The CI test commands: the web app in `web`, the server in `server`, everything else in `verify`. */
const TEST =
  "pnpm turbo run test --concurrency=2 --filter=!@c4visual/server --filter=!@c4visual/web -- --maxWorkers=2";
const TEST_AFFECTED =
  "pnpm turbo run test --affected --concurrency=2 --filter=!@c4visual/server --filter=!@c4visual/web -- --maxWorkers=2";
const TEST_READS =
  "pnpm turbo run test $FILTER --concurrency=2 --filter=!@c4visual/server --filter=!@c4visual/web -- --maxWorkers=2";
const TEST_SCRIPTS = "pnpm exec vitest run --dir scripts --maxWorkers=4";
const TEST_CLI_WINDOWS = "pnpm --filter @c4visual/cli exec vitest run --maxWorkers=4";
const TEST_SERVER =
  "pnpm turbo run test --filter=@c4visual/server -- --maxWorkers=4 --shard=$SHARD";
const TEST_SERVER_AFFECTED =
  "pnpm turbo run test --affected --filter=@c4visual/server -- --maxWorkers=4 --shard=$SHARD";
const TEST_WEB = "pnpm turbo run test --filter=@c4visual/web -- --maxWorkers=4";
const TEST_WEB_AFFECTED = "pnpm turbo run test --affected --filter=@c4visual/web -- --maxWorkers=4";

test("main runs what `pnpm typecheck` and `pnpm test` run, also when the scope is missing", () => {
  const verify = job("verify");
  expect(run(verify, "Scope")).toBe(SCOPE);
  expect(run(verify, "Typecheck")).toBe("pnpm typecheck");
  expect(condition(verify, "Typecheck")).toBe(FULL);
  expect(run(verify, "Test")).toBe(TEST);
  expect(condition(verify, "Test")).toBe(FULL);
  // The second half of `pnpm test` runs in every scope.
  expect(run(verify, "Test scripts")).toBe(TEST_SCRIPTS);
  expect(condition(verify, "Test scripts")).toBeUndefined();
  // Its checkout has the release tags, so release.test.mjs must compare with the last release.
  expect(step(verify, "Test scripts")).toContain(
    `C4V_RELEASE_HISTORY: ${expression("github.repository == 'c4visual/c4visual' && 'required' || ''")}`,
  );
  // The server's and the web app's tests, the two packages `verify` leaves out.
  const server = job("server");
  expect(run(server, "Test the server")).toBe(TEST_SERVER);
  expect(condition(server, "Test the server")).toBe(FULL);
  const web = job("web");
  expect(run(web, "Test the web app")).toBe(TEST_WEB);
  expect(condition(web, "Test the web app")).toBe(FULL);
  expect(root.scripts.typecheck).toBe("turbo run typecheck");
  expect(root.scripts.test).toBe("turbo run test && vitest run --dir scripts");
});

test("a pull request tests the affected packages against its base, and always the scripts", () => {
  const verify = job("verify");
  const server = job("server");
  const steps = [
    [verify, "Typecheck the affected packages", "pnpm turbo run typecheck --affected", AFFECTED],
    [verify, "Test the affected packages", TEST_AFFECTED, AFFECTED],
    [
      server,
      "Test the server if the pull request affects it",
      TEST_SERVER_AFFECTED,
      `${AFFECTED} && !${SERVER_READS}`,
    ],
    [
      job("web"),
      "Test the web app if the pull request affects it",
      TEST_WEB_AFFECTED,
      `${AFFECTED} && !${WEB_READS}`,
    ],
  ];
  for (const [text, name, command, when] of steps) {
    expect(run(text, name), name).toBe(command);
    expect(condition(text, name), name).toBe(when);
    expect(step(text, name), name).toContain(
      `TURBO_SCM_BASE: ${expression("steps.scope.outputs.base")}`,
    );
  }
  // Lint, the generated-code check and the licenses run in every scope.
  for (const name of ["Generated code is up to date", "Lint", "License check (ADR-0014)"]) {
    expect(condition(verify, name), name).toBeUndefined();
  }
});

test("a pull request also tests the packages that read a changed file outside them", () => {
  // ci-scope.mjs prints `filter=--filter=<package> ...`; turbo --affected misses those packages.
  const verify = job("verify");
  const name = "Test the packages that read a changed file outside them";
  expect(run(verify, name)).toBe(TEST_READS);
  expect(condition(verify, name)).toBe(FILTERED);
  // The filter reaches the shell as a variable, never spliced into the script.
  expect(step(verify, name)).toContain(`FILTER: ${expression("steps.scope.outputs.filter")}`);
  // The server: when the filter selects it, all its tests instead of the --affected step.
  const server = job("server");
  const serverName = "Test the server if the pull request changes a file its tests read";
  expect(run(server, serverName)).toBe(TEST_SERVER);
  expect(condition(server, serverName)).toBe(`${AFFECTED} && ${SERVER_READS}`);
  // The web app the same way.
  const web = job("web");
  const webName = "Test the web app if the pull request changes a file its tests read";
  expect(run(web, webName)).toBe(TEST_WEB);
  expect(condition(web, webName)).toBe(`${AFFECTED} && ${WEB_READS}`);
});

test("verify, web and server split the package tests: each package's run in exactly one of them", () => {
  // turbo's filters: `!` leaves a package out, `--affected` narrows both to what the PR changes.
  for (const command of [TEST, TEST_AFFECTED, TEST_READS]) {
    expect(command.match(/--filter=\S+/g), command).toEqual([
      "--filter=!@c4visual/server",
      "--filter=!@c4visual/web",
    ]);
  }
  for (const command of [TEST_WEB, TEST_WEB_AFFECTED]) {
    expect(command.match(/--filter=\S+/g), command).toEqual(["--filter=@c4visual/web"]);
  }
  for (const command of [TEST_SERVER, TEST_SERVER_AFFECTED]) {
    expect(command.match(/--filter=\S+/g), command).toEqual(["--filter=@c4visual/server"]);
  }
  // A name that no package has would leave nothing out, or test nothing.
  for (const app of ["server", "web"])
    expect(JSON.parse(read(`apps/${app}/package.json`)).name).toBe(`@c4visual/${app}`);
  // No other step runs a package's tests.
  const testSteps = [...ci.matchAll(/^ {8}run: (.*\b(?:turbo run [^-]*\btest\b|vitest run).*)$/gm)];
  expect(testSteps.map((match) => match[1]).sort()).toEqual(
    [
      TEST,
      TEST_AFFECTED,
      TEST_READS,
      TEST_SCRIPTS,
      // The job windows.
      TEST_SCRIPTS,
      TEST_CLI_WINDOWS,
      TEST_SERVER,
      TEST_SERVER,
      TEST_SERVER_AFFECTED,
      TEST_WEB,
      TEST_WEB,
      TEST_WEB_AFFECTED,
    ].sort(),
  );
});

/** The halves of the job `server`, as its matrix names them: `1/2`, `2/2`. */
const shards = () => {
  const halves = JSON.parse(/^ {8}half: (.+)$/m.exec(job("server"))?.[1] ?? "[]");
  return halves.map((half) => `${half}/${halves.length}`);
};

test("the halves of the server's tests run every test file exactly once", async () => {
  // Every number from 1 to the matrix's size, which the job itself puts behind the slash.
  expect(shards()).toEqual(["1/2", "2/2"]);
  const server = job("server");
  expect(server).toContain(
    `      SHARD: ${expression("matrix.half")}/${expression("strategy.job-total")}\n`,
  );
  // One half's failure does not cancel the other: a run shows every failed test.
  expect(server).toMatch(/^ {6}fail-fast: false$/m);
  // The files Vitest gives to each half, against the files on disk.
  const folder = fileURLToPath(new URL("../apps/server/", import.meta.url));
  const vitest = fileURLToPath(new URL("../node_modules/vitest/vitest.mjs", import.meta.url));
  const halves = await Promise.all(
    shards().map(async (shard) => {
      const args = [vitest, "list", "--filesOnly", `--shard=${shard}`];
      const { stdout } = await promisify(execFile)(process.execPath, args, { cwd: folder });
      return stdout.split(/\r?\n/).filter(Boolean);
    }),
  );
  const files = readdirSync(join(folder, "test"), { recursive: true })
    .filter((file) => file.endsWith(".test.ts"))
    .map((file) => `test/${file.replaceAll("\\", "/")}`);
  expect(files.length).toBeGreaterThan(300);
  expect(halves.flat().toSorted()).toEqual(files.toSorted());
  expect(Math.abs(halves[0].length - halves[1].length)).toBeLessThanOrEqual(1);
});

test("turbo's cache never answers one half of the server's tests with the other's result", () => {
  const turbo = fileURLToPath(new URL("../node_modules/turbo/bin/turbo", import.meta.url));
  const hash = (shard) => {
    // The command without `pnpm turbo`, as a dry run.
    const args = TEST_SERVER.replace("$SHARD", shard).split(" ").slice(2);
    args.splice(args.indexOf("--"), 0, "--dry=json");
    const { tasks } = JSON.parse(
      execFileSync(process.execPath, [turbo, ...args], {
        cwd: fileURLToPath(new URL("..", import.meta.url)),
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      }),
    );
    return tasks.find((task) => task.taskId === "@c4visual/server#test").hash;
  };
  const [first, second] = shards().map(hash);
  expect(first).toMatch(/^[0-9a-f]+$/);
  expect(second).not.toBe(first);
});

test("the required check Server tests is green only when both halves are", () => {
  const check = job(SERVER_CHECK);
  // Branch protection and the release's gate know the name "Server tests"; the halves have names of their
  // own. A draft's skipped check must not carry it: GitHub would count it as passed while the halves of
  // the run after "ready for review" still test the same commit.
  expect(/^ {4}name: (.+)$/m.exec(check)?.[1]).toBe(
    expression("github.event.pull_request.draft && 'Server tests (draft)' || 'Server tests'"),
  );
  expect(job("server")).toMatch(/^ {4}name: Server tests, half$/m);
  expect(check).toMatch(/^ {4}needs: server$/m);
  const judge = step(check, "Both halves passed");
  // GitHub's result of the matrix: `success` only when every half ended so.
  expect(judge).toContain(`          HALVES: ${expression("needs.server.result")}\n`);
  expect(judge).toMatch(/\n {10}test "\$HALVES" = success\n*$/);
  expect(check).not.toMatch(/continue-on-error|^ {8}if:/m);
  expect(job("server")).not.toContain("continue-on-error");
  // The limit is not raised, and nothing is tried again.
  expect(job("server")).toMatch(/^ {4}timeout-minutes: 15$/m);
});

test("the required check Lint, typecheck, test, licenses is green only when verify and web are", () => {
  const check = job(VERIFY_CHECK);
  // The name branch protection and the release's gate know, on a draft another one (see "Server tests").
  expect(/^ {4}name: (.+)$/m.exec(check)?.[1]).toBe(
    expression(
      "github.event.pull_request.draft && 'Lint, typecheck, test, licenses (draft)' || 'Lint, typecheck, test, licenses'",
    ),
  );
  expect(job("verify")).toMatch(/^ {4}name: Lint, typecheck, package tests, licenses$/m);
  expect(job("web")).toMatch(/^ {4}name: Web tests$/m);
  expect(check).toMatch(/^ {4}needs: \[verify, web\]$/m);
  const judge = step(check, "Both jobs passed");
  for (const [name, id] of [
    ["VERIFY", "verify"],
    ["WEB", "web"],
  ])
    expect(judge).toContain(`          ${name}: ${expression(`needs.${id}.result`)}\n`);
  expect(judge).toMatch(/\n {10}test "\$VERIFY" = success && test "\$WEB" = success\n*$/);
  expect(check).not.toMatch(/continue-on-error|^ {8}if:/m);
  for (const id of ["verify", "web"]) {
    expect(job(id), id).not.toContain("continue-on-error");
    // The limit is not raised, and nothing is tried again.
    expect(job(id), id).toMatch(/^ {4}timeout-minutes: 15$/m);
  }
});

/** What GitHub says of a finished job, and the empty text of a job that is not there. */
const OUTCOMES = ["success", "failure", "cancelled", "skipped", ""];

// The deciding steps themselves, run by the shell of the runners. A job that the scope leaves out is no case of its own:
// it runs, skips its steps and ends with success. `skipped` is a job that never ran, so it is red.
// Windows: only where `bash` is Git's (a Git Bash, and the job `windows`), not that of WSL.
test.skipIf(process.platform === "win32" && !("MSYSTEM" in process.env)).each([
  [SERVER_CHECK, "Both halves passed", OUTCOMES.map((outcome) => ({ HALVES: outcome }))],
  [
    VERIFY_CHECK,
    "Both jobs passed",
    OUTCOMES.flatMap((VERIFY) => OUTCOMES.map((WEB) => ({ VERIFY, WEB }))),
  ],
])("the required check of %s is red for every outcome but success", async (id, name, cases) => {
  const script = step(job(id), name)
    .split("        run: |\n")[1]
    .split("\n")
    .map((line) => line.slice(10))
    .join("\n");
  const green = await Promise.all(
    cases.map((results) =>
      promisify(execFile)("bash", ["-e", "-c", script], {
        env: { ...process.env, ...results },
      }).then(
        () => true,
        (error) => {
          // Red because the step says so, not because it could not run.
          expect(error.code, JSON.stringify(results)).toBe(1);
          return false;
        },
      ),
    ),
  );
  expect(cases.filter((_, at) => green[at])).toEqual([
    Object.fromEntries(Object.keys(cases[0]).map((key) => [key, "success"])),
  ]);
});

test("every test step stays within one runner's share of the machine's threads", () => {
  // The machine's threads (an i9-13900K, docs/process/ci-runner.md, ADR-0020) and the runners that
  // share them. The doc is not read here: a change to it alone stays in the scope docs.
  const THREADS = 32;
  const runners = read(".github/runner/compose.yaml").match(/^ {2}runner-\d+:$/gm);
  expect(runners).toHaveLength(4);
  const share = THREADS / runners.length;
  for (const command of [
    TEST,
    TEST_AFFECTED,
    TEST_READS,
    TEST_SCRIPTS,
    TEST_SERVER,
    TEST_SERVER_AFFECTED,
    TEST_WEB,
    TEST_WEB_AFFECTED,
  ]) {
    const workers = Number(/--maxWorkers=(\d+)\b/.exec(command)?.[1]);
    expect(workers, command).toBeGreaterThan(0);
    // A turbo run without `--filter=!…` tests one package; one that leaves a package out runs as
    // many packages at once as its `--concurrency` allows (turbo's default is 10).
    const packages = command.includes("--filter=!")
      ? Number(/--concurrency=(\d+)\b/.exec(command)?.[1] ?? 10)
      : 1;
    expect(packages * workers, command).toBeLessThanOrEqual(share);
  }
  // The server's own limit is the same 8, so `pnpm test` locally runs it as CI does.
  expect(read("apps/server/vitest.config.ts")).toContain(
    "maxWorkers: Math.max(1, Math.min(8, availableParallelism() - 1)),",
  );
});

test("every Linux job computes the scope itself and sees the PR's base: two commits deep, verify the whole history", () => {
  for (const id of LINUX_JOBS) {
    expect(
      /- uses: actions\/checkout@[0-9a-f]{40} # v[\d.]+\n {8}with:\n {10}fetch-depth: (\d+)\n/.exec(
        job(id),
      )?.[1],
      id,
    ).toBe(id === "verify" ? "0" : "2");
    expect(run(job(id), "Scope"), id).toBe(SCOPE);
    // No job waits for another one: each starts as soon as a runner is free.
    expect(job(id), id).not.toMatch(/^ {4}needs:/m);
  }
});

test("docs-only pull requests skip the steps of web, server, docker and e2e, which then report success", () => {
  for (const id of ["web", "server"])
    for (const name of ["Enable corepack (pnpm version from package.json)", "Install"])
      expect(condition(job(id), name), `${id}: ${name}`).toBe(NOT_DOCS);
  // Their three test steps run in the scopes `full` and `affected` only (checked above).
  const docker = job("docker");
  expect(condition(docker, "Build the image and smoke-test compose.yaml")).toBe(NOT_DOCS);
  expect(condition(docker, "Parse the dbt fixture project")).toBe(NOT_DOCS);
  const e2e = job("e2e");
  for (const name of [
    "Enable corepack (pnpm version from package.json)",
    "Install",
    "Install browsers for Playwright",
    "Build the image, start compose.yaml, run the suite, tear down",
  ]) {
    expect(condition(e2e, name), name).toBe(NOT_DOCS);
  }
  expect(condition(e2e, "Upload the Playwright report")).toBe("failure()");
  // The jobs themselves always run once the PR is ready: the only job-level condition is the draft
  // skip (a skipped job counts as passed, so a draft never blocks anything either).
  for (const id of ["web", "server", "docker", "e2e"]) {
    const conditions = job(id).match(/^ {4}if: .*$/gm) ?? [];
    expect(conditions, id).toEqual([
      "    if: github.event_name != 'pull_request' || !github.event.pull_request.draft",
    ]);
  }
});

test("the guides' picture comparison runs last, and a failed one keeps its pictures", () => {
  const e2e = job("e2e");
  const capture = "Load the demo company into an empty install, then check the guides' screenshots";
  const upload = "Upload the guide screenshots";
  expect(step(e2e, capture)).toContain("id: guides");
  // No functional browser run after it: a changed picture would skip that run (the public demo's
  // proof that a visitor cannot write), and a later run would overwrite the report of this one.
  const names = [...e2e.matchAll(/^ {6}- name: (.+)$/gm)].map((match) => match[1]);
  const browserRuns = names.filter((name) => /pnpm e2e|e2e\.mjs/.test(run(e2e, name) ?? ""));
  expect(browserRuns).toEqual([
    "Build the image, start compose.yaml, run the suite, tear down",
    "Prove the real interview lifecycle with the isolated local SDK provider",
    "Open the public read-only demo as an anonymous visitor",
    "Bring a Word file into the demo company and read it there",
    capture,
  ]);
  expect(names.slice(names.indexOf(capture))).toEqual([
    capture,
    upload,
    "Upload the Playwright report",
    "Remove the image and trim the Docker build cache",
  ]);
  expect(condition(e2e, upload)).toBe("failure() && steps.guides.outcome == 'failure'");
  const uploaded = step(e2e, upload);
  expect(uploaded).toContain("name: guide-screenshots");
  expect(uploaded).toContain("if-no-files-found: error");
  expect(uploaded).toContain("retention-days: 5");
  // One pattern for every picture the specs retain (`<name>-actual.png` in the case's folder of
  // the project `guides`): a new screen needs no line here.
  const pattern = /^ {10}path: (.+)$/m.exec(uploaded)?.[1] ?? "";
  for (const [file, kept] of [
    ["guides-guide-screenshots-the-guides/linked-step-de-actual.png", true],
    ["guides-readme-screenshots-the-guides/readme-hero-actual.png", true],
    ["guides-guide-screenshots-the-guides/landscape-de-diff.png", false],
    ["demo-demo-load-demo/landscape-actual.png", false],
  ])
    expect(matchesGlob(`apps/web/test-results/${file}`, pattern), file).toBe(kept);
  for (const spec of ["e2e/guides/guide-screenshots.spec.ts", "e2e/support/guides.ts"])
    expect(read(`apps/web/${spec}`), spec).toMatch(/\.outputPath\(`[^`]+-actual\.png`\)/);
});

test("docker and e2e build the image through the root scripts", () => {
  expect(run(job("docker"), "Build the image and smoke-test compose.yaml")).toBe(
    "node scripts/docker-smoke.mjs --keep-image",
  );
  expect(root.scripts["docker-smoke"]).toBe("node scripts/docker-smoke.mjs");
  // The suite's image stays for the job's other stacks, which start from it.
  const e2e = job("e2e");
  expect(run(e2e, "Build the image, start compose.yaml, run the suite, tear down")).toBe(
    "pnpm e2e --keep-image",
  );
  expect(root.scripts.e2e).toBe("node scripts/e2e.mjs");
  const reuse = [...e2e.matchAll(/^ {8}run: node scripts\/e2e\.mjs (.+)$/gm)].map(
    ([, args]) => args,
  );
  expect(reuse).toHaveLength(4);
  for (const args of reuse) {
    expect(args).toContain("--no-build --project c4visual-e2e-");
    expect(args).toContain(" --image c4visual:e2e ");
  }
});

test("docker upgrades an install of each tested release to the image it built, when the scope says so", () => {
  const docker = job("docker");
  const name = "Upgrade an install of each tested release";
  // The image of the smoke test's step, under the script's default tag.
  expect(run(docker, name)).toBe("node scripts/docker-smoke.mjs --upgrade-from tested --no-build");
  // An empty output (the scope step failed) runs it.
  expect(condition(docker, name)).toBe(`${NOT_DOCS} && steps.scope.outputs.upgrade != 'false'`);
  // A failed upgrade fails the job, which a release needs green (REQUIRED_CI).
  expect(step(docker, name)).not.toContain("continue-on-error");
  const names = [...docker.matchAll(/^ {6}- name: (.+)$/gm)].map((match) => match[1]);
  expect(names).toEqual([
    "Scope",
    "Build the image and smoke-test compose.yaml",
    name,
    "Parse the dbt fixture project",
    "Remove the image and trim the Docker build cache",
  ]);
});

test("docker parses the dbt fixture project after the smoke test, through the root script", () => {
  const docker = job("docker");
  const name = "Parse the dbt fixture project";
  expect(run(docker, name)).toBe("node scripts/dbt-parse.mjs");
  expect(root.scripts["dbt-parse"]).toBe("node scripts/dbt-parse.mjs");
  // A failed parse fails the job: no continue-on-error. Its place: after the image's smoke test,
  // before the cache trim, which stays the last step (checked below).
  expect(step(docker, name)).not.toContain("continue-on-error");
  const smoke = docker.indexOf("- name: Build the image and smoke-test compose.yaml");
  const parse = docker.indexOf(`- name: ${name}`);
  expect(smoke).toBeLessThan(parse);
  expect(parse).toBeLessThan(
    docker.indexOf("- name: Remove the image and trim the Docker build cache"),
  );
  // The other jobs run no dbt.
  for (const id of ["verify", "server", "e2e"]) expect(job(id), id).not.toContain("dbt-parse");
});

test("kubernetes smoke-tests the base through the root script, when the scope says so", () => {
  const kubernetes = job("kubernetes");
  const name = "Render, validate and smoke-test the Kubernetes base in kind";
  expect(run(kubernetes, name)).toBe("node scripts/k8s-smoke.mjs");
  expect(root.scripts["k8s-smoke"]).toBe("node scripts/k8s-smoke.mjs");
  // Every run but a pull request that leaves the base, the image, the compose files and the job
  // alone; when the scope step fails, the output is empty and the job runs.
  const RUNS = "steps.scope.outputs.kubernetes != 'false'";
  expect(condition(kubernetes, name)).toBe(RUNS);
  expect(step(kubernetes, name)).not.toContain("continue-on-error");
  // The steps in order: checkout, Node, scope, the smoke test, the clean-up.
  const names = [...kubernetes.matchAll(/^ {6}- name: (.+)$/gm)].map((match) => match[1]);
  expect(names).toEqual(["Scope", name, "Delete the kind cluster and trim the Docker build cache"]);
  // The clean-up also after a failed or cancelled run: the script's default cluster (its one
  // node container) and image, then the build cache as in docker and e2e. Never fails the job.
  const cleanUp = "Delete the kind cluster and trim the Docker build cache";
  expect(run(kubernetes, cleanUp)).toBe(
    `docker rm --force ${K8S.cluster}-control-plane; docker image rm --force ${K8S.image} ${knowledgeImageOf(K8S.image)}; docker builder prune --force --reserved-space 15GB`,
  );
  expect(condition(kubernetes, cleanUp)).toBe(`always() && ${RUNS}`);
  expect(step(kubernetes, cleanUp)).toMatch(/^ {8}continue-on-error: true$/m);
  expect(kubernetes.trimEnd().endsWith(step(kubernetes, cleanUp).trimEnd())).toBe(true);
  expect(kubernetes).toMatch(/^ {4}timeout-minutes: 25$/m);
  // No pnpm: the script needs only Node, git and Docker.
  expect(kubernetes).not.toContain("pnpm");
  // The other jobs run no cluster.
  for (const id of ["verify", "server", "docker", "e2e"]) {
    expect(job(id), id).not.toContain("k8s-smoke");
  }
});

test("extension installs the built .vsix in a pinned VS Code, when the scope says so", () => {
  const extension = job("extension");
  const smoke = "Run the installed .vsix in VS Code 1.149.0";
  const upload = "Upload the smoke's trace and screenshot";
  const names = [...extension.matchAll(/^ {6}- name: (.+)$/gm)].map((match) => match[1]);
  expect(names).toEqual([
    "Scope",
    "Enable corepack (pnpm version from package.json)",
    "Install",
    "Build the VS Code extension",
    smoke,
    upload,
  ]);
  // Every run but a pull request that leaves the extension alone; when the scope step fails, the
  // output is empty and the job runs.
  for (const name of names.slice(1, -1)) {
    expect(condition(extension, name), name).toBe("steps.scope.outputs.extension != 'false'");
    expect(step(extension, name), name).not.toContain("continue-on-error");
  }
  expect(run(extension, "Build the VS Code extension")).toBe("pnpm --filter c4visual-vscode build");
  // VS Code by version and checksum; the smoke test keeps its files where the upload looks.
  expect(step(extension, smoke)).toMatch(
    /https:\/\/update\.code\.visualstudio\.com\/1\.149\.0\/linux-x64\/stable --output vscode\.tar\.gz\n {10}echo '[0-9a-f]{64} {2}vscode\.tar\.gz' \| sha256sum --check\n/,
  );
  expect(step(extension, smoke)).toContain("/apps/vscode/smoke/extension-host.mjs");
  expect(step(extension, smoke)).toContain('"$RUNNER_TEMP/smoke-artifacts"');
  expect(step(extension, smoke)).toMatch(/^ {8}id: smoke$/m);
  expect(step(extension, upload)).toContain(`path: ${expression("runner.temp")}/smoke-artifacts`);
});

test("docker and e2e end by trimming the build cache, also after a failed or cancelled run", () => {
  // The size of the daemons' garbage collection (.github/runner/compose.yaml; ci-runner.test.mjs
  // checks that the two agree).
  const TRIM = "docker builder prune --force --reserved-space 15GB";
  const CLEAN_UP = `always() && ${NOT_DOCS}`;
  const steps = {
    // The image the job's stacks shared; --force also when the build never produced it.
    docker: [
      "Remove the image and trim the Docker build cache",
      `docker image rm --force ${SMOKE.image} ${knowledgeImageOf(SMOKE.image)} && ${TRIM}`,
    ],
    e2e: [
      "Remove the image and trim the Docker build cache",
      `docker image rm --force c4visual:e2e && ${TRIM}`,
    ],
  };
  for (const [id, [name, command]] of Object.entries(steps)) {
    const text = job(id);
    expect(run(text, name), id).toBe(command);
    expect(condition(text, name), id).toBe(CLEAN_UP);
    // Cleaning up never turns a green job red.
    expect(step(text, name), id).toMatch(/^ {8}continue-on-error: true$/m);
    // The last step: after everything that builds or starts an image.
    expect(text.trimEnd().endsWith(step(text, name).trimEnd()), id).toBe(true);
  }
  // The other jobs build no image.
  for (const id of ["verify", "server"]) expect(job(id), id).not.toMatch(/run: docker /);
});

test("e2e installs the browsers, on a GitHub-hosted runner their system packages first, with apt and within 5 minutes", () => {
  const e2e = job("e2e");
  expect(run(e2e, "Install browsers for Playwright")).toBe(
    "pnpm --filter @c4visual/web exec playwright install chromium firefox webkit",
  );
  // A GitHub-hosted runner installs the browsers' system packages with apt before that.
  const hosted = "Install browser system packages on a GitHub-hosted runner";
  expect(run(e2e, hosted)).toBe(
    "pnpm --filter @c4visual/web exec playwright install-deps chromium firefox webkit",
  );
  expect(condition(e2e, hosted)).toBe(`vars.CI_RUNNER != 'self-hosted' && ${NOT_DOCS}`);
  expect(e2e.indexOf(`- name: ${hosted}`)).toBeLessThan(
    e2e.indexOf("- name: Install browsers for Playwright"),
  );
  // The download normally takes under 75 s. A slow mirror fails the job here after 5 minutes,
  // with the cause named, and not at the job's own limit without a failing test (#358).
  expect(step(e2e, hosted)).toMatch(/^ {8}timeout-minutes: 5$/m);
  expect(e2e).toMatch(/^ {4}timeout-minutes: 25$/m);
  // No other step of a workflow installs them, so no other step needs the limit.
  const installers = readdirSync(new URL("../.github/workflows/", import.meta.url))
    .map((file) => read(`.github/workflows/${file}`))
    .flatMap((text) => text.split("\n"))
    .filter((line) => /^\s*[^\s#].*(install-deps|install --with-deps)/.test(line));
  expect(installers).toEqual([`        run: ${run(e2e, hosted)}`]);
  // The self-hosted runner image holds the same packages.
  expect(read(".github/runner/Dockerfile")).toMatch(
    /npx --yes "playwright@\$\{PLAYWRIGHT_VERSION\}" install-deps chromium firefox webkit/,
  );
});

test("e2e keeps apt's downloaded packages with actions/cache: restored before the apt step, saved after it also when it failed", () => {
  const e2e = job("e2e");
  const HOSTED = `vars.CI_RUNNER != 'self-hosted' && ${NOT_DOCS}`;
  const DIRECTORY = `path: ${expression("runner.temp")}/apt-archives`;
  const key = "Name the cache of the browser system packages";
  const restore = "Restore the browser system packages";
  const handOver = "Hand the restored packages to apt";
  const apt = "Install browser system packages on a GitHub-hosted runner";
  const collect = "Collect the downloaded browser system packages";
  const save = "Save the browser system packages";
  // In this order, before the browsers.
  const places = [
    key,
    restore,
    handOver,
    apt,
    collect,
    save,
    "Install browsers for Playwright",
  ].map((name) => e2e.indexOf(`- name: ${name}\n`));
  expect(places.every((place) => place > -1)).toBe(true);
  expect(places).toEqual([...places].sort((a, b) => a - b));
  // Only on a GitHub-hosted runner, as the apt step: the self-hosted image holds the packages.
  for (const name of [key, restore, handOver]) expect(condition(e2e, name), name).toBe(HOSTED);
  // After the apt step also when it failed or timed out, so the cache fills across attempts.
  expect(condition(e2e, collect)).toBe(`always() && ${HOSTED}`);
  expect(condition(e2e, save)).toBe(
    `always() && ${HOSTED} && steps.apt-archives.outputs.save == 'true'`,
  );
  // The cache never turns a green job red, and the apt step keeps its cap and stays as it was.
  for (const name of [restore, handOver, collect, save]) {
    expect(step(e2e, name), name).toMatch(/^ {8}continue-on-error: true$/m);
  }
  expect(step(e2e, apt)).not.toContain("continue-on-error");
  expect(step(e2e, apt)).toMatch(/^ {8}id: apt$/m);
  expect(step(e2e, apt)).toMatch(/^ {8}timeout-minutes: 5$/m);

  // The prefix: the runner's Ubuntu release and the Playwright version the lockfile installed.
  expect(step(e2e, key)).toMatch(/^ {8}id: apt-key$/m);
  expect(run(e2e, key)).toBe(
    `echo "prefix=apt-archives-\${ImageOS:-linux}-playwright-$(node -p "require('./apps/web/node_modules/@playwright/test/package.json').version")" | tee -a "$GITHUB_OUTPUT"`,
  );
  // The restore's own key never exists, so the newest set of the prefix is restored.
  const restored = step(e2e, restore);
  expect(restored).toMatch(/^ {8}id: apt-restore$/m);
  expect(restored).toMatch(/^ {8}uses: actions\/cache\/restore@[0-9a-f]{40} # v[\d.]+$/m);
  expect(restored).toContain(`          ${DIRECTORY}\n`);
  expect(restored).toContain(
    `          key: ${expression("steps.apt-key.outputs.prefix")}-${expression("github.run_id")}-${expression("github.run_attempt")}\n`,
  );
  expect(restored).toContain(
    `          restore-keys: ${expression("steps.apt-key.outputs.prefix")}-\n`,
  );
  // Into apt's own archive directory, which verifies each file against its signed index.
  expect(step(e2e, handOver)).toContain(
    `find "$RUNNER_TEMP/apt-archives" -name '*.deb' -exec sudo cp --target-directory=/var/cache/apt/archives {} +\n`,
  );
  // Collected: the complete archives only (not partial/), superseded versions dropped only
  // after a complete install, and the log says how many files there are.
  const collected = step(e2e, collect);
  expect(collected).toMatch(/^ {8}id: apt-archives$/m);
  expect(collected).toContain(`APT_OUTCOME: ${expression("steps.apt.outcome")}\n`);
  expect(collected).toContain(
    `RESTORED_KEY: ${expression("steps.apt-restore.outputs.cache-matched-key")}\n`,
  );
  expect(collected).toContain('if [ "$APT_OUTCOME" = success ]; then sudo apt-get autoclean; fi\n');
  expect(collected).toContain("find /var/cache/apt/archives -maxdepth 1 -name '*.deb' -exec cp ");
  expect(collected).toContain("/var/cache/apt/archives holds $count .deb files");
  // An unchanged or empty set is not saved again: no second entry of 176 MB, no warning.
  expect(collected).toContain(
    'if [ "$count" -gt 0 ] && [ -n "$PREFIX" ] && [ "$PREFIX-$hash" != "$RESTORED_KEY" ]; then\n',
  );
  const saved = step(e2e, save);
  expect(saved).toMatch(/^ {8}uses: actions\/cache\/save@[0-9a-f]{40} # v[\d.]+$/m);
  expect(saved).toContain(`          ${DIRECTORY}\n`);
  expect(saved).toContain(`          key: ${expression("steps.apt-archives.outputs.key")}\n`);
  // The only cache of the workflows (docs/process/ci-runner.md).
  const caches = readdirSync(new URL("../.github/workflows/", import.meta.url))
    .flatMap((file) => read(`.github/workflows/${file}`).split("\n"))
    .filter((line) => /^\s*[^\s#].*actions\/cache/.test(line));
  expect(caches).toHaveLength(2);
});

test("main builds the VS Code extension after every check and uploads its .vsix", () => {
  const verify = job("verify");
  const MAIN = "github.ref == 'refs/heads/main'";
  const build = "Build the VS Code extension";
  const upload = "Upload the VS Code extension";
  expect(run(verify, build)).toBe("pnpm --filter c4visual-vscode build");
  expect(condition(verify, build)).toBe(MAIN);
  expect(condition(verify, upload)).toBe(MAIN);
  expect(step(verify, upload)).toMatch(
    /^ {8}uses: actions\/upload-artifact@[0-9a-f]{40} # v[\d.]+$/m,
  );
  // A run on main without a .vsix fails instead of uploading nothing.
  const inputs = step(verify, upload)
    .split("\n")
    .filter((line) => /^ {10}\S/.test(line))
    .map((line) => line.trim());
  expect(inputs).toEqual([
    "name: c4visual-vscode",
    "path: apps/vscode/dist/*.vsix",
    "if-no-files-found: error",
    "retention-days: 7",
  ]);
  // Right after the license check, so a .vsix is kept only when lint, tests and licenses passed.
  const names = [...verify.matchAll(/^ {6}- name: (.+)$/gm)].map((match) => match[1]);
  expect(names.slice(-5, -2)).toEqual(["License check (ADR-0014)", build, upload]);
  // The comment above the steps points at the install steps.
  expect(verify).toMatch(/^ {6}# docs\/model\/expert-tools\.md#3-vs-code\. /m);
  expect(read("docs/model/expert-tools.md")).toMatch(/^## 3\. VS Code$/m);
  // The package the step builds, and where its build writes the .vsix (apps/vscode/CLAUDE.md).
  const vscode = JSON.parse(read("apps/vscode/package.json"));
  expect(vscode.name).toBe("c4visual-vscode");
  expect(vscode.scripts.build).toMatch(/^vite build\b/);
  expect(read("apps/vscode/packaging/build.ts")).toMatch(
    /export const DIST_DIR = join\(APP_DIR, "dist"\);/,
  );
});

test("every scope builds the documentation site, which fails on a dead link", () => {
  const verify = job("verify");
  const name = "Build the documentation site";
  expect(run(verify, name)).toBe("pnpm --filter c4visual-docs build");
  expect(condition(verify, name)).toBeUndefined();
  const docs = JSON.parse(read("apps/docs/package.json"));
  expect(docs.name).toBe("c4visual-docs");
  expect(docs.scripts.build).toBe("vitepress build");
  // VitePress's dead-link check stays on.
  expect(read("apps/docs/.vitepress/config.mts")).not.toContain("ignoreDeadLinks");
});

test("main builds the command line after every check and uploads it with its notices", () => {
  const verify = job("verify");
  const MAIN = "github.ref == 'refs/heads/main'";
  const build = "Build the command line";
  const upload = "Upload the command line";
  expect(run(verify, build)).toBe("pnpm --filter @c4visual/cli build");
  expect(condition(verify, build)).toBe(MAIN);
  expect(condition(verify, upload)).toBe(MAIN);
  expect(step(verify, upload)).toMatch(
    /^ {8}uses: actions\/upload-artifact@[0-9a-f]{40} # v[\d.]+$/m,
  );
  // The executable with the two files that go with it, flat in the artifact; a run
  // on main without them fails instead of uploading nothing.
  const inputs = step(verify, upload)
    .split("\n")
    .filter((line) => /^ {10,}\S/.test(line))
    .map((line) => line.trim());
  expect(inputs).toEqual([
    "name: c4visual-cli",
    "path: |",
    "apps/cli/dist/c4visual.mjs",
    "apps/cli/dist/THIRD-PARTY-NOTICES.txt",
    "apps/cli/dist/c4visual-cli.cdx.json",
    "if-no-files-found: error",
    "retention-days: 7",
  ]);
  // The last two steps, after the license check and the VS Code extension.
  const names = [...verify.matchAll(/^ {6}- name: (.+)$/gm)].map((match) => match[1]);
  expect(names.slice(-3)).toEqual(["Upload the VS Code extension", build, upload]);
  // The package the step builds, and the file names its build writes (apps/cli/vite.config.ts).
  const cli = JSON.parse(read("apps/cli/package.json"));
  expect(cli.name).toBe("@c4visual/cli");
  expect(cli.scripts.build).toMatch(/^vite build\b/);
  expect(cli.bin.c4visual).toBe("./dist/c4visual.mjs");
  const config = read("apps/cli/vite.config.ts");
  expect(config).toMatch(/outDir: "dist",/);
  expect(config).toMatch(/export const BUNDLE_FILE = "c4visual\.mjs";/);
  expect(config).toMatch(/export const NOTICES_FILE = "THIRD-PARTY-NOTICES\.txt";/);
  expect(config).toMatch(/export const SBOM_FILE = "c4visual-cli\.cdx\.json";/);
  // The comment above the steps points at the guide that explains the artifact.
  expect(verify).toMatch(/^ {6}# docs\/model\/expert-tools\.md#4-the-command-line-in-ci\. /m);
  expect(read("docs/model/expert-tools.md")).toMatch(/^## 4\. The command line in CI$/m);
});

test("server runs the real-PostgreSQL server tests against a postgres:17 service", () => {
  const server = job("server");
  const DATABASE_URL = "postgres://postgres:postgres@127.0.0.1:5432/postgres";
  // The job's environment, so both of its test steps see it.
  expect(server).toMatch(/^ {4}env:\n(?: {6}.+\n)*? {6}C4V_TEST_DATABASE_URL: (.+)\n/m);
  expect(/^ {6}C4V_TEST_DATABASE_URL: (.+)$/m.exec(server)?.[1]).toBe(DATABASE_URL);
  // The service: its lines between `services:` and `steps:`, without comments.
  const service = server
    .slice(server.indexOf("\n    services:\n"), server.indexOf("\n    steps:\n"))
    .split("\n")
    .filter((line) => /^ +[^ #]/.test(line))
    .map((line) => line.trimEnd());
  expect(service).toEqual([
    "    services:",
    "      postgres:",
    "        image: postgres:17",
    "        env:",
    "          POSTGRES_PASSWORD: postgres",
    "        ports:",
    "          - 127.0.0.1:5432:5432",
    "        options: >-",
    "          --tmpfs /var/lib/postgresql/data",
    '          --health-cmd "pg_isready -h 127.0.0.1 -U postgres"',
    "          --health-interval 2s",
    "          --health-timeout 5s",
    "          --health-retries 30",
  ]);
  // The URL logs in as the image's superuser with the service's password, on its port.
  const url = new URL(DATABASE_URL);
  expect([url.username, url.password, url.hostname, url.port]).toEqual([
    "postgres",
    "postgres",
    "127.0.0.1",
    "5432",
  ]);
  // The PostgreSQL the deployment runs (compose.yaml, pinned by digest): the same major,
  // bumped by hand together (docs/process/dependencies.md, scripts/base-images.test.mjs).
  expect(read("compose.yaml")).toMatch(/^ {4}image: postgres:17@sha256:[0-9a-f]{64}$/m);
  // Only server has a service and the variable: verify runs no server test, docker and e2e start
  // their own stacks in the runner's daemon.
  for (const id of ["verify", "docker", "e2e"]) {
    expect(job(id), id).not.toMatch(/^ {4}services:/m);
    expect(job(id), id).not.toContain("C4V_TEST_DATABASE_URL");
  }
  // turbo's strict env mode hands the variable to the server's tests only because the server's
  // turbo.json names it.
  const turbo = JSON.parse(read("apps/server/turbo.json"));
  expect(turbo.tasks.test.env).toContain("C4V_TEST_DATABASE_URL");
  // Every real-PostgreSQL test file reads exactly this variable.
  const tests = readdirSync(new URL("../apps/server/test/", import.meta.url)).filter((file) =>
    /postgres\.test\.ts$/.test(file),
  );
  expect(tests.length).toBeGreaterThanOrEqual(7);
  for (const file of [...tests, "bundle.test.ts"]) {
    expect(read(`apps/server/test/${file}`), file).toContain(
      "const adminUrl = process.env.C4V_TEST_DATABASE_URL;",
    );
  }
});

test("one optional upload keeps the review screenshots of a failed primary browser run", () => {
  const e2e = job("e2e");
  const primary = "Build the image, start compose.yaml, run the suite, tear down";
  const upload = "Upload the review screenshots";
  const next = "Prove the real interview lifecycle with the isolated local SDK provider";
  expect(step(e2e, primary)).toContain("id: browser");
  expect(condition(e2e, upload)).toBe("failure() && steps.browser.outcome == 'failure'");
  // After the primary run, before the next Playwright invocation clears test-results.
  expect(e2e.indexOf(`- name: ${primary}`)).toBeLessThan(e2e.indexOf(`- name: ${upload}`));
  expect(e2e.indexOf(`- name: ${upload}`)).toBeLessThan(e2e.indexOf(`- name: ${next}`));
  const retained = step(e2e, upload);
  expect(retained).toContain("name: review-screenshots");
  // No spec has to write a screenshot: a missing one never fails the job.
  expect(retained).toContain("if-no-files-found: ignore");
  expect(retained).toContain("retention-days: 5");
  const paths = retained
    .split("\n")
    .filter((line) => /^ {12}!?apps\//.test(line))
    .map((line) => line.trim());
  expect(paths).toEqual(["apps/web/test-results/**/*.png", "!apps/web/test-results/.auth/**"]);
  const [png = "", auth = ""] = paths;
  expect(matchesGlob("apps/web/test-results/help-de-chromium/help-de.png", png)).toBe(true);
  expect(matchesGlob("apps/web/test-results/help-de-chromium/trace.zip", png)).toBe(false);
  expect(matchesGlob("apps/web/test-results/.auth/expert.json", auth.slice(1))).toBe(true);
  // No per-story upload steps beside it: the guides' images and the failure report only.
  const uploads = [...e2e.matchAll(/- name: (Upload [^\n]+)/g)].map(([, name]) => name);
  expect(uploads).toEqual([
    "Upload the review screenshots",
    "Upload the guide screenshots",
    "Upload the Playwright report",
  ]);
});

test("every artifact is kept only as long as it is used and only when it is used", () => {
  // Artifacts count against the account's Actions storage also from self-hosted runners
  // (docs/process/ci-runner.md, "Artifacts"): each upload of ci.yml and images.yml, with when it
  // runs and how long its files stay. A new upload joins this list with a retention of its own.
  const uploads = (workflow) =>
    workflow
      .split(/\n(?= {6}- )/)
      .filter((chunk) => /^ {8}uses: actions\/upload-artifact@/m.test(chunk))
      .map((chunk) => [
        /^ {10}name: (.+)$/m.exec(chunk)?.[1],
        /^ {8}if: (.+)$/m.exec(chunk)?.[1],
        Number(/^ {10}retention-days: (\d+)$/m.exec(chunk)?.[1]),
      ]);
  const MAIN = "github.ref == 'refs/heads/main'";
  expect(uploads(ci)).toEqual([
    // Only the latest build on main matters; a release ships its own copies (release.yml).
    ["c4visual-vscode", MAIN, 7],
    ["c4visual-cli", MAIN, 7],
    // A green run keeps none of the browser runs' files.
    ["review-screenshots", "failure() && steps.browser.outcome == 'failure'", 5],
    ["guide-screenshots", "failure() && steps.guides.outcome == 'failure'", 5],
    ["playwright-report", "failure()", 5],
    ["extension-host-smoke", "failure() && steps.smoke.outcome == 'failure'", 5],
  ]);
  // The weekly scan's reports, also of a failed scan.
  expect(uploads(read(".github/workflows/images.yml"))).toEqual([
    ["trivy-reports", "always()", 30],
  ]);
});

test("only the public repository deploys the documentation site, with every action pinned", () => {
  const docs = read(".github/workflows/docs.yml");
  // Both jobs carry the guard, so the private archive and forks never build or deploy.
  const jobs = [...docs.matchAll(/^ {2}([a-z]+):\n {4}name: .+\n {4}if: (.+)$/gm)];
  expect(jobs.map(([, name, guard]) => [name, guard])).toEqual([
    ["build", "github.repository == 'c4visual/c4visual' && github.ref == 'refs/heads/main'"],
    ["deploy", "github.repository == 'c4visual/c4visual' && github.ref == 'refs/heads/main'"],
  ]);
  // Every action by commit SHA with its version beside it, as in release.yml.
  const uses = [...docs.matchAll(/^ {6}(?:- )?(?:id: \S+\n {8})?uses: (.+)$/gm)].map(
    ([, use]) => use,
  );
  expect(uses.length).toBe(4);
  for (const use of uses)
    expect(use, use).toMatch(/^[\w-]+\/[\w-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
  expect(uses.map((use) => use.split("@")[0])).toEqual([
    "actions/checkout",
    "actions/setup-node",
    "actions/upload-pages-artifact",
    "actions/deploy-pages",
  ]);
  // Only the deploy job may write to Pages; the workflow reads.
  expect(docs).toMatch(/^permissions:\n {2}contents: read$/m);
  expect(docs.match(/pages: write/g)).toHaveLength(1);
  expect(docs).toContain("run: pnpm --filter c4visual-docs build");
  expect(docs).toContain("path: apps/docs/dist/site");
  // The Changelog page (docs/operate/changelog.md) shows the root CHANGELOG.md: a change to it
  // alone redeploys the site.
  const paths = docs.slice(docs.indexOf("    paths:\n"), docs.indexOf("  workflow_dispatch:"));
  expect(paths).toContain(`      - "docs/**"\n`);
  expect(paths).toContain(`      - "CHANGELOG.md"\n`);
});
