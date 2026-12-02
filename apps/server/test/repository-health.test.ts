// The repository part of the public health check: the access checks run on every call,
// the Git process only once per REPOSITORY_GIT_CHECK_TTL_MS after it passed, so calls in a row
// to the unauthenticated route never start a Git process each.

import { mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type GitRunner, GitWorkspace, processGitRunner } from "@c4visual/workspace";
import { afterEach, expect, test } from "vitest";
import { REPOSITORY_GIT_CHECK_TTL_MS, repositoryHealth } from "../src/model/repository-health.ts";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** A fresh bare repository, a runner that counts the Git processes it starts and a clock. */
async function setUp() {
  const dir = await mkdtemp(join(tmpdir(), "c4v-repository-health-"));
  dirs.push(dir);
  const workspace = await GitWorkspace.init(join(dir, "repo.git"));
  const processes: string[][] = [];
  const runner: GitRunner = {
    run: (binary, gitDir, args, options) => {
      processes.push([...args]);
      return processGitRunner.run(binary, gitDir, args, options);
    },
    start: (binary, gitDir, args, options) => {
      processes.push([...args]);
      return processGitRunner.start(binary, gitDir, args, options);
    },
  };
  const clock = { now: 1_000_000 };
  const check = repositoryHealth(async () => workspace, runner, { now: () => clock.now });
  return { workspace, processes, clock, check };
}

test("two calls in a row start one Git process; the next after the check's time ran out", async () => {
  const { processes, clock, check } = await setUp();
  await check();
  await check();
  expect(processes).toEqual([["rev-parse", "--is-bare-repository"]]);

  clock.now += REPOSITORY_GIT_CHECK_TTL_MS - 1;
  await check();
  expect(processes).toHaveLength(1);
  clock.now += 1;
  await check();
  expect(processes).toHaveLength(2);
});

test("the access checks still run on every call: a missing objects folder fails at once", async () => {
  const { workspace, processes, check } = await setUp();
  await check();
  const objects = join(workspace.gitDir, "objects");
  await rename(objects, `${objects}.offline`);
  try {
    await expect(check()).rejects.toThrow();
  } finally {
    await rename(`${objects}.offline`, objects);
  }
  await check();
  expect(processes).toHaveLength(1);
});

test("a failed Git check is not remembered: the next call runs Git again", async () => {
  const { workspace, processes, clock, check } = await setUp();
  await check();
  clock.now += REPOSITORY_GIT_CHECK_TTL_MS;
  // Without HEAD the folder is no repository for Git, while the access checks still pass.
  const head = join(workspace.gitDir, "HEAD");
  await rename(head, `${head}.offline`);
  try {
    await expect(check()).rejects.toThrow();
  } finally {
    await rename(`${head}.offline`, head);
  }
  expect(processes).toHaveLength(2);
  await check();
  expect(processes).toHaveLength(3);
  await check();
  expect(processes).toHaveLength(3);
});
