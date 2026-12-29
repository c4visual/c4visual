// The commits a version contains and the names of its elements (ADR-0049 §7): each rule of notes/document-approvals.md on a graph
// written by hand. What git and the database add is in document-versions.test.ts.
import { describe, expect, test } from "vitest";
import { type RefHistory, settleAll } from "../src/documents/history.ts";
import { historyWith, line } from "./document-version-fixtures.ts";

const later = (history: RefHistory, key: string, commit: string, index = 0) =>
  history.settle(() => [...history.laterKeys(key, commit, index)]);
const earlier = async (history: RefHistory, key: string, older: string) =>
  (await history.settle(() => history.earlierKeys(key, older))).map(({ name }) => name);

/** `base` with two sides, merged by the app into `ours`. */
const FORK = { base: [], ours: ["base"], theirs: ["base"], merge: ["ours", "theirs"] };

describe("what a version contains", () => {
  test("a place on the line contains itself and everything before it", () => {
    const history = historyWith(line(4));
    expect(history.line).toEqual(["c3", "c2", "c1", "c0"]);
    expect([0, 1, 2, 3].map((index) => history.contains("c1", index))).toEqual([
      true,
      true,
      true,
      false,
    ]);
    expect(history.contains("elsewhere")).toBe(false);
    expect([history.reaches("c2", "c1"), history.reaches("c1", "c2")]).toEqual([true, false]);
    expect([history.oldestWith("c1"), history.indexOf("c1")]).toEqual([2, 2]);
  });

  test("a merged side is there from the merge on, and none of its commits is a version of the ref", () => {
    const history = historyWith({ ...FORK, after: ["merge"] }, { own: ["merge"] });
    expect(history.line).toEqual(["after", "merge", "ours", "base"]);
    expect(history.oldestWith("theirs")).toBe(1);
    expect(history.contains("theirs", 2)).toBe(false);
    expect(history.indexOf("theirs")).toBeUndefined();
    expect(history.at("theirs").line).toEqual(["theirs", "base"]);
  });
});

describe("the ref's own line at a merge", () => {
  const PULL = { base: [], mine: ["base"], theirs: ["base"], merge: ["theirs", "mine"] };

  test("the first parent at a merge of the app", () => {
    const history = historyWith(PULL, { own: ["merge", "mine"] });
    expect(history.line).toEqual(["merge", "theirs", "base"]);
    expect([history.isOpen("merge"), history.turnsAfter(0)]).toEqual([false, false]);
  });

  test("a pushed `git pull`: the side the ref stood on, as the audit log says", () => {
    const history = historyWith(PULL, { updates: [{ from: "mine", to: "merge" }] });
    expect(history.line).toEqual(["merge", "mine", "base"]);
    expect(history.isOpen("merge")).toBe(false);
    // git's own log follows the first parents, from here on it does again.
    expect([history.turnsAfter(0), history.turnsAfter(1)]).toEqual([true, false]);
  });

  test.each([
    ["the app's own commit", { own: ["mine"] }],
    ["a write that was recorded", { recorded: ["mine"] }],
  ])("without the log the only side with %s", (_, facts) => {
    const history = historyWith(PULL, facts);
    expect(history.line).toEqual(["merge", "mine", "base"]);
    expect(history.isOpen("merge")).toBe(false);
  });

  test("a branch merged into a ref that had not moved (`--no-ff`): the first parent, though only the branch has versions", () => {
    const history = historyWith(
      { base: [], side: ["base"], merge: ["base", "side"] },
      { own: ["side"] },
    );
    expect(history.line).toEqual(["merge", "base"]);
    expect(history.isOpen("merge")).toBe(true);
  });

  test("where nothing tells, or both sides have versions: the first parent, and it is open", () => {
    for (const facts of [{}, { own: ["mine", "theirs"] }]) {
      const history = historyWith(PULL, facts);
      expect(history.line).toEqual(["merge", "theirs", "base"]);
      expect(history.isOpen("merge")).toBe(true);
    }
  });
});

