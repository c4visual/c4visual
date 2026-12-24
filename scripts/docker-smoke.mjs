// Smoke test of the Docker deployment (compose.yaml, Dockerfile), run by CI and locally:
//
//   pnpm docker-smoke [--port <n>] [--project <name>] [--image <tag>] [--no-build] [--keep]
//                     [--keep-image]
//
// Builds the image (default tag c4visual:smoke), starts the stack as a compose project (default
// `c4visual-smoke`) with a throwaway configuration (random secrets, the local admin with a hash
// from hash-password.mjs; scripts/compose-stack.mjs, shared with scripts/e2e.mjs), and checks:
// health, the web app (shell, deep link, an asset), the MCP endpoint, a login, an upload of
// examples/muster-fertigung with the README's diagnostics, the container (non-root, git, the git
// hooks, third-party notices, the demo company's files below /app/demo), a PostgreSQL restart under
// the running server (503 meanwhile, then the first signed-in request), git over HTTP with an API
// token (clone, push one commit to main through the hooks of the read-only container, fetch it),
// change proposals (one open with a comment, one declined with its archived head),
// default-off/keyless AI, real deterministic interview consent/submit plus a paused draft (no
// provider calls), and the backup and restore of docs/operate/backup.md (git bundle with the
// proposal and archive refs + pg_dump, as the dated files the guide's restore reads, into fresh
// volumes). The app is quiesced for the pair; a helper mounts its existing repo read-only.
// Proposals/comments, real interview content/turns/submission evidence and an explicitly fictional
// accounting fixture must come back unchanged. Ends with `docker compose down -v` unless --keep.
// Then, on the same image and port, the quick start (compose.quickstart.yaml as the project
// `<project>-quickstart`, scripts/quick-start-smoke.mjs): no env file, the generated admin
// password signs in, a restart keeps it; not with --keep, whose stack still holds the port.
// Last, passed or failed, the image the run built is removed unless --keep or
// --keep-image.
// Needs Docker with Compose v2, git and Node 24+; no shell, so it runs on Windows too.

import { createHash, randomUUID } from "node:crypto";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { createStack, parseStackArgs, ROOT, removeImage, run } from "./compose-stack.mjs";
import { quickStartSmoke } from "./quick-start-smoke.mjs";

const EXAMPLE = path.join(ROOT, "examples", "muster-fertigung");
/** The folders the image carries below /app/demo: the demo company and its layer. */
export const DEMO_FOLDERS = ["demo-company", "demo-company-layer"];
// The image is the tag this script builds and starts; with --no-build it starts the one there.
export const DEFAULTS = { port: 3999, project: "c4visual-smoke", image: "c4visual:smoke" };

/**
 * compose.yaml's postgres healthcheck: over TCP, which the temporary server of initdb on a fresh
 * volume does not answer (it listens on the Unix socket only).
 */
export const POSTGRES_READY = ["pg_isready", "-h", "127.0.0.1", "-U", "c4visual", "-d", "c4visual"];

export function parseArgs(argv) {
  return parseStackArgs(argv, DEFAULTS);
}

/** The stack under test, created by main(). */
let stack;
/** Requests go to the published port; the public URL is what the server is configured with. */
let base;

/** A compose command; its stderr goes to the console unless `quiet`. */
const compose = (args, { quiet = false, ...extra } = {}) =>
  stack.compose(args, { echo: !quiet, detailLines: 5, ...extra });

/** stdout of a command in a running service container; quiet, with the smoke test's detail. */
const exec = (service, command, extra) =>
  stack.exec(service, command, { detailLines: 5, ...extra });

function check(condition, message) {
  if (!condition) throw new Error(`check failed: ${message}`);
  console.log(`ok   ${message}`);
}

