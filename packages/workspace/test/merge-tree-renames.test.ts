import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CommitMergeRequest, GitWorkspace, type MergeTreeResult } from "@c4visual/workspace";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { parseMergeTree, parseRenames } from "../src/git/merge-tree";
import { anna, importHistory, rawGit } from "./helpers";

// Every test spawns several git processes; process start-up is slow on Windows.
vi.setConfig({ testTimeout: 30_000 });

/** A BPMN file; `edited` changes one line of it. */
const PROCESS = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<bpmn:definitions id="defs">',
  '  <bpmn:process id="o2c">',
  '    <bpmn:task id="angebot" name="Angebot" />',
  '    <bpmn:task id="auftrag" name="Auftrag" />',
  '    <bpmn:task id="pruefen" name="Prüfen" />',
  '    <bpmn:task id="fertigen" name="Fertigen" />',
  '    <bpmn:task id="versand" name="Versand" />',
  '    <bpmn:task id="rechnung" name="Rechnung" />',
  "  </bpmn:process>",
  "</bpmn:definitions>",
  "",
];
const edited = (index: number, line: string) =>
  PROCESS.map((old, at) => (at === index ? line : old)).join("\n");
const isBpmn = (path: string) => path.endsWith(".bpmn");

/**
 * One repository for the whole file, built once with one `git fast-import`:
 *
 * - `split/*`: the target splits `departments/vertrieb` into `inland` and `export` (no
 *   destination gets a majority), the proposal adds `departments/vertrieb/neu.c4v`.
 * - `collision/*`: the target moves `a/` and `b/` into `c/`, the proposal adds `a/f.c4v` and
 *   `b/f.c4v`, which both would land on `c/f.c4v`.
 * - `bpmn/*`: the target edits `departments/a/p.bpmn` in place; `bpmn/moved` moves it to
 *   `departments/b/p.bpmn` and edits another line, `bpmn/move-only` only moves it, and
 *   `bpmn/moved-other` moves it there too and edits the line the target edits.
 */
let workspace: GitWorkspace;
let fixtureDir: string;
let ids: Record<
  | "splitBase"
  | "splitTarget"
  | "splitProposal"
  | "collisionBase"
  | "collisionTarget"
  | "collisionProposal"
  | "bpmnBase"
  | "bpmnTarget"
  | "bpmnMoved"
  | "bpmnMoveOnly"
  | "bpmnMovedOther",
  string
>;

beforeAll(async () => {
  fixtureDir = await mkdtemp(join(tmpdir(), "c4v-workspace-"));
  workspace = await GitWorkspace.init(join(fixtureDir, "workspace.git"));
  ids = await importHistory(
    workspace,
    {
      splitBase: {
        branch: "split/base",
        parent: null,
        upsert: {
          "c4visual.json": "{}\n",
          "departments/vertrieb/x.c4v": "department vertrieb\n",
          "departments/vertrieb/y.c4v": "role verkauf\n",
        },
      },
      splitTarget: {
        branch: "split/target",
        parent: "splitBase",
        upsert: {
          "departments/inland/x.c4v": "department vertrieb\n",
          "departments/export/y.c4v": "role verkauf\n",
        },
        delete: ["departments/vertrieb/x.c4v", "departments/vertrieb/y.c4v"],
      },
      splitProposal: {
        branch: "split/proposal",
        parent: "splitBase",
        upsert: { "departments/vertrieb/neu.c4v": "role innendienst\n" },
      },
      collisionBase: {
        branch: "collision/base",
        parent: null,
        upsert: { "c4visual.json": "{}\n", "a/x.c4v": "system x\n", "b/y.c4v": "system y\n" },
      },
      collisionTarget: {
        branch: "collision/target",
        parent: "collisionBase",
        upsert: { "c/x.c4v": "system x\n", "c/y.c4v": "system y\n" },
        delete: ["a/x.c4v", "b/y.c4v"],
      },
      collisionProposal: {
        branch: "collision/proposal",
        parent: "collisionBase",
        upsert: { "a/f.c4v": "system fa\n", "b/f.c4v": "system fb\n" },
      },
      bpmnBase: {
        branch: "bpmn/base",
        parent: null,
        upsert: { "c4visual.json": "{}\n", "departments/a/p.bpmn": PROCESS.join("\n") },
      },
      bpmnTarget: {
        branch: "bpmn/target",
        parent: "bpmnBase",
        upsert: {
          "departments/a/p.bpmn": edited(
            3,
            '    <bpmn:task id="angebot" name="Angebot erstellen" />',
          ),
        },
      },
      bpmnMoved: {
        branch: "bpmn/moved",
        parent: "bpmnBase",
        upsert: {
          "departments/b/p.bpmn": edited(8, '    <bpmn:task id="rechnung" name="Faktura" />'),
        },
        delete: ["departments/a/p.bpmn"],
      },
      bpmnMoveOnly: {
        branch: "bpmn/move-only",
        parent: "bpmnBase",
        upsert: { "departments/b/p.bpmn": PROCESS.join("\n") },
        delete: ["departments/a/p.bpmn"],
      },
      bpmnMovedOther: {
        branch: "bpmn/moved-other",
        parent: "bpmnBase",
        upsert: {
          "departments/b/p.bpmn": edited(3, '    <bpmn:task id="angebot" name="Angebot prüfen" />'),
        },
        delete: ["departments/a/p.bpmn"],
      },
    },
    {
      "split/merge-ours": "splitTarget",
      "split/merge-theirs": "splitTarget",
      "bpmn/merge-ours": "bpmnTarget",
      "bpmn/merge-theirs": "bpmnTarget",
    },
  );
});

