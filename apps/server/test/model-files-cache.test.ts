import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type GitRunResult, GitWorkspace, processGitRunner } from "@c4visual/workspace";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { CompileCache } from "../src/model/compile-cache.ts";
import { ModelService } from "../src/model/model-service.ts";
import { createBareRepository, knownBare, repeatsAnswered, writeCommits } from "./git-seed.ts";

// The workspace files of a commit kept in memory: a second read of a commit starts no git
// process, and the bound in bytes evicts the least recently read commit. The count is of the
// calls the service makes; below it, a repeated read of an object is answered from memory
// (`repeatsAnswered`), so the tests start few real git processes.

const CONFIG = '{"dslVersion":"0"}';
/** About 1 kB of workspace files, and about 2 kB. */
const SMALL = { "c4visual.json": CONFIG, "catalog/a.c4v": `// ${"a".repeat(1000)}\n` };
const LARGE = { "c4visual.json": CONFIG, "catalog/b.c4v": `// ${"b".repeat(2000)}\n` };

/** The object reads of every test's service, answered once. */
const ANSWERS = new Map<string, GitRunResult>();

let dir = "";
let small = "";
let large = "";

beforeAll(async () => {
  dir = join(tmpdir(), `c4v-test-files-cache-${randomUUID()}`);
  await createBareRepository(dir);
  [small = "", large = ""] = await writeCommits(dir, [
    { ref: "main", parent: null, files: { ...SMALL, "README.md": "not a workspace file\n" } },
    { ref: "scenario/large", parent: null, files: LARGE },
  ]);
});

afterAll(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

/**
 * A `ModelService` on the seeded repository, counting the calls it makes into the workspace (the
 * workspace answers a repeated object read from memory, so git processes do not show a miss of the
 * service's own cache).
 */
async function counted(fileCacheBytes?: number) {
  let processes = 0;
  const git = repeatsAnswered(processGitRunner, ANSWERS);
  const opened = await GitWorkspace.open(dir, { runner: knownBare(git) });
  const workspace = new Proxy(opened, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        processes++;
        return value.apply(target, args);
      };
    },
  });
  const models = new ModelService({
    workspace: async () => workspace,
    // Reading files never compiles.
    cache: { engineVersion: "files-cache-404" } as unknown as CompileCache,
    compile: () => Promise.reject(new Error("no compile")),
    applyOperations: () => Promise.reject(new Error("no plan")),
    ...(fileCacheBytes === undefined ? {} : { fileCacheBytes }),
  });
  /** The workspace calls `read` makes. */
  const processesOf = async (read: () => Promise<unknown>): Promise<number> => {
    const before = processes;
    await read();
    return processes - before;
  };
  return { models, processesOf };
}

describe("ModelService keeps the workspace files of a commit", () => {
  test("a second read of a commit's files or of one file starts no git process", async () => {
    const { models, processesOf } = await counted();
    let first = new Map<string, string>() as ReadonlyMap<string, string>;
    expect(await processesOf(async () => (first = await models.readFiles(small)))).toBeGreaterThan(
      0,
    );
    expect([...first]).toEqual(Object.entries(SMALL));
    let second = first;
    expect(await processesOf(async () => (second = await models.readFiles(small)))).toBe(0);
    expect(second).toBe(first);
    // Its files answer `readFile` too, also for a path that is no workspace file or none at all.
    let texts: Array<string | null> = [];
    const paths = ["catalog/a.c4v", "c4visual.json", "README.md", "catalog/none.c4v"];
    expect(
      await processesOf(async () => {
        texts = await Promise.all(paths.map((path) => models.readFile(small, path)));
      }),
    ).toBe(0);
    expect(texts).toEqual([SMALL["catalog/a.c4v"], CONFIG, null, null]);

    // One file of a commit not read as a whole: read once, then kept by commit and path.
    expect(await processesOf(() => models.readFile(large, "catalog/b.c4v"))).toBeGreaterThan(0);
    let text: string | null = null;
    expect(
      await processesOf(async () => (text = await models.readFile(large, "catalog/b.c4v"))),
    ).toBe(0);
    expect(text).toBe(LARGE["catalog/b.c4v"]);
    expect(await processesOf(() => models.readFile(large, "README.md"))).toBeGreaterThan(0);
    expect(await processesOf(() => models.readFile(large, "README.md"))).toBe(0);
  });

  test("concurrent reads of a commit share one; a ref name is never kept", async () => {
    const { models, processesOf } = await counted();
    const one = await processesOf(() => models.readFiles(small));
    const { models: other, processesOf: otherProcesses } = await counted();
    let reads: ReadonlyMap<string, string>[] = [];
    expect(
      await otherProcesses(async () => {
        reads = await Promise.all([other.readFiles(small), other.readFiles(small)]);
      }),
    ).toBe(one);
    expect(reads[1]).toBe(reads[0]);
    // `main` may move: each read of the name reads git again.
    expect(await processesOf(() => models.readFiles("main"))).toBeGreaterThan(0);
    expect(await processesOf(() => models.readFiles("main"))).toBeGreaterThan(0);
  });

  test("evicts the least recently read commit beyond the bound in bytes", async () => {
    // Room for the small commit's files or the large one's, not for both.
    const { models, processesOf } = await counted(2500);
    await models.readFiles(small);
    await models.readFiles(large);
    expect(await processesOf(() => models.readFiles(large))).toBe(0);
    expect(await processesOf(() => models.readFiles(small))).toBeGreaterThan(0);
    // Reading the small commit again evicted the large one.
    expect(await processesOf(() => models.readFiles(large))).toBeGreaterThan(0);
  });

  test("never keeps a commit whose files are larger than the bound, and evicts nothing for it", async () => {
    // Room for the small commit's files only.
    const { models, processesOf } = await counted(1500);
    await models.readFiles(small);
    await models.readFiles(large);
    expect(await processesOf(() => models.readFiles(large))).toBeGreaterThan(0);
    expect(await processesOf(() => models.readFiles(small))).toBe(0);
  });
});
