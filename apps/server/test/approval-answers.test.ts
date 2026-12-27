import type { GitWorkspace } from "@c4visual/workspace";
import { beforeEach, describe, expect, test } from "vitest";
import { proposalDocumentChecks } from "../src/db/schema.ts";
import type { ModelService } from "../src/model/model-service.ts";
import {
  ApprovalAnswers,
  type ApprovalQuestion,
  FAILED_CHECK_RETRY_MS,
} from "../src/proposals/approval-answers.ts";
import { insertProposal } from "../src/proposals/store.ts";
import { userWith, useTestDatabases } from "./helpers.ts";

// Who approves a proposal, worked out behind the lists (`ApprovalAnswers`): when it is asked again, and when not. On a
// workspace whose merges the test holds or lets fail; every merge here changes the catalog, which needs no compile.

const newDatabase = useTestDatabases();
const CATALOG = { expertsOnly: "catalog" };

async function setup() {
  const { db, client } = await newDatabase();
  const createdBy = await userWith({ db, client }, []);
  const branches = new Map([["refs/heads/main", "m1"]]);
  /** The heads judged so far; `judge` runs in each. */
  const judged: string[] = [];
  const world = { now: 0, judge: async () => {}, warnings: 0 };
  const workspace = {
    resolveAll: async (refs: readonly string[]) => refs.map((ref) => branches.get(ref) ?? null),
    mergeTree: async (ours: string, head: string) => {
      judged.push(head);
      await world.judge();
      return { status: "clean", ours, theirs: head, mergeBase: ours, tree: head };
    },
    changedTreeEntries: async () => [{ path: "catalog/systems.c4v" }],
  } as unknown as GitWorkspace;
  const answers = new ApprovalAnswers({
    db,
    models: { engineVersion: "test" } as ModelService,
    workspace: async () => workspace,
    log: { info: () => {}, warn: () => void world.warnings++, error: () => {} },
    now: () => new Date(world.now),
  });
  const propose = async (number: number): Promise<ApprovalQuestion> => {
    const head = `p${number}`;
    const ref = `proposal/${number}`;
    branches.set(`refs/heads/${ref}`, head);
    await insertProposal(db, {
      number,
      title: "Titel",
      targetRef: "main",
      ref,
      baseCommit: "m0",
      headCommit: head,
      origin: "editor",
      departments: [],
      touchesCatalog: true,
      createdBy,
    });
    return {
      row: { number, origin: "editor", sourceHead: null, ref, targetRef: "main" },
      head,
      targetHead: "m1",
    };
  };
  /** What a list reads, and then the work it asked for. */
  const look = async (...questions: ApprovalQuestion[]) => {
    const kept = await answers.kept(questions);
    await answers.idle();
    return questions.map(({ row }) => kept.get(row.number));
  };
  const stored = () => db.select().from(proposalDocumentChecks);
  return { db, answers, branches, judged, world, propose, look, stored };
}

let s: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  s = await setup();
});

describe("a check that fails", () => {
  test("is left alone for its window, however often a list asks, and tried again after it", async () => {
    const question = await s.propose(1);
    s.world.judge = async () => {
      throw new Error("queue_timeout");
    };
    for (let list = 0; list < 3; list++) expect(await s.look(question)).toEqual([undefined]);
    expect([s.judged, s.world.warnings]).toEqual([["p1"], 1]);

    s.world.judge = async () => {};
    s.world.now = FAILED_CHECK_RETRY_MS - 1;
    expect(await s.look(question)).toEqual([undefined]);
    expect(s.judged).toEqual(["p1"]);

    s.world.now = FAILED_CHECK_RETRY_MS;
    expect(await s.look(question)).toEqual([undefined]);
    expect(await s.look(question)).toEqual([CATALOG]);
    expect(s.judged).toEqual(["p1", "p1"]);
  });
});

describe("a pair whose heads moved while it waited", () => {
  test.each([
    ["the proposal", "refs/heads/proposal/1"],
    ["the target", "refs/heads/main"],
  ])("stores nothing: %s", async (_, moved) => {
    const question = await s.propose(1);
    await s.answers.kept([question]);
    s.branches.set(moved, "moved");
    await s.answers.idle();
    expect([s.judged, await s.stored(), s.world.warnings]).toEqual([[], [], 0]);
  });
});

describe("stop", () => {
  test("ends with the check under way, drops the others and takes no more", async () => {
    const questions = [await s.propose(1), await s.propose(2)];
    let release = () => {};
    const begun = new Promise<void>((resolve) => {
      s.world.judge = () => {
        resolve();
        return new Promise((done) => {
          release = done;
        });
      };
    });
    await s.answers.kept(questions);
    await begun;
    const stopping = s.answers.stop();
    release();
    await stopping;
    await s.look(...questions);
    expect(s.judged).toEqual(["p1"]);
    expect((await s.stored()).map(({ number }) => number)).toEqual([1]);
  });
});

describe("a kept answer that this version cannot use", () => {
  test.each([
    ["of another rule version", { version: "0.test" }],
    ["of another compiler", { version: "2.other" }],
    ["with a reason it does not know", { expertsOnly: "from_the_future" }],
  ])("is worked out anew: %s", async (_, columns) => {
    const question = await s.propose(1);
    await s.look(question);
    expect(await s.look(question)).toEqual([CATALOG]);
    expect(s.judged).toEqual(["p1"]);

    await s.db.update(proposalDocumentChecks).set({ expertsOnly: "content", ...columns });
    expect(await s.look(question)).toEqual([undefined]);
    expect(await s.look(question)).toEqual([CATALOG]);
    expect(s.judged).toEqual(["p1", "p1"]);
  });
});
