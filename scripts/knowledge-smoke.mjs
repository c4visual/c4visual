// The knowledge container (ADR-0053) in a running stack with both images: `checkKnowledge(stack, { api })` is called by
// whoever has started one with `knowledgeImage` (scripts/compose-stack.mjs). By hand, with an own stack that is removed
// afterwards:
//
//   node scripts/knowledge-smoke.mjs --project c4visual-659 --image c4visual:659 --port 3659
//
// (the second image is <image's name>-knowledge with the same tag.) It checks from outside that the self-test travels the
// whole way, also after the container was killed in the middle of a job (which takes a minute) and after a restart of the server, and from
// inside the container what it reaches: the server, but PostgreSQL neither by name nor by address.

import { fileURLToPath } from "node:url";
import { createStack, parseStackArgs } from "./compose-stack.mjs";

const DEFAULTS = { project: "c4visual-knowledge", image: "c4visual:knowledge", port: 3997 };
const PAGE = "/api/v1/admin/knowledge-container";

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Asks until `done` likes the answer; the message says what was seen last. */
async function until(what, ask, done, seconds = 60) {
  const end = Date.now() + seconds * 1000;
  let last;
  while (Date.now() < end) {
    last = await ask().catch((error) => error.message);
    if (done(last)) return last;
    await pause(250);
  }
  throw new Error(`${what}: ${JSON.stringify(last)}`);
}

/** Signs the stack's admin in; answers a function for JSON requests. */
export async function signIn(stack) {
  const response = await fetch(`${stack.baseUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(stack.admin),
  });
  if (!response.ok) throw new Error(`sign-in: ${response.status} ${await response.text()}`);
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  return async (method, url) => {
    const answer = await fetch(`${stack.baseUrl}${url}`, { method, headers: { cookie } });
    if (!answer.ok) throw new Error(`${method} ${url}: ${answer.status} ${await answer.text()}`);
    return answer.json();
  };
}

/** Runs a script with Node inside the container, as its own user; answers what it printed. */
const inside = async (stack, script) =>
  String(await stack.exec("knowledge", ["node", "-e", script])).trim();

const connects = (host, port) =>
  `const s = require("node:net").connect({ host: ${JSON.stringify(host)}, port: ${port}, timeout: 3000 });
   const end = (word) => { console.log(word); process.exit(0); };
   s.on("connect", () => end("open")).on("error", (e) => end(e.code)).on("timeout", () => end("timeout"));`;

function expectEqual(what, actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${what}: ${JSON.stringify(actual)} instead of ${JSON.stringify(expected)}`);
  }
}

/** A self-test from start to end; `during` runs once it is in the list. */
async function selfTest(api, seconds) {
  const started = Date.now();
  await api("POST", `${PAGE}/self-test`);
  const { selfTest: result } = await until(
    "self-test",
    () => api("GET", PAGE),
    (page) => page?.jobs?.length === 0 && Date.parse(page.selfTest?.createdAt) >= started - 5_000,
    seconds,
  );
  expectEqual("self-test", [result.status, result.reason, result.batches], ["done", null, 3]);
}

