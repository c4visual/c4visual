// Smoke test of what `pnpm build` ships (and the Docker image runs): the bundles built by
// test/bundle.setup.ts, run with plain node. The full start against PostgreSQL, the SPA and git
// in the image is scripts/docker-smoke.mjs; with C4V_TEST_DATABASE_URL set (see
// test/postgres.test.ts), the last test starts the bundle against a real PostgreSQL here too.

import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { builtinModules } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { KNOWLEDGE_VECTOR_BYTES } from "@c4visual/api-contract";
import { applyOperations, compile } from "@c4visual/engine";
import { DEFAULT_IMPORT_READ_LIMITS, readImportFile, wordReadLimits } from "@c4visual/import";
import type { EditOperation } from "@c4visual/model";
import { Client } from "pg";
import { afterEach, describe, expect, inject, test } from "vitest";
import { importFixture } from "../../../packages/import/test/import-fixtures.ts";
import { verifyPassword } from "../src/auth/password.ts";
import { defaultGitHooks, HOOK_SCRIPT_FILE } from "../src/git/receive.ts";
import { checkPage } from "../src/knowledge/check-page.ts";
import { PAGE_WORKER_BUNDLE, PageChecker } from "../src/knowledge/page-checker.ts";
import { COMPILE_WORKER_BUNDLE, CompilePool } from "../src/model/compile-pool.ts";
import { VECTOR_WORKER_BUNDLE } from "../src/search/vector-index.ts";
import { IMPORT_WORKER_BUNDLE, ImportReader } from "../src/write/import-reader.ts";
import { readWordWithCleanPictures } from "../src/write/word-reader.ts";
import {
  BUNDLE_FILE,
  COMPILE_WORKER_FILE,
  GIT_HOOK_SCRIPT_FILE,
  HASH_PASSWORD_FILE,
  IMPORT_WORKER_FILE,
  MIGRATIONS_DIR,
  PAGE_WORKER_FILE,
  SUPPORT_FILE,
  VECTOR_WORKER_FILE,
} from "../vite.config.ts";
import { EXAMPLE_DIR, readTree } from "./model-fixtures.ts";

const bundleDir = inject("bundleDir");
const MIGRATIONS_SOURCE = fileURLToPath(new URL("../drizzle", import.meta.url));
const GIT_HOOK_SOURCE = fileURLToPath(new URL("../src/git/git-hook.mjs", import.meta.url));
const SESSION_SECRET = "bundle-test-session-secret-0123456789";
const adminUrl = process.env.C4V_TEST_DATABASE_URL;

const temps: string[] = [];
const children: ChildProcess[] = [];

afterEach(async () => {
  for (const child of children.splice(0)) child.kill();
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "c4visual-bundle-run-"));
  temps.push(dir);
  return dir;
}

/** The environment of a bundle run: no server variables of the developer's shell. */
function bundleEnv(overrides: Record<string, string>): NodeJS.ProcessEnv {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !name.startsWith("C4V_") && name !== "DATABASE_URL",
    ),
  );
  return { ...env, ...overrides };
}

interface Run {
  readonly child: ChildProcess;
  readonly stdout: () => string;
  readonly stderr: () => string;
  readonly exit: Promise<number | null>;
}

function runBundle(
  file: string,
  env: Record<string, string>,
  stdin = "",
  args: readonly string[] = [],
): Run {
  const child = spawn(process.execPath, [join(bundleDir, file), ...args], {
    cwd: bundleDir,
    env: bundleEnv(env),
    stdio: "pipe",
  });
  children.push(child);
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
  child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
  child.stdin.end(stdin);
  return {
    child,
    stdout: () => Buffer.concat(stdout).toString("utf8"),
    stderr: () => Buffer.concat(stderr).toString("utf8"),
    exit: new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("close", resolve);
    }),
  };
}

/**
 * The import specifiers of an ES module bundle. JSDoc type imports in bundled comments
 * (`{import("fastify").FastifyInstance}`) are not imports.
 */
