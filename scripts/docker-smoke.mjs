// Smoke test of the Docker deployment (compose.yaml, Dockerfile), run by CI and locally:
//
//   pnpm docker-smoke [--port <n>] [--project <name>] [--image <tag>] [--no-build] [--keep]
//                     [--keep-image] [--upgrade-from <tested|previous|version,…>]
//
// Builds both images (default tags c4visual:smoke and c4visual-knowledge:smoke), starts the stack as a compose project (default
// `c4visual-smoke`) with a throwaway configuration (random secrets, the local admin with a hash
// from hash-password.mjs; scripts/compose-stack.mjs, shared with scripts/e2e.mjs), and checks:
// health, the web app (shell, deep link, an asset), the MCP endpoint, a login, an upload of
// examples/muster-fertigung with the README's diagnostics and the texts of its documents (listed on
// main with git's blob ids, each read back unchanged), the container (non-root, git, the git
// hooks, third-party notices, the demo company's files below /app/demo), a PostgreSQL restart under
// the running server (503 meanwhile, then the first signed-in request), git over HTTP with an API
// token (clone, push one commit to main through the hooks of the read-only container, fetch it),
// the optional knowledge container, switched on (scripts/knowledge-smoke.mjs), a search by meaning through it, and its search
// model by itself, which has to reach nobody (scripts/search-model-smoke.mjs),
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
// Last, passed or failed, the images the run built are removed unless --keep or
// --keep-image.
//
// With --upgrade-from it tests an upgrade instead (project `<project>-upgrade`), from one release after
// the other: the released image, started from its tag's compose.yaml, is filled through its own API with
// the same seeding (the tag's example, a local account, an API token, proposals with a comment,
// interviews) plus an interview whose submission stopped halfway, a stored value stream report and the
// rest of the app data (scripts/upgrade-data.mjs). Then this checkout's image and compose.yaml start on
// the same volumes: every stored row and ref has to be unchanged once the work of the first start is
// done, everything usable, and the log without an error. The same env file starts no knowledge container and
// names no image of it, and with C4V_TRUST_PROXY set to the gateway of the network `default`, as the guide
// says, the log shows the same client address as before; then the container is switched on, does a job, and
// is switched off again as the guide says, with every row and ref still there. `previous` is the newest published release
// before this checkout, `tested` that one and the last of each earlier minor down to the oldest
// tested release, both from CHANGELOG.md (scripts/upgrade-from.mjs). No provider call in either mode.
// Needs Docker with Compose v2, git and Node 24+; no shell, so it runs on Windows too.

import { createHash, randomBytes, randomUUID } from "node:crypto";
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
import { checkKnowledge as checkKnowledgeContainer, knowledgeImageOf } from "./knowledge-smoke.mjs";
import { quickStartSmoke } from "./quick-start-smoke.mjs";
import { checkSearchModel } from "./search-model-smoke.mjs";
import {
  checkAppData,
  checkKnowledge,
  differingTables,
  errorLines,
  FILLED_AT_START,
  lostRows,
  readTables,
  seedAppData,
  seedKnowledge,
  unseededTables,
} from "./upgrade-data.mjs";
import {
  holds,
  olderThan,
  releaseFiles,
  releaseImage,
  resolveUpgradeVersions,
  upgradeVersions,
  withImage,
} from "./upgrade-from.mjs";

/** The example workspace the test uploads: this checkout's, or the old release's in an upgrade. */
let example = path.join(ROOT, "examples", "muster-fertigung");
/** The folders the image carries below /app/demo: the demo company and its layer. */
export const DEMO_FOLDERS = ["demo-company", "demo-company-layer"];
// The image is the tag this script builds and starts; with --no-build it starts the one there. The knowledge
// container's is named after it (`knowledgeImageOf`).
export const DEFAULTS = { port: 3999, project: "c4visual-smoke", image: "c4visual:smoke" };

/**
 * compose.yaml's postgres healthcheck: over TCP, which the temporary server of initdb on a fresh
 * volume does not answer (it listens on the Unix socket only).
 */
export const POSTGRES_READY = ["pg_isready", "-h", "127.0.0.1", "-U", "c4visual", "-d", "c4visual"];

