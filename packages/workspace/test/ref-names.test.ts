// Ref names are checked in-process, by git's rules (git-check-ref-format(1)), instead of
// one `git check-ref-format` process per ref name. The table runs through both and expects the
// same verdict; a name git refuses must never pass.

import { GitWorkspace, isValidRefName, processGitRunner } from "@c4visual/workspace";
import { describe, expect, test, vi } from "vitest";
import { emptyRepo } from "./helpers";

// One git process per name of the table, all started at once; process start-up is slow on Windows.
vi.setConfig({ testTimeout: 30_000 });

/** Every printable ASCII character git takes, together in one component (no `..`, no `@{`). */
const ACCEPTED_ASCII = "!\"#$%&'()+,-;<=>@]_`{|}0123456789AZaz.x";

/** Names and the verdict of `git check-ref-format <name>`. */
const TABLE: ReadonlyArray<readonly [name: string, valid: boolean]> = [
  ["refs/heads/main", true],
  ["refs/heads/proposal/1", true],
  ["refs/tags/snapshot/ist-2026-q4", true],
  ["refs/archive/scenario/erp-2027", true],
  ["refs/heads/feature.x", true],
  ["refs/heads/a.b/c", true],
  ["refs/heads/a./b", true],
  ["refs/heads/-x", true],
  ["refs/heads/a-", true],
  ["refs/heads/@", true],
  ["refs/heads/a@b", true],
  ["refs/heads/{x}", true],
  ["refs/heads/HEAD", true],
  ["refs/heads/x.loc", true],
  ["refs/heads/lock", true],
  ["refs/heads/a.lockx", true],
  ["refs/heads/ä/größe", true],
  ["refs/heads/日本", true],
  ["refs/heads/a😀", true],
  [`refs/heads/${ACCEPTED_ASCII}`, true],
  ["refs/heads/a..b", false],
  ["refs/heads/..", false],
  ["refs/heads/a@{b", false],
  ["refs/heads/@{", false],
  ["refs/heads//main", false],
  ["refs//heads/main", false],
  ["/refs/heads/main", false],
  ["refs/heads/main/", false],
  ["refs/heads/a\u0001b", false],
  ["refs/heads/a\tb", false],
  ["refs/heads/a\nb", false],
  ["refs/heads/a\u001fb", false],
  ["refs/heads/a\u007fb", false],
  ["refs/heads/a b", false],
  ["refs/heads/a~1", false],
  ["refs/heads/a^b", false],
  ["refs/heads/a:b", false],
  ["refs/heads/a?b", false],
  ["refs/heads/a*", false],
  ["refs/heads/a[b", false],
  ["refs/heads/a\\b", false],
  ["refs/heads/main.", false],
  ["refs/heads/a/b.", false],
  ["refs/heads/main.lock", false],
  ["refs/heads/a.lock/b", false],
  ["refs/heads/.hidden", false],
  ["refs/heads/a/.b", false],
  ["refs/.heads/main", false],
  ["@", false],
  ["main", false],
  ["refs", false],
  ["", false],
];

/** The verdict of the real `git check-ref-format <name>` (exit status 0). */
async function gitAccepts(name: string): Promise<boolean> {
  const result = await processGitRunner.run("git", undefined, ["check-ref-format", name], {
    allowFailure: true,
  });
  return result.exitCode === 0;
}

describe("isValidRefName", () => {
  test("gives git check-ref-format's verdict on every name of the table", async () => {
    const verdicts = await Promise.all(TABLE.map(([name]) => gitAccepts(name)));
    const differing = TABLE.flatMap(([name, valid], index) =>
      verdicts[index] === valid && isValidRefName(name) === valid
        ? []
        : [{ name, expected: valid, git: verdicts[index], ours: isValidRefName(name) }],
    );
    expect(differing).toEqual([]);
  });

  test("refuses every control character and what git cannot be asked about", () => {
    for (let code = 0; code < 0x20; code++) {
      expect(isValidRefName(`refs/heads/a${String.fromCharCode(code)}b`), `U+${code}`).toBe(false);
    }
    // NUL cannot reach a git argument; a lone surrogate has no UTF-8 bytes for git to check.
    expect(isValidRefName("refs/heads/a\u0000")).toBe(false);
    expect(isValidRefName("refs/heads/a\ud800b")).toBe(false);
    expect(isValidRefName("refs/heads/a\udc00")).toBe(false);
  });

  test("a refused name starts no git process and moves no ref", async () => {
    const workspace = await emptyRepo();
    const spawned: string[] = [];
    const recorded = await GitWorkspace.open(workspace.gitDir, {
      runner: {
        run: (binary, gitDir, args, options) => {
          spawned.push(args[0] ?? "");
          return processGitRunner.run(binary, gitDir, args, options);
        },
        start: (binary, gitDir, args, options) => {
          spawned.push(args[0] ?? "");
          return processGitRunner.start(binary, gitDir, args, options);
        },
      },
    });
    spawned.length = 0;
    const error = await recorded.createBranch("a..b", "main").catch((e: unknown) => e);
    expect(error).toMatchObject({
      code: "invalid-ref",
      details: { ref: "refs/heads/a..b", reason: "check-ref-format" },
    });
    expect(await recorded.resolve("refs/heads/a b").catch((e: unknown) => e)).toMatchObject({
      code: "invalid-ref",
    });
    expect(spawned).toEqual([]);
  });
});
