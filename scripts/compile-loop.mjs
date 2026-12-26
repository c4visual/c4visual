// The compile loop (#262): compiles one workspace many times in the server's own compile worker
// (apps/server/src/model/compile-pool.ts, the message `{ kind: "compile", files, documents }`), each
// run in a fresh Node process, and counts the runs that end in a native crash of Node instead of a
// clean exit. A machine check that costs no API call: a crash here is no error of a workspace (an
// error of the compile is an answer, not a crash) but a fault of the Node build or of the machine.
//
//   node scripts/compile-loop.mjs [--runs 20] [--compiles 400] [--workspace DIR] [--worker FILE] [--node-flag FLAG]...
//
// On a checkout the worker is apps/server/dist/compile-worker.mjs (`pnpm --filter
// @c4visual/server build`) and the workspace examples/muster-fertigung. In the Docker image they
// are /app/compile-worker.mjs and the demo company, so only this file needs mounting:
//
//   docker run --rm --entrypoint node -v ./scripts/compile-loop.mjs:/compile-loop.mjs:ro IMAGE /compile-loop.mjs
//
// Runs go one after another on purpose: the crashes of #262 came with one loop running alone and
// not when several ran side by side. They came after 100 to 500 compiles, when V8 optimizes. Exit code 0 when every run finished, 1 when one crashed, 2 on a
// usage error.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const IMAGE_WORKER = "/app/compile-worker.mjs";
const IMAGE_WORKSPACE = "/app/demo/demo-company";

/** The lines of a crash that say which fault it was (V8's fatal CHECKs, a signal, an abort). */
const FAULT =
  /Check failed|Fatal error|abort:|Invalid jump table|Segmentation fault|Illegal instruction|access violation|OnFatalError/i;

/** The defaults where this file runs: in the Docker image, else on a checkout. */
export function defaults(exists = existsSync) {
  return exists(IMAGE_WORKER)
    ? { worker: IMAGE_WORKER, workspace: IMAGE_WORKSPACE }
    : {
        worker: join(ROOT, "apps", "server", "dist", "compile-worker.mjs"),
        workspace: join(ROOT, "examples", "muster-fertigung"),
      };
}

/** The options of a command line; throws an Error with the usage problem. */
export function parseArgs(args, base = defaults()) {
  const options = { runs: 20, compiles: 400, nodeFlags: [], ...base };
  const count = (name, value) => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > 100_000)
      throw new Error(`${name} takes a whole number from 1 to 100000`);
    return n;
  };
  for (let i = 0; i < args.length; i++) {
    const name = args[i],
      value = args[i + 1];
    if (value === undefined) throw new Error(`${name} needs a value`);
    i++;
    if (name === "--runs") options.runs = count(name, value);
    else if (name === "--compiles") options.compiles = count(name, value);
    else if (name === "--workspace") options.workspace = resolve(value);
    else if (name === "--worker") options.worker = resolve(value);
    else if (name === "--node-flag") options.nodeFlags.push(value);
    else throw new Error(`unknown option ${name}`);
  }
  return options;
}

/** One run's outcome from its exit and its output (stdout and stderr together). */
export function classify({ status, signal, output }) {
  const text = String(output ?? "");
  const reached = [...text.matchAll(/^(\d+) compiles$/gm)].at(-1)?.[1];
  const finished = status === 0 && /^done$/m.test(text);
  return {
    finished,
    exit: signal ?? status,
    compiles: reached === undefined ? 0 : Number(reached),
    fault: finished
      ? null
      : (text
          .split(/\r?\n/)
          .find((line) => FAULT.test(line))
          ?.trim() ?? null),
  };
}

/** The closing line: how many runs crashed, and how sure a count of zero is. */
export function summary(outcomes, { node, flags }) {
  const crashed = outcomes.filter((o) => !o.finished).length;
  const setup = `Node ${node}${flags.length ? ` ${flags.join(" ")}` : ""}`;
  // With no crash in n runs, a crash rate above 3/n is ruled out at about 95 % (rule of three),
  // a statement worth making from 10 runs on.
  const bound =
    crashed === 0 && outcomes.length >= 10
      ? `, so a crash rate per run above ${Math.min(100, Math.ceil(300 / outcomes.length))} % is unlikely`
      : "";
  return `${crashed} of ${outcomes.length} runs crashed (${setup})${bound}`;
}