/** Every check on a running stack; `log` gets one line per step. */
export async function checkKnowledge(stack, { log = () => {} } = {}) {
  const api = await signIn(stack);
  const connected = () =>
    until(
      "connected",
      () => api("GET", PAGE),
      (page) => page?.state === "connected",
      90,
    );
  const page = await connected();
  expectEqual("one version", page.version, page.serverVersion);
  await selfTest(api);
  log("the self-test travels the whole way");

  // From inside: who it is, what it may write and what it reaches.
  expectEqual("user", await inside(stack, "console.log(process.getuid())"), "1000");
  const written = (path) =>
    `try { require("node:fs").writeFileSync("${path}", "x"); console.log("written"); } catch (e) { console.log(e.code); }`;
  expectEqual("/app", await inside(stack, written("/app/x")), "EROFS");
  expectEqual("/tmp", await inside(stack, written("/tmp/x")), "written");
  const names = JSON.parse(
    await inside(stack, "console.log(JSON.stringify(Object.keys(process.env)))"),
  );
  expectEqual(
    "secrets in its environment",
    names.filter((name) => /^(?:C4V|POSTGRES|DATABASE|ANTHROPIC)/.test(name)).sort(),
    [
      "C4V_COMMIT",
      "C4V_KNOWLEDGE_CONTACT",
      "C4V_KNOWLEDGE_HOSTS",
      "C4V_KNOWLEDGE_PROXY",
      "C4V_KNOWLEDGE_SERVER_URL",
      "C4V_KNOWLEDGE_TOKEN",
      "C4V_KNOWLEDGE_TOKEN_FILE",
      "C4V_VERSION",
    ],
  );
  expectEqual("the server", await inside(stack, connects("c4visual", 3000)), "open");
  // The name service may take seconds to say no, so it is asked by itself, not within a connection's time limit.
  const byName = await inside(
    stack,
    `require("node:dns").lookup("postgres", (error, address) => console.log(error?.code ?? address))`,
  );
  if (!["ENOTFOUND", "EAI_AGAIN"].includes(byName)) throw new Error(`postgres by name: ${byName}`);
  const { stdout } = await stack.compose(["ps", "-q", "postgres"]);
  const inspected = await stack.run("docker", [
    "inspect",
    "-f",
    "{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}",
    String(stdout).trim(),
  ]);
  const addresses = String(inspected.stdout).trim().split(/\s+/);
  if (addresses.length === 0) throw new Error("postgres has no address");
  for (const address of addresses) {
    const answer = await inside(stack, connects(address, 5432));
    if (answer === "open") throw new Error(`postgres answers at ${address}`);
  }
  log("inside: not root, nothing to write, the server and no PostgreSQL");

  // The credential opens nothing but the jobs, also from where the container stands.
  const model = await inside(
    stack,
    `fetch("http://c4visual:3000/api/v1/refs", { headers: { authorization: "Bearer " + process.env.C4V_KNOWLEDGE_TOKEN } }).then((r) => console.log(r.status))`,
  );
  expectEqual("the credential on another route", model, "401");

  // Killed in the middle of a job: frozen, it still gets the job over its open request, and then it dies with it.
  await stack.compose(["pause", "knowledge"]);
  await api("POST", `${PAGE}/self-test`);
  const { jobs } = await until(
    "given out",
    () => api("GET", PAGE),
    (answer) => answer?.jobs?.[0]?.status === "running",
    20,
  );
  await stack.compose(["kill", "knowledge"]);
  await stack.compose(["up", "-d", "--wait", "--no-deps", "knowledge"]);
  const { selfTest: survived } = await until(
    "the job of the killed container",
    () => api("GET", PAGE),
    (answer) => answer?.jobs?.length === 0 && answer.selfTest?.id === jobs[0].id,
    100,
  );
  expectEqual("the job of the killed container", survived.status, "done");
  log("killed in the middle of a job: started again, it gets the job once more and finishes it");

  const stopping = Date.now();
  await stack.compose(["stop", "-t", "10", "c4visual"]);
  const seconds = (Date.now() - stopping) / 1000;
  // Docker kills after 10 s; the container's open requests must not hold the server that long.
  if (seconds > 8) throw new Error(`the server took ${seconds.toFixed(1)} s to stop`);
  await inside(stack, `require("node:child_process").execFileSync("node", ["/app/health.mjs"])`);
  await stack.compose(["up", "-d", "--wait", "--no-deps", "c4visual"]);
  const again = await signIn(stack);
  await until(
    "back",
    () => again("GET", PAGE),
    (answer) => answer?.state === "connected",
    90,
  );
  await selfTest(again);
  log(`the server stopped in ${seconds.toFixed(1)} s while the container waited, and both went on`);
}

/** `c4visual:659` → `c4visual-knowledge:659`. */
export const knowledgeImageOf = (image) => image.replace(/(:[^:/]+)?$/, "-knowledge$1");

async function main() {
  const options = parseStackArgs(process.argv.slice(2), DEFAULTS);
  const stack = createStack({
    project: options.project,
    image: options.image,
    knowledgeImage: knowledgeImageOf(options.image),
    port: options.port,
    version: "dev",
  });
  const log = (line) => process.stdout.write(`${line}\n`);
  let failed = true;
  try {
    if (options.build) {
      await stack.build({ inherit: true });
      log("both images are built");
    }
    await stack.hashAdmin();
    await stack.up({ timeout: 180 });
    await checkKnowledge(stack, { log });
    failed = false;
  } finally {
    if (failed) process.stderr.write(`${(await stack.logs({ tail: 40 })) ?? ""}\n`);
    if (options.keep) log(`kept; remove it with: ${stack.downCommand}`);
    else {
      await stack.remove({ image: options.build && !options.keepImage });
      stack.dispose();
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
