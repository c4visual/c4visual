import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type CommitMergeRequest,
  type GitRunner,
  GitWorkspace,
  type MergeTreeResult,
  processGitRunner,
  WorkspaceError,
} from "@c4visual/workspace";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { parseMergeTree } from "../src/git/merge-tree";
import { runGit } from "../src/git/run-git";
import { anna, files, importHistory, joerg, mustCommit, rawGit } from "./helpers";

// Every test spawns several git processes; process start-up is slow on Windows.
vi.setConfig({ testTimeout: 30_000 });

async function errorOf(promise: Promise<unknown>): Promise<WorkspaceError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(WorkspaceError);
  return error as WorkspaceError;
}

const SYSTEMS = "system erp\nsystem mes\nsystem plm\n";

/** A BPMN file for the whole-file tests; `edited` changes one line of it. */
const PROCESS = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<bpmn:definitions id="defs">',
  '  <bpmn:process id="o2c">',
  '    <bpmn:task id="angebot" name="Angebot" />',
  '    <bpmn:task id="auftrag" name="Auftrag" />',
  '    <bpmn:task id="versand" name="Versand" />',
  "  </bpmn:process>",
  "</bpmn:definitions>",
  "",
];
const edited = (index: number, line: string) =>
  PROCESS.map((old, at) => (at === index ? line : old)).join("\n");

/**
 * One repository for the whole file, built once with one `git fast-import`. From `base`,
 * main moves to `target` (line 1 of `catalog/systems.c4v`, `catalog/old.c4v` changed,
 * `catalog/new.c4v` added). `proposal/clean` changes other lines and files, including files that
 * are not workspace files. `proposal/conflict` changes line 1 too, deletes `catalog/old.c4v` and
 * adds its own `catalog/new.c4v`. `whole/target` and `whole/proposal` both change BPMN files of
 * `whole/base`. Tests that commit use branches of their own, created here too.
 */
let workspace: GitWorkspace;
let fixtureDir: string;
let base: string;
let target: string;
let clean: string;
let conflicting: string;
let orphan: string;
let wholeBase: string;
let wholeOurs: string;
let wholeTheirs: string;

beforeAll(async () => {
  fixtureDir = await mkdtemp(join(tmpdir(), "c4v-workspace-"));
  workspace = await GitWorkspace.init(join(fixtureDir, "workspace.git"));
  const ids = await importHistory(
    workspace,
    {
      base: {
        branch: "main",
        parent: null,
        upsert: {
          "c4visual.json": "{}\n",
          "catalog/systems.c4v": SYSTEMS,
          "catalog/old.c4v": "system alt\n",
          "departments/einkauf/einkauf.c4v": "department einkauf\n",
          "README.md": "Workspace\n",
        },
      },
      target: {
        branch: "main",
        parent: "base",
        upsert: {
          "catalog/systems.c4v": 'system erp "SAP"\nsystem mes\nsystem plm\n',
          "catalog/old.c4v": 'system alt "Altsystem"\n',
          "catalog/new.c4v": 'system neu "Ziel"\n',
        },
      },
      clean: {
        branch: "proposal/clean",
        parent: "base",
        upsert: {
          "catalog/systems.c4v": 'system erp\nsystem mes\nsystem plm "PLM"\n',
          "departments/einkauf/einkauf.c4v": 'department einkauf "Einkauf"\n',
          "README.md": "Workspace der Muster GmbH\n",
          "docs/bild.svg": "<svg/>\n",
        },
      },
      conflicting: {
        branch: "proposal/conflict",
        parent: "base",
        upsert: {
          "catalog/systems.c4v": 'system erp "ERP"\nsystem mes\nsystem plm\n',
          "catalog/new.c4v": 'system neu "Vorschlag"\n',
        },
        delete: ["catalog/old.c4v"],
      },
      orphan: { branch: "orphan", parent: null, upsert: { "c4visual.json": "{}\n" } },
      wholeBase: {
        branch: "whole/base",
        parent: "target",
        upsert: {
          "processes/o2c.bpmn": PROCESS.join("\n"),
          "processes/p2p.bpmn": PROCESS.join("\n"),
          "processes/same.bpmn": PROCESS.join("\n"),
        },
      },
      wholeOurs: {
        branch: "whole/target",
        parent: "wholeBase",
        upsert: {
          "processes/o2c.bpmn": edited(
            3,
            '    <bpmn:task id="angebot" name="Angebot erstellen" />',
          ),
          "processes/same.bpmn": edited(4, '    <bpmn:task id="auftrag" name="Auftrag anlegen" />'),
          "catalog/systems.c4v": 'system erp "SAP S/4HANA"\nsystem mes\nsystem plm\n',
        },
      },
      wholeTheirs: {
        branch: "whole/proposal",
        parent: "wholeBase",
        upsert: {
          "processes/o2c.bpmn": edited(5, '    <bpmn:task id="versand" name="Versand buchen" />'),
          "processes/p2p.bpmn": edited(5, '    <bpmn:task id="versand" name="Wareneingang" />'),
          "processes/same.bpmn": edited(4, '    <bpmn:task id="auftrag" name="Auftrag anlegen" />'),
          "catalog/systems.c4v": 'system erp "SAP"\nsystem mes\nsystem plm "PLM"\n',
        },
      },
    },
    {
      "merge/clean": "target",
      "merge/refused": "target",
      "merge/race": "target",
      "merge/moving": "target",
      "proposal/moving": "clean",
      "refresh/conflict": "conflicting",
      "refresh/deleted": "conflicting",
      "merge/edited": "target",
      "refresh/edited": "conflicting",
    },
  );
  ({ base, target, clean, conflicting, orphan, wholeBase, wholeOurs, wholeTheirs } = ids);
});

