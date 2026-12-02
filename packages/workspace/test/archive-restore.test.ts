// Real hidden annotations and atomic restore boundaries, with no working tree.
import { type GitRunner, GitWorkspace, processGitRunner } from "@c4visual/workspace";
import { expect, test, vi } from "vitest";
import { emptyRepo, importHistory, rawGit } from "./helpers";

// Same real-Git per-test budget as proposal-refs.test.ts; no existing deadline is changed.
vi.setConfig({ testTimeout: 30_000 });
const REF = "refs/archive/scenario/future";
const tagger = {
  name: "Archive test",
  email: "archive@example.invalid",
  date: new Date("2026-11-15T12:00:00Z"),
};
const annotation = { tagger, message: "Archived scenario scenario/future\n" };
async function fixture() {
  const workspace = await emptyRepo();
  const commits = await importHistory(workspace, {
    base: { branch: "main", parent: null, upsert: { "c4visual.json": "{}\n" } },
    advanced: { branch: "main", parent: "base", upsert: { "catalog/a.c4v": "// another head\n" } },
  });
  await workspace.createBranch("scenario/future", commits.base);
  return { workspace, ...commits };
}
async function archived() {
  const value = await fixture();
  expect(
    await value.workspace.archiveBranch("scenario/future", REF, value.base, annotation),
  ).toMatchObject({ status: "archived", commit: value.base });
  const [record] = await value.workspace.listRefHeads(["refs/archive/scenario/"]);
  if (record?.tag === null || record?.tag === undefined)
    throw new Error("Annotation was not written");
  return { ...value, tag: record.tag };
}
function wrapped(run: GitRunner["run"]): GitRunner {
  return { run, start: processGitRunner.start };
}

test("hidden annotations keep archive time independent of the commit, and repeated same-head generations remain distinct", async () => {
  const { workspace, base, tag } = await archived();
  const [first] = await workspace.listRefHeads(["refs/archive/scenario/"]);
  expect(first?.tagger?.date).toBe("2026-11-15T12:00:00.000Z");
  expect(first?.tagger?.date).not.toBe(first?.committedAt);
  expect(await workspace.restoreBranch("scenario/future", REF, base)).toMatchObject({
    status: "created",
    commit: base,
  });
  expect(
    await workspace.archiveBranch("scenario/future", `${REF}.2`, base, annotation),
  ).toMatchObject({ status: "archived", commit: base });
  const records = await workspace.listRefHeads(["refs/archive/scenario/"]);
  expect(records.map((record) => record.commit)).toEqual([base, base]);
  expect(records.map((record) => record.ref)).toEqual([REF, `${REF}.2`]);
  expect(records[0]?.tag).toBe(tag);
  expect(records[1]?.tag).not.toBe(tag);
  expect(await workspace.listTags()).toEqual([]);
  expect((await workspace.listBranches()).some((record) => record.name.includes("archive"))).toBe(
    false,
  );
});

test("legacy raw archives restore without inventing or backfilling an archive date", async () => {
  const { workspace, base } = await fixture();
  await workspace.archiveBranch("scenario/future", REF, base);
  const before = await workspace.listRefHeads(["refs/archive/scenario/"]);
  expect(before[0]?.tagger).toBeNull();
  await expect(workspace.restoreBranch("scenario/future", REF, base)).resolves.toMatchObject({
    status: "created",
    commit: base,
  });
  expect(await workspace.listRefHeads(["refs/archive/scenario/"])).toEqual(before);
});

test("an already taken original name is never overwritten, and the source annotation stays intact", async () => {
  const { workspace, base, advanced, tag } = await archived();
  await workspace.createBranch("scenario/future", advanced);
  expect(await workspace.restoreBranch("scenario/future", REF, base)).toEqual({
    status: "conflict",
    ref: "refs/heads/scenario/future",
    expected: null,
    actual: advanced,
  });
  expect(await workspace.resolve("scenario/future")).toBe(advanced);
  expect((await workspace.listRefHeads(["refs/archive/scenario/"]))[0]?.tag).toBe(tag);
});

test("two concurrent restores have one create-only winner and retain the archive", async () => {
  const { workspace, base, tag } = await archived();
  const [one, two] = await Promise.all([
    GitWorkspace.open(workspace.gitDir),
    GitWorkspace.open(workspace.gitDir),
  ]);
  const results = await Promise.all([
    one.restoreBranch("scenario/future", REF, base),
    two.restoreBranch("scenario/future", REF, base),
  ]);
  expect(results.filter((value) => value.status === "created")).toHaveLength(1);
  expect(results.filter((value) => value.status === "conflict")).toEqual([
    { status: "conflict", ref: "refs/heads/scenario/future", expected: null, actual: base },
  ]);
  expect(await workspace.resolve("scenario/future")).toBe(base);
  expect((await workspace.listRefHeads(["refs/archive/scenario/"]))[0]?.tag).toBe(tag);
});

test("a changed raw source object between read and transaction refuses restore without creating its branch", async () => {
  const { workspace, base, advanced, tag } = await archived();
  let changed = false;
  const racing = await GitWorkspace.open(workspace.gitDir, {
    runner: wrapped(async (binary, dir, args, options) => {
      if (
        !changed &&
        args[0] === "update-ref" &&
        String(options?.input).startsWith(`verify ${REF} `)
      ) {
        changed = true;
        await rawGit(workspace.gitDir, ["update-ref", REF, advanced, tag]);
      }
      return processGitRunner.run(binary, dir, args, options);
    }),
  });
  expect(await racing.restoreBranch("scenario/future", REF, base)).toEqual({
    status: "conflict",
    ref: REF,
    expected: tag,
    actual: advanced,
  });
  expect(changed).toBe(true);
  expect(await workspace.resolve("scenario/future")).toBeNull();
  expect(await workspace.resolve(REF)).toBe(advanced);
});

test("failure after writing an annotation object but before its ref transaction changes no refs", async () => {
  const { workspace, base } = await fixture();
  const before = await workspace.listAllRefs();
  const interrupted = await GitWorkspace.open(workspace.gitDir, {
    runner: wrapped(async (binary, dir, args, options) => {
      const result = await processGitRunner.run(binary, dir, args, options);
      if (args[0] === "mktag") throw new Error("Simulated stop after annotation object");
      return result;
    }),
  });
  await expect(interrupted.archiveBranch("scenario/future", REF, base, annotation)).rejects.toThrow(
    "Simulated stop after annotation object",
  );
  expect(await workspace.listAllRefs()).toEqual(before);
});

test("failure after the atomic ref transaction still leaves a readable durable archive and no half-deleted branch", async () => {
  const { workspace, base } = await fixture();
  const interrupted = await GitWorkspace.open(workspace.gitDir, {
    runner: wrapped(async (binary, dir, args, options) => {
      const result = await processGitRunner.run(binary, dir, args, options);
      if (args[0] === "update-ref" && String(options?.input).startsWith(`create ${REF} `))
        throw new Error("Simulated stop after ref transaction");
      return result;
    }),
  });
  await expect(interrupted.archiveBranch("scenario/future", REF, base, annotation)).rejects.toThrow(
    "Simulated stop after ref transaction",
  );
  const reopened = await GitWorkspace.open(workspace.gitDir);
  expect(await reopened.resolve("scenario/future")).toBeNull();
  expect(await reopened.resolve(REF)).toBe(base);
  expect((await reopened.listRefHeads(["refs/archive/scenario/"]))[0]?.tagger?.date).toBe(
    "2026-11-15T12:00:00.000Z",
  );
});