function importsOf(code: string): string[] {
  return [
    ...code.matchAll(/^\s*import\s[^;]*?\bfrom\s+"([^"]+)"/gm),
    ...code.matchAll(/^\s*import\s+"([^"]+)"/gm),
    ...code.matchAll(/\bimport\(\s*"([^"]+)"\s*\)(?!\.[A-Z])/g),
  ].map(([, specifier]) => specifier as string);
}

/** A local TCP port nothing listens on. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  if (address === null || typeof address === "string") throw new Error("no port");
  return address.port;
}

describe("bundle", () => {
  test("dist holds the bundles, the migrations and the copied git hook script", async () => {
    // No quick start script any more: the server creates the quick start's logins itself.
    expect((await readdir(bundleDir)).sort()).toEqual(
      [
        BUNDLE_FILE,
        COMPILE_WORKER_FILE,
        GIT_HOOK_SCRIPT_FILE,
        HASH_PASSWORD_FILE,
        IMPORT_WORKER_FILE,
        MIGRATIONS_DIR,
        PAGE_WORKER_FILE,
        SUPPORT_FILE,
        VECTOR_WORKER_FILE,
      ].sort(),
    );
    // The server starts the compile worker by this name (src/model/compile-pool.ts).
    expect(COMPILE_WORKER_BUNDLE).toBe(COMPILE_WORKER_FILE);
    // And the import worker by this one (src/write/import-reader.ts).
    expect(IMPORT_WORKER_BUNDLE).toBe(IMPORT_WORKER_FILE);
    expect(PAGE_WORKER_BUNDLE).toBe(PAGE_WORKER_FILE);
    expect(VECTOR_WORKER_BUNDLE).toBe(VECTOR_WORKER_FILE);
    const copied = await readdir(join(bundleDir, MIGRATIONS_DIR), { recursive: true });
    const source = await readdir(MIGRATIONS_SOURCE, { recursive: true });
    expect(copied.sort()).toEqual(source.sort());
    expect(await readFile(join(bundleDir, MIGRATIONS_DIR, "meta", "_journal.json"), "utf8")).toBe(
      await readFile(join(MIGRATIONS_SOURCE, "meta", "_journal.json"), "utf8"),
    );
  });

  test("git-hook.mjs is the source script, unchanged, where the bundled server looks for it", async () => {
    // The Docker image runs it from /app beside server.mjs, with the wrappers in /app/git-hooks.
    expect(GIT_HOOK_SCRIPT_FILE).toBe(HOOK_SCRIPT_FILE);
    const copied = await readFile(join(bundleDir, GIT_HOOK_SCRIPT_FILE));
    expect(copied.equals(await readFile(GIT_HOOK_SOURCE))).toBe(true);
    expect(copied.includes(0x0d)).toBe(false);
    const hooks = defaultGitHooks(pathToFileURL(join(bundleDir, BUNDLE_FILE)).href);
    expect(hooks.script).toBe(join(bundleDir, GIT_HOOK_SCRIPT_FILE));
  });

  test("each bundle is one ES module that imports only Node built-ins", async () => {
    const builtins = new Set(builtinModules);
    for (const file of [
      BUNDLE_FILE,
      HASH_PASSWORD_FILE,
      COMPILE_WORKER_FILE,
      IMPORT_WORKER_FILE,
      PAGE_WORKER_FILE,
      SUPPORT_FILE,
      VECTOR_WORKER_FILE,
    ]) {
      const specifiers = importsOf(await readFile(join(bundleDir, file), "utf8"));
      expect(specifiers.length).toBeGreaterThan(0);
      for (const specifier of specifiers) {
        expect(
          specifier.startsWith("node:") || builtins.has(specifier),
          `${file} imports ${specifier}`,
        ).toBe(true);
      }
    }
  });

  test("the compiler grammar is confined to compile-worker.mjs", async () => {
    const server = await readFile(join(bundleDir, BUNDLE_FILE), "utf8");
    const worker = await readFile(join(bundleDir, COMPILE_WORKER_FILE), "utf8");
    // These actual compiler symbols stay in the unminified worker. Checking both sides
    // prevents a renamed or removed marker from making the absence assertion vacuous.
    for (const symbol of ["C4visualGrammar", "createC4visualServices"]) {
      expect(worker, `worker contains ${symbol}`).toContain(symbol);
      expect(server, `server excludes ${symbol}`).not.toContain(symbol);
    }
  });

  test("compile-worker.mjs answers exactly what the engine returns, compiles and plans", async () => {
    const pool = new CompilePool({
      size: 1,
      workerUrl: pathToFileURL(join(bundleDir, COMPILE_WORKER_FILE)),
    });
    try {
      const files = await readTree(EXAMPLE_DIR);
      const result = await compile(files);
      expect(await pool.compile(files)).toStrictEqual(result);
      // The bundle plans edit operations too (the engine's `applyOperations`).
      const operations: EditOperation[] = [
        { op: "addRole", department: "org:vertrieb", name: "Disponent", id: "disponent" },
      ];
      expect(await pool.applyOperations(files, operations, { base: result })).toStrictEqual(
        await applyOperations(files, operations, { base: result }),
      );
    } finally {
      await pool.close();
    }
  });

  test("import-worker.mjs reads a workbook and a Word file as the import does, and refuses as it does", async () => {
    const reader = new ImportReader({
      workerUrl: pathToFileURL(join(bundleDir, IMPORT_WORKER_FILE)),
    });
    try {
      for (const name of ["excel.xls", "excel.xlsx", "libreoffice.ods"]) {
        const file = { name, data: importFixture(name) };
        expect(await reader.read(file, DEFAULT_IMPORT_READ_LIMITS), name).toStrictEqual(
          readImportFile(file, DEFAULT_IMPORT_READ_LIMITS),
        );
      }
      const text = { name: "x.pdf", data: new TextEncoder().encode("no spreadsheet") };
      await expect(reader.read(text, DEFAULT_IMPORT_READ_LIMITS)).rejects.toMatchObject({
        name: "ImportError",
        code: "invalid_import",
        details: { reason: "unsupported_format" },
      });
      const limits = wordReadLimits({ maxBytes: 1e6, maxPictureBytes: 1e6, maxTextBytes: 1e6 });
      const word = importFixture("word.docx");
      expect(await reader.readWord(word, limits)).toStrictEqual(
        readWordWithCleanPictures(word, limits),
      );
    } finally {
      await reader.close();
    }
  });

  test("page-worker.mjs checks a page as the sources do", async () => {
    const checker = new PageChecker({
      workerUrl: pathToFileURL(join(bundleDir, PAGE_WORKER_FILE)),
    });
    try {
      const page = { text: "# Titel\n\n[x](javascript:1)" };
      expect(await checker.check([page])).toEqual([checkPage(page)]);
    } finally {
      await checker.close();
    }
  });

  test("vector-worker.mjs compares vectors, and starts without the rest of the server", async () => {
    const file = join(bundleDir, VECTOR_WORKER_FILE);
    expect((await stat(file)).size).toBeLessThan(10_000);
    const worker = new Worker(pathToFileURL(file));
    try {
      const vector = new Int8Array(KNOWLEDGE_VECTOR_BYTES).fill(16);
      const batch = { passages: Float64Array.of(7), owners: ["p1"], vectors: vector };
      worker.postMessage({ kind: "add", to: "used", ...batch });
      worker.postMessage({ kind: "nearest", id: 1, question: vector, allowed: ["p1"], limit: 5 });
      const [answer] = await once(worker, "message");
      expect(answer).toMatchObject({ id: 1, near: [{ owner: "p1", passage: 7 }] });
    } finally {
      await worker.terminate();
    }
  });

  test("hash-password.mjs prints a hash the server accepts", async () => {
    const run = runBundle(HASH_PASSWORD_FILE, {}, "a long enough password\n");
    expect(await run.exit).toBe(0);
    const hash = run.stdout().trim();
    expect(await verifyPassword("a long enough password", hash)).toBe(true);

    const short = runBundle(HASH_PASSWORD_FILE, {}, "too short\n");
    expect(await short.exit).toBe(1);
    expect(short.stderr()).toBe("The password must be at least 12 characters.\n");
  });

  test("support.mjs says what it finds without a server, a database or a repository, and makes none", async () => {
    const repo = join(await tempDir(), "musterwerk");
    const at = { time: Date.UTC(2027, 0, 12, 14, 32) };
    const log = [
      {
        level: 40,
        ...at,
        msg: "database not reachable yet, retrying",
        err: { type: "DatabaseError", code: "ENOTFOUND" },
      },
      {
        level: 60,
        ...at,
        msg: "startup failed: the host db.musterwerk.example",
        err: { type: "DatabaseError" },
      },
    ].map((line) => `c4visual-1  | ${JSON.stringify(line)}`);
    const env = {
      DATABASE_URL: `postgres://muster:geheim@127.0.0.1:${await closedPort()}/musterwerk`,
      C4V_SESSION_SECRET: SESSION_SECRET,
      C4V_REPO_PATH: repo,
      C4V_PUBLIC_URL: "https://erp.musterwerk.example",
    };
    const run = runBundle(SUPPORT_FILE, env, `${log.join("\r\n")}\r\n`, ["--log"]);
    expect(await run.exit, run.stderr()).toBe(0);
    const text = run.stdout();
    expect(text).toMatch(/DATABASE\n +answers +failed, ECONNREFUSED\n/);
    expect(text).toMatch(/can be read +failed, ENOENT\n/);
    expect(text).toMatch(/https address +yes\n/);
    expect(text).toMatch(/AREAS\n +on +failed, ECONNREFUSED\n/);
    expect(text).toMatch(
      /warning {2}1 x {2}database not reachable yet, retrying\n {6}DatabaseError, ENOTFOUND\n/,
    );
    expect(text).toMatch(/fatal {2}1 x {2}startup failed\n/);
    expect(text + run.stderr()).not.toMatch(/muster|geheim/i);
    await expect(stat(repo)).rejects.toThrow("ENOENT");
  });

  test("support.mjs names the settings the server does not start with", async () => {
    const run = runBundle(SUPPORT_FILE, { C4V_SESSION_SECRET: "geheim", C4V_MUSTER: "x" });
    expect(await run.exit, run.stderr()).toBe(0);
    expect(run.stdout()).toMatch(
      /settings +refused\n +refused variables +C4V_SESSION_SECRET, DATABASE_URL\n +variables set +C4V_SESSION_SECRET\n +unknown C4V_ names +1\n/,
    );
    expect(run.stdout()).toMatch(/answers +not known here\n/);
    // Nobody gave it a log, so it does not say that there was nothing in it.
    expect(run.stdout()).toMatch(/WARNINGS AND ERRORS\n {2}not known here\n$/);
    expect(run.stdout() + run.stderr()).not.toMatch(/geheim|muster/i);
  });

  test("server.mjs refuses an invalid configuration", async () => {
    const run = runBundle(BUNDLE_FILE, { C4V_SESSION_SECRET: "short" });
    expect(await run.exit).toBe(1);
    expect(run.stderr()).toContain("Invalid configuration:");
    expect(run.stderr()).toContain("DATABASE_URL: is required");
    expect(run.stderr()).toContain("C4V_SESSION_SECRET: must be at least 32 characters");
    expect(run.stderr()).toContain("Docker (compose.yaml): fix .env next to compose.yaml;");
    expect(run.stderr()).not.toContain("See apps/server/.env.example.");
  });

  test("server.mjs creates the repository, finds its migrations, then waits for the database", {
    timeout: 30_000,
  }, async () => {
    const dir = await tempDir();
    const repo = join(dir, "repo");
    const run = runBundle(BUNDLE_FILE, {
      DATABASE_URL: `postgres://c4visual:unused@127.0.0.1:${await closedPort()}/c4visual`,
      C4V_SESSION_SECRET: SESSION_SECRET,
      C4V_REPO_PATH: repo,
      C4V_WEB_DIR: join(dir, "no-web-app"),
    });
    type Entry = {
      level: number;
      msg: string;
      attempt?: number;
      err?: { message?: string; code?: string };
    };
    /** The complete log lines so far (the last chunk may end mid-line). */
    const entries = () =>
      run
        .stdout()
        .split("\n")
        .slice(0, -1)
        .map((line) => JSON.parse(line) as Entry);
    const RETRY = "database not reachable yet, retrying";
    const retried = () => entries().filter((entry) => entry.level === 40 && entry.msg === RETRY);
    // The migrator reads drizzle/ before it connects, so a missing folder would fail at once;
    // the refused connection is retried (db/wait.ts). Two retries, then stop the server.
    const exited = run.exit.then(() => "exited" as const);
    while (retried().length < 2) {
      const outcome = await Promise.race([exited, new Promise((r) => setTimeout(r, 50))]);
      if (outcome === "exited") throw new Error(`server.mjs exited:\n${run.stdout()}`);
    }
    run.child.kill();
    // A bare repository with HEAD → main (model/repository.ts).
    expect(await readFile(join(repo, "HEAD"), "utf8")).toBe("ref: refs/heads/main\n");
    const retries = retried().slice(0, 2);
    expect(retries.map((entry) => entry.attempt)).toEqual([1, 2]);
    // Retry classification uses the original cause, while logging suppresses SQL details.
    for (const retry of retries)
      expect(retry.err).toEqual({
        type: "DatabaseError",
        message: "Database operation failed",
        stack: "[redacted]",
        // The connection that failed, so the log tells an unreachable host from a refused
        // password.
        code: "ECONNREFUSED",
      });
    expect(entries().some((entry) => entry.level === 60)).toBe(false);
  });

  test.skipIf(!adminUrl)(
    "server.mjs serves the API and the web app (real PostgreSQL)",
    {
      timeout: 60_000,
    },
    async () => {
      const name = `c4v_bundle_${randomBytes(6).toString("hex")}`;
      const admin = async (statement: string) => {
        const client = new Client({ connectionString: adminUrl });
        await client.connect();
        await client.query(statement).finally(() => client.end());
      };
      await admin(`create database ${name}`);
      try {
        const dir = await tempDir();
        const web = join(dir, "web");
        await mkdir(join(web, "assets"), { recursive: true });
        await writeFile(join(web, "index.html"), "<!doctype html><title>C4visual</title>\n");
        const url = new URL(adminUrl ?? "");
        url.pathname = `/${name}`;
        const port = await closedPort();
        const run = runBundle(BUNDLE_FILE, {
          DATABASE_URL: url.toString(),
          C4V_SESSION_SECRET: SESSION_SECRET,
          C4V_PORT: String(port),
          C4V_REPO_PATH: join(dir, "repo"),
          C4V_WEB_DIR: web,
        });
        const base = `http://127.0.0.1:${port}`;
        let health: Response | undefined;
        for (let attempt = 0; attempt < 100 && health === undefined; attempt++) {
          health = await fetch(`${base}/api/v1/health`).catch(async () => {
            await new Promise((resolve) => setTimeout(resolve, 200));
            return undefined;
          });
        }
        expect(await health?.json()).toMatchObject({ status: "ok", compilePool: { workers: 0 } });
        const page = await fetch(`${base}/r/main/landscape`);
        expect(page.status).toBe(200);
        expect(await page.text()).toContain("<title>C4visual</title>");
        expect((await stat(join(dir, "repo", "HEAD"))).isFile()).toBe(true);
        run.child.kill();
        await run.exit;
      } finally {
        await admin(`drop database if exists ${name} with (force)`);
      }
    },
  );
});