async function request(method, url, { cookie, body, headers = {} } = {}) {
  const response = await fetch(`${base}${url}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { status: response.status, headers: response.headers, text, json };
}

async function login() {
  const response = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(stack.admin),
  });
  check(response.status === 200, "the local admin logs in with the hashed password");
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
}

/** The example workspace as upload files (.c4v, .bpmn, c4visual.json), sorted by path. */
function exampleFiles() {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(c4v|bpmn)$/.test(entry.name) || entry.name === "c4visual.json") {
        const relative = path.relative(EXAMPLE, full).split(path.sep).join("/");
        files.push({ path: relative, content: readFileSync(full, "utf8") });
      }
    }
  };
  walk(EXAMPLE);
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** `severity code` of every row of the README's "Expected diagnostics" table, sorted. */
function expectedDiagnostics() {
  const readme = readFileSync(path.join(EXAMPLE, "README.md"), "utf8");
  return [...readme.matchAll(/^\| (error|warning|info) \| (C4V-[A-Z]+-\d{3}) \|/gm)]
    .map(([, severity, code]) => `${severity} ${code}`)
    .sort();
}

/** `severity code` of every diagnostic of main, sorted. */
async function mainDiagnostics(cookie) {
  const diagnostics = await request("GET", "/api/v1/refs/main/diagnostics", { cookie });
  return diagnostics.json.diagnostics.map((d) => `${d.severity} ${d.code}`).sort();
}

async function waitHealthy() {
  await stack.up({ timeout: 180 });
  const health = await request("GET", "/api/v1/health");
  check(
    health.status === 200 &&
      health.json?.status === "ok" &&
      health.json.repository?.status === "ok" &&
      health.json.repository.writable === true,
    "GET /api/v1/health answers ok with a writable repository",
  );
  check(
    typeof health.json.version === "string" &&
      health.json.version.length > 0 &&
      /^[0-9a-f]{40}$/.test(health.json.commit),
    "health identifies the version and exact source commit",
  );
}

async function checkWebApp() {
  for (const [file, prefix] of [
    ["LICENSE.txt", "MIT License"],
    ["THIRD-PARTY-NOTICES.txt", "C4visual third-party notices"],
  ]) {
    const legal = await request("GET", `/${file}`);
    check(
      legal.status === 200 &&
        /^text\/plain/.test(legal.headers.get("content-type") ?? "") &&
        legal.text.startsWith(prefix),
      `${file} is the real public plain-text notice, never the SPA`,
    );
  }
  for (const [page, lang, heading] of [
    ["de/use/read-the-architecture", "de", "Die Unternehmensarchitektur lesen"],
    ["use/read-the-architecture", "en", "Read the company architecture"],
  ]) {
    const help = await request("GET", `/help/${page}`);
    const policy = help.headers.get("content-security-policy") ?? "";
    check(
      help.status === 200 &&
        /^text\/html/.test(help.headers.get("content-type") ?? "") &&
        help.text.includes(`lang="${lang}"`) &&
        help.text.includes(heading) &&
        help.text.includes('class="VPContent') &&
        !help.text.includes('id="root"'),
      `the ${lang} help is the shipped documentation site, never the SPA`,
    );
    check(
      /; script-src 'self'( 'sha256-[A-Za-z0-9+/]{43}=')+$/.test(policy),
      `the ${lang} help allows only its own inline scripts by hash`,
    );
  }
  const helpImage = /\/help\/assets\/[\w.-]+\.png/.exec(
    (await request("GET", "/help/use/read-the-architecture")).text,
  )?.[0];
  const guideImage = helpImage === undefined ? undefined : await request("GET", helpImage);
  check(
    guideImage?.status === 200 && guideImage.headers.get("content-type") === "image/png",
    "the help serves its shipped guide images",
  );
  for (const missing of [
    "/help/CLAUDE.html",
    "/help/design/README",
    "/help/manifest.json",
    "/help/unknown",
  ]) {
    const result = await request("GET", missing);
    check(result.status === 404, `${missing} is a real missing document, never the SPA`);
  }
  const shell = await request("GET", "/");
  check(
    shell.status === 200 && shell.headers.get("content-type")?.startsWith("text/html"),
    "GET / serves the web app",
  );
  const deepLink = await request("GET", "/r/main/landscape");
  check(deepLink.status === 200 && deepLink.text === shell.text, "a deep link gets the app shell");
  const asset = shell.text.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  const script = asset ? await request("GET", asset) : undefined;
  check(
    script?.status === 200 && script.headers.get("cache-control")?.includes("immutable"),
    `the app's assets are served with long-lived caching (${asset})`,
  );
}

async function checkMcp(cookie) {
  const headers = { accept: "application/json, text/event-stream" };
  const call = {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "get_process_journey", arguments: { process: "o2c" } },
  };
  const anonymous = await request("POST", "/mcp", { body: call, headers });
  check(anonymous.status === 401, "POST /mcp without credentials answers 401");
  const answer = await request("POST", "/mcp?lang=en", { cookie, body: call, headers });
  const journey = JSON.parse(answer.json?.result?.content?.[0]?.text ?? "{}");
  check(
    answer.status === 200 &&
      journey.process?.key === "process:o2c" &&
      journey.flows?.some((flow) => flow.medienbruch === true),
    "MCP get_process_journey(o2c) shows the Medienbruch",
  );
}

async function uploadExample(cookie) {
  const staged = await request("POST", "/api/v1/refs/main/uploads", {
    cookie,
    body: { kind: "files", files: exampleFiles() },
  });
  check(staged.status === 201, "the example workspace stages onto main");
  const committed = await request("POST", `/api/v1/refs/main/uploads/${staged.json.id}/commit`, {
    cookie,
    body: { message: "Smoke test: muster-fertigung" },
  });
  check(committed.status === 200, "the upload commits (git in the container)");
  const actual = await mainDiagnostics(cookie);
  check(
    JSON.stringify(actual) === JSON.stringify(expectedDiagnostics()),
    `main has the README's ${actual.length} expected diagnostics`,
  );
  return committed.json.commit;
}

/**
 * PostgreSQL stops and starts under the running server: health answers 503 meanwhile, and the
 * same server process then answers its first signed-in request (the pool drops its dead
 * connections instead of handing one out).
 */
async function checkDatabaseRestart(cookie) {
  const server = async () =>
    processStart((await exec("c4visual", ["cat", "/proc/1/stat"])).toString());
  const before = await server();
  await compose(["stop", "postgres"]);
  const stopped = await request("GET", "/api/v1/health");
  check(stopped.status === 503, "health answers 503 while PostgreSQL is stopped");
  await stack.up({ services: ["postgres"] });
  const session = await request("GET", "/api/v1/session", { cookie });
  check(
    session.status === 200 && session.json?.role === "admin",
    "the first signed-in request after a PostgreSQL restart is answered",
  );
  const health = await request("GET", "/api/v1/health");
  check(
    health.status === 200 && health.json?.status === "ok" && (await server()) === before,
    "health answers ok again, from the same server process",
  );
}

/** When the process of a `/proc/<pid>/stat` line started, in clock ticks since boot (field 22). */
export function processStart(stat) {
  // The command in brackets may hold spaces: the fields are counted after it, from the third.
  const start = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
  if (!/^\d+$/.test(start ?? "")) throw new Error(`Unexpected /proc stat line ${stat}`);
  return start;
}

