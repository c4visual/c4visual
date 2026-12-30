// Smoke test of the quick start (docs/getting-started/quick-start.md, compose.quickstart.yaml), run by
// scripts/docker-smoke.mjs after its own checks (CI job `docker`) and by hand:
//
//   node scripts/quick-start-smoke.mjs --image <tag> [--project <name>] [--port <n>]
//
// Starts compose.quickstart.yaml as a compose project (default `c4visual-quickstart-smoke`) from
// an image that exists already (never builds), exactly as the guide does: no env file, nothing
// edited. By hand, that image is the one `pnpm docker-smoke --keep-image` (or `--keep`) left
// (the default `c4visual:smoke`; a plain `pnpm docker-smoke` removes the image it built)
// or any tag passed with `--image`. Checks that the app answers on 127.0.0.1, that the
// `quickstart` service printed the address and the admin's password, that the admin signs in
// with it and may load the demo company, that no printed login of the demo's people signs in
// before the demo load and each one does with its role after it (the server creates them as the
// load's last step), and that a second start keeps the secrets and the accounts. Then compose.quickstart.knowledge.yaml
// is layered over it, as the guide says (#931): the knowledge container of the same tag (`<image>-knowledge`) is connected
// and passes the self-test with a credential nobody wrote, sees no other secret, and is off again without the second file,
// with everything still there. Ends with `down -v`. Needs Docker with Compose v2 and Node 24+; no shell, so it runs on Windows too.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { composeEnv, parseStackArgs, ROOT, run } from "./compose-stack.mjs";
import { knowledgeImageOf } from "./knowledge-smoke.mjs";

export const QUICK_START_FILE = "compose.quickstart.yaml";
/** Layered over it, the knowledge container (docs/operate/knowledge-container.md, "Quick start"). */
export const QUICK_START_KNOWLEDGE_FILE = "compose.quickstart.knowledge.yaml";
export const DEFAULTS = {
  port: 3996,
  project: "c4visual-quickstart-smoke",
  image: "c4visual:smoke",
};

/**
 * What the `quickstart` service prints: the address, the admin's sign-in and one line per login
 * of the demo's people (`login:`, user name, password, the person and the role).
 */
export function parseQuickStartLog(output) {
  // A string, or the Buffer of `docker compose logs`.
  const log = String(output);
  const value = (label) => new RegExp(`${label}:\\s+(\\S+)\\s*$`, "m").exec(log)?.[1];
  const logins = [...log.matchAll(/^.*?\blogin:\s+(\S+)\s+(\S+)\s+(.+?)\s*$/gm)].map(
    ([, username, password, person]) => ({ username, password, person }),
  );
  return { url: value("open"), username: value("user"), password: value("password"), logins };
}

/** The sessions of the logins the quickstart service prints: role and department scopes. */
export const QUICK_START_LOGINS = [
  { username: "expert", role: "expert", departments: [] },
  { username: "vertrieb", role: "keyuser", departments: ["org:vertrieb"] },
  { username: "einkauf", role: "keyuser", departments: ["org:einkauf"] },
  { username: "management", role: "viewer", departments: [] },
];

/** The services of compose.quickstart.yaml, or of `compose` (keys indented by two spaces below `services:`). */
export function quickStartServices(
  compose = readFileSync(path.join(ROOT, QUICK_START_FILE), "utf8"),
) {
  const start = compose.search(/^services:$/m);
  const end = compose.search(/^(?:networks|volumes):$/m);
  return [...compose.slice(start, end).matchAll(/^ {2}([a-z][a-z0-9-]*):$/gm)].map(([, n]) => n);
}

function check(condition, message) {
  if (!condition) throw new Error(`check failed: ${message}`);
  console.log(`ok   ${message}`);
}

async function waitFor(what, attempt, { timeoutMs = 180_000, everyMs = 2_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const result = await attempt().catch(() => undefined);
    if (result) return result;
    if (Date.now() > deadline) throw new Error(`check failed: ${what} (waited ${timeoutMs} ms)`);
    await new Promise((resolve) => setTimeout(resolve, everyMs));
  }
}

