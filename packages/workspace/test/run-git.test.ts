import { GitCommandError, WorkspaceError } from "@c4visual/workspace";
import { describe, expect, test, vi } from "vitest";
import { startGit } from "../src/git/run-git";
import { emptyRepo } from "./helpers";

// Every test spawns a git process; process start-up is slow on Windows.
vi.setConfig({ testTimeout: 30_000 });

const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

describe("startGit", () => {
  test("answers request by request until stdin is closed", async () => {
    const { gitDir } = await emptyRepo();
    const mktree = startGit("git", gitDir, ["mktree", "-z", "--batch"]);

    mktree.write("\0");
    expect(await mktree.readLine()).toBe(EMPTY_TREE);
    mktree.write(`040000 tree ${EMPTY_TREE}\tleer\0\0`);
    const parent = await mktree.readLine();

    expect(await mktree.close()).toMatchObject({ exitCode: 0 });
    expect(parent).toMatch(/^[0-9a-f]{40}$/);
    // A line nobody asked for is not left behind: git has exited.
    await expect(mktree.readLine()).rejects.toMatchObject({ code: "git-failed" });
  });

  test("a failing git rejects readLine and every close with GitCommandError", async () => {
    const { gitDir } = await emptyRepo();
    const mktree = startGit("git", gitDir, ["mktree", "--no-such-option"]);

    const error = await mktree.readLine().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(GitCommandError);
    expect(error).toMatchObject({ exitCode: 129, details: { command: "mktree" } });
    await expect(mktree.close()).rejects.toBeInstanceOf(GitCommandError);
    await expect(mktree.close()).rejects.toBeInstanceOf(GitCommandError);
  });

  test("a git binary that cannot start is a git-failed error", async () => {
    const mktree = startGit("c4visual-no-such-git", undefined, ["mktree"]);

    const error = await mktree.readLine().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(WorkspaceError);
    expect(error).toMatchObject({ code: "git-failed", details: { command: "mktree" } });
    await expect(mktree.close()).rejects.toBe(error);
  });
});