async function checkContainer() {
  const uid = (await exec("c4visual", ["id", "-u"])).toString("utf8").trim();
  check(uid !== "0", `the server runs as a non-root user (uid ${uid})`);
  const git = (await exec("c4visual", ["git", "--version"])).toString("utf8").trim();
  const [major, minor] = (git.match(/(\d+)\.(\d+)/) ?? []).slice(1).map(Number);
  check(major > 2 || (major === 2 && minor >= 38), `the image has ${git} (>= 2.38)`);
  // The push mirror verifies TLS against the system CA bundle (ADR-0031): stat fails without it.
  const bundle = (
    await exec("c4visual", ["stat", "-L", "-c", "%s", "/etc/ssl/certs/ca-certificates.crt"])
  )
    .toString("utf8")
    .trim();
  check(Number(bundle) > 0, "the image has the CA bundle (ca-certificates) for the push mirror");
  const hooks = (
    await exec("c4visual", [
      "stat",
      "-c",
      "%a %U %n",
      "/app/git-hooks/pre-receive",
      "/app/git-hooks/post-receive",
      "/app/git-hook.mjs",
    ])
  ).toString("utf8");
  // The script's mode is the build context's (rwxr-xr-x from Windows); it only has to be readable.
  check(
    /^755 root \/app\/git-hooks\/pre-receive\n755 root \/app\/git-hooks\/post-receive\n[0-7]{3} root \/app\/git-hook\.mjs\n$/.test(
      hooks,
    ),
    "the image has the git hooks (wrappers mode 755, the script beside server.mjs, owned by root)",
  );
  const notices = (await exec("c4visual", ["cat", "/app/THIRD-PARTY-NOTICES.txt"])).toString();
  check(
    notices.startsWith("C4visual third-party notices") && /^fastify \d/m.test(notices),
    "the image contains THIRD-PARTY-NOTICES.txt",
  );
}

/** SHA-256 of every file of the demo folders in this checkout, by path below /app/demo. */
export function demoChecksums() {
  const sums = {};
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const relative = path.relative(path.join(ROOT, "examples"), full).split(path.sep).join("/");
        sums[relative] = createHash("sha256").update(readFileSync(full)).digest("hex");
      }
    }
  };
  for (const folder of DEMO_FOLDERS) walk(path.join(ROOT, "examples", folder));
  return sortedObject(sums);
}

/** `sha256sum` output (`<hash>  /app/demo/<path>` per line) by path below /app/demo. */
export function parseChecksums(output) {
  const sums = {};
  for (const line of output.split("\n")) {
    if (line === "") continue;
    const match = /^([0-9a-f]{64}) {2}\/app\/demo\/(.+)$/.exec(line);
    if (match === null) throw new Error(`Unexpected sha256sum line: ${line}`);
    sums[match[2]] = match[1];
  }
  return sortedObject(sums);
}

function sortedObject(record) {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** The image carries the demo company's files unchanged. */
async function checkDemoFiles() {
  const output = await exec("c4visual", [
    "find",
    "/app/demo",
    "-type",
    "f",
    "-exec",
    "sha256sum",
    "{}",
    "+",
  ]);
  const actual = parseChecksums(output.toString("utf8"));
  const expected = demoChecksums();
  check(
    isDeepStrictEqual(actual, expected),
    `the image has the demo company below /app/demo (${Object.keys(expected).length} files of ${DEMO_FOLDERS.join(", ")})`,
  );
  const owner = (await exec("c4visual", ["stat", "-c", "%U", "/app/demo"])).toString().trim();
  check(owner === "root", "the demo files are owned by root (read-only for the server)");
}

/**
 * git on this machine against the stack's git endpoint, with `token` as the HTTP Basic password in
 * a header (so no clone's config holds it), no system or global config (no credential manager),
 * no prompts, never through a proxy, and English remote messages. Resolves with the trimmed stdout.
 */
function gitClient(token) {
  const globalConfig = path.join(stack.work, "gitconfig");
  writeFileSync(globalConfig, "");
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith("GIT_")),
  );
  Object.assign(env, {
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: globalConfig,
    GIT_TERMINAL_PROMPT: "0",
    LANGUAGE: "en",
    NO_PROXY: "127.0.0.1",
    no_proxy: "127.0.0.1",
  });
  const authorization = `Basic ${Buffer.from(`smoke:${token}`).toString("base64")}`;
  return async (cwd, args) => {
    const options = [
      ["credential.helper", ""],
      ["http.extraHeader", `Authorization: ${authorization}`],
      ["user.name", "C4visual Smoke"],
      ["user.email", "smoke@example.com"],
    ].flatMap(([name, value]) => ["-c", `${name}=${value}`]);
    const result = await run("git", [...options, ...args], { cwd, env, detailLines: 10 });
    return result.stdout.toString("utf8").trim();
  };
}

/**
 * Git access (ADR-0024, docs/operate/git-and-mirror.md "Git access"): an API token, a clone of
 * main, one pushed commit (a comment line, so the gate finds no new error) that passes the hooks
 * in the read-only container, and a fetch of it into an empty repository. Returns the pushed
 * commit.
 */