export function parseArgs(argv) {
  const at = argv.indexOf("--upgrade-from");
  if (at === -1) return parseStackArgs(argv, DEFAULTS);
  const options = parseStackArgs([...argv.slice(0, at), ...argv.slice(at + 2)], DEFAULTS);
  return { ...options, upgradeFrom: upgradeVersions(argv[at + 1]) };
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

/** An OAuth endpoint's answer to a form, as an MCP client sends it. */
async function form(url, fields) {
  const answer = await fetch(`${base}${url}`, {
    method: "POST",
    body: new URLSearchParams(fields),
  });
  return answer.json();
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

/**
 * The text of a document by its place (spec §3), `isDocumentPath` of packages/model, which a script
 * cannot import. The README in the example's root is none.
 */
const DOCUMENT_PATH = /^(?:catalog|departments\/[A-Za-z_][A-Za-z0-9_]*)\/(?:[^/]+\/)*[^/]+\.md$/;

/**
 * The example workspace as upload files (.c4v, .bpmn, c4visual.json and the texts of documents),
 * sorted by path.
 */
export function exampleFiles(folder = example) {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const relative = path.relative(folder, full).split(path.sep).join("/");
      if (entry.isDirectory()) walk(full);
      else if (
        /\.(c4v|bpmn)$/.test(entry.name) ||
        entry.name === "c4visual.json" ||
        DOCUMENT_PATH.test(relative)
      ) {
        files.push({ path: relative, content: readFileSync(full, "utf8") });
      }
    }
  };
  walk(folder);
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** `severity code` of every row of the README's "Expected diagnostics" table, sorted. */
function expectedDiagnostics() {
  const readme = readFileSync(path.join(example, "README.md"), "utf8");
  return [...readme.matchAll(/^\| (error|warning|info) \| (C4V-[A-Z]+-\d{3}) \|/gm)]
    .map(([, severity, code]) => `${severity} ${code}`)
    .sort();
}

/** `severity code` of every diagnostic of main, sorted. */
async function mainDiagnostics(cookie) {
  const diagnostics = await request("GET", "/api/v1/refs/main/diagnostics", { cookie });
  return diagnostics.json.diagnostics.map((d) => `${d.severity} ${d.code}`).sort();
}

/** How often {@link checkPublishedPort} starts the container: one wrong start in seven would show with 95 %. */
const PORT_STARTS = 20;

/**
 * The server is in two networks, and `C4V_TRUST_PROXY` names the gateway of `default`. With a second ordinary
 * network Docker let the port come in through that one now and then (Engine 29.10: 7 of 50 starts), so the
 * service is started many times, with a small program in place of the server that says who asked and where its
 * own way out leads.
 */
async function checkPublishedPort() {
  const name = `${stack.project}-port`;
  const program = `
    const [, , hex] = require("node:fs").readFileSync("/proc/net/route", "utf8").split("\\n")
      .map((line) => line.split("\\t")).find((parts) => parts[1] === "00000000");
    const way = hex.match(/../g).reverse().map((part) => parseInt(part, 16)).join(".");
    require("node:http").createServer((request, response) =>
      response.end(JSON.stringify([request.socket.remoteAddress.replace("::ffff:", ""), way])),
    ).listen(3000);`;
  const service = ["--detach", "--no-deps", "--service-ports", "--name", name, "c4visual"];
  const seen = new Set();
  let gateway;
  for (let start = 0; start < PORT_STARTS; start++) {
    await compose(["run", ...service, "node", "-e", program], { quiet: true });
    try {
      gateway ??= await defaultGateway(stack.project);
      let answer;
      for (let tries = 0; answer === undefined && tries < 50; tries++) {
        answer = await fetch(base)
          .then((response) => response.text())
          .catch(() => new Promise((resolve) => setTimeout(resolve, 100)));
      }
      seen.add(answer);
    } finally {
      await run("docker", ["rm", "--force", name]);
    }
  }
  check(
    seen.size === 1 && seen.has(JSON.stringify([gateway, gateway])),
    `the port comes in and the server goes out through the network default, ${PORT_STARTS} starts out of ${PORT_STARTS} (${[...seen].join(" ")})`,
  );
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
  return health.json;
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

/** The blob ids of a commit's files by path, from `git ls-tree -r -z`. */
export function parseBlobIds(output) {
  const entries = output.split("\0").filter(Boolean);
  return new Map(
    entries.map((entry) => {
      const [, id, file] = /^\d+ blob ([0-9a-f]{40})\t([\s\S]+)$/.exec(entry) ?? [];
      if (id === undefined) throw new Error(`Unexpected git ls-tree entry ${entry}`);
      return [file, id];
    }),
  );
}

/**
 * main has exactly the documents of `files`: listed as readable with the id git gave each blob, and
 * each text read back as it was uploaded. Nothing to check for an example without documents, as in
 * the releases before spec 1.6, whose servers list none.
 */
async function checkDocuments(cookie, files) {
  const documents = files.filter((file) => DOCUMENT_PATH.test(file.path));
  if (documents.length === 0) return;
  const tree = await exec("c4visual", ["git", "-C", "/data/repo", "ls-tree", "-r", "-z", "main"]);
  const blobs = parseBlobIds(tree.toString("utf8"));
  const workspace = await request("GET", "/api/v1/refs/main/workspace", { cookie });
  check(
    isDeepStrictEqual(
      workspace.json?.documents,
      documents.map((document) => ({ path: document.path, id: blobs.get(document.path) })),
    ),
    `main lists the example's ${documents.length} documents with git's blob ids`,
  );
  for (const document of documents) {
    const url = `/api/v1/refs/main/files/${encodeURIComponent(document.path)}`;
    const read = await request("GET", url, { cookie });
    check(
      read.status === 200 && read.json?.content === document.content,
      `${document.path} is read back as it was uploaded`,
    );
  }
}

async function uploadExample(cookie) {
  const files = exampleFiles();
  const staged = await request("POST", "/api/v1/refs/main/uploads", {
    cookie,
    body: { kind: "files", files },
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
  await checkDocuments(cookie, files);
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
 * main, one push (a comment line, so the gate finds no new error, brought by a merge, which leaves a row in
 * `pushed_merges`) that passes the hooks in the read-only container, and a fetch of it into an empty repository. Returns the
 * pushed commit and the git client with the token.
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

  await git(clone, ["checkout", "--quiet", "-b", "smoke"]);
  appendFileSync(path.join(clone, "catalog", "actors.c4v"), "\n// Smoke test: a pushed commit\n");
  await git(clone, ["commit", "--quiet", "-am", "Smoke test: a push"]);
  await git(clone, ["checkout", "--quiet", "main"]);
  await git(clone, ["merge", "--quiet", "--no-ff", "-m", "Smoke test: a merge", "smoke"]);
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
  return { pushed, git };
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
async function fixtureSql(sql, database = "c4visual") {
  return (
    await exec(
      "postgres",
      ["psql", "-X", "-v", "ON_ERROR_STOP=1", "-Atq", "-U", "c4visual", "-d", database],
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

/**
 * One invited, begun interview with one accepted draft: an `operation`, or a process `description`
 * as the assistant's `draft_process` sends it (the server generates its diagram); `key` is what
 * it creates.
 */
async function draftInterview(
  cookie,
  { userId, noticeVersion, department, operation, description, key },
) {
  const invitation = await request("POST", "/api/v1/interview-invitations", {
    cookie,
    body: { userId, department },
  });
  check(invitation.status === 201, "an actual known account receives a smoke interview");
  const interviewId = invitation.json.invitation.id;
  const begun = await request("POST", `/api/v1/interviews/${interviewId}/begin`, {
    cookie,
    body: { noticeVersion },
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
  const route = description === undefined ? "draft" : "draft/process";
  const change = description === undefined ? { operations: [operation] } : { description };
  const corrected = await request("POST", `/api/v1/interviews/${interviewId}/${route}`, {
    cookie,
    body: { writer, revision: 0, requestId, ...change },
  });
  check(
    corrected.status === 200 &&
      corrected.json.preview?.elements.some((element) => element.key === key),
    "the actual worker accepts the deterministic own-department draft",
  );
  return { id: interviewId, writer, revision: corrected.json.revision, requestId };
}

/** The participant's review and explicit consent of a drafted interview: the submit's body. */
async function confirmInterview(cookie, drafted) {
  const prepared = await request("POST", `/api/v1/interviews/${drafted.id}/confirmation/prepare`, {
    cookie,
    body: { writer: drafted.writer, revision: drafted.revision },
  });
  check(
    prepared.status === 200 && prepared.json.confirmedAt === null,
    "AI-off deterministic review prepares an actual frozen draft",
  );
  const consent = {
    writer: drafted.writer,
    revision: prepared.json.revision,
    confirmationId: prepared.json.id,
    confirmationHash: prepared.json.confirmationHash,
  };
  const confirmed = await request("POST", `/api/v1/interviews/${drafted.id}/confirmation`, {
    cookie,
    body: { ...consent, accepted: true },
  });
  check(
    confirmed.status === 200 && confirmed.json.confirmedAt !== null,
    "the smoke participant explicitly confirms the exact prepared version",
  );
  return consent;
}

/**
 * Real deterministic draft/consent/submit; no turn/count/generation endpoint is called.
 * `withProcess` also drafts {@link PENDING_INTERVIEW}, which the upgrade test submits.
 */
async function createInterviewData(cookie, userId, { withProcess = false } = {}) {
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
    const draft = (interview) =>
      draftInterview(cookie, {
        userId,
        noticeVersion: configured.dataNotice.version,
        ...interview,
      });
    const role = (department, id) =>
      draft({
        department,
        operation: { op: "addRole", department, id, name: "Smoke interview role" },
        key: `role:${department.slice(4)}.${id}`,
      });
    const submitted = await role("org:vertrieb", "smoke_interview");
    const paused = await role("org:einkauf", "smoke_interview_paused");
    const process = withProcess ? await draft(PENDING_INTERVIEW) : undefined;
    if (withProcess) {
      const waiting = await request("POST", "/api/v1/interview-invitations/pending", {
        cookie,
        body: { email: "smoke.neu@example.com", department: "org:einkauf" },
      });
      check(waiting.status === 201, "an invitation waits for a person's first sign-in");
    }
    const pause = await request("POST", `/api/v1/interviews/${paused.id}/pause`, {
      cookie,
      body: { writer: paused.writer },
    });
    check(pause.status === 200, "a second real accepted draft is paused for restore coverage");
    await aiPolicy(cookie, false);
    const consent = await confirmInterview(cookie, submitted);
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
    const data = { submitted, paused, process, receipt, userId };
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

async function checkRestoredInterviews(
  cookie,
  data,
  { label = "restore", equal = isDeepStrictEqual } = {},
) {
  const snapshot = await interviewSnapshot(data);
  check(
    equal(snapshot, data.snapshot),
    `${label}: real interview content/consent/turn IDs/submission evidence and fictional ledger balances are identical`,
  );
  const policy = await aiPolicy(cookie);
  check(
    policy.settings.enabled === false &&
      policy.keyConfigured === false &&
      policy.aiAvailable === false &&
      policy.availability === "disabled",
    `${label}: AI remains disabled without a key and its admin settings work`,
  );
  for (let retry = 0; retry < 2; retry++) {
    const receipt = await request("GET", `/api/v1/interviews/${data.submitted.id}/submission`, {
      cookie,
    });
    check(
      receipt.status === 200 && equal(receipt.json, data.receipt),
      `${label}: repeated authoritative reads return the same real completed receipt`,
    );
  }
  const paused = await request("GET", `/api/v1/interviews/${data.paused.id}`, { cookie });
  check(
    paused.status === 200 &&
      paused.json?.invitation?.status === "paused" &&
      paused.json.aiAvailable === false &&
      paused.json.session?.revision === data.paused.revision,
    `${label}: the actual paused own interview remains reachable with AI off`,
  );
  check(
    (await archivedHead(`refs/heads/proposal/${data.receipt.proposalNumber}`)) ===
      data.receipt.commit,
    `${label}: the actual submitted proposal's Git ref is unchanged`,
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

/** The backup guide's dump, with its fast compression (#816), which the restore below reads back. */
export const BACKUP_DUMP = "pg_dump -U c4visual -d c4visual -Fc --compress=zstd:1".split(" ");

/** The guide's restore of such a dump, into `database`. */
const restoreDump = (database) =>
  `pg_restore --exit-on-error --single-transaction -U c4visual -d ${database}`.split(" ");

/**
 * The guide's dump of the filled database, restored into an empty one beside it: every row of every table is
 * back (#816). `backupAndRestore` restores a whole install, but not every table has rows there. The app is
 * stopped, and `tables` is what it left.
 */
async function checkDumpHoldsAllTables(tables, from) {
  const database = "smoke_restore";
  const dump = await exec("postgres", BACKUP_DUMP);
  await exec("postgres", ["createdb", "-U", "c4visual", database]);
  try {
    await exec("postgres", restoreDump(database), { input: dump, quiet: true });
    const restored = await readTables((sql) => fixtureSql(sql, database));
    const differing = differingTables(tables, restored);
    const names = Object.keys(tables);
    const empty = names.filter((name) => tables[name].length === 0);
    const rows = Object.values(tables).reduce((sum, { length }) => sum + length, 0);
    check(
      differing.length === 0,
      `the guide's dump of ${from} brings back all ${rows} rows of ${names.length - empty.length} tables${differing.map((name) => ` (${name})`).join("")}`,
    );
    console.log(`--   tables without a row, so not tried: ${empty.join(", ") || "none"}`);
  } finally {
    await exec("postgres", ["dropdb", "-U", "c4visual", "--if-exists", database]);
  }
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
 * one's archived head and reason, and the open one's comment. The upgrade test passes its own
 * `label` and the list's `newer` rows.
 */
async function checkRestoredProposals(
  cookie,
  proposals,
  interview,
  { label = "restore", newer = [] } = {},
) {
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
          ...newer,
          [interview.receipt.proposalNumber, "open", interview.receipt.commit, 0],
          [declined.number, "declined", declined.head, 0],
          [open.number, "open", open.head, 1],
        ]),
    `${label}: the proposal list has the open and the declined proposal with their heads`,
  );
  check(
    (await archivedHead(declined.archiveRef)) === declined.head,
    `${label}: ${declined.archiveRef} holds the declined head`,
  );
  const detail = await request("GET", `/api/v1/proposals/${declined.number}`, { cookie });
  check(
    detail.json?.events?.some((e) => e.type === "declined" && e.reason === declined.reason),
    `${label}: #${declined.number}'s timeline has the decline with its reason`,
  );
  const comments = await request("GET", `/api/v1/proposals/${open.number}/comments`, { cookie });
  check(
    comments.status === 200 &&
      comments.json?.comments?.length === 1 &&
      comments.json.comments[0].body === open.comment,
    `${label}: #${open.number}'s comment is back`,
  );
}

/**
 * The backup and restore of docs/operate/backup.md, into fresh volumes: main, the
 * proposals of {@link createProposals}, a document's picture and confirmation, and the session from before the
 * backup come back.
 */
async function backupAndRestore(cookie, commit, proposals, interview, picture, document) {
  const confirmation = await confirmDocument(cookie);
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
  const dump = await exec("postgres", BACKUP_DUMP);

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
  await compose(["exec", "-T", "postgres", ...restoreDump("c4visual")], {
    input: readFileSync(DUMP),
    quiet: true,
  });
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
  await checkPicture(cookie, picture, "restore");
  check(
    isDeepStrictEqual(await documentApproval(cookie), document),
    "restore: the approval of a document and its facts are back",
  );
  check(
    isDeepStrictEqual(await documentConfirmation(cookie), confirmation),
    "restore: the confirmation of a document is back",
  );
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

/**
 * The interview the upgrade test leaves in `submitting`: a described process, as the assistant
 * drafts every one. The server stores the most for it (the description, its operations with the
 * review status, the generated diagram, the summary with its open point), so the new version
 * proves that it replays the old version's stored intent to the same files (#420).
 */
const PENDING_INTERVIEW = {
  department: "org:logistik",
  key: "process:smoke_upgrade",
  description: {
    id: "smoke_upgrade",
    name: "Smoke upgrade process",
    department: "org:logistik",
    pool: { id: "Pool" },
    lanes: [{ id: "Lane", name: "Logistik", performer: "org:logistik" }],
    nodes: [
      { id: "Start", kind: "noneStart", lane: "Lane" },
      {
        id: "Einlagern",
        kind: "task",
        name: "Ware einlagern",
        lane: "Lane",
        links: { system: "element:wms" },
      },
      { id: "End", kind: "noneEnd", lane: "Lane" },
    ],
    flows: [
      { id: "FlowStart", source: "Start", target: "Einlagern" },
      { id: "FlowEnd", source: "Einlagern", target: "End" },
    ],
    openPoints: [{ reason: "unknown_reference", statement: "Smoke test: wer lagert ein?" }],
  },
};

/** A local account (ADR-0038) with a password of its own; returns its sign-in. */
async function createLocalAccount(cookie) {
  const username = "smoke.upgrade";
  const created = await request("POST", "/api/v1/admin/local-accounts", {
    cookie,
    // With an address: with mail switched on, this Expert is told about the admin's proposals.
    body: {
      username,
      displayName: "Smoke Upgrade",
      email: "smoke.upgrade@example.com",
      role: "expert",
    },
  });
  check(created.status === 201, "the admin creates a local account");
  const password = randomUUID();
  const first = await request("POST", "/api/v1/auth/login/password", {
    body: { username, password: created.json.password, newPassword: password },
  });
  check(first.status === 200, "the account's first sign-in replaces its one-time password");
  return { username, password, id: created.json.account.id };
}

/**
 * A stored AI review report of the example's value stream. A fictional row: writing one needs the
 * provider, reading one does not. Returns the report as the running version answers it.
 */
async function storeReport(cookie, commit, userId) {
  const id = randomUUID();
  const valueStream = "valueStream:auftragsabwicklung";
  const point = (text) => ({
    text,
    dimension: "systemSupport",
    severity: "medium",
    refs: [valueStream],
  });
  const report = {
    overall: "Fictional smoke test report, no provider call.",
    strengths: [point("Fictional strength.")],
    weaknesses: [point("Fictional weakness.")],
    ideas: [point("Fictional idea.")],
  };
  await fixtureSql(`INSERT INTO value_stream_reports(id,value_stream,"commit",locale,prompt_version,
      model,score,report,author_kind,author_id,created_at,input_tokens,output_tokens)
    VALUES (${sqlString(id)},${sqlString(valueStream)},${sqlString(commit)},'de','smoke','smoke',5.5,
      ${sqlString(JSON.stringify(report))}::jsonb,'user',${sqlString(userId)},now(),1200,300);`);
  const stored = await readReport(cookie, { id, valueStream });
  check(
    stored.id === id && holds(stored, report),
    "a stored value stream report is read with its strengths, weaknesses and ideas",
  );
  return stored;
}

/** The report by its id, which is also the newest of its value stream's list. */
async function readReport(cookie, { id, valueStream }) {
  const one = await request("GET", `/api/v1/value-stream-reports/${id}`, { cookie });
  const list = await request(
    "GET",
    `/api/v1/value-stream-reports?valueStream=${encodeURIComponent(valueStream)}`,
    { cookie },
  );
  check(
    one.status === 200 && list.status === 200 && list.json.latest?.id === id,
    "the value stream lists the stored report as its newest",
  );
  return one.json;
}

/**
 * Submits {@link PENDING_INTERVIEW} so that it stays in `submitting`, as when the server stops
 * between the proposal's commit and its records: a trigger refuses the first record. Returns the
 * reserved proposal with the commit its branch holds.
 */
async function submitHalfway(cookie, { id, revision }) {
  // The tab that drafted it held the interview for a minute; its review needs no AI.
  const acquired = await request("POST", `/api/v1/interviews/${id}/review/writer`, {
    cookie,
    body: { takeover: true },
  });
  check(acquired.status === 200 && acquired.json.writable, "the participant is back at it");
  const drafted = { id, revision, writer: acquired.json.writer };
  const consent = await confirmInterview(cookie, drafted);
  await fixtureSql(`CREATE FUNCTION smoke_stop_submission() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'smoke test: the submission stops here'; END $$;
    CREATE TRIGGER smoke_stop_submission BEFORE INSERT ON proposal_operations
      FOR EACH ROW EXECUTE FUNCTION smoke_stop_submission();`);
  const sent = await request("POST", `/api/v1/interviews/${drafted.id}/submit`, {
    cookie,
    body: consent,
  });
  const attempt = JSON.parse(
    await fixtureSql(`SELECT jsonb_build_object('state',a.state,'number',a.proposal_number,
        'base',a.base_commit,'interview',i.status,
        'addsProcess',a.intent #> '{plan,intent,operations}' @> '[{"op":"addProcess"}]',
        'diagrams',jsonb_array_length(a.intent #> '{plan,intent,generatedBpmn}'),
        'processes',jsonb_array_length(a.intent #> '{plan,intent,draft,processes}'),
        'summaries',jsonb_array_length(a.intent #> '{plan,intent,draft,processSummaries}'))
      FROM interview_submission_attempts a JOIN interviews i ON i.id=a.interview_id
      WHERE a.interview_id=${sqlString(drafted.id)};`),
  );
  check(
    sent.json?.state === "submitting" &&
      attempt.state === "pending" &&
      attempt.interview === "submitting" &&
      attempt.addsProcess === true &&
      attempt.diagrams === 1 &&
      attempt.processes === 1 &&
      attempt.summaries === 1 &&
      attempt.number !== null,
    "an interview that adds a process with its generated diagram is left in submitting",
  );
  const commit = await archivedHead(`refs/heads/proposal/${attempt.number}`);
  check(commit !== attempt.base, `its proposal branch #${attempt.number} already holds the commit`);
  return { id: drafted.id, number: attempt.number, commit };
}

/** The upgraded server's outcome of the submission, once its recovery has run. */
async function recoveredSubmission(cookie, id) {
  for (let tries = 0; ; tries++) {
    const answer = await request("GET", `/api/v1/interviews/${id}/submission`, { cookie });
    if (answer.json?.state !== "submitting" || tries === 10) return answer.json;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

/** A drawing of four coloured fields as a PNG: what a document's picture looks like to the server. */
const PICTURE =
  "iVBORw0KGgoAAAANSUhEUgAAABgAAAAQAgMAAABxSlcGAAAADFBMVEXw3B4UyDweKNzmFBRHHjxJAAAAAXRSTlMAQObYZgAAABpJREFUeJxj+P///6pVqxhIpkJDQxmAgFQKAAsqL9Hbfob9AAAAAElFTkSuQmCC";

/**
 * Stores a picture of a document (ADR-0049) and returns its address and size; `null` from a release
 * before 0.6.0, which has no such route.
 */
async function storePicture(cookie) {
  const answer = await request("POST", "/api/v1/pictures", { cookie, body: { data: PICTURE } });
  if (answer.status === 404) return null;
  check(answer.status === 201, "a picture of a document is stored in the database");
  return { hash: answer.json.hash, bytes: answer.json.bytes };
}

/** A Word file saved by Word, with one picture and a tracked change (packages/import/test/fixtures). */
const WORD_FILE = new URL("../packages/import/test/fixtures/word.docx", import.meta.url);

/**
 * The image reads a Word file in its worker (ADR-0049, `import-worker.mjs`), keeps it for its author and
 * deletes it when the import is discarded.
 */
async function readWordFile(cookie, label) {
  const id = await startWordImport(cookie, label);
  await discardWordImport(cookie, id, label);
}

/** Marks the work instruction's text as one that came from an AI draft; `null` from a release before 0.6.2. */
async function markAiText(cookie) {
  const { text } = (await request("GET", `/api/v1/refs/main/documents/${DOCUMENT}`, { cookie }))
    .json;
  const marked = await request("POST", "/api/v1/document-ai-texts", {
    cookie,
    body: { texts: [{ document: DOCUMENT, text }] },
  });
  if (marked.status === 404) return null;
  check(marked.status === 204, "documents: a text from an AI draft is marked");
  return true;
}

async function checkAiText(cookie, label) {
  const shown = await request("GET", `/api/v1/refs/main/documents/${DOCUMENT}`, { cookie });
  check(shown.json.aiDraft === true, `${label}: the text says that it came from an AI draft`);
}

/** Reads the Word file and leaves its import open; `null` from a release before 0.6.0, without the route. */
async function startWordImport(cookie, label) {
  const url = "/api/v1/word-imports";
  const started = await request("POST", url, { cookie });
  if (started.status === 404) return null;
  const { id } = started.json;
  const file = await request("POST", `${url}/${id}/files`, {
    cookie,
    body: { name: "word.docx", data: readFileSync(WORD_FILE).toString("base64") },
  });
  check(
    file.status === 201 &&
      file.json.markdown.startsWith("# Bestellung im ERP anlegen") &&
      file.json.pictures.length === 1,
    `${label}: a Word file is read into its text and its picture`,
  );
  return id;
}

/** The import {@link startWordImport} left is there for its author, until it is discarded. */
async function discardWordImport(cookie, id, label) {
  const url = "/api/v1/word-imports";
  const { files } = (await request("GET", `${url}/${id}`, { cookie })).json;
  const text = await request("GET", `${url}/${id}/files/${files[0].id}`, { cookie });
  check(
    text.json?.markdown.startsWith("# Bestellung im ERP anlegen"),
    `${label}: the text that was read waits for its author`,
  );
  const discarded = await request("DELETE", `${url}/${id}`, { cookie });
  const gone = await request("GET", `${url}/${id}`, { cookie });
  check(discarded.status === 204 && gone.status === 404, `${label}: a discarded import is gone`);
}

/** The picture {@link storePicture} stored is delivered with its type and all its bytes. */
async function checkPicture(cookie, picture, label) {
  const answer = await fetch(`${base}/api/v1/pictures/${picture.hash}`, { headers: { cookie } });
  const bytes = (await answer.arrayBuffer()).byteLength;
  check(
    answer.status === 200 &&
      answer.headers.get("content-type") === "image/png" &&
      bytes === picture.bytes,
    `${label}: the picture of a document is delivered whole`,
  );
}

/**
 * Who stands behind the example's work instruction and what it rests on (ADR-0049 §7); `null` from a release
 * before 0.6.0, whose example has no documents.
 */
async function documentApproval(cookie) {
  const answer = await request("GET", `/api/v1/refs/main/documents/${DOCUMENT}`, { cookie });
  if (answer.status !== 200) return null;
  const { approval, basis } = answer.json;
  return { approval, basis };
}
const DOCUMENT = "document:logistik.lieferung_annehmen";

const CONFIRMED = `/api/v1/refs/${encodeURIComponent("scenario/bestaetigt")}`;

/**
 * „Gilt weiterhin“ (#571) for the work instruction in a scenario, where its step has another system; the admin steps in for
 * the department without a KeyUser. `null` from a release before 0.6.1, which does not compare the step.
 */
async function confirmDocument(cookie) {
  const body = { name: "bestaetigt", from: "main" };
  const made = await request("POST", "/api/v1/scenarios", { cookie, body });
  const { commit, files } = (await request("GET", `${CONFIRMED}/workspace`, { cookie })).json;
  const STEP = /(step annehmen "[^"]*" \{\s+system )wms/;
  const file = files.find(({ content }) => STEP.test(content));
  const upsert = [{ path: file.path, content: file.content.replace(STEP, "$1erp") }];
  const saved = await request("POST", `${CONFIRMED}/commits`, {
    cookie,
    body: { expectedParent: commit, changes: { upsert }, origin: "editor" },
  });
  check(made.status === 201 && saved.status === 201, "documents: a scenario changes a step");
  return confirmChangedStep(cookie);
}

/** The second half of {@link confirmDocument}: the scenario is there, from an older release perhaps. */
async function confirmChangedStep(cookie) {
  const { standing } = (await request("GET", `${CONFIRMED}/documents/${DOCUMENT}`, { cookie }))
    .json;
  if (standing === undefined) return null;
  const answer = await request("POST", `${CONFIRMED}/documents/${DOCUMENT}/confirmation`, {
    cookie,
    body: { confirm: standing.confirm },
  });
  check(
    standing.changes.length === 1 && answer.status === 200,
    "documents: the text says that its step changed, and it is confirmed",
  );
  return documentConfirmation(cookie);
}

/** Who confirmed the work instruction in the scenario of {@link confirmDocument}, and that no mark is left. */
async function documentConfirmation(cookie) {
  const answer = await request("GET", `${CONFIRMED}/documents/${DOCUMENT}`, { cookie });
  const { confirmation, changes } = answer.json.standing;
  return { confirmation, changes };
}

/** The search in the texts of documents (#566) on the plain PostgreSQL image: a word that only the text has. */
async function findsDocument(cookie, label) {
  const body = { query: "Etikett Lagerplatz" };
  const answer = await request("POST", "/api/v1/refs/main/documents/search", { cookie, body });
  check(
    answer.status === 200 && answer.json?.hits?.[0]?.document === DOCUMENT,
    `${label}: a word of its text finds the work instruction`,
  );
}

/** An English question without a word of the German text finds it, computed in the real container and compared in the server. */
async function findsByMeaning(cookie) {
  const url = "/api/v1/knowledge/search";
  const body = {
    queries: ["A purchase order is stuck and the supplier never got it, what can I do?"],
  };
  const end = Date.now() + 90_000;
  let seen;
  // The index is made at the first search or by its sweep, the numbers after it.
  do {
    const index = await request("GET", "/api/v1/admin/knowledge-index", { cookie });
    const container = await request("GET", "/api/v1/admin/knowledge-container", { cookie });
    const found = await request("POST", url, { cookie, body });
    seen = {
      ...index.json,
      meaning: container.json?.meaning,
      by: found.json?.by,
      first: found.json?.documents?.hits?.[0]?.document,
    };
    if (seen.by === "meaning" && seen.passages > 0 && seen.vectors === seen.passages) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  } while (Date.now() < end);
  check(
    seen.meaning === "on" && seen.first === "document:edi_stoerungen",
    `knowledge: a question in the other language finds the document by its meaning (${JSON.stringify(seen)})`,
  );
}

/** What a reader reports in an example without documents, that of a release before 0.6.0. */
const OLD_ELEMENT = "element:erp";

/**
 * Reports a gap (ADR-0052) at the example's work instruction, or at its ERP when `document` (what {@link documentApproval}
 * answered) is `null`, and answers how many are open there; `null` from a release before 0.6.1, which has no such route.
 */
export async function reportAsReader(cookie, commit, document) {
  const url = "/api/v1/refs/main/reader-reports";
  const element = document === null ? OLD_ELEMENT : DOCUMENT;
  const body = { kind: "missing", text: "Wohin mit der Palette?", element, commit };
  const sent = await request("POST", url, { cookie, body });
  // Only an unknown route: `element_not_found` is a 404 as well.
  if (sent.status === 404 && sent.json?.code === "not_found") return null;
  check(sent.status === 204, `a reader's report is stored (${sent.status} ${sent.text})`);
  return openReports(cookie);
}

/** The open reports of `main` by place, as every reader sees them. */
async function openReports(cookie) {
  return (await request("GET", "/api/v1/refs/main/reader-reports/open", { cookie })).json.open;
}

/** What scripts/upgrade-data.mjs works with. */
const api = { request, form, check, sql: fixtureSql };

/** The process {@link DOCUMENT} describes, as the examples since 0.5.0 have it; 0.4.x does not. */
const DESCRIBED_PROCESS = `  process ware_annehmen "Ware annehmen und einlagern" {
    step annehmen "Lieferung annehmen" {
      system wms
    }
  }
`;

/**
 * The files that give an example without documents its first work instruction, the one the later examples
 * have ({@link DOCUMENT}).
 */
const firstInstruction = (process) => [
  {
    path: "departments/logistik/smoke-anleitungen.c4v",
    content: `department logistik {
${process}  document lieferung_annehmen "Lieferung annehmen" {
    kind work_instruction
    file "anleitungen/lieferung-annehmen.md"
    describes ware_annehmen step "annehmen"
  }
}
`,
  },
  {
    path: "departments/logistik/anleitungen/lieferung-annehmen.md",
    content: "1. Lieferschein scannen.\n2. Das Etikett für den Lagerplatz wird gedruckt.\n",
  },
];
/** A work instruction of Vertrieb, whose process Order-to-Cash is on a stage and has none. */
const SALES_INSTRUCTION = [
  {
    path: "departments/vertrieb/smoke-anleitungen.c4v",
    content: `department vertrieb {
  document smoke_ablage "Ablage" {
    kind work_instruction
    file "anleitungen/smoke-ablage.md"
  }
}
`,
  },
  { path: "departments/vertrieb/anleitungen/smoke-ablage.md", content: "Belege ablegen.\n" },
];

/** Commits `upsert` to main as an Expert's save in the editor; answers the new head. */
async function commitToMain(cookie, expectedParent, upsert) {
  const saved = await request("POST", "/api/v1/refs/main/commits", {
    cookie,
    body: { expectedParent, changes: { upsert }, origin: "editor" },
  });
  check(saved.status === 201, `upgrade: ${upsert[0].path} is saved on main (${saved.status})`);
  return saved.json.commit;
}

/** The missing work instructions main warns about. */
const missingInstructions = async (cookie) =>
  (await mainDiagnostics(cookie)).filter((row) => row === "warning C4V-DOC-006").length;

/** Fills the running release through its own API; returns what the upgrade must keep. */
async function fillRelease(publicUrl) {
  const cookie = await login();
  const uploaded = await uploadExample(cookie);
  const userId = await checkKeylessAi(cookie);
  const account = await createLocalAccount(cookie);
  const { pushed, git } = await gitPush(cookie, uploaded);
  const errors = (await mainDiagnostics(cookie)).filter((row) => row.startsWith("error "));
  const proposals = await createProposals(cookie, pushed);
  const interview = await createInterviewData(cookie, userId, { withProcess: true });
  const report = await storeReport(cookie, pushed, userId);
  const picture = await storePicture(cookie);
  const document = await documentApproval(cookie);
  const confirmation = document === null ? null : await confirmDocument(cookie);
  const aiText = document === null ? null : await markAiText(cookie);
  const reports = await reportAsReader(cookie, pushed, document);
  const wordImport = await startWordImport(cookie, "import");
  const knowledge = await seedKnowledge(api, cookie, userId);
  const appData = await seedAppData(api, {
    cookie,
    userId,
    commit: pushed,
    report,
    recipient: account.id,
    proposal: proposals.open.number,
    publicUrl,
  });
  // The first search makes the index, which the old version would else make 10 seconds after a start.
  if (document !== null) await findsDocument(cookie, "documents");
  const help = await sayWhereHelpIs(cookie);
  const areasOff = await switchAreasOff(cookie);
  await readMailEvents(proposals.open.number);
  // Last, so that no restart of the old version finishes it.
  const pending = await submitHalfway(cookie, interview.process);
  await forgetDocument();
  for (const [what, seeded] of Object.entries({
    "pictures of documents": picture,
    "documents and their approvals": document,
    "confirmations of documents": confirmation,
    "marks of texts from an AI draft": aiText,
    "reports of readers": reports,
    "place that says where readers find help": help,
    "areas that can be switched off": areasOff,
    "Word imports": wordImport,
    "knowledge sources": knowledge,
  })) {
    if (seeded === null) console.log(`--   this release has no ${what}: tried after the upgrade`);
  }
  return {
    cookie,
    account,
    main: pushed,
    git,
    errors,
    proposals,
    interview,
    // Read again: it lists the draft that was made from its first idea.
    report: await readReport(cookie, report),
    pending,
    picture,
    knowledge,
    document,
    confirmation,
    aiText,
    reports,
    wordImport,
    areasOff,
    appData,
  };
}

/**
 * How long the one-time work of a first start is waited for at least: the search index starts 10 seconds
 * after the server (`SEARCH_START_DELAY_MS`), the records of who stands behind the texts at once.
 */
export const FIRST_START_MS = 12_000;

/** The tables once the first start's background work is over: a second later they are the same. */
async function settledTables(startedAt, documents) {
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  await pause(startedAt + FIRST_START_MS - Date.now());
  let tables = await readTables(fixtureSql);
  for (let tries = 0; tries < 60; tries++) {
    await pause(1000);
    const later = await readTables(fixtureSql);
    const indexed = new Set(later.document_texts.map(({ content }) => content));
    const again = [later.document_approvals, later.document_facts].every((rows) =>
      rows.some(({ document }) => document === FORGOTTEN),
    );
    if (
      isDeepStrictEqual(tables, later) &&
      (!documents || again) &&
      later.document_approvals.every(({ content }) => indexed.has(content))
    ) {
      if (documents) check(true, "upgrade: a document without records has them again, from git");
      return later;
    }
    tables = later;
  }
  throw new Error("check failed: the work of the first start ends within a minute");
}

/**
 * Two of the areas an admin can switch off (ADR-0055): of one the server only passes on that it is off, with the other its own
 * lists change. `null` from a release without the page.
 */
async function switchAreasOff(cookie) {
  const areas = ["processComments", "knowledge"];
  for (const area of areas) {
    const path = `/api/v1/admin/areas/${area}`;
    const switched = await request("PUT", path, { cookie, body: { on: false } });
    if (switched.status === 404) return null;
    check(switched.status === 204, `an admin switches an area of the app off (${area})`);
  }
  return areas;
}

/** The upgrade hides nothing and shows nothing again: what is off is what an admin switched off before. */
async function checkAreas(cookie, before) {
  const areasOff = async () => (await request("GET", "/api/v1/session", { cookie })).json.areasOff;
  // The prepared state of the seeded source waits for an Expert.
  const listsSources = async () => {
    const waiting = await request("GET", "/api/v1/refs/main/waiting?for=experts", { cookie });
    check(waiting.status === 200, "upgrade: what waits for the Experts is listed");
    return waiting.json.entries.some(({ kind }) => kind === "update");
  };
  check(
    isDeepStrictEqual(await areasOff(), before ?? undefined),
    `upgrade: ${before === null ? "every area of the app is on" : "the areas that were off are off, and no other"}`,
  );
  if (before === null) {
    check(await listsSources(), "upgrade: a knowledge source waits for a decision");
    check(
      isDeepStrictEqual(await switchAreasOff(cookie), await areasOff()),
      "upgrade: areas that are switched off reach the app",
    );
  }
  check(!(await listsSources()), "upgrade: while knowledge is off, none of its sources waits");
}

/** „Wo gibt es Hilfe?“ (ADR-0052); `null` from a release before 0.6.1, which has no such route. */
async function sayWhereHelpIs(cookie) {
  const body = { text: "Schichtleitung fragen", link: null };
  const saved = await request("PUT", "/api/v1/admin/reader-report-help", { cookie, body });
  if (saved.status === 404) return null;
  check(saved.status === 200, "an admin says where readers find help");
  return body;
}

/** Asks `query` every second until it answers `t`: `what` is true at the latest after a minute and a half. */
async function until(query, what) {
  for (let tries = 0; tries < 90; tries++) {
    if ((await fixtureSql(query)) === "t") return check(true, what);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  check(false, what);
}

/**
 * The release reads every event of a proposal for its mails, as it has long done in a real install, and
 * the mail about `sent` counts as sent. Its round reads nothing of the last two seconds and comes every
 * 30: with older events and a restart, which the env file of createInterviewData needs anyway, at once.
 */
async function readMailEvents(sent) {
  await fixtureSql("UPDATE proposal_events SET at = at - interval '10 seconds';");
  await waitHealthy();
  await until(
    `SELECT NOT EXISTS (SELECT 1 FROM proposal_events e WHERE id > (SELECT last_event_id FROM mail_cursor)
      AND NOT EXISTS (SELECT 1 FROM mail_scanned_events WHERE event_id = e.id))
      AND (SELECT count(DISTINCT proposal) = 2 FROM mail_outbox);`,
    "the Expert's mails about the two open proposals are queued",
  );
  // A release that knows whose turn it is notes that in the same or the next round.
  if ("proposal_mail_duties" in (await readTables(fixtureSql))) {
    await dutiesNoted("the release has noted who decides");
  }
  await fixtureSql(`UPDATE mail_outbox SET sent_at = now() WHERE proposal = ${sent};`);
}

/** The mail rounds have looked at every open proposal but `except`, and told whom they wanted to. */
const dutiesNoted = (what, except = 0) =>
  until(
    `SELECT count(*) > 0 AND bool_and(d.answer IS NOT NULL AND NOT d.silent)
      FROM proposals p LEFT JOIN proposal_mail_duties d ON d.number = p.number
      WHERE p.status = 'open' AND p.number <> ${except};`,
    what,
  );

/** The document whose records {@link forgetDocument} takes away. */
const FORGOTTEN = "document:logistik.wareneingang_testen";

/**
 * Takes the records of one document away: who stands behind it, what it rests on, its words. The next
 * start makes them from git, as for a repository that was restored or adopted. Nothing in a release
 * without documents.
 */
async function forgetDocument() {
  if (!("document_texts" in (await readTables(fixtureSql)))) return;
  await fixtureSql(`DELETE FROM document_texts WHERE content IN
      (SELECT content FROM document_approvals WHERE document = '${FORGOTTEN}');
    DELETE FROM document_facts WHERE document = '${FORGOTTEN}';
    DELETE FROM document_approvals WHERE document = '${FORGOTTEN}';`);
}

/** The gateway of the project's network `default`, as the install guide asks for it. */
async function defaultGateway(project) {
  const format = "{{(index .IPAM.Config 0).Gateway}}";
  const args = ["network", "inspect", `${project}_default`, "--format", format];
  const gateway = (await run("docker", args)).stdout.toString("utf8").trim();
  check(/^[\d.]+$/.test(gateway), `the network default has the gateway ${gateway}`);
  return gateway;
}

/**
 * `C4V_TRUST_PROXY` as the install guide sets it behind a reverse proxy on the same host: the gateway of the
 * project's network `default`. The server takes it at its next start.
 */
async function trustGateway({ project, envFile }) {
  const gateway = await defaultGateway(project);
  appendFileSync(envFile, `C4V_TRUST_PROXY=${gateway}\n`);
}

/** A request through such a proxy stands in the log with the address of the proxy's client. */
let clients = 0;
async function checkClientAddress(when) {
  // An address of its own each time (TEST-NET-3), so no earlier line can pass for this one.
  const client = `203.0.113.${++clients}`;
  await request("GET", "/api/v1/session", { headers: { "x-forwarded-for": client } });
  for (let tries = 0; tries < 10; tries++) {
    const log = await stack.logs({ tail: 200, services: ["c4visual"] });
    if (log?.includes(`"remoteAddress":"${client}"`))
      return check(true, `${when}: the log shows the address behind the reverse proxy`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  check(false, `${when}: the log shows the address behind the reverse proxy`);
}

/** The words of a docker command's output, sorted. */
const words = ({ stdout }) => stdout.toString("utf8").split(/\s+/).filter(Boolean).toSorted();

/** An install that never switched the knowledge container on: nothing of it but an empty network. */
async function checkWithoutKnowledge(cookie, when) {
  const images = words(await compose(["config", "--images"]));
  check(
    images.length === 2 && !images.some((image) => image.includes("knowledge")),
    `${when}: Compose pulls the server and PostgreSQL only (${images.join(", ")})`,
  );
  const services = words(await compose(["ps", "--all", "--services"]));
  check(services.join() === "c4visual,postgres", `${when}: no knowledge container`);
  const format = "{{range .Containers}}{{.Name}} {{end}}";
  const network = ["network", "inspect", `${stack.project}_knowledge`, "--format", format];
  const inIt = words(await run("docker", network));
  check(
    inIt.length === 1 && inIt[0].includes("-c4visual-"),
    `${when}: its network holds the server alone`,
  );
  const page = await request("GET", "/api/v1/admin/knowledge-container", { cookie });
  check(page.json?.state === "off", `${when}: admins see that it is not set up`);
  await checkClientAddress(when);
}

/** The container is connected and does one job; what else it may and may not is the smoke test's (`checkKnowledge`). */
async function selfTestOnce(cookie) {
  const page = "/api/v1/admin/knowledge-container";
  const until = async (ready, what) => {
    let answer;
    for (let tries = 0; tries < 60; tries++) {
      answer = await request("GET", page, { cookie });
      if (answer.status === 200 && ready(answer.json)) return check(true, `switched on: ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error(`check failed: ${what} (${answer.status} ${answer.text.slice(0, 300)})`);
  };
  await until(
    (json) => json.state === "connected" && json.version === json.serverVersion,
    "the container is connected, with the server's version",
  );
  const started = await request("POST", `${page}/self-test`, { cookie });
  check(started.status === 200, "switched on: a self-test starts");
  await until((json) => json.selfTest?.status === "done", "the self-test went there and back");
}

/**
 * The knowledge container switched on in the upgraded install and off again, with the two changes of
 * `.env` and the commands of docs/operate/knowledge-container.md. No row and no ref goes with it.
 */
async function switchKnowledge(cookie, image) {
  const envFile = readFileSync(stack.envFile, "utf8");
  const [tables, refs] = [await readTables(fixtureSql), await allRefs()];
  appendFileSync(
    stack.envFile,
    `COMPOSE_PROFILES=knowledge\nC4V_KNOWLEDGE_IMAGE=${image}\nC4V_KNOWLEDGE_TOKEN=${randomBytes(32).toString("hex")}\n`,
  );
  await waitHealthy();
  await selfTestOnce(cookie);
  await checkClientAddress("switched on");

  writeFileSync(stack.envFile, envFile);
  await compose(["--profile", "knowledge", "rm", "--stop", "--force", "knowledge"]);
  await waitHealthy();
  await checkWithoutKnowledge(cookie, "switched off again");
  // A mail round may come in between.
  const after = await readTables(fixtureSql);
  const lost = lostRows(tables, after, (table) => /mail/.test(table));
  for (const { table } of lost.slice(0, 5)) console.error(`${table}: a row changed or went`);
  check(
    lost.length === 0 && isDeepStrictEqual(await allRefs(), refs),
    "switched off again: every stored row and ref is still there",
  );
  check(
    after.knowledge_jobs.some(({ kind, status }) => kind === "self-test" && status === "done"),
    "switched off again: what it did is still listed",
  );
}

/** Every branch, tag and archived proposal of the stack's repository with its commit. */
async function allRefs() {
  const refs = await exec("c4visual", ["git", "-C", "/data/repo", "for-each-ref"]);
  return refs.toString("utf8").trim().split("\n");
}

/** What the first start on the old volumes made of them, before anybody signs in. */
async function checkFirstStart(before, startedAt) {
  const { pending } = before;
  const tables = await settledTables(startedAt, before.document !== null);
  const lost = lostRows(
    before.tables,
    tables,
    (table, row) =>
      // The interrupted submission, which the first start finishes (`recoveredSubmission`).
      [row.id, row.interview_id].includes(pending.id) ||
      row.number === pending.number ||
      // The local admin has no address: the first mail round drops the mail about an invitation.
      (table === "interview_invitation_mails" && row.pending_id === null),
  );
  for (const { table, row } of lost.slice(0, 5)) {
    console.error(`${table}: ${JSON.stringify(row).slice(0, 400)}`);
  }
  const rows = Object.values(before.tables).reduce((sum, { length }) => sum + length, 0);
  check(
    lost.length === 0,
    `upgrade: all ${rows} stored rows are unchanged, but for the submission it finished`,
  );
  const refs = new Set(await allRefs());
  check(
    before.refs.every((ref) => refs.has(ref)),
    `upgrade: all ${before.refs.length} refs are at the same commit`,
  );
  const added = Object.keys(tables).filter((table) => !(table in before.tables));
  const filled = added.filter((table) => tables[table].length > 0);
  console.log(`--   tables the old release did not have: ${added.join(", ") || "none"}`);
  check(
    filled.every((table) => FILLED_AT_START.includes(table)),
    `upgrade: they start empty, but for what the server records itself (${filled.join(", ")})`,
  );
}

/** The mail rounds after the upgrade have looked at the open proposals, and told nobody about an old one. */
async function checkMails({ tables, pending }) {
  // The submission it finished is a new proposal: the Expert may hear of that one.
  await dutiesNoted("upgrade: the mail rounds have looked at the old proposals", pending.number);
  const old = new Set(tables.mail_outbox.map(({ id }) => id));
  const { mail_outbox: queue } = await readTables(fixtureSql);
  check(
    queue.every((mail) => old.has(mail.id) || mail.proposal === pending.number),
    "upgrade: nobody gets a mail about a proposal that was open before",
  );
}

/** Everything {@link fillRelease} left is there and usable on the new version. */
async function checkUpgraded(before, knowledgeImage) {
  const { cookie, proposals, interview, pending } = before;
  await checkWithoutKnowledge(cookie, "upgrade");
  const own = ["network", "ls", "--quiet", "--filter", `name=${stack.project}_knowledge-out`];
  check(
    words(await run("docker", own)).length === 0,
    "upgrade: nor the network of its way to the internet",
  );
  const refs = await request("GET", "/api/v1/refs", { cookie });
  check(
    refs.status === 200 &&
      refs.json.refs.some((ref) => ref.name === "main" && ref.commit === before.main),
    "upgrade: main is at the same commit, and the session from before the upgrade is valid",
  );
  await login();
  const { username, password } = before.account;
  const account = await request("POST", "/api/v1/auth/login", { body: { username, password } });
  check(account.status === 200, "upgrade: the local account signs in with its password");
  check(
    (await before.git(stack.work, ["ls-remote", `${base}/git/c4visual.git`, "refs/heads/main"])) ===
      `${before.main}\trefs/heads/main`,
    "upgrade: git reads main with the API token from before the upgrade",
  );
  const errors = (await mainDiagnostics(cookie)).filter((row) => row.startsWith("error "));
  check(
    errors.every((row) => before.errors.includes(row)),
    "upgrade: the workspace compiles without a new error",
  );

  const submission = await recoveredSubmission(cookie, pending.id);
  if (submission?.state !== "submitted") console.error(JSON.stringify(submission));
  check(
    submission?.state === "submitted" &&
      submission.proposalNumber === pending.number &&
      submission.commit === pending.commit,
    `upgrade: the interview left in submitting is submitted as #${pending.number}, with the commit the old version wrote`,
  );
  const kept = { label: "upgrade", equal: holds };
  await checkRestoredProposals(cookie, proposals, interview, {
    ...kept,
    newer: [[pending.number, "open", pending.commit, 0]],
  });
  await checkRestoredInterviews(cookie, interview, kept);
  check(
    holds(await readReport(cookie, before.report), before.report),
    "upgrade: the stored value stream report is unchanged",
  );

  // Stored before the upgrade, or, from a release without pictures, now on the migrated database.
  await checkPicture(cookie, before.picture ?? (await storePicture(cookie)), "upgrade");
  await checkAppData(api, cookie, before.appData);
  const knowledge = before.knowledge ?? (await seedKnowledge(api, cookie, before.interview.userId));
  await checkKnowledge(api, cookie, knowledge, "upgrade");
  if (before.document !== null) {
    check(
      isDeepStrictEqual(await documentApproval(cookie), before.document),
      "upgrade: the approval of a document and its facts are unchanged",
    );
    await findsDocument(cookie, "upgrade");
    const confirmed = await documentConfirmation(cookie);
    check(
      before.confirmation === null
        ? // From 0.6.0: the facts stored then are compared now.
          confirmed.changes.length === 1
        : isDeepStrictEqual(confirmed, before.confirmation),
      "upgrade: a text says whether its step changed since its approval",
    );
  }
  if (before.document !== null) {
    if (before.aiText === null) await markAiText(cookie);
    await checkAiText(cookie, "upgrade");
  }
  if (before.wordImport !== null) await discardWordImport(cookie, before.wordImport, "upgrade");
  await startWordImport(cookie, "upgrade");
  const reports = before.reports ?? (await reportAsReader(cookie, before.main, before.document));
  check(
    reports.length === 1 && isDeepStrictEqual(await openReports(cookie), reports),
    "upgrade: a reader's report is open at its place",
  );

  await checkMails(before);
  let head = before.main;
  for (const { number, head: expectedHead } of [
    proposals.open,
    { number: pending.number, head: pending.commit },
  ]) {
    const merged = await request("POST", `/api/v1/proposals/${number}/merge`, {
      cookie,
      body: { expectedHead, expectedTargetHead: head },
    });
    check(merged.status === 200, `upgrade: #${number} from before the upgrade merges`);
    head = merged.json.commit;
  }
  await checkInstructions(before, head);

  check((await sayWhereHelpIs(cookie)) !== null, "upgrade: and the dialog shows it");

  await switchKnowledge(cookie, knowledgeImage);
  await checkAreas(cookie, before.areasOff);
  // What only the new version stores is seeded as well by now.
  const unseeded = unseededTables(await readTables(fixtureSql));
  check(
    unseeded.length === 0,
    `upgrade: every table of this version is in use, or named in UNSEEDED_TABLES${unseeded.map((table) => ` (${table})`).join("")}`,
  );
}

/**
 * The warnings about missing work instructions as the notes of 0.6.1 promise them: none by the upgrade,
 * and those of a department once it has an instruction. An example without documents gets its first ones
 * here, approved, found, marked as an AI draft's and confirmed like the later examples' own.
 */
async function checkInstructions(before, main) {
  const { cookie } = before;
  // From 0.6.1 on the example itself asks for all of them (`workInstructionWarnings`).
  if (!olderThan(before.version, "0.6.1")) return;
  const label = "upgrade, first documents";
  check((await missingInstructions(cookie)) === 0, "upgrade: no warning C4V-DOC-006 appears");
  let head = main;
  if (before.document === null) {
    const described = exampleFiles().some(({ content }) => /process ware_annehmen "/.test(content));
    head = await commitToMain(cookie, head, firstInstruction(described ? "" : DESCRIBED_PROCESS));
    check((await missingInstructions(cookie)) === 0, `${label}: nor in another department`);
    const { approval, basis } = await documentApproval(cookie);
    check(approval.person !== null && basis.length > 0, `${label}: the text has its approval`);
    await findsDocument(cookie, label);
    await markAiText(cookie);
    await checkAiText(cookie, label);
  }
  await commitToMain(cookie, head, SALES_INSTRUCTION);
  check(
    (await missingInstructions(cookie)) === 1,
    "upgrade: a department with its first work instruction is told what is missing",
  );
  if (before.confirmation === null) {
    const confirm = before.document === null ? confirmDocument : confirmChangedStep;
    check((await confirm(cookie))?.changes.length === 0, "upgrade: a text can be confirmed");
  }
}

/**
 * The upgrade of docs/operate/upgrade.md, once per release of `options.upgradeFrom`, one after the other
 * on the same port: the image is built once, and a failed one does not hide the next.
 */
async function upgradeSmoke(options) {
  const pulled = [];
  const failed = [];
  let versions = [];
  try {
    versions = await resolveUpgradeVersions(options.upgradeFrom);
    if (options.keep && versions.length > 1) throw new Error("--keep needs one starting release");
    console.log(`Upgrading from ${versions.join(", ")}`);
    if (options.build) {
      const knowledgeImage = knowledgeImageOf(options.image);
      const built = createStack({ ...options, knowledgeImage, version: "smoke" });
      console.log(`Building ${built.image} and ${knowledgeImage} ...`);
      await built.build({ echo: true, detailLines: 5 }).finally(built.dispose);
    }
    for (const from of versions) {
      const start = Date.now();
      if (!(await upgradeFrom(from, options, pulled))) failed.push(from);
      console.log(`${from}: ${Math.round((Date.now() - start) / 1000)} s\n`);
    }
  } catch (error) {
    failed.push(options.upgradeFrom);
    console.error(`\n${error instanceof Error ? error.message : error}`);
  }
  await removeImage(pulled);
  if (options.build && !options.keepImage && !options.keep)
    await removeImage([options.image, knowledgeImageOf(options.image)]);
  if (failed.length > 0) console.error(`Upgrade test failed from ${failed.join(", ")}.`);
  return failed.length > 0 ? 1 : 0;
}

/**
 * The upgrade from release `from`: its own compose.yaml and image, filled, then this checkout's
 * compose.yaml and image on the same volumes, with the same env file but for C4V_IMAGE. Mail is switched
 * on with a server that nobody answers at, so the queue is a real one and nothing leaves. The images it
 * downloads join `pulled`. Answers whether everything is there.
 */
async function upgradeFrom(from, options, pulled) {
  const project = `${options.project}-upgrade`;
  const common = {
    project,
    port: options.port,
    publicUrl: `http://localhost:${options.port}`,
    env: { C4V_SMTP_URL: "smtp://127.0.0.1:9", C4V_MAIL_FROM: "c4visual@example.com" },
  };
  const next = createStack({ ...common, image: options.image, version: "smoke" });
  stack = next;
  base = next.baseUrl;
  let old;
  let failed = false;
  try {
    await next.down();
    console.log(`Fetching release ${from} ...`);
    const release = await releaseFiles(from, path.join(next.work, "release"));
    example = release.example;
    old = createStack({
      ...common,
      image: releaseImage(from),
      version: from,
      composeFile: release.composeFile,
      secrets: { adminPassword: next.admin.password },
    });
    stack = old;
    // The images this run downloads go again at its end; one that was there stays.
    const images = (await old.compose(["config", "--images"])).stdout.toString("utf8").trim();
    for (const image of images.split(/\r?\n/)) {
      if (pulled.includes(image)) continue;
      await run("docker", ["image", "inspect", image]).catch(() => pulled.push(image));
    }
    await old.compose(["pull", "--quiet"], { detailLines: 5 });
    await old.hashAdmin({ detailLines: 5 });
    console.log(`Starting release ${from} as ${project} on ${old.publicUrl} ...`);
    const released = await waitHealthy();
    check(released.version === from, `release ${released.version} is running`);
    await trustGateway(old);
    await waitHealthy();
    await checkClientAddress(`release ${from}`);
    const before = await fillRelease(common.publicUrl);
    before.version = from;
    before.refs = await allRefs();

    await old.compose(["stop", "c4visual"]);
    // The crash of submitHalfway is over. Its lease (one minute) would have run out during a real
    // upgrade's download; the test does not wait for it.
    await fixtureSql(`DROP FUNCTION smoke_stop_submission() CASCADE;
      UPDATE interview_submission_attempts SET execution_expires_at=now()-interval '1 minute'
      WHERE state='pending';`);
    before.tables = await readTables(fixtureSql);
    const unseeded = unseededTables(before.tables);
    check(
      unseeded.length === 0,
      `every table of ${from} has a row, or is named in UNSEEDED_TABLES${unseeded.map((table) => ` (${table})`).join("")}`,
    );
    await checkDumpHoldsAllTables(before.tables, from);
    writeFileSync(next.envFile, withImage(readFileSync(old.envFile, "utf8"), next.image));
    stack = next;
    console.log(`Upgrading ${project} to ${next.image} ...`);
    const upgraded = await waitHealthy();
    check(
      upgraded.commit !== released.commit,
      `the new version runs on the volumes of ${released.version} (${upgraded.version})`,
    );
    await checkFirstStart(before, Date.now());
    await checkUpgraded(before, knowledgeImageOf(options.image));
    const errors = errorLines(await stack.logs({ tail: "all", services: ["c4visual"] }));
    for (const line of errors.slice(0, 5)) console.error(line.slice(0, 1000));
    check(errors.length === 0, "upgrade: the log of the new version holds no error");
    console.log(`Upgrade test from ${from} passed.`);
  } catch (error) {
    failed = true;
    console.error(`\n${error instanceof Error ? error.message : error}`);
    const logs = await stack.logs({ tail: 50 });
    if (logs) console.error(`\n--- docker compose logs ---\n${logs}`);
  }
  if (options.keep) {
    console.log(
      `Kept ${project} at ${stack.publicUrl}. To sign in, put a hash of your own password`,
    );
    console.log(`(hash-password.mjs) into C4V_ADMIN_PASSWORD_HASH of ${stack.envFile}.`);
    console.log(`Remove it:\n  ${stack.downCommand}`);
    return !failed;
  }
  await stack.remove().catch((error) => console.error(error.message));
  old?.dispose();
  next.dispose();
  return !failed;
}

async function main(options) {
  if (options.upgradeFrom !== undefined) return upgradeSmoke(options);
  const knowledgeImage = knowledgeImageOf(options.image);
  stack = createStack({
    project: options.project,
    image: options.image,
    knowledgeImage,
    port: options.port,
    version: "smoke",
    publicUrl: `http://localhost:${options.port}`,
  });
  base = stack.baseUrl;
  const source = stack;
  let failed = false;
  try {
    if (options.build) {
      console.log(`Building ${stack.image} and ${knowledgeImage} ...`);
      await stack.build({ echo: true, detailLines: 5 });
    }
    await stack.hashAdmin({ detailLines: 5 });
    // Fresh volumes: a stack left over by --keep or an interrupted run keeps PostgreSQL
    // initialised with that run's password, which this run's new env file no longer holds.
    await stack.down();
    await checkPublishedPort();
    console.log(`Starting compose project ${stack.project} on ${stack.publicUrl} ...`);
    await waitHealthy();
    await checkWebApp();
    const cookie = await login();
    const uploaded = await uploadExample(cookie);
    const userId = await checkKeylessAi(cookie);
    await checkMcp(cookie);
    await checkContainer();
    await checkDemoFiles();
    await checkKnowledgeContainer(stack, {
      log: (line) => check(true, `knowledge container: ${line}`),
    });
    await findsByMeaning(cookie);
    await checkSearchModel(knowledgeImage, {
      name: `${stack.project}-search-model`,
      log: (line) => check(true, `search model: ${line}`),
    });
    await checkDatabaseRestart(cookie);
    const { pushed } = await gitPush(cookie, uploaded);
    const proposals = await createProposals(cookie, pushed);
    const interview = await createInterviewData(cookie, userId);
    const picture = await storePicture(cookie);
    await checkPicture(cookie, picture, "pictures");
    await readWordFile(cookie, "import");
    const document = await documentApproval(cookie);
    check(
      document?.approval?.person !== null && document?.basis.length > 0,
      "documents: the upload recorded who let the work instruction in, and its facts",
    );
    await findsDocument(cookie, "documents");
    await backupAndRestore(cookie, pushed, proposals, interview, picture, document);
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
  // Nothing of the run stays in Docker: the images it built go last, passed or failed.
  // With --no-build the images are someone else's and stay.
  if (!options.keep && options.build && !options.keepImage)
    await removeImage([options.image, knowledgeImage]);
  return failed ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Ctrl+C reaches Docker directly; this process stays to tear the stack down.
  process.on("SIGINT", () => console.error("\nInterrupted: stopping the stack ..."));
  process.exitCode = await main(parseArgs(process.argv.slice(2)));
}