afterAll(async () => {
  // git writes read-only object files; `rm` with `force` handles them on Windows too.
  await rm(fixtureDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** The blob of `path` in `rev`, as a stage. */
async function stage(rev: string, path: string): Promise<{ mode: string; oid: string }> {
  return {
    mode: "100644",
    oid: (await rawGit(workspace.gitDir, ["rev-parse", `${rev}:${path}`])).trim(),
  };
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

async function committedFiles(request: CommitMergeRequest): Promise<string[]> {
  const result = await workspace.commitMerge(request);
  expect(result.status).toBe("committed");
  if (result.status !== "committed") return [];
  return [...(await workspace.readFiles(result.commit)).keys()];
}

describe("directory rename conflicts without conflicted files", () => {
  test("a directory split is a rename conflict on the file left in the old directory", async () => {
    const neu = await stage(ids.splitProposal, "departments/vertrieb/neu.c4v");
    for (const options of [{}, { wholeFile: isBpmn }]) {
      const merge = await workspace.mergeTree("split/target", "split/proposal", options);
      expect(merge).toEqual({
        status: "conflicted",
        ours: ids.splitTarget,
        theirs: ids.splitProposal,
        mergeBase: ids.splitBase,
        tree: expect.stringMatching(/^[0-9a-f]{40}$/),
        conflicts: [
          { path: "departments/vertrieb/neu.c4v", kind: "rename", stages: { theirs: neu } },
        ],
      });
    }

    // The refresh's direction: the proposal is `ours`.
    const refresh = await workspace.mergeTree("split/proposal", "split/target");
    expect(refresh.status === "conflicted" && refresh.conflicts).toEqual([
      { path: "departments/vertrieb/neu.c4v", kind: "rename", stages: { ours: neu } },
    ]);
  });

  test("taking a side keeps the file where it is or drops it", async () => {
    const merge = await workspace.mergeTree("split/target", "split/proposal");
    const resolve = (take: "ours" | "theirs") =>
      new Map([["departments/vertrieb/neu.c4v", { take } as const]]);
    expect(
      await committedFiles(
        mergeRequest("split/merge-theirs", merge, { resolutions: resolve("theirs") }),
      ),
    ).toEqual([
      "c4visual.json",
      "departments/export/y.c4v",
      "departments/inland/x.c4v",
      "departments/vertrieb/neu.c4v",
    ]);
    expect(
      await committedFiles(
        mergeRequest("split/merge-ours", merge, { resolutions: resolve("ours") }),
      ),
    ).toEqual(["c4visual.json", "departments/export/y.c4v", "departments/inland/x.c4v"]);
  });

  test("two files mapped onto one path are a rename conflict each", async () => {
    const merge = await workspace.mergeTree("collision/target", "collision/proposal");
    expect(merge.status === "conflicted" && merge.conflicts).toEqual([
      {
        path: "a/f.c4v",
        kind: "rename",
        stages: { theirs: await stage(ids.collisionProposal, "a/f.c4v") },
      },
      {
        path: "b/f.c4v",
        kind: "rename",
        stages: { theirs: await stage(ids.collisionProposal, "b/f.c4v") },
      },
    ]);
  });
});

describe("whole-file conflicts of a moved .bpmn (ADR-0025)", () => {
  test("moved and changed on one side, changed in place on the other: one conflict at the new path", async () => {
    // git alone pairs the move and merges both edits line by line.
    const lineByLine = await workspace.mergeTree("bpmn/target", "bpmn/moved");
    expect(lineByLine.status).toBe("clean");

    const merge = await workspace.mergeTree("bpmn/target", "bpmn/moved", { wholeFile: isBpmn });
    const base = await stage(ids.bpmnBase, "departments/a/p.bpmn");
    const inPlace = await stage(ids.bpmnTarget, "departments/a/p.bpmn");
    const moved = await stage(ids.bpmnMoved, "departments/b/p.bpmn");
    expect(merge).toEqual({
      status: "conflicted",
      ours: ids.bpmnTarget,
      theirs: ids.bpmnMoved,
      mergeBase: ids.bpmnBase,
      tree: lineByLine.tree,
      conflicts: [
        {
          path: "departments/b/p.bpmn",
          kind: "rename",
          stages: { base, ours: inPlace, theirs: moved },
        },
      ],
    });

    // The refresh's direction swaps the sides.
    const refresh = await workspace.mergeTree("bpmn/moved", "bpmn/target", { wholeFile: isBpmn });
    expect(refresh.status === "conflicted" && refresh.conflicts).toEqual([
      {
        path: "departments/b/p.bpmn",
        kind: "rename",
        stages: { base, ours: moved, theirs: inPlace },
      },
    ]);
  });

  test("either side taken gives one whole version at the new path", async () => {
    const merge = await workspace.mergeTree("bpmn/target", "bpmn/moved", { wholeFile: isBpmn });
    for (const [ref, take, from] of [
      ["bpmn/merge-ours", "ours", "bpmn/target:departments/a/p.bpmn"],
      ["bpmn/merge-theirs", "theirs", "bpmn/moved:departments/b/p.bpmn"],
    ] as const) {
      const result = await workspace.commitMerge(
        mergeRequest(ref, merge, {
          resolutions: new Map([["departments/b/p.bpmn", { take }]]),
        }),
      );
      expect(result.status).toBe("committed");
      if (result.status !== "committed") return;
      const merged = await workspace.readFiles(result.commit);
      expect([...merged.keys()]).toEqual(["c4visual.json", "departments/b/p.bpmn"]);
      const expected = (await rawGit(workspace.gitDir, ["cat-file", "blob", from])).replaceAll(
        "\r\n",
        "\n",
      );
      expect(merged.get("departments/b/p.bpmn")).toBe(expected);
    }
  });

  test("moved without a change on one side, changed in place on the other: clean", async () => {
    const merge = await workspace.mergeTree("bpmn/target", "bpmn/move-only", {
      wholeFile: isBpmn,
    });
    expect(merge.status).toBe("clean");
    const merged = await workspace.readTree(merge.tree);
    expect([...merged.keys()]).toEqual(["c4visual.json", "departments/b/p.bpmn"]);
    expect(merged.get("departments/b/p.bpmn")).toBe(
      edited(3, '    <bpmn:task id="angebot" name="Angebot erstellen" />'),
    );
  });

  test("moved to the same path on both sides, changed on one: clean, the change kept", async () => {
    const change = edited(8, '    <bpmn:task id="rechnung" name="Faktura" />');
    for (const [ours, theirs] of [
      ["bpmn/move-only", "bpmn/moved"],
      ["bpmn/moved", "bpmn/move-only"],
    ] as const) {
      const merge = await workspace.mergeTree(ours, theirs, { wholeFile: isBpmn });
      expect(merge.status).toBe("clean");
      const merged = await workspace.readTree(merge.tree);
      expect([...merged.keys()]).toEqual(["c4visual.json", "departments/b/p.bpmn"]);
      expect(merged.get("departments/b/p.bpmn")).toBe(change);
    }
  });

  test("moved to the same path and changed on both sides: a whole-file conflict", async () => {
    // git alone merges the two edits line by line.
    expect((await workspace.mergeTree("bpmn/moved", "bpmn/moved-other")).status).toBe("clean");

    const merge = await workspace.mergeTree("bpmn/moved", "bpmn/moved-other", {
      wholeFile: isBpmn,
    });
    expect(merge.status === "conflicted" && merge.conflicts).toEqual([
      {
        path: "departments/b/p.bpmn",
        kind: "content",
        stages: {
          base: await stage(ids.bpmnBase, "departments/a/p.bpmn"),
          ours: await stage(ids.bpmnMoved, "departments/b/p.bpmn"),
          theirs: await stage(ids.bpmnMovedOther, "departments/b/p.bpmn"),
        },
      },
    ]);
  });
});

describe("parsers", () => {
  const record = (...fields: string[]): Buffer => Buffer.from(`${fields.join("\0")}\0`);
  const tree = "1".repeat(40);

  test("a CONFLICT message that names no conflicted file is unstaged", () => {
    const output = record(
      tree,
      "",
      "1",
      "departments/vertrieb",
      "CONFLICT(directory rename unclear split)",
      "CONFLICT (directory rename split): Unclear where to rename departments/vertrieb to.\n",
      "1",
      "x.c4v",
      "Auto-merging",
      "Auto-merging x.c4v\n",
    );
    expect(parseMergeTree(output)).toEqual({
      tree,
      conflicts: [],
      unstaged: ["departments/vertrieb"],
    });
  });

  test("diff-tree renames: R records only, copies and other records skipped", () => {
    const oid = (digit: string) => digit.repeat(40);
    const output = record(
      `:100644 100644 ${oid("1")} ${oid("2")} R087`,
      "a/p.bpmn",
      "b/p.bpmn",
      `:100644 100644 ${oid("1")} ${oid("1")} C100`,
      "a/q.c4v",
      "c/q.c4v",
      `:100644 000000 ${oid("3")} ${oid("0")} D`,
      "a/r.c4v",
    );
    expect(parseRenames(output)).toEqual([{ from: "a/p.bpmn", to: "b/p.bpmn" }]);
    expect(() => parseRenames(record("garbage", "x"))).toThrow(/Unexpected diff-tree record/);
  });
});