afterAll(async () => {
  // git writes read-only object files; `rm` with `force` handles them on Windows too.
  await rm(fixtureDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** The blob id of `path` in `rev`. */
async function blob(rev: string, path: string): Promise<string> {
  return (await rawGit(workspace.gitDir, ["rev-parse", `${rev}:${path}`])).trim();
}

function mergeRequest(
  ref: string,
  merge: MergeTreeResult,
  extra: Partial<CommitMergeRequest> = {},
): CommitMergeRequest {
  return {
    ref,
    expectedParent: merge.ours,
    mergeParent: merge.theirs,
    merge,
    author: anna,
    message: "Vorschlag übernehmen\n\nC4visual-Proposal: 7\n",
    ...extra,
  };
}

describe("mergeTree", () => {
  test("a clean merge combines both sides and carries non-workspace files through", async () => {
    const merge = await workspace.mergeTree("main", "proposal/clean");
    expect(merge).toEqual({
      status: "clean",
      ours: target,
      theirs: clean,
      mergeBase: base,
      tree: expect.stringMatching(/^[0-9a-f]{40}$/),
    });

    const merged = await workspace.readTree(merge.tree);
    expect([...merged.keys()]).toEqual([
      "c4visual.json",
      "catalog/new.c4v",
      "catalog/old.c4v",
      "catalog/systems.c4v",
      "departments/einkauf/einkauf.c4v",
    ]);
    expect(merged.get("catalog/systems.c4v")).toBe(
      'system erp "SAP"\nsystem mes\nsystem plm "PLM"\n',
    );
    expect(merged.get("departments/einkauf/einkauf.c4v")).toBe('department einkauf "Einkauf"\n');
    expect(merged.get("catalog/old.c4v")).toBe('system alt "Altsystem"\n');

    // The whole tree is merged: files readTree skips are there too.
    const listing = await rawGit(workspace.gitDir, ["ls-tree", "-r", "--name-only", merge.tree]);
    expect(listing.split("\n")).toEqual(expect.arrayContaining(["README.md", "docs/bild.svg"]));
    expect(await rawGit(workspace.gitDir, ["cat-file", "blob", `${merge.tree}:README.md`])).toBe(
      "Workspace der Muster GmbH\n",
    );
  });

  test("what a merge would change on the target, every file with its modes, before it is written", async () => {
    const merge = await workspace.mergeTree(target, clean);
    const entries = await workspace.changedTreeEntries(target, merge.tree);
    expect(entries.map(({ path, status }) => `${status} ${path}`)).toEqual([
      "M README.md",
      "M catalog/systems.c4v",
      "M departments/einkauf/einkauf.c4v",
      "A docs/bild.svg",
    ]);
    expect(entries.at(-1)).toMatchObject({ to: { mode: "100644" } });
    expect(
      await workspace.changedTreeEntries(target, (await workspace.readCommit(target))?.tree ?? ""),
    ).toEqual([]);
    expect((await errorOf(workspace.changedTreeEntries(target, "main"))).code).toBe(
      "invalid-commit-id",
    );
  });

  test("the same two commits always give the same tree id", async () => {
    const first = await workspace.mergeTree("main", "proposal/clean");
    const again = await workspace.mergeTree(target, "refs/heads/proposal/clean");
    expect(again).toEqual(first);
    const conflicted = await workspace.mergeTree("main", "proposal/conflict");
    expect((await workspace.mergeTree(target, conflicting)).tree).toBe(conflicted.tree);
  });

  test("content, modify/delete and add/add conflicts come back as data, sorted by path", async () => {
    const merge = await workspace.mergeTree("main", "proposal/conflict");
    expect(merge.status).toBe("conflicted");
    if (merge.status !== "conflicted") return;
    expect(merge.mergeBase).toBe(base);
    const stage = async (rev: string, path: string) => ({
      mode: "100644",
      oid: await blob(rev, path),
    });
    expect(merge.conflicts).toEqual([
      {
        path: "catalog/new.c4v",
        kind: "add-add",
        stages: {
          ours: await stage(target, "catalog/new.c4v"),
          theirs: await stage(conflicting, "catalog/new.c4v"),
        },
      },
      {
        path: "catalog/old.c4v",
        kind: "modify-delete",
        stages: {
          base: await stage(base, "catalog/old.c4v"),
          ours: await stage(target, "catalog/old.c4v"),
        },
      },
      {
        path: "catalog/systems.c4v",
        kind: "content",
        stages: {
          base: await stage(base, "catalog/systems.c4v"),
          ours: await stage(target, "catalog/systems.c4v"),
          theirs: await stage(conflicting, "catalog/systems.c4v"),
        },
      },
    ]);

    // The merged tree holds the conflict markers; modify/delete leaves the changed side.
    const merged = await workspace.readTree(merge.tree);
    expect(merged.get("catalog/systems.c4v")).toContain(
      `<<<<<<< ${target}\nsystem erp "SAP"\n=======\nsystem erp "ERP"\n>>>>>>> ${conflicting}\n`,
    );
    expect(merged.get("catalog/old.c4v")).toBe('system alt "Altsystem"\n');
  });

  test("unrelated histories and other git failures throw git-failed", async () => {
    const unrelated = await errorOf(workspace.mergeTree("main", orphan));
    expect(unrelated.code).toBe("git-failed");
    expect(unrelated.details.reason).toBe("unrelated-histories");

    // Any exit status other than 0 and 1 is a failure: here an unknown option (exit 129).
    const breaking: GitRunner = {
      run: (binary, gitDir, args, options) =>
        processGitRunner.run(
          binary,
          gitDir,
          args[0] === "merge-tree" ? [...args, "--no-such-option"] : args,
          options,
        ),
      start: processGitRunner.start,
    };
    const broken = await GitWorkspace.open(workspace.gitDir, { runner: breaking });
    const failed = await errorOf(broken.mergeTree("main", "proposal/clean"));
    expect(failed.code).toBe("git-failed");
    expect(failed.details.command).toBe("merge-tree");

    expect((await errorOf(workspace.mergeTree("main", "missing"))).code).toBe("not-found");
  });

  test("git older than 2.38 throws git-too-old; the version is checked once", async () => {
    const commands: string[] = [];
    const runnerFor = (version: string): GitRunner => ({
      run: async (binary, gitDir, args, options) => {
        commands.push(args[0] ?? "");
        if (args[0] !== "version") return processGitRunner.run(binary, gitDir, args, options);
        return { stdout: Buffer.from(`git version ${version}\n`), stderr: "", exitCode: 0 };
      },
      start: processGitRunner.start,
    });

    const old = await GitWorkspace.open(workspace.gitDir, { runner: runnerFor("2.37.3") });
    commands.length = 0;
    const error = await errorOf(old.mergeTree("main", "proposal/clean"));
    expect(error.code).toBe("git-too-old");
    expect(error.details).toEqual({ version: "git version 2.37.3", required: "2.38" });
    expect(commands).toEqual(["version"]);

    const current = await GitWorkspace.open(workspace.gitDir, { runner: runnerFor("2.38.0") });
    commands.length = 0;
    await current.mergeTree("main", "proposal/clean");
    await current.mergeTree("main", "proposal/conflict");
    expect(commands.filter((command) => command === "version")).toEqual(["version"]);
  });
});

describe("readTree", () => {
  test("reads the workspace files of a tree like readFiles reads a commit's", async () => {
    const tree = (await workspace.readCommit("main"))?.tree as string;
    expect(await workspace.readTree(tree)).toEqual(await workspace.readFiles("main"));
    expect((await errorOf(workspace.readTree(target))).code).toBe("not-found");
    expect((await errorOf(workspace.readTree("main"))).code).toBe("invalid-commit-id");
  });
});

describe("readTreeEntries, readBlobs and blobSizes", () => {
  test("any file of a tree by path, and blob texts by id: a README too, binary null", async () => {
    const merge = await workspace.mergeTree("main", "proposal/conflict");
    if (merge.status !== "conflicted") throw new Error("expected conflicts");
    const entries = await workspace.readTreeEntries(merge.tree, [
      "catalog/systems.c4v",
      "README.md",
      "catalog",
      "missing.c4v",
    ]);
    // The directory and the missing path are absent; a README is there like a workspace file.
    expect(entries).toEqual(
      new Map([
        ["README.md", { mode: "100644", oid: await blob(target, "README.md") }],
        ["catalog/systems.c4v", { mode: "100644", oid: expect.stringMatching(/^[0-9a-f]{40}$/) }],
      ]),
    );
    expect(await workspace.readTreeEntries(merge.tree, [])).toEqual(new Map());

    const systems = merge.conflicts.find((conflict) => conflict.path === "catalog/systems.c4v");
    const binary = (
      await runGit("git", workspace.gitDir, ["hash-object", "-w", "--stdin"], {
        input: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe, 0x00]),
      })
    ).stdout
      .toString("utf8")
      .trim();
    const bom = (
      await rawGit(workspace.gitDir, ["hash-object", "-w", "--stdin"], "﻿Zeile 1\r\nZeile 2\n")
    ).trim();
    const texts = await workspace.readBlobs([
      systems?.stages.base?.oid as string,
      entries.get("README.md")?.oid as string,
      entries.get("catalog/systems.c4v")?.oid as string,
      binary,
      bom,
      merge.tree,
      "0".repeat(40),
    ]);
    expect(texts).toEqual(
      new Map([
        [systems?.stages.base?.oid, SYSTEMS],
        [entries.get("README.md")?.oid, "Workspace\n"],
        [
          entries.get("catalog/systems.c4v")?.oid,
          expect.stringContaining(`<<<<<<< ${target}\nsystem erp "SAP"\n=======\n`),
        ],
        // Not UTF-8: no text. Decoded as readFiles does: no BOM, LF.
        [binary, null],
        [bom, "Zeile 1\nZeile 2\n"],
      ]),
    );
    expect(await workspace.readBlobs([])).toEqual(new Map());
    expect((await errorOf(workspace.readBlobs(["main"]))).code).toBe("invalid-commit-id");

    // The stored bytes of each blob without reading it: the BOM and the CR count. One read
    // before (the binary one) comes from memory; a tree and a missing id are absent.
    const crlf = (
      await rawGit(workspace.gitDir, ["hash-object", "-w", "--stdin"], "Neu\r\n")
    ).trim();
    expect(await workspace.blobSizes([binary, crlf, merge.tree, "0".repeat(40), binary])).toEqual(
      new Map([
        [binary, 7],
        [crlf, 5],
      ]),
    );
    expect(await workspace.blobSizes([bom])).toEqual(
      new Map([[bom, Buffer.byteLength("﻿Zeile 1\r\nZeile 2\n", "utf8")]]),
    );
    expect(await workspace.blobSizes([])).toEqual(new Map());
    expect((await errorOf(workspace.blobSizes(["main"]))).code).toBe("invalid-commit-id");
    expect((await errorOf(workspace.readTreeEntries(target, ["README.md"]))).code).toBe(
      "not-found",
    );
  });
});

describe("commitMerge", () => {
  test("writes the parents [expectedParent, mergeParent] and moves the ref", async () => {
    const merge = await workspace.mergeTree("merge/clean", "proposal/clean");
    const result = await workspace.commitMerge(
      mergeRequest("merge/clean", merge, { mergeParentRef: "proposal/clean" }),
    );
    expect(result).toEqual({
      status: "committed",
      ref: "refs/heads/merge/clean",
      commit: expect.stringMatching(/^[0-9a-f]{40}$/),
      tree: merge.tree,
    });
    if (result.status !== "committed") return;
    expect(await workspace.resolve("merge/clean")).toBe(result.commit);
    const commit = await workspace.readCommit(result.commit);
    expect(commit?.parents).toEqual([target, clean]);
    expect(commit?.author).toMatchObject({ name: anna.name, email: anna.email });
    expect(commit?.message).toBe("Vorschlag übernehmen\n\nC4visual-Proposal: 7\n");
    // The first parent is the target head, so the merge shows the proposal's files as its change.
    expect(await workspace.changedPaths(target, result.commit)).toEqual([
      { path: "README.md", status: "M" },
      { path: "catalog/systems.c4v", status: "M" },
      { path: "departments/einkauf/einkauf.c4v", status: "M" },
      { path: "docs/bild.svg", status: "A" },
    ]);
  });

  test("refuses unresolved conflicts, resolutions of other paths and a foreign merge", async () => {
    const merge = await workspace.mergeTree("merge/refused", "proposal/conflict");

    const none = await errorOf(workspace.commitMerge(mergeRequest("merge/refused", merge)));
    expect(none.code).toBe("unresolved-conflict");
    expect(none.details).toEqual({ path: "catalog/new.c4v", kind: "add-add" });

    const partial = await errorOf(
      workspace.commitMerge(
        mergeRequest("merge/refused", merge, {
          resolutions: new Map([
            ["catalog/new.c4v", { take: "ours" }],
            ["catalog/systems.c4v", { take: "theirs" }],
          ]),
        }),
      ),
    );
    expect(partial.code).toBe("unresolved-conflict");
    expect(partial.details.path).toBe("catalog/old.c4v");

    const other = await errorOf(
      workspace.commitMerge(
        mergeRequest("merge/refused", merge, {
          resolutions: new Map([["c4visual.json", { content: "{}\n" }]]),
        }),
      ),
    );
    expect(other.code).toBe("invalid-changes");
    expect(other.details.reason).toBe("not-conflicted");

    const foreign = await errorOf(
      workspace.commitMerge(mergeRequest("merge/refused", merge, { mergeParent: clean })),
    );
    expect(foreign.code).toBe("invalid-changes");
    expect(foreign.details.reason).toBe("merge-mismatch");

    const cleanMerge = await workspace.mergeTree("merge/refused", "proposal/clean");
    const resolvedClean = await errorOf(
      workspace.commitMerge(
        mergeRequest("merge/refused", cleanMerge, {
          resolutions: new Map([["catalog/systems.c4v", { take: "ours" }]]),
        }),
      ),
    );
    expect(resolvedClean.code).toBe("invalid-changes");

    expect(await workspace.resolve("merge/refused")).toBe(target);
  });

  test("edits write texts over non-conflicted files of the merged tree", async () => {
    // A clean merge: one edit of a file only the proposal changed, the rest as git merged it.
    const merge = await workspace.mergeTree("merge/edited", "proposal/clean");
    const result = await workspace.commitMerge(
      mergeRequest("merge/edited", merge, {
        mergeParentRef: "proposal/clean",
        edits: new Map([["departments\\einkauf/einkauf.c4v", 'department einkauf "EK"\r\n']]),
      }),
    );
    expect(result.status).toBe("committed");
    if (result.status !== "committed") return;
    expect(result.tree).not.toBe(merge.tree);
    expect((await workspace.readCommit(result.commit))?.parents).toEqual([target, clean]);
    const merged = await workspace.readTree(merge.tree);
    const written = await workspace.readFiles(result.commit);
    expect(written.get("departments/einkauf/einkauf.c4v")).toBe('department einkauf "EK"\n');
    expect(written.get("catalog/systems.c4v")).toBe(merged.get("catalog/systems.c4v"));
    expect([...written.keys()]).toEqual([...merged.keys()]);

    // A conflicted merge: the resolutions and an edit of another file in one tree.
    const conflicted = await workspace.mergeTree("refresh/edited", "main");
    const resolved = await workspace.commitMerge(
      mergeRequest("refresh/edited", conflicted, {
        resolutions: new Map([
          ["catalog/new.c4v", { take: "theirs" }],
          ["catalog/old.c4v", { take: "ours" }],
          ["catalog/systems.c4v", { take: "theirs" }],
        ]),
        edits: new Map([["c4visual.json", '{ "edited": true }\n']]),
      }),
    );
    expect(resolved.status).toBe("committed");
    if (resolved.status !== "committed") return;
    const files = await workspace.readFiles(resolved.commit);
    expect(files.get("c4visual.json")).toBe('{ "edited": true }\n');
    expect(files.get("catalog/new.c4v")).toBe('system neu "Ziel"\n');
  });

  test("refuses an edit of a conflicted path, of a path the merge has no file at, and twice", async () => {
    const merge = await workspace.mergeTree("merge/refused", "proposal/conflict");
    const resolutions = new Map([
      ["catalog/new.c4v", { take: "ours" as const }],
      ["catalog/old.c4v", { take: "ours" as const }],
      ["catalog/systems.c4v", { take: "theirs" as const }],
    ]);
    const refusal = async (edits: [string, string][], over = merge) =>
      (
        await errorOf(
          workspace.commitMerge(
            mergeRequest("merge/refused", over, {
              resolutions: over.status === "conflicted" ? resolutions : new Map(),
              edits: new Map(edits),
            }),
          ),
        )
      ).details;
    expect(await refusal([["catalog/systems.c4v", "system erp\n"]])).toEqual({
      path: "catalog/systems.c4v",
      reason: "conflicted",
    });
    expect(await refusal([["catalog/missing.c4v", "system x\n"]])).toEqual({
      path: "catalog/missing.c4v",
      reason: "not-in-merge",
    });
    expect(await refusal([["catalog", "system x\n"]])).toEqual({
      path: "catalog",
      reason: "not-in-merge",
    });
    const cleanMerge = await workspace.mergeTree("merge/refused", "proposal/clean");
    expect(
      await refusal(
        [
          ["README.md", "a\n"],
          ["./README.md", "b\n"],
        ],
        cleanMerge,
      ),
    ).toEqual({ path: "README.md", reason: "duplicate-path" });
    expect(await workspace.resolve("merge/refused")).toBe(target);
  });

  test("applies the resolutions: take a side, an edited text, or delete", async () => {
    // A refresh: the target is merged into the proposal, so the proposal is `ours`.
    const merge = await workspace.mergeTree("refresh/conflict", "main");
    const result = await workspace.commitMerge(
      mergeRequest("refresh/conflict", merge, {
        mergeParentRef: "main",
        resolutions: new Map([
          ["catalog/new.c4v", { content: 'system neu "Ziel und Vorschlag"\r\n' }],
          ["catalog/old.c4v", { take: "ours" }],
          ["catalog\\systems.c4v", { take: "theirs" }],
        ]),
        author: joerg,
        message: "Vorschlag aktualisieren",
      }),
    );
    expect(result.status).toBe("committed");
    if (result.status !== "committed") return;

    expect((await workspace.readCommit(result.commit))?.parents).toEqual([conflicting, target]);
    const resolved = await workspace.readFiles(result.commit);
    expect(resolved.get("catalog/new.c4v")).toBe('system neu "Ziel und Vorschlag"\n');
    // `ours` (the proposal) deleted old.c4v, so taking its side deletes the file.
    expect(resolved.has("catalog/old.c4v")).toBe(false);
    expect(resolved.get("catalog/systems.c4v")).toBe('system erp "SAP"\nsystem mes\nsystem plm\n');
    expect(resolved.get("departments/einkauf/einkauf.c4v")).toBe("department einkauf\n");

    // The same resolutions with delete instead of take give a tree without old.c4v as well.
    const again = await workspace.mergeTree("refresh/deleted", "main");
    const deleted = await workspace.commitMerge(
      mergeRequest("refresh/deleted", again, {
        resolutions: new Map([
          ["catalog/new.c4v", { content: 'system neu "Ziel und Vorschlag"\n' }],
          ["catalog/old.c4v", { delete: true }],
          ["catalog/systems.c4v", { take: "theirs" }],
        ]),
        author: joerg,
        message: "Vorschlag aktualisieren",
      }),
    );
    expect(deleted.status === "committed" && deleted.tree).toBe(result.tree);
  });

  test("two merges on the same head: exactly one wins", async () => {
    const merge = await workspace.mergeTree("merge/race", "proposal/clean");
    const results = await Promise.all([
      workspace.commitMerge(
        mergeRequest("merge/race", merge, { mergeParentRef: "proposal/clean" }),
      ),
      workspace.commitMerge(
        mergeRequest("merge/race", merge, { author: joerg, mergeParentRef: "proposal/clean" }),
      ),
    ]);
    const committed = results.filter((result) => result.status === "committed");
    const conflicts = results.filter((result) => result.status === "conflict");
    expect(committed).toHaveLength(1);
    expect(conflicts).toHaveLength(1);
    const winner = committed[0];
    expect(conflicts[0]).toEqual({
      status: "conflict",
      ref: "refs/heads/merge/race",
      expected: target,
      actual: winner?.status === "committed" ? winner.commit : null,
    });
    expect(await workspace.resolve("merge/race")).toBe(
      winner?.status === "committed" ? winner.commit : null,
    );
  });

  test("CAS on both heads: a moved merge parent or target refuses the merge", async () => {
    const merge = await workspace.mergeTree("merge/moving", "proposal/moving");
    const moved = await mustCommit(workspace, "proposal/moving", clean, {
      upsert: files({ "departments/einkauf/einkauf.c4v": "department einkauf {}\n" }),
    });

    expect(
      await workspace.commitMerge(
        mergeRequest("merge/moving", merge, { mergeParentRef: "proposal/moving" }),
      ),
    ).toEqual({
      status: "conflict",
      ref: "refs/heads/proposal/moving",
      expected: clean,
      actual: moved,
    });
    expect(await workspace.resolve("merge/moving")).toBe(target);

    // The target moved: a conflict on the target ref, the merge parent is not touched.
    const advanced = await mustCommit(workspace, "merge/moving", target, {
      upsert: files({ "catalog/new.c4v": "system neu\n" }),
    });
    const stale = await workspace.mergeTree(target, "proposal/moving");
    expect(
      await workspace.commitMerge(
        mergeRequest("merge/moving", stale, { mergeParentRef: "proposal/moving" }),
      ),
    ).toEqual({
      status: "conflict",
      ref: "refs/heads/merge/moving",
      expected: target,
      actual: advanced,
    });
    expect(await workspace.resolve("proposal/moving")).toBe(moved);
  });
});

describe("whole-file conflicts (ADR-0025)", () => {
  const isBpmn = (path: string) => path.endsWith(".bpmn");

  test("a .bpmn both sides changed is a conflict even when git merges it cleanly", async () => {
    const [start, ours, theirs] = [wholeBase, wholeOurs, wholeTheirs];

    // git alone merges every file line by line.
    const lineByLine = await workspace.mergeTree("whole/target", "whole/proposal");
    expect(lineByLine.status).toBe("clean");

    // o2c.bpmn changed on both sides; p2p.bpmn only on one; same.bpmn the same way on both.
    const merge = await workspace.mergeTree("whole/target", "whole/proposal", {
      wholeFile: isBpmn,
    });
    expect(merge).toEqual({
      status: "conflicted",
      ours,
      theirs,
      mergeBase: start,
      tree: lineByLine.tree,
      conflicts: [
        {
          path: "processes/o2c.bpmn",
          kind: "content",
          stages: {
            base: { mode: "100644", oid: await blob(start, "processes/o2c.bpmn") },
            ours: { mode: "100644", oid: await blob(ours, "processes/o2c.bpmn") },
            theirs: { mode: "100644", oid: await blob(theirs, "processes/o2c.bpmn") },
          },
        },
      ],
    });

    const unresolved = await errorOf(workspace.commitMerge(mergeRequest("whole/target", merge)));
    expect(unresolved.code).toBe("unresolved-conflict");
    expect(unresolved.details).toEqual({ path: "processes/o2c.bpmn", kind: "content" });

    const result = await workspace.commitMerge(
      mergeRequest("whole/target", merge, {
        mergeParentRef: "whole/proposal",
        resolutions: new Map([["processes/o2c.bpmn", { take: "theirs" }]]),
      }),
    );
    expect(result.status).toBe("committed");
    if (result.status !== "committed") return;
    const merged = await workspace.readFiles(result.commit);
    expect(merged.get("processes/o2c.bpmn")).toBe(
      (await workspace.readFiles(theirs)).get("processes/o2c.bpmn"),
    );
    expect(merged.get("processes/p2p.bpmn")).toBe(
      edited(5, '    <bpmn:task id="versand" name="Wareneingang" />'),
    );
    expect(merged.get("catalog/systems.c4v")).toBe(
      'system erp "SAP S/4HANA"\nsystem mes\nsystem plm "PLM"\n',
    );
  });
});

describe("parseMergeTree", () => {
  const record = (...fields: string[]): Buffer => Buffer.from(`${fields.join("\0")}\0`);
  const tree = "1".repeat(40);
  const oid = (digit: string): string => digit.repeat(40);

  test("a clean merge is the tree id alone", () => {
    expect(parseMergeTree(record(tree))).toEqual({ tree, conflicts: [], unstaged: [] });
  });

  test("message types refine the kind: file/directory and rename", () => {
    const output = record(
      tree,
      `100644 ${oid("2")} 2\td~main`,
      `100644 ${oid("3")} 1\tb.c4v`,
      `100644 ${oid("4")} 3\tb.c4v`,
      `100644 ${oid("5")} 3\ta.c4v`,
      "",
      "2",
      "d~main",
      "d",
      "CONFLICT (file/directory)",
      "CONFLICT (file/directory): directory in the way of d from main; moving it to d~main.\n",
      "2",
      "a.c4v",
      "b.c4v",
      "CONFLICT (rename/delete)",
      "CONFLICT (rename/delete): b.c4v renamed to a.c4v in side, but deleted in main.\n",
    );
    expect(parseMergeTree(output).conflicts).toEqual([
      { path: "a.c4v", kind: "rename", stages: { theirs: { mode: "100644", oid: oid("5") } } },
      {
        path: "b.c4v",
        kind: "rename",
        stages: {
          base: { mode: "100644", oid: oid("3") },
          theirs: { mode: "100644", oid: oid("4") },
        },
      },
      {
        path: "d~main",
        kind: "file-directory",
        stages: { ours: { mode: "100644", oid: oid("2") } },
      },
    ]);
  });

  test("unexpected output throws git-failed", () => {
    expect(() => parseMergeTree(record("not-a-tree"))).toThrow(WorkspaceError);
    expect(() => parseMergeTree(record(tree, `100644 ${oid("2")} 7\tx.c4v`, ""))).toThrow(
      /Unexpected merge-tree output/,
    );
  });
});
