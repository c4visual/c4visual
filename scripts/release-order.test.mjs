// The order of a release (#818): published first, its pull request merged afterwards, with the files of the
// tag. The check itself, on a real repository; its step in ci.yml; that no job of the publisher needs `main`;
// and the order in docs/process/release.md.

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { acceptedRun } from "./release.mjs";
import { releaseChange, releaseProblem } from "./release-order.mjs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const workflow = read(".github/workflows/release.yml");

const RELEASED = { "package.json": '{ "version": "1.1.0" }', "a.txt": "b" };
/**
 * What HEAD can be, each a commit on `before`, the `main` at 1.0.0: `release` has the tag v1.1.0, and what comes after a squash
 * merge stands beside it. `pull` is GitHub's merge of the release's pull request instead, on the `main` before it.
 */
const COMMITS = {
  before: { "package.json": '{ "version": "1.0.0" }', "a.txt": "a" },
  release: RELEASED,
  merged: RELEASED,
  pull: RELEASED,
  kept: { "a.txt": "other" },
  untagged: { ...RELEASED, "package.json": '{ "version": "1.2.0" }' },
  others: { ...RELEASED, "a.txt": "c", "new.txt": "n" },
};

/** One repository for all cases: making one is slow on Windows, where a test once ran out of its time (#984). */
let dir;
/** The id of each commit. */
let ids;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "c4visual-release-order-"));
  const names = Object.keys(COMMITS);
  const mark = (name) => `:${names.indexOf(name) + 1}`;
  const stream = [
    ...names.flatMap((name) => [
      ...[`commit refs/heads/${name}`, `mark ${mark(name)}`],
      ...["committer t <t@example.invalid> 1700000000 +0000", "data 0", ""],
      ...(name === "before" ? [] : [`from ${mark("before")}`]),
      ...(name === "pull" ? [`merge ${mark("release")}`] : []),
      ...Object.entries(COMMITS[name]).flatMap(([file, text]) => [
        ...[`M 100644 inline ${file}`, `data ${text.length}`, text],
      ]),
      "",
    ]),
    ...["reset refs/tags/v1.1.0", `from ${mark("release")}`, ""],
  ];
  const git = (args, input) => {
    const { status, stderr } = spawnSync("git", args, { cwd: dir, encoding: "utf8", input });
    expect(status, `git ${args[0]}: ${stderr}`).toBe(0);
  };
  git(["init", "--quiet", "--template="]);
  git(["fast-import", "--quiet", "--export-marks=marks"], stream.join("\n"));
  const lines = readFileSync(join(dir, "marks"), "utf8").trim().split("\n");
  const byMark = new Map(lines.map((line) => line.split(" ")));
  ids = Object.fromEntries(names.map((name) => [name, byMark.get(mark(name))]));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** What the check finds with this commit as HEAD, and `today` as the commit that `main` is at by now. Moves both without git. */
function changeOf(head, today) {
  writeFileSync(join(dir, ".git/HEAD"), `${ids[head]}\n`);
  const main = join(dir, ".git/refs/remotes/origin/main");
  rmSync(main, { force: true });
  if (today !== undefined) {
    mkdirSync(dirname(main), { recursive: true });
    writeFileSync(main, `${ids[today]}\n`);
  }
  return releaseChange(dir);
}
const NEW = {
  before: "1.0.0",
  version: "1.1.0",
  outdated: false,
  tagged: true,
  differing: [],
};
const everything = async () => true;

test("a change that keeps the version passes, and nobody is asked", async () => {
  const change = changeOf("kept");
  expect(change).toEqual({ before: "1.0.0", version: "1.0.0" });
  const asked = async () => {
    throw new Error("the registry was asked");
  };
  expect(await releaseProblem(change, asked)).toBeNull();
});

test("a published version with the files of its tag passes, although the tag is not in the history", async () => {
  const change = changeOf("merged");
  expect(change).toEqual(NEW);
  expect(await releaseProblem(change, everything)).toBeNull();
});

test("a version stays red until both images are there, and the sentence names the missing one", async () => {
  // Before the tag: neither the tag nor an image.
  const change = changeOf("untagged");
  expect(change).toEqual({ before: "1.0.0", version: "1.2.0", outdated: false, tagged: false });
  const none = await releaseProblem(change, async () => false);
  expect(none).toMatch(
    /^Version 1\.2\.0 is not published yet: .*knowledge.* and the server's image/,
  );
  expect(none).toContain("back to draft");
  // Between the two version tags of the publisher.
  const half = async (_, { suffix }) => suffix === "-knowledge";
  const one = await releaseProblem(NEW, half);
  expect(one).toContain("not published yet: the server's image cannot");
  expect(one).not.toContain("knowledge");
});

test("a registry that does not answer is not a missing image", async () => {
  const silent = async () => {
    throw new Error("HTTP 503");
  };
  const problem = await releaseProblem(NEW, silent);
  expect(problem).toMatch(/^Nobody knows right now .*HTTP 503/);
  expect(problem).toContain("does not mean that it is missing");
  expect(problem).not.toContain("not published yet");
});

test("GitHub's merge of the pull request on today's main counts", () => {
  expect(changeOf("pull", "before")).toEqual(NEW);
});

