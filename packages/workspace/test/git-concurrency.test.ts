import { type CommitResult, GitWorkspace } from "@c4visual/workspace";
import { describe, expect, test, vi } from "vitest";
import { anna, emptyRepo, files, joerg, mustCommit } from "./helpers";

vi.setConfig({ testTimeout: 60_000 });

function partition(results: readonly CommitResult[]) {
  return {
    committed: results.filter((result) => result.status === "committed"),
    conflicts: results.filter((result) => result.status === "conflict"),
  };
}

describe("compare-and-swap", () => {
  test("a stale expected parent is a conflict, not an error", async () => {
    const workspace = await emptyRepo();
    const first = await mustCommit(workspace, "main", null, {
      upsert: files({ "c4visual.json": "{}\n" }),
    });
    const second = await mustCommit(workspace, "main", first, {
      upsert: files({ "catalog/a.c4v": "a\n" }),
    });

    const stale = await workspace.commit({
      ref: "main",
      expectedParent: first,
      changes: { upsert: files({ "catalog/b.c4v": "b\n" }) },
      author: anna,
      message: "veraltet",
    });

    expect(stale).toEqual({
      status: "conflict",
      ref: "refs/heads/main",
      expected: first,
      actual: second,
    });
    expect((await workspace.readFiles("main")).has("catalog/b.c4v")).toBe(false);
  });

  test("two writers with the same expected parent: exactly one CAS failure", async () => {
    const workspace = await emptyRepo();
    await mustCommit(workspace, "main", null, { upsert: files({ "c4visual.json": "{}\n" }) });

    for (let round = 0; round < 3; round++) {
      // Two independent handles, as two concurrent server requests would have.
      const [one, two] = await Promise.all([
        GitWorkspace.open(workspace.gitDir),
        GitWorkspace.open(workspace.gitDir),
      ]);
      const expectedParent = (await workspace.resolve("main")) as string;
      const results = await Promise.all([
        one.commit({
          ref: "main",
          expectedParent,
          changes: { upsert: files({ [`catalog/joerg-${round}.c4v`]: "j\n" }) },
          author: joerg,
          message: `Jörg ${round}`,
        }),
        two.commit({
          ref: "main",
          expectedParent,
          changes: { upsert: files({ [`catalog/anna-${round}.c4v`]: "a\n" }) },
          author: anna,
          message: `Anna ${round}`,
        }),
      ]);

      const { committed, conflicts } = partition(results);
      expect(committed).toHaveLength(1);
      expect(conflicts).toHaveLength(1);
      const winner = committed[0];
      const loser = conflicts[0];
      if (winner?.status !== "committed" || loser?.status !== "conflict") return;
      expect(loser.expected).toBe(expectedParent);
      expect(loser.actual).toBe(winner.commit);
      expect(await workspace.resolve("main")).toBe(winner.commit);
      expect((await workspace.readCommit("main"))?.parents).toEqual([expectedParent]);
    }
  });

  test("two first commits on an empty repository: exactly one CAS failure", async () => {
    const workspace = await emptyRepo();

    const results = await Promise.all(
      [joerg, anna].map((author) =>
        workspace.commit({
          ref: "main",
          expectedParent: null,
          changes: { upsert: files({ "c4visual.json": `{ "by": "${author.name}" }\n` }) },
          author,
          message: "Erster Stand",
        }),
      ),
    );

    const { committed, conflicts } = partition(results);
    expect(committed).toHaveLength(1);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({ expected: null, actual: committed[0]?.commit });
  });

  test("writers that retry on conflict all land, in a linear history", async () => {
    const workspace = await emptyRepo();
    await mustCommit(workspace, "main", null, { upsert: files({ "c4visual.json": "{}\n" }) });
    const writers = ["einkauf", "vertrieb", "logistik", "produktion"];

    const attempts = await Promise.all(
      writers.map(async (department) => {
        for (let attempt = 1; attempt <= 20; attempt++) {
          const parent = await workspace.resolve("main");
          const result = await workspace.commit({
            ref: "main",
            expectedParent: parent,
            changes: {
              upsert: files({
                [`departments/${department}/${department}.c4v`]: `department ${department} {}\n`,
              }),
            },
            author: joerg,
            message: `${department} ergänzt`,
          });
          if (result.status === "committed") return attempt;
        }
        throw new Error(`${department} did not land`);
      }),
    );

    // Every writer started from the same parent, so all but the first had to retry at least once.
    expect(attempts.filter((attempt) => attempt === 1).length).toBeLessThan(writers.length);
    const tree = await workspace.readFiles("main");
    for (const department of writers) {
      expect(tree.get(`departments/${department}/${department}.c4v`)).toBe(
        `department ${department} {}\n`,
      );
    }
    let commits = 0;
    for (let rev: string | undefined = "main"; rev !== undefined; commits++) {
      const info = await workspace.readCommit(rev);
      expect(info?.parents.length ?? 0).toBeLessThanOrEqual(1);
      rev = info?.parents[0];
    }
    expect(commits).toBe(writers.length + 1);
  });
});
