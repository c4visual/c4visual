// A hands-on prototype on this machine: the Docker deployment with the demo company and one
// sign-in per role, to try C4visual in the browser along docs/getting-started/tour.md. People sign in on
// the product's own sign-in page with a local account each (ADR-0038: on without OIDC), whose
// password `up` generates once per install and prints. Every `up` creates the accounts that are
// missing; the first loads the demo company through the product's loader
// (`POST /api/v1/admin/demo`): `main`, `snapshot/ist-2026-q3` and
// `scenario/soll-2027`. Then each KeyUser proposes a change and the Expert asks a Rückfrage on
// the first (scripts/demo-proposals.json), and the Einkauf KeyUser runs an interview up to
// its submitted proposal, each signed in with their account as at the browser.
//
//   pnpm demo up [--no-build]   build the image, start the stack, load the demo once, print the logins
//     --language en             the demo company, its proposals and its interview in English; asked at the first up only
//   pnpm demo down [--reset]    stop it; the data stays (--reset removes the volumes and the secrets)
//   pnpm demo status            whether it runs, and where; when it runs, what it holds
//
// The stack is compose.yaml with apps/web/e2e/compose.interview.yaml's scripted stand-in for the
// AI provider, as in `pnpm e2e --interview-mock` (scripts/compose-stack.mjs, scripts/e2e.mjs):
// the interview uses the stand-in's fictional key, never a real one, and the seed switches
// the AI assistant off again afterwards, so nobody meets it. No test identity provider: nobody
// sees anything but the product. The local admin of the environment is `setup` (SETUP_ADMIN), the
// seed's break-glass sign-in, so the demo's head of IT can be the account `admin`. It runs as its
// own compose project on its own ports (DEMO, the stand-in on the port above), so it never meets
// `pnpm e2e`, `pnpm docker-smoke` or a story session's servers. Unlike theirs, its volumes outlive
// `down`: the secrets the database was created with, the accounts' passwords and the env file stay
// in STATE_DIR until `down --reset`. The stand-in AI is a dev tool from apps/web/e2e/support,
// built into its own small image; the product image does not contain it. The demo is for a person
// at a browser and refuses to run in CI. Needs Docker with Compose v2 and Node 24+; no shell, so
// it runs on Windows too.

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createStack, run } from "./compose-stack.mjs";
import { contentLines, DEMO_USERS, demoHoldings, holdingLines, seed } from "./demo-seed.mjs";
import { INTERVIEW_COMPOSE_FILE, INTERVIEW_TEST_KEY, interviewMockSettings } from "./e2e.mjs";

/**
 * The demo's compose project, image and published port (the stand-in AI takes the port above).
 * Apart from the defaults of `pnpm e2e` (3998/3997) and `pnpm docker-smoke` (3999), and named in
 * docs/process/workflow.md, so sessions passing their own `--port` keep clear of a running demo.
 */
export const DEMO = { project: "c4visual-demo", image: "c4visual:demo", port: 4100 };

/**
 * The user name of the demo's local admin from the environment: the seed signs in with it to
 * create the accounts. Not `admin`, which is the account of the demo's head of IT (an account may
 * not share the local admin's name).
 */
export const SETUP_ADMIN = "setup";

/** Where the demo keeps its secrets and env file between `up` and `down`, one per machine. */
export const STATE_DIR = path.join(homedir(), ".c4visual-demo");

const USAGE = "usage: pnpm demo up [--no-build] [--language de|en] | down [--reset] | status";

/** `up [--no-build] [--language de|en]`, `down [--reset]` or `status`. */
export function parseArgs(argv) {
  const [command, ...rest] = argv;
  let language;
  const at = command === "up" ? rest.indexOf("--language") : -1;
  if (at !== -1) {
    language = rest[at + 1];
    if (language !== "de" && language !== "en")
      throw new Error(`--language takes de or en (${USAGE})`);
    rest.splice(at, 2);
  }
  const flags = { up: ["--no-build"], down: ["--reset"], status: [] }[command];
  if (flags === undefined) throw new Error(USAGE);
  for (const arg of rest) {
    if (!flags.includes(arg)) throw new Error(`unknown argument ${arg} (${USAGE})`);
  }
  const options = { command, build: !rest.includes("--no-build"), reset: rest.includes("--reset") };
  return language === undefined ? options : { ...options, language };
}

/** The demo is for a person at a browser: CI (which sets `CI`) never starts it. */
export function refuseInCi(env = process.env) {
  if (env.CI !== undefined && env.CI !== "" && env.CI !== "false") {
    throw new Error("pnpm demo is a local tool and does not run in CI");
  }
}

/**
 * A demo account's password: three groups of four hex digits (`3f9a-07c1-d24e`), easy to type
 * from the printed logins, 14 characters (ADR-0038: 12 and more), random per install.
 */
export function accountPassword() {
  return randomBytes(6).toString("hex").match(/.{4}/g).join("-");
}

/**
 * The secrets the demo's stack keeps from one `up` to the next: the database's and the session's,
 * the setup admin's password and each demo user's password (`accounts`, by username).
 */
