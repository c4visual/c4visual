import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, test } from "vitest";
import { contentIdOf, storedText } from "../packages/model/src/content-id.ts";
import { classify, defaults, parseArgs, readWorkspace, summary } from "./compile-loop.mjs";

const SCRIPT = fileURLToPath(new URL("./compile-loop.mjs", import.meta.url));
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "c4visual-compile-loop-"));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

test("the defaults: the image's worker and demo company in the image, else the checkout's", () => {
  expect(defaults((path) => path === "/app/compile-worker.mjs")).toEqual({
    worker: "/app/compile-worker.mjs",
    workspace: "/app/demo/demo-company",
  });
  expect(defaults(() => false)).toEqual({
    worker: join(ROOT, "apps", "server", "dist", "compile-worker.mjs"),
    workspace: join(ROOT, "examples", "muster-fertigung"),
  });
});

test("the options: counts, paths and repeated Node flags; anything else is a usage error", () => {
  const base = { worker: "w.mjs", workspace: "ws" };
  expect(parseArgs([], base)).toEqual({ runs: 20, compiles: 400, nodeFlags: [], ...base });
  const options = parseArgs(
    [
      "--runs",
      "50",
      "--compiles",
      "100",
      "--node-flag",
      "--no-maglev",
      "--node-flag",
      "--max-opt=2",
    ],
    base,
  );
  expect(options).toMatchObject({
    runs: 50,
    compiles: 100,
    nodeFlags: ["--no-maglev", "--max-opt=2"],
  });
  expect(() => parseArgs(["--runs", "0"], base)).toThrow("--runs takes a whole number");
  expect(() => parseArgs(["--compiles", "1.5"], base)).toThrow("--compiles takes a whole number");
  expect(() => parseArgs(["--runs"], base)).toThrow("--runs needs a value");
  expect(() => parseArgs(["--fast", "1"], base)).toThrow("unknown option --fast");
});

test("a run finished only with exit code 0 and its last line; else the fault line is kept", () => {
  expect(
    classify({ status: 0, signal: null, output: "100 compiles\n200 compiles\ndone\n" }),
  ).toEqual({
    finished: true,
    exit: 0,
    compiles: 200,
    fault: null,
  });
  // The three signatures of #262: a V8 CHECK (Linux), an abort in Langium's code, an access violation.
  const check =
    "100 compiles\n\n#\n# Fatal error in , line 0\n# Check failed: new_capacity <= old_capacity.\n";
  expect(classify({ status: 133, signal: null, output: check })).toEqual({
    finished: false,
    exit: 133,
    compiles: 100,
    fault: "# Fatal error in , line 0",
  });
  expect(classify({ status: null, signal: "SIGSEGV", output: "300 compiles\n" })).toMatchObject({
    finished: false,
    exit: "SIGSEGV",
    compiles: 300,
    fault: null,
  });
  expect(classify({ status: 0, signal: null, output: "100 compiles\n" }).finished).toBe(false);
});

test("the summary counts crashes and bounds a crash rate after none", () => {
  const ok = { finished: true },
    crash = { finished: false };
  expect(summary([ok, crash, ok], { node: "v24.0.0", flags: [] })).toBe(
    "1 of 3 runs crashed (Node v24.0.0)",
  );
  expect(summary([ok, ok], { node: "v24.0.0", flags: [] })).toBe(
    "0 of 2 runs crashed (Node v24.0.0)",
  );
  expect(summary(Array(50).fill(ok), { node: "v24.0.0", flags: ["--no-maglev"] })).toBe(
    "0 of 50 runs crashed (Node v24.0.0 --no-maglev), so a crash rate per run above 6 % is unlikely",
  );
});

test("the workspace: its text files, and its documents with the content ids of packages/model", () => {
  const example = join(ROOT, "examples", "muster-fertigung");
  const { files, documents } = readWorkspace(example);
  expect(documents.map((document) => document.path)).toEqual([
    "catalog/anleitungen/edi-stoerungen.md",
    "departments/logistik/anleitungen/lieferung-annehmen.md",
    "departments/logistik/testfaelle/wareneingang.md",
  ]);
  for (const { path, id } of documents)
    expect(id, path).toBe(contentIdOf(storedText(readFileSync(join(example, path), "utf8"))));
  expect([...files.keys()]).toContain("c4visual.json");
  expect([...files.keys()].filter((path) => path.endsWith(".md"))).toEqual([]);

  // The id is that of the stored text: no byte order mark, LF, umlauts as UTF-8.
  const workspace = join(temp, "workspace");
  const text = "\ufeff# Störung 🔧\r\n\r\nWeiter\r\n";
  for (const path of ["catalog/a.md", "departments/it/x/b.md", "README.md", "departments/c.md"]) {
    mkdirSync(join(workspace, path, ".."), { recursive: true });
    writeFileSync(join(workspace, path), text);
  }
  const id = contentIdOf("# Störung 🔧\n\nWeiter\n");
  expect(readWorkspace(workspace)).toEqual({
    files: new Map(),
    documents: [
      { path: "catalog/a.md", id },
      { path: "departments/it/x/b.md", id },
    ],
  });
});

test("every compile gets the documents beside the files", () => {
  // A stand-in worker that answers with an error unless the message holds the documents.
  const worker = join(temp, "documents-worker.mjs");
  writeFileSync(
    worker,
    `import { parentPort } from "node:worker_threads";
parentPort.on("message", ({ kind, files, documents }) => {
  const complete = kind === "compile" && files.has("c4visual.json") && documents?.length === 3;
  parentPort.postMessage(complete ? { result: {} } : { error: { message: "incomplete" } });
});
`,
  );
  const workspace = join(ROOT, "examples", "muster-fertigung");
  const result = spawnSync(
    process.execPath,
    [SCRIPT, "--runs", "1", "--compiles", "2", "--worker", worker, "--workspace", workspace],
    { encoding: "utf8" },
  );
  expect(result.stdout).toContain("0 of 1 runs crashed");
  expect(result.status).toBe(0);
});

test("a native crash of a run is counted, and the loop exits with 1", () => {
  // A stand-in worker that answers one compile and then takes the process down as V8 does.
  const worker = join(temp, "crashing-worker.mjs");
  writeFileSync(
    worker,
    `import { parentPort } from "node:worker_threads";
let n = 0;
parentPort.on("message", () => { if (++n === 2) process.abort(); parentPort.postMessage({ result: {} }); });
`,
  );
  // The smallest workspace and one run: Windows takes its time over a process that aborts.
  const workspace = join(temp, "smallest");
  mkdirSync(workspace, { recursive: true });
  writeFileSync(join(workspace, "c4visual.json"), "{}\n");
  const result = spawnSync(
    process.execPath,
    [SCRIPT, "--runs", "1", "--compiles", "3", "--worker", worker, "--workspace", workspace],
    { encoding: "utf8" },
  );
  expect(result.stdout).toContain("run 1: CRASHED after 0 compiles");
  expect(result.stdout).toContain("1 of 1 runs crashed");
  expect(result.status).toBe(1);
});