/**
 * The text of a document by its place (spec §3), and its content id. The rules of packages/model
 * (`isDocumentPath`, `contentIdOf` of `storedText`) again: in the image only this file is mounted.
 */
const DOCUMENT_PATH = /^(?:catalog|departments\/[A-Za-z_][A-Za-z0-9_]*)\/(?:[^/]+\/)*[^/]+\.md$/;
function contentId(text) {
  const stored = Buffer.from(text.replace(/^\ufeff/, "").replaceAll("\r\n", "\n"), "utf8");
  return createHash("sha1").update(`blob ${stored.length}\0`).update(stored).digest("hex");
}

/**
 * The two inputs of a compile, as the server reads them (paths with `/`): the workspace's text files,
 * and the documents with their content ids.
 */
export function readWorkspace(folder) {
  const files = new Map(),
    documents = [];
  for (const name of readdirSync(folder, { recursive: true, encoding: "utf8" }).sort()) {
    const file = join(folder, name);
    const path = relative(folder, file).split(sep).join("/");
    const isDocument = DOCUMENT_PATH.test(path);
    if (!(isDocument || /\.(c4v|bpmn|json)$/.test(name)) || !statSync(file).isFile()) continue;
    const text = readFileSync(file, "utf8");
    if (isDocument) documents.push({ path, id: contentId(text) });
    else files.set(path, text);
  }
  return { files, documents };
}

/** One run in this process: the worker compiles the workspace `compiles` times. */
async function child(worker, workspace, compiles) {
  const { Worker } = await import("node:worker_threads");
  const { files, documents } = readWorkspace(workspace);
  const thread = new Worker(pathToFileURL(worker));
  const compile = () =>
    new Promise((settle, fail) => {
      thread.once("message", (reply) =>
        reply.error ? fail(new Error(reply.error.message)) : settle(reply.result),
      );
      thread.postMessage({ kind: "compile", files, documents });
    });
  for (let i = 1; i <= compiles; i++) {
    await compile();
    if (i % 100 === 0 || i === compiles) console.log(`${i} compiles`);
  }
  await thread.terminate();
  console.log("done");
}

async function main(args) {
  if (args[0] === "--child") return child(args[1], args[2], Number(args[3]));
  let options;
  try {
    options = parseArgs(args);
    for (const [what, path] of [
      ["worker", options.worker],
      ["workspace", options.workspace],
    ])
      if (!existsSync(path))
        throw new Error(
          `no ${what} at ${path}${what === "worker" ? " (pnpm --filter @c4visual/server build)" : ""}`,
        );
  } catch (error) {
    console.error(`compile-loop: ${error.message}`);
    process.exitCode = 2;
    return;
  }
  console.log(
    `${options.runs} runs of ${options.compiles} compiles of ${options.workspace} in ${options.worker}`,
  );
  const outcomes = [];
  for (let run = 1; run <= options.runs; run++) {
    const started = Date.now();
    const result = spawnSync(
      process.execPath,
      [
        ...options.nodeFlags,
        fileURLToPath(import.meta.url),
        "--child",
        options.worker,
        options.workspace,
        String(options.compiles),
      ],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    const outcome = classify({ ...result, output: `${result.stdout}\n${result.stderr}` });
    outcomes.push(outcome);
    const seconds = Math.round((Date.now() - started) / 1000);
    console.log(
      outcome.finished
        ? `run ${run}: finished in ${seconds} s`
        : `run ${run}: CRASHED after ${outcome.compiles} compiles, exit ${outcome.exit}${outcome.fault ? `: ${outcome.fault}` : ""}`,
    );
  }
  console.log(summary(outcomes, { node: process.version, flags: options.nodeFlags }));
  process.exitCode = outcomes.every((o) => o.finished) ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  await main(process.argv.slice(2));