export function newSecrets() {
  return {
    postgresPassword: randomBytes(18).toString("hex"),
    sessionSecret: randomBytes(32).toString("base64url"),
    adminPassword: randomBytes(12).toString("base64url"),
    accounts: Object.fromEntries(DEMO_USERS.map((user) => [user.username, accountPassword()])),
  };
}

const SECRETS_FILE = "secrets.json";

/** The kept secrets in `dir`, or undefined before the first `up` (or after `down --reset`). */
export function readSecrets(dir = STATE_DIR) {
  const file = path.join(dir, SECRETS_FILE);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
}

function writeSecrets(dir, secrets) {
  writeFileSync(path.join(dir, SECRETS_FILE), `${JSON.stringify(secrets, null, 2)}\n`, {
    mode: 0o600,
  });
}

/**
 * The stack of the demo: compose.yaml with the stand-in AI, no OIDC (so local accounts are on),
 * the local admin `setup`, its env file in `dir` (the state directory by default; `null`: a
 * temporary directory of the stack's own, which `dispose` removes); `runner` runs its compose
 * commands (tests record them).
 */
export function demoStack(secrets, dir = STATE_DIR, runner = run) {
  const stack = createStack({
    project: DEMO.project,
    image: DEMO.image,
    port: DEMO.port,
    version: "demo",
    files: [INTERVIEW_COMPOSE_FILE],
    env: interviewMockSettings(DEMO.port),
    work: dir ?? undefined,
    secrets,
    adminUsername: SETUP_ADMIN,
    runner,
  });
  const mock = { url: `http://127.0.0.1:${DEMO.port + 1}`, key: INTERVIEW_TEST_KEY };
  return { stack, mock };
}

/**
 * The lines `up` and `status` print: the URL, each demo user's username and password (`accounts`,
 * by username), the setup admin's, and how to stop.
 */
export function loginLines({ baseUrl, accounts, adminPassword, language = "de" }) {
  const width = Math.max(...DEMO_USERS.map((user) => user.username.length));
  return [
    `C4visual demo: ${baseUrl}`,
    "",
    "Sign in with username and password:",
    ...DEMO_USERS.map(
      (user) =>
        `  ${user.username.padEnd(width)}  ${accounts[user.username]}  ${user.name} (${user.title[language]}, role ${user.role})`,
    ),
    "",
    `Setup admin (break-glass, not part of the tour): username ${SETUP_ADMIN}, password ${adminPassword}`,
    "Tour: docs/getting-started/tour.md (Deutsch: docs/de/getting-started/tour.md)",
    "Stop: pnpm demo down (the data stays) · pnpm demo down --reset (removes it)",
  ];
}

/** What `up` and `status` say of a demo an earlier `pnpm demo` set up with its mock sign-in. */
const EARLIER_DEMO = `${DEMO.project} was set up by an earlier pnpm demo with a test sign-in: pnpm demo down --reset, then pnpm demo up`;

/** The demo's volumes (by compose label), whether or not its containers exist. */
async function volumes() {
  const result = await run("docker", [
    "volume",
    "ls",
    "-q",
    "--filter",
    `label=com.docker.compose.project=${DEMO.project}`,
  ]);
  return result.stdout.toString("utf8").split("\n").filter(Boolean);
}