describe("what a name became", () => {
  test("a rename that follows is certain; the commit that made it has the new name", async () => {
    const history = historyWith(line(3), { renames: { c1: { x: "y" } }, elements: { c0: ["x"] } });
    expect(await later(history, "x", "c0")).toEqual(["y"]);
    expect(await earlier(history, "y", "c0")).toEqual(["x"]);
    // Whatever is called so since is something new, which the old version did not have.
    expect(await later(history, "x", "c1")).toEqual(["x"]);
    expect(await earlier(history, "x", "c0")).toEqual([]);
    // Not yet in the version before the rename.
    expect(await later(history, "x", "c0", 2)).toEqual(["x"]);
    expect(await later(history, "other", "c0")).toEqual(["other"]);
  });

  test("renamed there and back", async () => {
    const history = historyWith(line(3), { renames: { c1: { x: "y" }, c2: { y: "x" } } });
    expect(await later(history, "x", "c0")).toEqual(["x"]);
  });

  test("a freed name given to another element: each keeps its own way", async () => {
    const history = historyWith(line(3), {
      renames: { c1: { x: "y" }, c2: { z: "x" } },
      elements: { c0: ["x", "z"], c1: ["y", "z"] },
    });
    expect(await later(history, "x", "c0")).toEqual(["y"]);
    expect(await later(history, "z", "c0")).toEqual(["x"]);
    expect(await earlier(history, "x", "c0")).toEqual(["z"]);
  });

  test("a freed name that another element got and lost again: not the way of the first", async () => {
    const history = historyWith(line(4), {
      renames: { c1: { x: "y" }, c2: { z: "x" }, c3: { x: "w" } },
      elements: { c0: ["x", "z"], c1: ["y", "z"], c2: ["y", "x"] },
    });
    expect(await later(history, "x", "c0")).toEqual(["y"]);
    expect(await later(history, "z", "c0")).toEqual(["w"]);
  });

  test("whatever is called by a former name since, its renames are none of the renamed one", async () => {
    const history = historyWith(line(4), { renames: { c1: { x: "y" }, c3: { x: "v" } } });
    expect(await later(history, "y", "c1")).toEqual(["y"]);
  });

  test("a name given away ends for the one that bore it, unless that was still there: a mapped `local`", async () => {
    const renames = { c1: { local: "erp" } };
    const taken = historyWith(line(2), { renames, elements: { c0: ["local"] } });
    expect(await later(taken, "erp", "c0")).toEqual([]);
    const mapped = historyWith(line(2), { renames, elements: { c0: ["local", "erp"] } });
    expect(await later(mapped, "erp", "c0")).toEqual(["erp"]);
    expect(await earlier(mapped, "erp", "c0")).toEqual(["local", "erp"]);
  });

  test("a rename on the other side of a merge is the likely name, the old one stays possible", async () => {
    const history = historyWith(FORK, {
      own: ["merge"],
      renames: { theirs: { x: "y" } },
      elements: { base: ["x"] },
    });
    expect(await later(history, "x", "ours")).toEqual(["y", "x"]);
    const [first, second] = await history.settle(() => history.earlierKeys("x", "ours"));
    expect(first).toEqual({ name: "x", certain: false, instead: ["y"] });
    expect(second).toBeUndefined();
  });

  test("but not when both sides made an element of that name after they left each other", async () => {
    const history = historyWith(FORK, {
      own: ["merge"],
      renames: { theirs: { x: "y" } },
      elements: { base: [] },
    });
    expect(await later(history, "x", "ours")).toEqual(["x"]);
  });

  test("renamed differently on both sides: both names are possible", async () => {
    const history = historyWith(FORK, {
      own: ["merge"],
      renames: { ours: { x: "y" }, theirs: { x: "z" } },
      elements: { base: ["x"] },
    });
    expect((await later(history, "x", "base")).sort()).toEqual(["y", "z"]);
  });

  test("the other side renamed it by the name it had before: that name is possible, too", async () => {
    const history = historyWith(FORK, {
      own: ["merge"],
      renames: { ours: { x: "y" }, theirs: { x: "z" } },
      elements: { base: ["x"] },
    });
    expect(await later(history, "y", "ours")).toEqual(["y", "z"]);
    expect(await earlier(history, "z", "ours")).toContain("y");
  });

  test("renamed there and back on this side: its own name stays the likelier one", async () => {
    const commits = {
      base: [],
      away: ["base"],
      back: ["away"],
      theirs: ["base"],
      merge: ["back", "theirs"],
    };
    const history = historyWith(commits, {
      own: ["merge"],
      renames: { away: { x: "y" }, back: { y: "x" }, theirs: { x: "z" } },
      elements: { base: ["x"] },
    });
    expect(await later(history, "x", "back")).toEqual(["x", "z"]);
  });

  test("a rename beside one that was followed is about another element", async () => {
    const history = historyWith(FORK, {
      own: ["merge"],
      renames: { ours: { x: "y" }, theirs: { y: "w" } },
      elements: { base: ["x", "y"] },
    });
    expect(await later(history, "x", "base")).toEqual(["y"]);
  });

  test("the same rename on both sides is one, also for a rename after the merge", async () => {
    const after = historyWith(
      { ...FORK, after: ["merge"] },
      {
        own: ["merge"],
        renames: { ours: { x: "y" }, theirs: { x: "y" }, after: { y: "z" } },
        elements: { base: ["x"], merge: ["y"] },
      },
    );
    expect(await later(after, "x", "base")).toEqual(["z"]);

    const history = historyWith(FORK, {
      own: ["merge"],
      renames: { ours: { x: "y" }, theirs: { x: "y" } },
      elements: { base: ["x"] },
    });
    expect(await later(history, "x", "base")).toEqual(["y"]);
    expect(await later(history, "y", "ours")).toEqual(["y"]);
  });

  test("an old name alone leads to what it became after the last rename that took it away", async () => {
    const history = historyWith(line(4), { renames: { c1: { x: "y" }, c3: { y: "z" } } });
    const since = (key: string) => history.settle(() => [...history.keysSince(key)]);
    expect(await since("x")).toEqual(["z"]);
    expect(await since("never")).toEqual([]);
  });

  test("a moved file: the old place first, then the same one", () => {
    const history = historyWith(line(2), { moves: { c1: { "alt.md": "neu.md" } } });
    expect(history.earlierPaths("neu.md", "c0")).toEqual(["alt.md", "neu.md"]);
    expect(history.earlierPaths("andere.md", "c0")).toEqual(["andere.md"]);
  });
});

