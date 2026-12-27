import { type GitWorkspace, WorkspaceError } from "@c4visual/workspace";
import { describe, expect, test } from "vitest";
import {
  CONFLICT_CHECKS_IN_FLIGHT,
  ConflictCheck,
  type ConflictQuestion,
} from "../src/proposals/conflict-check.ts";

// The proposal list's merge checks (`ConflictCheck`) on a workspace whose merges end when the test says so: what a list is
// told that does not wait for them, and what a later one is told.

type Outcome = "clean" | "conflicted" | Error;

/** A workspace that only merges; `end` ends the merge of `head` that waits, `merges` names the heads merged so far. */
function heldMerges() {
  const merges: string[] = [];
  const waiting = new Map<string, (outcome: Outcome) => void>();
  const workspace = {
    mergeTree: (_ours: string, head: string) => {
      merges.push(head);
      return new Promise((resolve, reject) => {
        waiting.set(head, (outcome) =>
          outcome instanceof Error ? reject(outcome) : resolve({ status: outcome }),
        );
      });
    },
  } as unknown as GitWorkspace;
  const end = async (head: string, outcome: Outcome) => {
    const settle = waiting.get(head);
    if (settle === undefined) throw new Error(`no merge of ${head} waits`);
    waiting.delete(head);
    settle(outcome);
    await turn();
  };
  return { workspace, merges, end };
}

/** One turn of the event loop: whatever an ended merge sets off has run. */
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
const ask = (...heads: string[]): ConflictQuestion[] =>
  heads.map((head) => ({ targetHead: "main", head }));
const gone = () => new WorkspaceError("git-failed", "gone");

describe("a list that does not wait", () => {
  test("says „pending“ for what is late, and the next one has the answer without another merge", async () => {
    const { workspace, merges, end } = heldMerges();
    const check = new ConflictCheck({ waitMs: 0 });
    expect(await check.conflictsOf(workspace, ask("a", "b"))).toEqual(["pending", "pending"]);
    await end("a", "conflicted");
    expect(await check.conflictsOf(workspace, ask("a", "b"))).toEqual([true, "pending"]);
    await end("b", "clean");
    expect(await check.conflictsOf(workspace, ask("a", "b"))).toEqual([true, false]);
    expect(merges).toEqual(["a", "b"]);
  });

  test("goes on behind the answer with the questions it had not begun", async () => {
    const { workspace, merges, end } = heldMerges();
    const check = new ConflictCheck({ waitMs: 0 });
    const heads = Array.from({ length: CONFLICT_CHECKS_IN_FLIGHT + 1 }, (_, at) => `p${at}`);
    const last = heads.at(-1) as string;
    expect(await check.conflictsOf(workspace, ask(...heads))).toEqual(heads.map(() => "pending"));
    expect(merges).not.toContain(last);
    await end("p0", "clean");
    expect(merges).toContain(last);
  });

  test("a check that fails late is no longer waited for, though every list tries it again", async () => {
    const { workspace, merges, end } = heldMerges();
    const check = new ConflictCheck({ waitMs: 0 });
    // One error git reports, one nobody expected.
    for (const [head, error] of [
      ["a", gone()],
      ["b", new Error("out of memory")],
    ] as const) {
      expect(await check.conflictsOf(workspace, ask(head))).toEqual(["pending"]);
      await end(head, error);
      expect(await check.conflictsOf(workspace, ask(head))).toEqual([undefined]);
      await end(head, "conflicted");
      expect(await check.conflictsOf(workspace, ask(head))).toEqual([true]);
    }
    expect(merges).toEqual(["a", "a", "b", "b"]);
  });

  test("an unexpected error keeps none of the other questions from being asked", async () => {
    const { workspace, merges, end } = heldMerges();
    const check = new ConflictCheck({ waitMs: 0 });
    const failing = Array.from({ length: CONFLICT_CHECKS_IN_FLIGHT }, (_, at) => `f${at}`);
    await check.conflictsOf(workspace, ask(...failing, "last"));
    for (const head of failing) await end(head, new Error("out of memory"));
    expect(merges).toContain("last");
  });
});

describe("a list that waits for every check", () => {
  test("two lists share a check under way", async () => {
    const { workspace, merges, end } = heldMerges();
    const check = new ConflictCheck({ waitMs: Number.POSITIVE_INFINITY });
    const lists = [
      check.conflictsOf(workspace, ask("a")),
      check.conflictsOf(workspace, ask("a", "b")),
    ];
    await turn();
    await end("a", "conflicted");
    await end("b", "clean");
    expect(await Promise.all(lists)).toEqual([[true], [true, false]]);
    expect(merges).toEqual(["a", "b"]);
  });

  test("leaves out what git cannot tell and throws what nobody expected", async () => {
    const { workspace, end } = heldMerges();
    const check = new ConflictCheck({ waitMs: Number.POSITIVE_INFINITY });
    const list = check.conflictsOf(workspace, ask("a", "b"));
    await end("a", gone());
    await end("b", "clean");
    expect(await list).toEqual([undefined, false]);
    const broken = check.conflictsOf(workspace, ask("c"));
    const thrown = expect(broken).rejects.toThrow("out of memory");
    await end("c", new Error("out of memory"));
    await thrown;
  });

  test("keeps the most recently used outcomes only", async () => {
    const { workspace, merges, end } = heldMerges();
    const check = new ConflictCheck({ max: 2, waitMs: Number.POSITIVE_INFINITY });
    const once = async (head: string) => {
      const list = check.conflictsOf(workspace, ask(head));
      await turn();
      if (merges.at(-1) === head) await end(head, "clean").catch(() => {});
      await list;
    };
    for (const head of ["a", "b", "a", "c", "a"]) await once(head);
    expect(merges).toEqual(["a", "b", "c"]);
    await once("b");
    expect(merges).toEqual(["a", "b", "c", "b"]);
  });
});

describe("stop", () => {
  test("waits for the checks under way, begins none, and promises no answer any more", async () => {
    const { workspace, merges, end } = heldMerges();
    const check = new ConflictCheck({ waitMs: 0 });
    const heads = Array.from({ length: CONFLICT_CHECKS_IN_FLIGHT + 1 }, (_, at) => `p${at}`);
    await check.conflictsOf(workspace, ask(...heads));
    let stopped = false;
    const stopping = check.stop().then(() => {
      stopped = true;
    });
    const [last, ...first] = heads.toReversed();
    for (const head of first) {
      expect(stopped).toBe(false);
      await end(head, "clean");
    }
    await stopping;
    expect(merges).not.toContain(last);
    expect(await check.conflictsOf(workspace, ask(last as string))).toEqual([undefined]);
  });
});
