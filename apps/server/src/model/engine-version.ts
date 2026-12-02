import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { COMPILE_WORKER_BUNDLE } from "./compile-pool.ts";

/** The packages whose code decides what `compile()` returns. */
const COMPILER_PACKAGES = ["bpmn", "dsl", "engine", "model"] as const;

/** `packages/` of the monorepo, seen from apps/server/src/model. */
const PACKAGES_DIR = new URL("../../../../packages/", import.meta.url);

const HASH_LENGTH = 20;

let memo: Promise<string> | undefined;

/**
 * Identifies the compiler, so cached results of an older one are never served (the compile
 * cache is keyed by commit SHA and this version). Without an override it is a hash of the
 * sources and `package.json` of the compiler packages (`bpmn`, `dsl`, `engine`, `model`), so any
 * change to them, a pinned dependency range included, invalidates the cache. Where those sources
 * are not on disk (a bundled build), it hashes the compile worker's bundle next to the file this
 * module was bundled into (`compile-worker.mjs` beside `server.mjs`): every compile runs there,
 * so it holds the whole compiler. Computed once per process.
 */
export function engineVersion(): Promise<string> {
  memo ??= computeEngineVersion();
  return memo;
}

async function computeEngineVersion(): Promise<string> {
  let sources: { key: string; content: Buffer }[];
  try {
    // Every listing and read (about 200 files) starts at once: one awaited read after another
    // took seconds on a loaded machine. The hash still takes the files in a fixed order:
    // package by package, `package.json` first, then the sorted source paths.
    const packages = await Promise.all(
      COMPILER_PACKAGES.map(async (name) => {
        const root = new URL(`${name}/`, PACKAGES_DIR);
        const files = [
          "package.json",
          ...(await listFiles(new URL("src/", root))).map((path) => `src/${path}`),
        ];
        return Promise.all(
          files.map(async (path) => ({
            key: `${name}/${path}`,
            content: await readFile(new URL(path, root)),
          })),
        );
      }),
    );
    sources = packages.flat();
  } catch (error) {
    if (!isMissing(error)) throw error;
    return `bundle-${await hashCompileWorker()}`;
  }
  const hash = createHash("sha256");
  for (const { key, content } of sources) {
    hash.update(`${key}\0`);
    hash.update(content);
    hash.update("\0");
  }
  return `src-${hash.digest("hex").slice(0, HASH_LENGTH)}`;
}

/** Files below `dir`, as sorted POSIX paths relative to it. */
async function listFiles(dir: URL): Promise<string[]> {
  const base = fileURLToPath(dir);
  const entries = await readdir(base, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(base, join(entry.parentPath, entry.name)).replaceAll(sep, "/"))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

async function hashCompileWorker(): Promise<string> {
  const content = await readFile(new URL(`./${COMPILE_WORKER_BUNDLE}`, import.meta.url));
  return createHash("sha256").update(content).digest("hex").slice(0, HASH_LENGTH);
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}