/** Runs the quick start on `options.image`; throws on the first failed check. */
export async function quickStartSmoke(options) {
  const env = {
    ...composeEnv(),
    C4V_IMAGE: options.image,
    C4V_KNOWLEDGE_IMAGE: knowledgeImageOf(options.image),
    C4V_HTTP_PORT: String(options.port),
  };
  const compose = (args, extra) =>
    run("docker", ["compose", "-p", options.project, "-f", QUICK_START_FILE, ...args], {
      env,
      detailLines: 20,
      ...extra,
    });
  /** The same with the second file. */
  const withKnowledge = (args) => compose(["-f", QUICK_START_KNOWLEDGE_FILE, ...args]);
  const base = `http://127.0.0.1:${options.port}`;
  const signIn = (login) =>
    fetch(`${base}/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: login.username, password: login.password }),
    });
  const printed = async () => parseQuickStartLog((await compose(["logs", "quickstart"])).stdout);
  /** The role and department scopes each printed login signs in with, or its refusal's status. */
  const sessions = async (logins, expected, message) => {
    const found = [];
    for (const expected of QUICK_START_LOGINS) {
      const login = logins.find((printedLogin) => printedLogin.username === expected.username);
      const response = await signIn(login);
      if (response.status !== 200) {
        found.push({ username: expected.username, status: response.status });
        continue;
      }
      const session = await response.json();
      found.push({
        username: expected.username,
        role: session.role,
        departments: session.departments,
      });
    }
    if (JSON.stringify(found) !== expected) {
      throw new Error(`check failed: ${message}: ${JSON.stringify(found)}`);
    }
    check(true, message);
  };
  const ready = JSON.stringify(
    QUICK_START_LOGINS.map(({ username, role, departments }) => ({ username, role, departments })),
  );
  console.log(`Quick start: compose project ${options.project} on ${base} ...`);
  // A stack left over by an interrupted run must not leak its secrets into this one.
  await withKnowledge(["down", "-v", "--remove-orphans"]);
  try {
    await compose(["up", "-d", "--no-build"]);
    await waitFor("GET /api/v1/health answers ok", async () => {
      const health = await fetch(`${base}/api/v1/health`);
      return health.ok;
    });
    check(true, "the quick start answers on 127.0.0.1 without an env file");
    const first = await printed();
    check(
      first.url === base &&
        first.username === "admin" &&
        /^[0-9a-f]{24}$/.test(first.password ?? ""),
      "the quickstart service printed the address, the admin and a generated password",
    );
    const response = await signIn(first);
    check(response.status === 200, "the admin signs in with the printed password");
    const cookie = response.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    const session = await fetch(`${base}/api/v1/identity`, { headers: { cookie } });
    check((await session.json()).role === "admin", "the session is the local admin's");
    const refs = await fetch(`${base}/api/v1/refs`, { headers: { cookie } });
    check(
      (await refs.json()).refs.length === 0,
      "the repository is empty: the admin is offered the demo company",
    );
    const wrong = await signIn({ username: "admin", password: `${first.password}x` });
    check(wrong.status === 401, "another password is refused");

    // One login per role, below the admin, with a password of its own each. The server creates
    // them only when the demo company is loaded: before that, none signs in.
    check(
      JSON.stringify(first.logins.map((login) => login.username)) ===
        JSON.stringify(QUICK_START_LOGINS.map((login) => login.username)) &&
        first.logins.every((login) => /^[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$/.test(login.password)),
      "the quickstart service printed one login per role, each with a generated password",
    );
    check(
      (await compose(["logs", "quickstart"])).stdout.includes(
        "The logins below sign in once the demo company is loaded",
      ),
      "the quickstart service says the logins sign in once the demo company is loaded",
    );
    const before = JSON.stringify(
      QUICK_START_LOGINS.map(({ username }) => ({ username, status: 401 })),
    );
    await sessions(first.logins, before, "before the demo load no login signs in");
    const loaded = await fetch(`${base}/api/v1/admin/demo`, {
      method: "POST",
      headers: { cookie },
    });
    check(loaded.status === 201, "the admin loads the demo company");
    await sessions(
      first.logins,
      ready,
      "after the demo load each login signs in with its printed password, in its role",
    );
    // From the files in the image, without a knowledge container (#668).
    const ask = async (path, body) => {
      const answer = await fetch(`${base}/api/v1/knowledge/sources${path}`, {
        ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
        headers: { cookie, "content-type": "application/json" },
      });
      return answer.json();
    };
    const { sources = [] } = await ask("?ref=main&element=element:erp");
    const of = (kind) => sources.find(({ details }) => details?.kind === kind)?.id;
    const { pages = [] } = await ask(`/${of("wiki")}/pages`);
    const page = await ask(`/${of("wiki")}/pages/${pages[0]?.key}`);
    const found = await ask(`/${of("dictionary")}/tables/search`, { text: "LIEFERANT" });
    check(
      sources.length === 3 &&
        page.title === pages[0]?.title &&
        found.tables?.[0]?.match === "table",
      "the demo company brings the pages and the list of tables of its ERP",
    );

    // A second start (after `down`, which keeps the volumes) keeps the secrets.
    await compose(["down"]);
    await compose(["up", "-d", "--no-build"]);
    await waitFor(
      "the second start answers",
      async () => (await fetch(`${base}/api/v1/health`)).ok,
    );
    const second = await printed();
    check(second.password === first.password, "a second start keeps the generated password");
    check((await signIn(second)).status === 200, "the admin signs in again after the restart");
    check(
      JSON.stringify(second.logins) === JSON.stringify(first.logins),
      "a second start prints the same logins",
    );
    await sessions(second.logins, ready, "each login signs in again after the restart");

    // The knowledge container beside it, and off again.
    const admin = await signIn(second);
    const again = admin.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    const PAGE = "/api/v1/admin/knowledge-container";
    const get = async (path, method = "GET") => {
      const answer = await fetch(`${base}${path}`, { method, headers: { cookie: again } });
      return answer.ok ? answer.json() : undefined;
    };
    const wikiPage = () => get(`/api/v1/knowledge/sources/${of("wiki")}/pages/${pages[0]?.key}`);
    await withKnowledge(["up", "-d", "--no-build"]);
    await waitFor("the knowledge container is connected", async () => {
      return (await get(PAGE))?.state === "connected";
    });
    await get(`${PAGE}/self-test`, "POST");
    await waitFor("the self-test is done", async () => {
      return (await get(PAGE))?.selfTest?.status === "done";
    });
    check(
      true,
      "with the second file the knowledge container is connected and passes the self-test",
    );
    const seen = await withKnowledge([
      ...["exec", "-T", "knowledge", "node", "-p"],
      `[...require("fs").readFileSync("/proc/mounts", "utf8").matchAll(/ (\\/run\\/\\S+)/g)].map(([, at]) => at + ":" + require("fs").readdirSync(at)).join()`,
    ]);
    check(
      String(seen.stdout).trim() === "/run/c4visual-knowledge:token",
      "it sees its credential and none of the quick start's other secrets",
    );
    await compose(["up", "-d", "--no-build", "--remove-orphans"]);
    await waitFor("the server answers without it", async () => {
      return (await get(PAGE))?.state === "off";
    });
    const running = await compose(["ps", "--all", "--services"]);
    check(
      !String(running.stdout).includes("knowledge") &&
        (await wikiPage())?.title === pages[0]?.title,
      "without the second file it is off and gone, and what was brought in can still be read",
    );
  } catch (error) {
    const logs = await compose(["logs", "--tail", "40", "c4visual", "postgres"]).catch(() => null);
    // Never the quickstart service's log: it holds the passwords.
    if (logs) console.error(`\n--- docker compose logs ---\n${logs.stdout}${logs.stderr}`);
    throw error;
  } finally {
    await withKnowledge(["down", "-v", "--remove-orphans"]).catch((error) =>
      console.error(error.message),
    );
  }
  console.log("Quick start smoke test passed.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = parseStackArgs(process.argv.slice(2), DEFAULTS);
  process.exitCode = await quickStartSmoke(options).then(
    () => 0,
    (error) => {
      console.error(`\n${error instanceof Error ? error.message : error}`);
      return 1;
    },
  );
}