test("the run on main after the merge is not about an older main", () => {
  expect(changeOf("merged", "merged")).toEqual(NEW);
});

test("a result about an older main does not count", async () => {
  const change = changeOf("pull", "kept");
  expect(change).toEqual({ ...NEW, outdated: true });
  expect(await releaseProblem(change, everything)).toMatch(
    /^main has changed .*gh pr update-branch/,
  );
});

test("a version with build metadata is looked up by its image tag", async () => {
  const asked = [];
  const published = async (version) => asked.push(version) > 0;
  expect(await releaseProblem({ ...NEW, version: "1.1.0+7" }, published)).toBeNull();
  expect(asked).toEqual(["1.1.0_7", "1.1.0_7"]);
});

test("files other than those of the tag are named, and so is a tag that is not there", async () => {
  const change = changeOf("others");
  expect(change.differing).toEqual(["a.txt", "new.txt"]);
  expect(await releaseProblem(change, everything)).toMatch(/tag v1\.1\.0: a\.txt, new\.txt\. /);
  const many = Array.from({ length: 12 }, (_, index) => `f${index}`);
  expect(await releaseProblem({ ...NEW, differing: many }, everything)).toContain("f9 and 2 more.");
  expect(await releaseProblem({ ...NEW, tagged: false }, everything)).toContain(
    "its tag v1.1.0 is not",
  );
});

test("CI runs it on pull requests and on main, not in the run a release needs before its tag", () => {
  const ci = read(".github/workflows/ci.yml");
  const verify = ci.slice(ci.indexOf("\n  verify:\n"), ci.indexOf("\n  server:\n"));
  const step = verify.split("- name: A new version is published before it is merged\n")[1];
  expect(step?.split("\n").slice(0, 2)).toEqual([
    "        if: github.event_name != 'workflow_dispatch' && github.repository == 'c4visual/c4visual'",
    "        run: node scripts/release-order.mjs",
  ]);
  // The tags and the parent commit are there, and no package is needed yet.
  expect(verify).toMatch(/^ {10}fetch-depth: 0$/m);
  expect(verify.indexOf("release-order.mjs")).toBeLessThan(verify.indexOf("- name: Install\n"));
});

test("a release takes the runs started by hand on its pull request's branch", () => {
  const sha = "a".repeat(40);
  const run = { head_sha: sha, status: "completed", conclusion: "success", head_branch: "story/9" };
  for (const file of ["ci.yml", "images.yml"]) {
    const byHand = { ...run, event: "workflow_dispatch" };
    expect(acceptedRun([byHand], file, sha), file).toBe(byHand);
  }
  // The pull request's own run tests a merge that is not the tagged commit.
  expect(acceptedRun([{ ...run, event: "pull_request" }], "ci.yml", sha)).toBeUndefined();
});

test("no job of the release and no script it runs asks for main or for a branch", () => {
  // The tag is on a commit outside main. The jobs `latest` and `extension` skip a release candidate, so
  // 0.6.4 is the first release for which they run like this.
  const lines = workflow.split("\n").filter((line) => !/^\s*#/.test(line));
  expect(
    lines.filter((line) => /refs\/heads|\bmain\b|branch|head_ref|base_ref/.test(line)),
  ).toEqual([]);
  for (const id of ["publish", "latest", "extension"]) {
    const job = workflow.slice(workflow.indexOf(`\n  ${id}:\n`));
    expect(/^ {4}if: (.+)$/m.exec(job)?.[1], id).toBe(
      "github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')",
    );
  }
  // From the publishing job on; the dry run rehearses what runs before it.
  const scripts = new Set(
    [
      ...workflow
        .slice(workflow.indexOf("\n  publish:\n"))
        .matchAll(/node (scripts\/[\w-]+\.mjs)/g),
    ].map(([, file]) => file),
  );
  // What those import, too.
  for (const file of scripts)
    for (const [, name] of read(file).matchAll(/(?:from|import\()\s*"\.\/([\w-]+\.mjs)"/g))
      scripts.add(`scripts/${name}`);
  expect([...scripts]).toEqual(
    expect.arrayContaining([
      "scripts/publish-release.mjs",
      "scripts/publish-extension.mjs",
      "scripts/release-publication.mjs",
    ]),
  );
  const branches =
    /refs\/heads|\/branches|head_branch|origin\/main|GITHUB_(HEAD|BASE)_REF|--target/;
  for (const file of scripts) expect(branches.exec(read(file))?.[0], file).toBeUndefined();
});

test("the runbook publishes first, and the owner merges afterwards", () => {
  const runbook = read("docs/process/release.md");
  const list = runbook.slice(runbook.indexOf("1. **Owner decision.**"));
  const places = [
    "**draft**",
    "**Rehearse the final commit.**",
    '"Publish now?"',
    "**Verify publication.**",
    "**The owner merges the pull request.**",
  ].map((text) => list.indexOf(text));
  expect(places).not.toContain(-1);
  expect(places).toEqual([...places].sort((a, b) => a - b));
  expect(runbook).toContain("### Between the publication and the merge\n");
  expect(read("docs/process/workflow.md")).toMatch(/release pull request.*only the owner merges/is);
});