async function gitPush(cookie, uploaded) {
  const created = await request("POST", "/api/v1/api-tokens", {
    cookie,
    body: { name: "Smoke test", expiresInDays: 1, scopes: ["read", "propose", "commit"] },
  });
  check(created.status === 201, "the admin creates an API token for git");
  const git = gitClient(created.json.token);
  const remote = `${base}/git/c4visual.git`;

  await git(stack.work, ["clone", "--quiet", remote, "clone"]);
  const clone = path.join(stack.work, "clone");
  check(
    (await git(clone, ["rev-parse", "HEAD"])) === uploaded,
    "git clone over HTTP gets main at the uploaded commit",
  );

  appendFileSync(path.join(clone, "catalog", "actors.c4v"), "\n// Smoke test: a pushed commit\n");
  await git(clone, ["commit", "--quiet", "-am", "Smoke test: a push"]);
  const pushed = await git(clone, ["rev-parse", "HEAD"]);
  await git(clone, ["push", "--quiet", "origin", "main"]);
  const refs = await request("GET", "/api/v1/refs", { cookie });
  check(
    refs.json?.refs?.some((ref) => ref.name === "main" && ref.commit === pushed),
    "git push moves main: the hooks run in the read-only container and accept the commit",
  );
  check(
    JSON.stringify(await mainDiagnostics(cookie)) === JSON.stringify(expectedDiagnostics()),
    "the pushed main keeps the README's expected diagnostics",
  );

  const fetched = path.join(stack.work, "fetched");
  await git(stack.work, ["init", "--quiet", "fetched"]);
  await git(fetched, ["fetch", "--quiet", remote, "main"]);
  check(
    (await git(fetched, ["rev-parse", "FETCH_HEAD"])) === pushed,
    "git fetch gets the pushed commit",
  );
  return pushed;
}

/**
 * Change proposals (ADR-0023) for the backup to carry: one open with a comment (its branch
 * `proposal/<n>`, the comment in `proposal_comments`) and one declined (its head kept under
 * `refs/archive/proposal/<n>`, its status and reason in `proposals` and `proposal_events`).
 * Returns what the restore must bring back.
 */
async function createProposals(cookie, main) {
  const propose = async (title, path) => {
    const created = await request("POST", "/api/v1/proposals", {
      cookie,
      body: {
        title,
        target: "main",
        baseCommit: main,
        origin: "editor",
        changes: { upsert: [{ path, content: `// ${title}\n` }] },
      },
    });
    check(
      created.status === 201 && created.json?.status === "open",
      `proposal #${created.json?.number} "${title}" is created on main`,
    );
    return created.json;
  };
  const open = await propose("Smoke test: an open proposal", "catalog/smoke-open.c4v");
  const comment = "Smoke test: bitte prüfen";
  const commented = await request("POST", `/api/v1/proposals/${open.number}/comments`, {
    cookie,
    body: { body: comment },
  });
  check(commented.status === 201, `#${open.number} gets a comment`);

  const toDecline = await propose("Smoke test: a declined proposal", "catalog/smoke-declined.c4v");
  const reason = "Smoke test: abgelehnt";
  const declined = await request("POST", `/api/v1/proposals/${toDecline.number}/decline`, {
    cookie,
    body: { reason },
  });
  check(
    declined.status === 200 && declined.json?.status === "declined",
    `#${toDecline.number} is declined`,
  );
  const archiveRef = `refs/archive/proposal/${toDecline.number}`;
  check(
    (await archivedHead(archiveRef)) === toDecline.head,
    `the declined head is archived under ${archiveRef}`,
  );
  return {
    open: { number: open.number, ref: open.ref, head: open.head, comment },
    declined: { number: toDecline.number, head: toDecline.head, archiveRef, reason },
  };
}

/** Execute bounded fixture SQL only in this stack's disposable database. */
async function fixtureSql(sql) {
  return (
    await exec(
      "postgres",
      ["psql", "-X", "-v", "ON_ERROR_STOP=1", "-Atq", "-U", "c4visual", "-d", "c4visual"],
      {
        input: Buffer.from(sql, "utf8"),
      },
    )
  )
    .toString("utf8")
    .trim();
}
const sqlString = (value) => `'${String(value).replaceAll("'", "''")}'`;

async function aiPolicy(cookie, enabled) {
  const current = await request("GET", "/api/v1/admin/ai", { cookie });
  check(current.status === 200, "the session admin can read AI policy");
  if (enabled === undefined) return current.json;
  const changed = await request("PUT", "/api/v1/admin/ai", {
    cookie,
    body: { ...current.json.settings, enabled },
  });
  check(changed.status === 200, "the session admin can update nonsecret AI policy");
  return changed.json;
}

async function checkKeylessAi(cookie) {
  const policy = await aiPolicy(cookie);
  const identity = await request("GET", "/api/v1/identity", { cookie });
  check(
    policy.settings.enabled === false &&
      policy.keyConfigured === false &&
      policy.aiAvailable === false &&
      policy.availability === "disabled" &&
      identity.status === 200 &&
      identity.json.aiAvailable === false,
    "AI starts disabled without a key, while admin settings and identity remain reachable",
  );
  const missing = await aiPolicy(cookie, true);
  check(
    missing.keyConfigured === false &&
      missing.aiAvailable === false &&
      missing.availability === "missing_key",
    "enablement alone cannot make a missing key available",
  );
  const refused = await request("POST", "/api/v1/interview-invitations", {
    cookie,
    body: { userId: identity.json.user.id, department: "org:vertrieb" },
  });
  check(
    refused.status === 503 && refused.json?.details?.reason === "missing_key",
    "an invitation is refused without a key",
  );
  await aiPolicy(cookie, false);
  return identity.json.user.id;
}

