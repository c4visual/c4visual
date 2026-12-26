import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GitWorkspace } from "@c4visual/workspace";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { importHistory } from "./helpers";

// `commitsChanging` (#402): the commits that add or remove a line matching a pattern in some
// paths, newest first, along the first parents; the server's „Statusverlauf“ reads it.

vi.setConfig({ testTimeout: 30_000 });

const FILE = "departments/v/v.c4v";
let workspace: GitWorkspace;
let fixtureDir: string;
let ids: Record<string, string>;

beforeAll(async () => {
  fixtureDir = await mkdtemp(join(tmpdir(), "c4v-workspace-"));
  workspace = await GitWorkspace.init(join(fixtureDir, "workspace.git"));
  ids = await importHistory(workspace, {
    root: { branch: "main", parent: null, upsert: { [FILE]: 'process p "P" {}\n' } },
    draft: {
      branch: "main",
      parent: "root",
      upsert: { [FILE]: 'process p "P" {\n  properties { review_status "draft" }\n}\n' },
    },
    other: {
      branch: "main",
      parent: "draft",
      upsert: { "catalog/a.c4v": 'system a "A" {}\n' },
    },
    approved: {
      branch: "main",
      parent: "other",
      upsert: { [FILE]: 'process p "P" {\n  properties { review_status "approved" }\n}\n' },
    },
  });
});

afterAll(async () => {
  await rm(fixtureDir, { recursive: true, force: true });
});

test("lists the commits that changed a matching line of the paths, newest first", async () => {
  const head = ids.approved as string;
  const commits = await workspace.commitsChanging(head, [FILE], "review_status", 10);
  expect(
    commits.map((entry) => Object.entries(ids).find(([, id]) => id === entry.commit)?.[0]),
  ).toEqual(["approved", "draft"]);
  expect(commits[0]?.parent).toBe(ids.other);
  expect(commits[0]?.parents).toEqual([ids.other]);
  expect(commits[0]?.author.name).not.toBe("");
  expect(commits[0]?.date).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  expect(await workspace.commitsChanging(head, [FILE], "review_status", 1)).toHaveLength(1);
  expect(await workspace.commitsChanging(head, ["catalog/a.c4v"], "review_status", 10)).toEqual([]);
  expect(await workspace.commitsChanging(head, [], "review_status", 10)).toEqual([]);
  // Without a pattern: whatever changed in the file, and nothing of the other files.
  const all = await workspace.commitsChanging(head, [FILE], null, 10);
  expect(all.map(({ commit }) => commit)).toEqual(
    expect.arrayContaining(commits.map(({ commit }) => commit)),
  );
  expect(all.length).toBeGreaterThan(commits.length);
  expect(all.map(({ commit }) => commit)).not.toContain(ids.other);
  // Along a given line, each against the next: the same answers, the root commit included.
  const { stdout } = spawnSync("git", ["rev-list", "--first-parent", head], {
    cwd: workspace.gitDir,
  });
  const line = stdout.toString().trim().split("\n");
  for (const pattern of [null, "review_status"]) {
    expect(await workspace.commitsChangingAlong(line, [FILE], pattern)).toEqual(
      await workspace.commitsChanging(head, [FILE], pattern, 1000),
    );
  }
  expect(await workspace.commitsChangingAlong([], [FILE], null)).toEqual([]);
  // A change of another file in the same folder is none of this one.
  expect(await workspace.commitsChangingAlong(line, ["catalog/neben.c4v"], null)).toEqual([]);
  await expect(workspace.commitsChanging(head, [FILE], "x", 0)).rejects.toThrow(RangeError);
});