/** The demo's containers with their state (`running`, `exited`, ...), by service. */
async function containers() {
  const result = await run("docker", [
    "ps",
    "-a",
    "--filter",
    `label=com.docker.compose.project=${DEMO.project}`,
    "--format",
    '{{.Label "com.docker.compose.service"}}\t{{.State}}',
  ]);
  return Object.fromEntries(
    result.stdout
      .toString("utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split("\t")),
  );
}

/**
 * The language of the demo that `secrets` belong to: the one of its first `up`, German for a demo from before there was a choice. The company loads only once, so another one needs a new start.
 *
 * @throws Error when `asked` is another one
 */
export function demoLanguage(secrets, asked) {
  if (secrets === undefined) return asked ?? "de";
  const kept = secrets.language ?? "de";
  if (asked !== undefined && asked !== kept)
    throw new Error(
      `${DEMO.project} was set up in "${kept}": pnpm demo down --reset removes it with its data, then pnpm demo up --language ${asked}`,
    );
  return kept;
}

async function up({ build, language: asked }) {
  let secrets = readSecrets();
  if (secrets?.accounts === undefined) {
    if ((await volumes()).length > 0) {
      throw new Error(
        secrets === undefined
          ? `${DEMO.project} has volumes but its secrets in ${STATE_DIR} are gone: pnpm demo down --reset starts over`
          : EARLIER_DEMO,
      );
    }
    secrets = { ...newSecrets(), language: demoLanguage(undefined, asked) };
  }
  const language = demoLanguage(secrets, asked);
  const { stack, mock } = demoStack(secrets);
  writeSecrets(STATE_DIR, secrets);
  try {
    if (build) {
      console.log(`Building ${stack.image} ...`);
      await stack.build({ inherit: true });
    }
    await stack.compose(["build", "mock-anthropic"], { inherit: true });
    if (secrets.adminPasswordHash === undefined) {
      secrets = { ...secrets, adminPasswordHash: await stack.hashAdmin() };
      writeSecrets(STATE_DIR, secrets);
    }
    console.log(`Starting compose project ${stack.project} on ${stack.baseUrl} ...`);
    await stack.up({ timeout: 180 });
    const content = await seed({
      baseUrl: stack.baseUrl,
      admin: stack.admin,
      passwords: secrets.accounts,
      mock,
      language,
    });
    console.log(contentLines(content).join("\n"));
    const logins = loginLines({
      baseUrl: stack.baseUrl,
      accounts: secrets.accounts,
      adminPassword: secrets.adminPassword,
      language,
    });
    console.log(`\n${logins.join("\n")}`);
  } catch (error) {
    const logs = await stack.logs({ tail: 80 });
    if (logs) console.error(`\n--- docker compose logs ---\n${logs}`);
    throw error;
  }
}

/** `down` stops the stack and keeps its volumes; `down --reset` removes them too. */
export function takeDown(stack, { reset }) {
  return reset ? stack.down({ inherit: true }) : stack.stop({ inherit: true });
}

/**
 * `pnpm demo down [--reset]` on the state directory `dir`. Compose reads the env file even to stop
 * a stack: without kept secrets, throwaway ones in a temporary directory do, so a plain `down`
 * neither writes into `dir` nor removes it (its env file may be the last copy of the secrets the
 * kept volumes were created with). Only `--reset` removes `dir`.
 */
export async function down({ reset }, dir = STATE_DIR, runner = run) {
  const secrets = readSecrets(dir);
  const { stack } =
    secrets === undefined ? demoStack(newSecrets(), null, runner) : demoStack(secrets, dir, runner);
  try {
    await takeDown(stack, { reset });
    if (reset) {
      rmSync(dir, { recursive: true, force: true });
      console.log(`Removed ${DEMO.project} with its data; pnpm demo up starts over.`);
    } else {
      console.log(`Stopped ${DEMO.project}; its data stays for the next pnpm demo up.`);
    }
  } finally {
    // Only the temporary directory: never the state directory.
    if (stack.work !== dir) stack.dispose();
  }
}

/** Whether every service of the demo runs (`services`: the state of each, by service). */
export function runsFully(services) {
  return ["c4visual", "mock-anthropic"].every((name) => services[name] === "running");
}

/** How long `status` waits for the server to answer what the demo holds. */
const HOLDINGS_TIMEOUT_MS = 10_000;

/**
 * The lines `status` prints. A demo that runs fully: what it holds (`holdings`, as `up`
 * prints it; `{ error }` when the server did not answer; undefined without kept secrets, which
 * sign the setup admin in), then the logins as `up` prints them; a demo an earlier `pnpm demo`
 * set up with its test sign-in, how to start over. Otherwise, as before, its services' states or
 * whether its data is kept, and how to start it.
 */
export function statusLines({ services, kept, secrets, holdings, baseUrl }) {
  if (runsFully(services)) {
    if (secrets === undefined) return [`${DEMO.project} runs.`, "", `C4visual demo: ${baseUrl}`];
    if (secrets.accounts === undefined) return [`${DEMO.project} runs.`, "", `${EARLIER_DEMO}.`];
    const held =
      holdings === undefined
        ? []
        : holdings.error !== undefined
          ? [`What it holds is not readable now: ${holdings.error}`, ""]
          : [...holdingLines(holdings), ""];
    return [
      `${DEMO.project} runs.`,
      "",
      ...held,
      ...loginLines({
        baseUrl,
        accounts: secrets.accounts,
        adminPassword: secrets.adminPassword,
        language: demoLanguage(secrets),
      }),
    ];
  }
  const states = Object.entries(services).map(([service, state]) => `${service} ${state}`);
  const where =
    states.length > 0
      ? `${DEMO.project} does not run fully: ${states.join(", ")}.`
      : kept
        ? `${DEMO.project} is stopped; its data is kept.`
        : `${DEMO.project} is not set up.`;
  return [where, "pnpm demo up starts it."];
}

/** What the running demo holds, signed in as its setup admin, or `{ error }`. */
async function readHoldings(baseUrl, secrets) {
  try {
    return await demoHoldings({
      baseUrl,
      admin: { username: SETUP_ADMIN, password: secrets.adminPassword },
      signal: AbortSignal.timeout(HOLDINGS_TIMEOUT_MS),
    });
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

async function status() {
  const services = await containers();
  const kept = (await volumes()).length > 0;
  const secrets = readSecrets();
  const baseUrl = `http://127.0.0.1:${DEMO.port}`;
  const holdings =
    runsFully(services) && secrets?.accounts !== undefined
      ? await readHoldings(baseUrl, secrets)
      : undefined;
  console.log(statusLines({ services, kept, secrets, holdings, baseUrl }).join("\n"));
}

async function main(options) {
  refuseInCi();
  if (options.command === "up") await up(options);
  else if (options.command === "down") await down(options);
  else await status();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main(parseArgs(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