/** Real deterministic draft/consent/submit; no turn/count/generation endpoint is called. */
async function createInterviewData(cookie, userId) {
  const originalEnv = readFileSync(stack.envFile);
  try {
    appendFileSync(stack.envFile, "ANTHROPIC_API_KEY=fictional-smoke-no-provider-call\n");
    await waitHealthy();
    const configured = await aiPolicy(cookie);
    check(
      configured.keyConfigured === true && configured.settings.enabled === false,
      "the owned smoke-only fictional key does not enable AI by itself",
    );
    await aiPolicy(cookie, true);
    const draft = async (department, id) => {
      const invitation = await request("POST", "/api/v1/interview-invitations", {
        cookie,
        body: { userId, department },
      });
      check(invitation.status === 201, "an actual known account receives a smoke interview");
      const interviewId = invitation.json.invitation.id;
      const begun = await request("POST", `/api/v1/interviews/${interviewId}/begin`, {
        cookie,
        body: { noticeVersion: configured.dataNotice.version },
      });
      check(begun.status === 200, "the participant explicitly accepts the data notice");
      const acquired = await request("POST", `/api/v1/interviews/${interviewId}/writer`, {
        cookie,
        body: { takeover: false },
      });
      check(
        acquired.status === 200 && acquired.json.writable && acquired.json.writer,
        "the participant acquires real SQL writer ownership",
      );
      const writer = acquired.json.writer,
        requestId = randomUUID();
      const corrected = await request("POST", `/api/v1/interviews/${interviewId}/draft`, {
        cookie,
        body: {
          writer,
          revision: 0,
          requestId,
          operations: [{ op: "addRole", department, id, name: "Smoke interview role" }],
        },
      });
      check(
        corrected.status === 200 &&
          corrected.json.preview?.elements.some(
            (element) => element.key === `role:${department.slice(4)}.${id}`,
          ),
        "the actual worker accepts the deterministic own-department draft",
      );
      return { id: interviewId, writer, revision: corrected.json.revision, requestId };
    };
    const submitted = await draft("org:vertrieb", "smoke_interview");
    const paused = await draft("org:einkauf", "smoke_interview_paused");
    const pause = await request("POST", `/api/v1/interviews/${paused.id}/pause`, {
      cookie,
      body: { writer: paused.writer },
    });
    check(pause.status === 200, "a second real accepted draft is paused for restore coverage");
    await aiPolicy(cookie, false);
    const prepared = await request(
      "POST",
      `/api/v1/interviews/${submitted.id}/confirmation/prepare`,
      {
        cookie,
        body: { writer: submitted.writer, revision: submitted.revision },
      },
    );
    check(
      prepared.status === 200 && prepared.json.confirmedAt === null,
      "AI-off deterministic review prepares an actual frozen draft",
    );
    const consent = {
      writer: submitted.writer,
      revision: prepared.json.revision,
      confirmationId: prepared.json.id,
      confirmationHash: prepared.json.confirmationHash,
    };
    const confirmed = await request("POST", `/api/v1/interviews/${submitted.id}/confirmation`, {
      cookie,
      body: { ...consent, accepted: true },
    });
    check(
      confirmed.status === 200 && confirmed.json.confirmedAt !== null,
      "the smoke participant explicitly confirms the exact prepared version",
    );
    const sent = await request("POST", `/api/v1/interviews/${submitted.id}/submit`, {
      cookie,
      body: consent,
    });
    check(
      sent.status === 200 && sent.json.state === "submitted",
      "AI-off deterministic submit creates a real completed proposal receipt",
    );
    const receipt = sent.json;
    check(
      (await archivedHead(`refs/heads/proposal/${receipt.proposalNumber}`)) === receipt.commit,
      "the actual interview proposal ref matches its completed receipt",
    );
    const data = { submitted, paused, receipt, userId };
    // Deliberately fictional accounting fixture, not provider usage: every counter is coherent.
    const callId = randomUUID(),
      month = new Date().toISOString().slice(0, 7);
    const hash = createHash("sha256").update("fictional smoke backup accounting").digest("hex");
    const existing = JSON.parse(
      await fixtureSql(`SELECT jsonb_build_object('calls',
      (SELECT count(*) FROM ai_budget_calls), 'months', (SELECT count(*) FROM ai_monthly_usage),
      'interviews', (SELECT count(*) FROM ai_interview_usage));`),
    );
    check(
      existing.calls === 0 && existing.months === 0 && existing.interviews === 0,
      "deterministic smoke drafting made no provider-accounting calls",
    );
    await fixtureSql(`BEGIN;
      INSERT INTO ai_monthly_usage(month,consumed_tokens,reserved_tokens) VALUES (${sqlString(month)},419,0);
      INSERT INTO ai_interview_usage(interview_id,consumed_tokens,reserved_tokens) VALUES (${sqlString(paused.id)},419,0);
      INSERT INTO ai_budget_calls(id,interview_id,month,model,request_hash,estimated_input_tokens,
        maximum_output_tokens,reserved_tokens,interview_limit,monthly_limit,state,charged_tokens,
        overshoot_tokens,created_at,expires_at)
      SELECT ${sqlString(callId)},${sqlString(paused.id)},${sqlString(month)},settings->>'model',
        ${sqlString(hash)},100,53,419,(settings->>'interviewTokenLimit')::bigint,
        (settings->>'monthlyTokenLimit')::bigint,'unknown',419,0,now()-interval '11 minutes',
        now()-interval '1 minute' FROM ai_settings WHERE id=1;
      COMMIT;`);
    data.callId = callId;
    data.month = month;
    data.snapshot = await interviewSnapshot(data);
    check(
      data.snapshot.interviews.length === 2 &&
        data.snapshot.sessions.length === 2 &&
        data.snapshot.sessions.every((row) => row.content.operations.length === 1) &&
        data.snapshot.attempt.state === "completed" &&
        data.snapshot.attempt.proposal_number === receipt.proposalNumber &&
        data.snapshot.attempt.proposal_commit === receipt.commit &&
        data.snapshot.evidence.commit === receipt.commit &&
        data.snapshot.operations.length === 1 &&
        data.snapshot.turns.length === 2 &&
        data.snapshot.turns.every((turn) => turn.status === "complete") &&
        data.snapshot.call.state === "unknown" &&
        data.snapshot.call.charged_tokens === 419,
      "backup prerequisites contain real session/turn/consent/submission evidence and one fictional ledger row",
    );
    return data;
  } finally {
    // The restore starts with no provider key. The original secret file is never read or changed.
    writeFileSync(stack.envFile, originalEnv);
  }
}

