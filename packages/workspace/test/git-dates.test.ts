import { describe, expect, test, vi } from "vitest";
import { emptyRepo, rawGit } from "./helpers";

// Every test spawns git processes; process start-up is slow on Windows.
vi.setConfig({ testTimeout: 30_000 });

const EPOCH = "1970-01-01T00:00:00.000Z";

/** An ISO date as the contract's `IsoDateTime` takes it: a four-digit year, UTC. */
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * Writes a commit object as git stores it, with raw author and committer seconds (git accepts
 * any 64-bit timestamp on push), and points `refs/heads/main` at it.
 */
async function commitWithSeconds(seconds: string): Promise<{
  workspace: Awaited<ReturnType<typeof emptyRepo>>;
  commit: string;
}> {
  const workspace = await emptyRepo();
  const tree = (await rawGit(workspace.gitDir, ["mktree"], "")).trim();
  const object = [
    `tree ${tree}`,
    `author Jörg Müller <joerg.mueller@example.com> ${seconds} +0000`,
    `committer Jörg Müller <joerg.mueller@example.com> ${seconds} +0000`,
    "",
    "Datum aus Millisekunden",
    "",
  ].join("\n");
  const commit = (
    await rawGit(
      workspace.gitDir,
      ["hash-object", "-t", "commit", "-w", "--stdin", "--literally"],
      object,
    )
  ).trim();
  await rawGit(workspace.gitDir, ["update-ref", "refs/heads/main", commit]);
  return { workspace, commit };
}

describe("git dates outside the four-digit years", () => {
  test.each([
    ["milliseconds written as seconds (year 57868)", "1764000000000"],
    ["beyond what a Date holds", "10000000000000"],
  ])("%s give the epoch in the ref list and the commit", async (_label, seconds) => {
    const { workspace, commit } = await commitWithSeconds(seconds);
    const [head] = await workspace.listRefHeads(["refs/heads/"]);
    expect(head).toMatchObject({ ref: "refs/heads/main", commit, committedAt: EPOCH });
    const info = await workspace.readCommit(commit);
    expect(info?.author.date).toBe(EPOCH);
    expect(info?.committer.date).toBe(EPOCH);
  });

  test("a date in a four-digit year stays as it is", async () => {
    const { workspace, commit } = await commitWithSeconds("1764000000");
    const [head] = await workspace.listRefHeads(["refs/heads/"]);
    expect(head?.committedAt).toBe("2025-11-24T16:00:00.000Z");
    expect(head?.committedAt).toMatch(ISO);
    expect((await workspace.readCommit(commit))?.committer.date).toBe("2025-11-24T16:00:00.000Z");
  });
});
