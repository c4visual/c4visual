import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { type CliIo, type ExitCode, run } from "@c4visual/cli";
import { afterEach } from "vitest";

/** The repository root; the default cwd of `runCli`. */
export const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** `examples/muster-fertigung`, the golden fixture, as an absolute path. */
export const EXAMPLE = join(REPO_ROOT, "examples", "muster-fertigung");

/** The example folder as typed in the repository root (forward slashes). */
export const EXAMPLE_ARG = "examples/muster-fertigung";

export interface RunOutcome {
  readonly code: ExitCode;
  readonly stdout: string;
  readonly stderr: string;
}

export interface RunOptions {
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  /** Default `en-US`, so tests do not depend on the machine's language. */
  readonly systemLocale?: string;
  readonly stdin?: Readable;
  /** The clock's date (local time). Default 2026-11-14, so no test depends on the day it runs. */
  readonly now?: Date;
}

/** A writable stream that keeps what was written. */
export function collector(): { readonly stream: Writable; text(): string } {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer | string, _encoding, callback) {
      chunks.push(chunk.toString());
      callback();
    },
  });
  return { stream, text: () => chunks.join("") };
}

/** Runs the CLI in-process with captured stdout and stderr. */
export async function runCli(
  argv: readonly string[],
  options: RunOptions = {},
): Promise<RunOutcome> {
  const stdout = collector();
  const stderr = collector();
  const io: CliIo = {
    cwd: options.cwd ?? REPO_ROOT,
    env: options.env ?? {},
    systemLocale: options.systemLocale ?? "en-US",
    stdin: options.stdin ?? Readable.from([]),
    stdout: stdout.stream,
    stderr: stderr.stream,
    now: () => options.now ?? new Date(2026, 10, 14, 12),
  };
  const code = await run(argv, io);
  return { code, stdout: stdout.text(), stderr: stderr.text() };
}

/** `severity code target` of every row in the README's "Expected diagnostics" table. */
export async function expectedDiagnostics(): Promise<string[]> {
  return readmeDiagnostics(await readFile(join(EXAMPLE, "README.md"), "utf8"));
}

/** `severity code target` of every row in the "Expected diagnostics" table of `readme`. */
export function readmeDiagnostics(readme: string): string[] {
  return [...readme.matchAll(/^\| (error|warning|info) \| (C4V-[A-Z]+-\d{3}) \| `([^`]+)`/gm)]
    .map(([, severity, code, target]) => `${severity} ${code} ${target}`)
    .sort();
}

const temporary: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 3 })),
  );
});

/** A fresh temporary folder, removed after the test. */
export async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "c4visual-cli-"));
  temporary.push(dir);
  return dir;
}

/** Writes `files` (POSIX paths) below `root`. */
export async function writeFiles(
  root: string,
  files: Readonly<Record<string, string | Uint8Array>>,
): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, ...path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }
}

/** A temporary workspace with `c4visual.json` and `files`. */
export async function tempWorkspace(
  files: Readonly<Record<string, string | Uint8Array>> = {},
  config: Readonly<Record<string, unknown>> = { dslVersion: "0", defaultLocale: "en" },
): Promise<string> {
  const root = await tempDir();
  await writeFiles(root, { "c4visual.json": JSON.stringify(config), ...files });
  return root;
}

/** The smallest workspace without findings. */
export const CLEAN_FILES: Readonly<Record<string, string>> = {
  "catalog/organization.c4v": 'company acme "Acme" {\n}\n',
  "departments/it/it.c4v": 'department it "IT" {\n}\n',
};