/** Compare complete sensitive content in memory, never in logs; omit only volatile ownership. */
async function interviewSnapshot(data) {
  const ids = [data.submitted.id, data.paused.id].map(sqlString).join(",");
  const attempt = sqlString(data.receipt.attemptId),
    number = data.receipt.proposalNumber;
  return JSON.parse(
    await fixtureSql(`SELECT jsonb_build_object(
    'settings',(SELECT settings FROM ai_settings WHERE id=1),
    'interviews',(SELECT jsonb_agg(to_jsonb(i)-'updated_at' ORDER BY id) FROM interviews i WHERE id IN (${ids})),
    'sessions',(SELECT jsonb_agg(to_jsonb(s)-'lease_hash'-'lease_expires_at' ORDER BY interview_id)
      FROM interview_sessions s WHERE interview_id IN (${ids})),
    'attempt',(SELECT to_jsonb(a)-'execution_token_hash'-'execution_expires_at'
      FROM interview_submission_attempts a WHERE id=${attempt}),
    'evidence',(SELECT to_jsonb(e) FROM interview_proposal_evidence e WHERE attempt_id=${attempt}),
    'operations',(SELECT jsonb_agg(to_jsonb(o) ORDER BY commit) FROM proposal_operations o WHERE number=${number}),
    'turns',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM interview_turns t WHERE interview_id IN (${ids})),
    'call',(SELECT to_jsonb(c) FROM ai_budget_calls c WHERE id=${sqlString(data.callId)}),
    'monthly',(SELECT to_jsonb(m) FROM ai_monthly_usage m WHERE month=${sqlString(data.month)}),
    'usage',(SELECT to_jsonb(u) FROM ai_interview_usage u WHERE interview_id=${sqlString(data.paused.id)})
  );`),
  );
}

async function checkRestoredInterviews(cookie, data) {
  const snapshot = await interviewSnapshot(data);
  check(
    isDeepStrictEqual(snapshot, data.snapshot),
    "restore: real interview content/consent/turn IDs/submission evidence and fictional ledger balances are identical",
  );
  const policy = await aiPolicy(cookie);
  check(
    policy.settings.enabled === false &&
      policy.keyConfigured === false &&
      policy.aiAvailable === false &&
      policy.availability === "disabled",
    "restore: AI remains disabled without a key and its admin settings work",
  );
  for (let retry = 0; retry < 2; retry++) {
    const receipt = await request("GET", `/api/v1/interviews/${data.submitted.id}/submission`, {
      cookie,
    });
    check(
      receipt.status === 200 && isDeepStrictEqual(receipt.json, data.receipt),
      "restore: repeated authoritative reads return the same real completed receipt",
    );
  }
  const paused = await request("GET", `/api/v1/interviews/${data.paused.id}`, { cookie });
  check(
    paused.status === 200 &&
      paused.json?.invitation?.status === "paused" &&
      paused.json.aiAvailable === false &&
      paused.json.session?.revision === data.paused.revision,
    "restore: the actual paused own interview remains reachable with AI off",
  );
  check(
    (await archivedHead(`refs/heads/proposal/${data.receipt.proposalNumber}`)) ===
      data.receipt.commit,
    "restore: the actual submitted proposal's Git ref is unchanged",
  );
}

/** The commit an archive ref of the stack's repository holds. */
async function archivedHead(ref) {
  const head = await exec("c4visual", ["git", "-C", "/data/repo", "rev-parse", "--verify", ref]);
  return head.toString("utf8").trim();
}

/**
 * The files the backup of docs/operate/backup.md writes on `day` (`date +%F`, YYYY-MM-DD)
 * and its restore reads through `BUNDLE` and `DUMP`.
 */
export function backupFiles(day) {
  return { bundle: `c4visual-repo-${day}.bundle`, dump: `c4visual-db-${day}.dump` };
}

/** Today in local time as YYYY-MM-DD, what `date +%F` prints. */
function today() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Same Compose named repo volume, read-only for the stopped-app backup helper. */
export const READ_ONLY_BACKUP_OVERRIDE = `services:
  c4visual:
    volumes:
      - type: volume
        source: repo
        target: /data/repo
        read_only: true
`;
export function backupHelperArgs(override, command) {
  return [
    "-f",
    path.join(ROOT, "compose.yaml"),
    "-f",
    override,
    "run",
    "--rm",
    "--no-deps",
    "-T",
    "c4visual",
    ...command,
  ];
}
export function backupBundleArgs(override) {
  return backupHelperArgs(override, ["git", "-C", "/data/repo", "bundle", "create", "-", "--all"]);
}

/** Whether `file` exists and is not empty, the restore's `test -s`. */
function nonEmpty(file) {
  return existsSync(file) && statSync(file).size > 0;
}

