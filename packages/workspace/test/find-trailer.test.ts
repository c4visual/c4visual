import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GitWorkspace } from "@c4visual/workspace";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { importHistory } from "./helpers";

// Every test spawns git processes; process start-up is slow on Windows.
vi.setConfig({ testTimeout: 30_000 });

const KEY = "C4visual-Proposal";

const RENAMED = "C4visual-Renamed-Key";

/**
 * One repository for the file: main holds a merge trailer for 7, a body line (not a trailer) for
 * 8 and a trailer for 70; scenario/x a trailer for 9; proposal/1 three commits over main: two
 * renamed keys, a body line (not a trailer) and one renamed key.
 */
let workspace: GitWorkspace;
let fixtureDir: string;
let main: string;
let merged7: string;
let scenario: string;
let rename1: string;
let rename3: string;
let proposal: string;

beforeAll(async () => {
  fixtureDir = await mkdtemp(join(tmpdir(), "c4v-workspace-"));
  workspace = await GitWorkspace.init(join(fixtureDir, "workspace.git"));
  // One `git fast-import` for the whole history.
  ({ merged7, main, scenario, rename1, rename3 } = await importHistory(workspace, {
    root: { branch: "main", parent: null, upsert: { "c4visual.json": "{}\n" } },
    merged7: {
      branch: "main",
      parent: "root",
      upsert: { "catalog/a.c4v": "system a\n" },
      message: `Merge #7\n\n${KEY}: 7\nC4visual-Origin: merge\n`,
    },
    body: {
      branch: "main",
      parent: "merged7",
      upsert: { "catalog/b.c4v": "system b\n" },
      message: `Mentions\n\n${KEY}: 8\n\nnot the last paragraph\n`,
    },
    main: {
      branch: "main",
      parent: "body",
      upsert: { "catalog/c.c4v": "system c\n" },
      message: `Merge #70\n\n${KEY}: 70\n`,
    },
    scenario: {
      branch: "scenario/x",
      parent: null,
      upsert: { "c4visual.json": "{}\n" },
      message: `Merge #9\n\n${KEY}: 9\n`,
    },
    rename1: {
      branch: "proposal/1",
      parent: "main",
      upsert: { "catalog/a.c4v": "system sap\n" },
      message:
        "ERP heißt SAP\n\nC4visual-Origin: editor\n" +
        `${RENAMED}: element:erp -> element:sap\n${RENAMED}: element:erp.x -> element:sap.x\n`,
    },
    rename2: {
      branch: "proposal/1",
      parent: "rename1",
      upsert: { "catalog/b.c4v": "system b2\n" },
      message: `Mentions\n\n${RENAMED}: element:b -> element:b2\n\nnot the last paragraph\n`,
    },
    rename3: {
      branch: "proposal/1",
      parent: "rename2",
      upsert: { "catalog/a.c4v": "system s4\n" },
      message: `SAP heißt S4\n\n${RENAMED}: element:sap -> element:s4\n`,
    },
  }));
  proposal = rename3;
});

afterAll(async () => {
  await rm(fixtureDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test("finds the commit with the exact trailer value on the history of the heads", async () => {
  expect(await workspace.findTrailer([main], KEY, "7")).toBe(merged7);
  expect(await workspace.findTrailer([main], KEY, "70")).toBe(main);
  expect(await workspace.findTrailer([main, scenario], KEY, "9")).toBe(scenario);
});

test("ignores matching lines outside the trailers, other heads and other values", async () => {
  expect(await workspace.findTrailer([main], KEY, "8")).toBeNull();
  expect(await workspace.findTrailer([main], KEY, "9")).toBeNull();
  expect(await workspace.findTrailer([main], KEY, "1")).toBeNull();
  expect(await workspace.findTrailer([main], "C4visual-Origin", "upload")).toBeNull();
  expect(await workspace.findTrailer([main], "C4visual-Origin", "merge")).toBe(merged7);
});

test("needs no git for no heads and refuses malformed keys, values and heads", async () => {
  expect(await workspace.findTrailer([], KEY, "7")).toBeNull();
  await expect(workspace.findTrailer([main], "bad key", "7")).rejects.toThrow(RangeError);
  await expect(workspace.findTrailer([main], KEY, "7\nX: y")).rejects.toThrow(RangeError);
  await expect(workspace.findTrailer([main], KEY, " 7")).rejects.toThrow(RangeError);
  await expect(workspace.findTrailer(["main"], KEY, "7")).rejects.toThrow(/full object id/);
});

describe("trailersBetween", () => {
  test("lists the values of each commit of from..to that carries the trailer, oldest first", async () => {
    expect(await workspace.trailersBetween(main, proposal, RENAMED)).toEqual([
      { commit: rename1, values: ["element:erp -> element:sap", "element:erp.x -> element:sap.x"] },
      { commit: rename3, values: ["element:sap -> element:s4"] },
    ]);
    // Only the commits of the range: none from main itself.
    expect(await workspace.trailersBetween(rename1, proposal, RENAMED)).toEqual([
      { commit: rename3, values: ["element:sap -> element:s4"] },
    ]);
    expect(await workspace.trailersBetween(proposal, proposal, RENAMED)).toEqual([]);
  });

  test("from null takes the whole history; other keys and their commits stay apart", async () => {
    expect(await workspace.trailersBetween(null, proposal, RENAMED)).toHaveLength(2);
    expect(await workspace.trailersBetween(null, main, KEY)).toEqual([
      { commit: merged7, values: ["7"] },
      { commit: main, values: ["70"] },
    ]);
    expect(await workspace.trailersBetween(null, main, RENAMED)).toEqual([]);
  });

  test("refuses malformed keys and revs that are no full object ids", async () => {
    await expect(workspace.trailersBetween(main, proposal, "bad key")).rejects.toThrow(RangeError);
    await expect(workspace.trailersBetween("main", proposal, RENAMED)).rejects.toThrow(
      /full object id/,
    );
    await expect(workspace.trailersBetween(main, "proposal/1", RENAMED)).rejects.toThrow(
      /full object id/,
    );
  });
});

// The same history: the commits a scenario's banner counts.
describe("commitCount", () => {
  test("counts the commits of from..to; from null counts the whole history", async () => {
    expect(await workspace.commitCount(main, proposal)).toBe(3);
    expect(await workspace.commitCount(rename1, proposal)).toBe(2);
    expect(await workspace.commitCount(proposal, main)).toBe(0);
    expect(await workspace.commitCount(proposal, proposal)).toBe(0);
    expect(await workspace.commitCount(null, main)).toBe(4);
    // Unrelated histories: every commit of `to`.
    expect(await workspace.commitCount(scenario, main)).toBe(4);
  });

  test("refuses revs that are no full object ids", async () => {
    await expect(workspace.commitCount("main", proposal)).rejects.toThrow(/full object id/);
    await expect(workspace.commitCount(main, "proposal/1")).rejects.toThrow(/full object id/);
  });
});