test("an older version is read only where a merge leaves the question open, and once", async () => {
  const read: string[] = [];
  const history = historyWith(FORK, {
    own: ["merge"],
    renames: { theirs: { x: "y" } },
    elements: { base: ["x"] },
    read,
  });
  await later(history, "other", "ours");
  expect(read).toEqual([]);
  await later(history, "x", "ours");
  await later(history, "x", "ours");
  expect(read).toEqual(["base"]);
});

test("two histories: what one of them answers can make the work ask the other for something new", async () => {
  const facts = { own: ["merge"], renames: { theirs: { x: "y" } }, elements: { base: [] } };
  const read: string[] = [];
  const [here, there] = [historyWith(FORK, { ...facts, read }), historyWith(FORK, facts)];
  // An unread version is taken to have every name, so the first answer of `here` is another one than the last.
  const work = () => {
    const [name] = here.laterKeys("x", "ours");
    return name === "y" ? "not asked yet" : [...there.laterKeys("x", "ours")];
  };
  expect(await settleAll([here, there], work)).toEqual(["x"]);
  expect(read).toEqual(["base"]);
  // One after the other the second is left with the name it cannot have.
  const [one, other] = [historyWith(FORK, facts), historyWith(FORK, facts)];
  const wrong = () => {
    const [name] = one.laterKeys("x", "ours");
    return name === "y" ? "not asked yet" : [...other.laterKeys("x", "ours")];
  };
  await other.settle(wrong);
  expect(await one.settle(wrong)).toEqual(["y", "x"]);
});