/** `<commit> <ref>` of every ref a git bundle lists (its header, before the first empty line). */
export function bundleRefs(bundle) {
  const end = bundle.indexOf("\n\n");
  const header = bundle.toString("latin1", 0, end === -1 ? bundle.length : end);
  return header.split("\n").filter((line) => /^[0-9a-f]{40,64} refs\//.test(line));
}

/**
 * After the restore: the proposal list (numbers, statuses, heads, comment counts), the declined
 * one's archived head and reason, and the open one's comment.
 */
async function checkRestoredProposals(cookie, proposals, interview) {
  const { open, declined } = proposals;
  const list = await request("GET", "/api/v1/proposals", { cookie });
  const listed = (list.json?.proposals ?? []).map((p) => [
    p.number,
    p.status,
    p.head,
    p.commentCount,
  ]);
  check(
    list.status === 200 &&
      JSON.stringify(listed) ===
        JSON.stringify([
          [interview.receipt.proposalNumber, "open", interview.receipt.commit, 0],
          [declined.number, "declined", declined.head, 0],
          [open.number, "open", open.head, 1],
        ]),
    "restore: the proposal list has the open and the declined proposal with their heads",
  );
  check(
    (await archivedHead(declined.archiveRef)) === declined.head,
    `restore: ${declined.archiveRef} holds the declined head`,
  );
  const detail = await request("GET", `/api/v1/proposals/${declined.number}`, { cookie });
  check(
    detail.json?.events?.some((e) => e.type === "declined" && e.reason === declined.reason),
    `restore: #${declined.number}'s timeline has the decline with its reason`,
  );
  const comments = await request("GET", `/api/v1/proposals/${open.number}/comments`, { cookie });
  check(
    comments.status === 200 &&
      comments.json?.comments?.length === 1 &&
      comments.json.comments[0].body === open.comment,
    `restore: #${open.number}'s comment is back`,
  );
}

/**
 * The backup and restore of docs/operate/backup.md, into fresh volumes: main, the
 * proposals of {@link createProposals} and the session from before the backup come back.
 */
async function backupAndRestore(cookie, commit, proposals, interview) {
  // Quiesce all application writes before taking the matching Git/SQL pair.
  await compose(["stop", "c4visual"]);
  const override = path.join(stack.work, "backup-readonly.yaml");
  writeFileSync(override, READ_ONLY_BACKUP_OVERRIDE);
  const readOnly = await compose(
    backupHelperArgs(override, [
      "node",
      "-e",
      `const fs=require('node:fs');const mount=fs.readFileSync('/proc/mounts','utf8').split(String.fromCharCode(10)).map(line=>line.split(' ')).find(parts=>parts[1]==='/data/repo');if(!mount||!mount[3].split(',').includes('ro'))process.exit(1);console.log('repo-mounted-read-only');`,
    ]),
  );
  check(
    readOnly.stdout.toString("utf8").trim() === "repo-mounted-read-only",
    "backup: the stopped-app helper actually mounts the same repository read-only",
  );
  // Actual server, actual read-only repo mount, same reachable PostgreSQL. It must distinguish
  // repository access from database readiness without a write probe. Stop it before the pair.
  const databaseReady = (await exec("postgres", POSTGRES_READY)).toString("utf8").trim();
  check(
    databaseReady.endsWith("accepting connections"),
    "health: PostgreSQL answers before the read-only repository probe",
  );
  const healthProbe = await compose(
    backupHelperArgs(override, [
      "node",
      "--input-type=module",
      "-e",
      `
    import { spawn } from 'node:child_process';
    import { once } from 'node:events';
    const child = spawn(process.execPath, ['server.mjs'], { stdio: ['ignore', 'inherit', 'inherit'] });
    const exited = once(child, 'exit');
    try {
      const deadline = Date.now() + 60000;
      let answer;
      while (Date.now() < deadline) {
        if (child.exitCode !== null) throw new Error('read-only repository server exited before health answered');
        try {
          const response = await fetch('http://127.0.0.1:3000/api/v1/health', { signal: AbortSignal.timeout(5000) });
          answer = { status: response.status, body: await response.json() };
          break;
        } catch { await new Promise(resolve => setTimeout(resolve, 100)); }
      }
      if (answer?.status !== 503 || answer.body.code !== 'service_unavailable' || answer.body.message !== 'Repository unavailable') {
        throw new Error('read-only repository health did not report repository unavailable: ' + JSON.stringify(answer));
      }
      console.log('health-repository-read-only-503');
    } finally {
      child.kill('SIGTERM');
      await exited;
    }
  `,
    ]),
  );
  check(
    healthProbe.stdout.toString("utf8").includes("health-repository-read-only-503"),
    "health: a real read-only repository returns 503 while PostgreSQL remains reachable",
  );
  const { stdout: bundle } = await compose(backupBundleArgs(override));
  const dump = await exec("postgres", ["pg_dump", "-U", "c4visual", "-d", "c4visual", "-Fc"]);

  const day = today();
  const pair = mkdtempSync(path.join(stack.work, `${day}.`));
  const files = backupFiles(day);
  const BUNDLE = path.join(pair, files.bundle);
  const DUMP = path.join(pair, files.dump);
  writeFileSync(BUNDLE, bundle);
  writeFileSync(DUMP, dump);
  check(
    bundle.toString("latin1", 0, 16).startsWith("# v") && dump.toString("latin1", 0, 5) === "PGDMP",
    `backup: git bundle (${bundle.length} bytes) and pg_dump (${dump.length} bytes)`,
  );
  const listed = bundleRefs(bundle);
  check(
    listed.includes(`${proposals.open.head} refs/heads/${proposals.open.ref}`) &&
      listed.includes(`${proposals.declined.head} ${proposals.declined.archiveRef}`),
    `backup: the bundle lists refs/heads/${proposals.open.ref} and ${proposals.declined.archiveRef}`,
  );

  // Restore to a new project with the same secrets. Keep the source volumes through verification.
  check(
    nonEmpty(BUNDLE) && nonEmpty(DUMP),
    `restore: ${files.bundle} and ${files.dump} exist and are not empty`,
  );
  const source = stack;
  stack = createStack({
    project: `${source.project}-restore-${randomUUID().slice(0, 8)}`,
    image: source.image,
    port: source.port,
    publicUrl: source.publicUrl,
    secrets: { adminPassword: source.admin.password },
  });
  copyFileSync(source.envFile, stack.envFile);
  // Fresh volumes: initdb runs again. `up --wait` waits for the healthcheck (over TCP); ask once
  // more, so pg_restore never meets the temporary server shutting down.
  await stack.up({ services: ["postgres"] });
  const ready = (await exec("postgres", POSTGRES_READY)).toString("utf8").trim();
  check(ready.endsWith("accepting connections"), `restore: postgres answers over TCP (${ready})`);
  await compose(
    [
      "exec",
      "-T",
      "postgres",
      "pg_restore",
      "--exit-on-error",
      "--single-transaction",
      "-U",
      "c4visual",
      "-d",
      "c4visual",
    ],
    {
      input: readFileSync(DUMP),
      quiet: true,
    },
  );
  await compose(
    [
      "run",
      "--rm",
      "--no-deps",
      "-T",
      "c4visual",
      "sh",
      "-c",
      'cat > /tmp/repo.bundle && git init --bare -q -b main /data/repo && git -C /data/repo fetch -q /tmp/repo.bundle "+refs/*:refs/*"',
    ],
    { input: readFileSync(BUNDLE), quiet: true },
  );
  await waitHealthy();
  const refs = await request("GET", "/api/v1/refs", { cookie });
  check(
    refs.status === 200 &&
      refs.json.refs.some((ref) => ref.name === "main" && ref.commit === commit),
    "restore: main is back at the same commit, and the session from before the backup is valid",
  );
  await checkRestoredProposals(cookie, proposals, interview);
  await checkRestoredInterviews(cookie, interview);
  const original = await source.compose(
    backupHelperArgs(override, [
      "git",
      "-C",
      "/data/repo",
      "rev-parse",
      "--verify",
      "refs/heads/main",
    ]),
  );
  check(
    original.stdout.toString("utf8").trim() === commit,
    "restore: the source Git volume retains its original main",
  );
  const count = await source.exec("postgres", [
    "psql",
    "-U",
    "c4visual",
    "-d",
    "c4visual",
    "-Atc",
    "select count(*) from proposals",
  ]);
  check(
    Number(count.toString("utf8").trim()) > 0,
    "restore: the source database retains its proposals",
  );
}

async function main(options) {
  stack = createStack({
    project: options.project,
    image: options.image,
    port: options.port,
    version: "smoke",
    publicUrl: `http://localhost:${options.port}`,
  });
  base = stack.baseUrl;
  const source = stack;
  let failed = false;
  try {
    if (options.build) {
      console.log(`Building ${stack.image} ...`);
      await stack.build({ echo: true, detailLines: 5 });
    }
    await stack.hashAdmin({ detailLines: 5 });
    // Fresh volumes: a stack left over by --keep or an interrupted run keeps PostgreSQL
    // initialised with that run's password, which this run's new env file no longer holds.
    await stack.down();
    console.log(`Starting compose project ${stack.project} on ${stack.publicUrl} ...`);
    await waitHealthy();
    await checkWebApp();
    const cookie = await login();
    const uploaded = await uploadExample(cookie);
    const userId = await checkKeylessAi(cookie);
    await checkMcp(cookie);
    await checkContainer();
    await checkDemoFiles();
    await checkDatabaseRestart(cookie);
    const pushed = await gitPush(cookie, uploaded);
    const proposals = await createProposals(cookie, pushed);
    const interview = await createInterviewData(cookie, userId);
    await backupAndRestore(cookie, pushed, proposals, interview);
    console.log("Docker smoke test passed.");
  } catch (error) {
    failed = true;
    console.error(`\n${error instanceof Error ? error.message : error}`);
    const logs = await stack.logs({ tail: 50 });
    if (logs) console.error(`\n--- docker compose logs ---\n${logs}`);
  } finally {
    if (source !== stack) {
      await source.remove().catch((error) => console.error(error.message));
      source.dispose();
    }
    if (options.keep) {
      const { project, publicUrl, admin } = stack;
      console.log(`Kept ${project} at ${publicUrl} (admin password ${admin.password}). Remove it:`);
      console.log(`  ${stack.downCommand}`);
    } else {
      // The stack and its volumes; the image still serves the quick start below.
      await stack.remove().catch((error) => console.error(error.message));
      stack.dispose();
    }
  }
  if (!failed && !options.keep) {
    // The quick start (docs/getting-started/quick-start.md) on the image just tested, once the port is free.
    const quickStart = { ...options, project: `${options.project}-quickstart` };
    await quickStartSmoke(quickStart).catch((error) => {
      failed = true;
      console.error(`\n${error instanceof Error ? error.message : error}`);
    });
  }
  // Nothing of the run stays in Docker: the image it built goes last, passed or failed.
  // With --no-build the image is someone else's and stays.
  if (!options.keep && options.build && !options.keepImage) await removeImage(options.image);
  return failed ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Ctrl+C reaches Docker directly; this process stays to tear the stack down.
  process.on("SIGINT", () => console.error("\nInterrupted: stopping the stack ..."));
  process.exitCode = await main(parseArgs(process.argv.slice(2)));
}
