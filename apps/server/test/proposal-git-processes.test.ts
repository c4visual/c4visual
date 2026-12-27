import { ProposalsResponse, RefInfo, RefsResponse } from "@c4visual/api-contract";
import { type GitRunner, type GitWorkspace, processGitRunner } from "@c4visual/workspace";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import { proposals } from "../src/db/schema.ts";
import { archiveRefOf } from "../src/proposals/proposal-service.ts";
import { seedProposals, useSeededRepository, writeCommit, writeCommits } from "./git-seed.ts";
import { useHeldApprovals } from "./held-approvals.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The git processes of the proposal service's reads and writes, of the ref list and of a
// snapshot: each ref read and each merge computed once per request. On a loaded Windows
// machine every process costs 100 ms to 1 s, so the counts are pinned here, by command, on real
// git and PGlite. The copies answer nothing from memory (no `answerRepeats`), and each test's
// first request runs on a workspace that read nothing before: every process the request starts is
// counted, the check of git's version for `merge-tree` included (once per workspace). The poll
// tests then repeat the request, and their comments say what the workspace already
// holds.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });
useHeldApprovals();

const startServer = useTestServer({ warm: true, compiles: true });

const SYSTEMS = 'system erp "ERP" {\n  category erp\n}\n';
const VERTRIEB = (name = "Vertrieb") => `department vertrieb "${name}" {\n  uses erp\n}\n`;
const EINKAUF = (name = "Einkauf") => `department einkauf "${name}" {\n  uses erp\n}\n`;
const VERTRIEB_FILE = "departments/vertrieb/vertrieb.c4v";
const EINKAUF_FILE = "departments/einkauf/einkauf.c4v";

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": SYSTEMS,
  [EINKAUF_FILE]: EINKAUF(),
  [VERTRIEB_FILE]: VERTRIEB(),
};

const AUTHOR = { name: "Vera Vertrieb", email: "vera@example.invalid" };
const ERIKA = { name: "Erika Expertin", email: "erika@example.invalid" };

const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE, author: AUTHOR }]);

interface Fixture {
  readonly server: TestServer;
  readonly app: FastifyInstance;
  readonly repository: GitWorkspace;
  readonly main: string;
  readonly userId: string;
  /** The git processes the server started since the last call, counted by command. */
  processes(): Record<string, number>;
  /** A request as the Expert; fails the test unless it answers `status` (200). */
  send(method: "GET" | "POST", url: string, body?: object, status?: number): Promise<unknown>;
  /** A GET as the Expert, with `If-None-Match: etag` when given: the status and the ETag. */
  get(url: string, etag?: string): Promise<{ status: number; etag: string }>;
  /** Open proposals `numbers` on the seeded `main`, each changing Vertrieb; their heads. */
  seedProposals(numbers: readonly number[]): Promise<string[]>;
}

async function setup(): Promise<Fixture> {
  const commands: string[] = [];
  const runner: GitRunner = {
    run: (binary, gitDir, args, options) => {
      commands.push(args[0] ?? "");
      return processGitRunner.run(binary, gitDir, args, options);
    },
    start: (binary, gitDir, args, options) => {
      commands.push(args[0] ?? "");
      return processGitRunner.start(binary, gitDir, args, options);
    },
  };
  const { repoPath, workspace: repository } = await seeded().copy({ runner });
  const server = await startServer({ config: { repoPath }, deps: { workspace: repository } });
  // Ready first (sessionFor): the startup's reconcile runs before the test's rows exist.
  const { cookie, userId } = await sessionFor(server, [{ role: "expert" }]);
  const [main] = seeded().commits as [string];
  const { app } = server;
  return {
    server,
    app,
    repository,
    main,
    userId,
    processes: () => {
      const counts: Record<string, number> = {};
      for (const command of commands.splice(0).sort()) counts[command] = (counts[command] ?? 0) + 1;
      return counts;
    },
    send: async (method, url, body, status = 200) => {
      const response = await app.inject({
        method,
        url,
        headers: { cookie },
        ...(body === undefined ? {} : { payload: body }),
      });
      expect(response.statusCode, response.body).toBe(status);
      return response.json();
    },
    get: async (url, etag) => {
      const response = await app.inject({
        method: "GET",
        url,
        headers: { cookie, ...(etag === undefined ? {} : { "if-none-match": etag }) },
      });
      return { status: response.statusCode, etag: String(response.headers.etag) };
    },
    seedProposals: (numbers) =>
      seedProposals(
        server,
        numbers.map((number) => ({
          number,
          base: main,
          files: { [VERTRIEB_FILE]: VERTRIEB(`Vertrieb ${number}`) },
          createdBy: userId,
          author: AUTHOR,
        })),
      ),
  };
}

/** Proposal 1 changes Vertrieb, `main` moved on with a change to Einkauf: a clean refresh. */
async function staleProposal(fixture: Fixture): Promise<{ head: string; target: string }> {
  const [head] = (await fixture.seedProposals([1])) as [string];
  const target = await writeCommit(fixture.server.repoPath, {
    ref: "main",
    parent: fixture.main,
    files: { [EINKAUF_FILE]: EINKAUF("Einkauf neu") },
    author: AUTHOR,
  });
  fixture.processes();
  return { head, target };
}

/**
 * What the conflicts route reads once the heads are known (`refreshConflicts`), and the readers
 * of whole trees (`readFiles`, `readTree`), which it no longer uses.
 */
const CONFLICT_READS = [
  "blobSizes",
  "changedPaths",
  "mergeBase",
  "mergeTree",
  "readBlobs",
  "readFiles",
  "readTree",
  "readTreeEntries",
] as const;

describe("git processes per request", () => {
  // Who approves each row (ADR-0051) is read from the table; what is missing is left to the background.
  test("a list whose rows have no kept answer yet: one ref listing, whatever the number of rows", async () => {
    const fixture = await setup();
    await fixture.seedProposals([1, 2, 3, 4, 5, 6, 7, 8]);
    fixture.processes();
    const { proposals: items } = ProposalsResponse.parse(
      await fixture.send("GET", "/api/v1/proposals?status=open"),
    );
    expect(items.map(({ approval }) => approval?.by)).toEqual(Array(8).fill("checking"));
    expect(fixture.processes()).toEqual({ "for-each-ref": 1 });
  });

  // Both heads with one `for-each-ref` (they were two, and a `cat-file` each), the merge base
  // once (it was asked in both orders), and the merge base's commit known from `merge-base` (the
  // conflicts route asked for it twice at once).
  test("the conflicts route: 6, was 11", async () => {
    const fixture = await setup();
    await staleProposal(fixture);
    await fixture.send("GET", "/api/v1/proposals/1/conflicts");
    expect(fixture.processes()).toEqual({
      "diff-tree": 2,
      "for-each-ref": 1,
      "merge-base": 1,
      "merge-tree": 1,
      version: 1,
    });
  });

  // The poll of an unchanged proposal: the ETag is both heads, so a matching request
  // reads them and nothing else: no merge and no file, also where the answer holds a conflict's
  // texts (the stages' sizes and blobs and the merged tree's listing: 3 processes more).
  test("a conflicted proposal's conflicts: 9, with a matching ETag: 1", async () => {
    const fixture = await setup();
    const [head] = await fixture.seedProposals([1]);
    const target = await writeCommit(fixture.server.repoPath, {
      ref: "main",
      parent: fixture.main,
      files: { [VERTRIEB_FILE]: VERTRIEB("Vertrieb Inland") },
      author: AUTHOR,
    });
    fixture.processes();
    const url = "/api/v1/proposals/1/conflicts";
    const first = await fixture.get(url);
    expect(first).toEqual({ status: 200, etag: `"conflicts.v2.${head}.${target}"` });
    expect(fixture.processes()).toEqual({
      "cat-file": 2,
      "diff-tree": 2,
      "for-each-ref": 1,
      "ls-tree": 1,
      "merge-base": 1,
      "merge-tree": 1,
      version: 1,
    });

    const reads = CONFLICT_READS.map((method) => vi.spyOn(fixture.repository, method));
    expect(await fixture.get(url, first.etag)).toEqual({ status: 304, etag: first.etag });
    expect(fixture.processes()).toEqual({ "for-each-ref": 1 });
    for (const read of reads) expect(read).not.toHaveBeenCalled();

    // Without the tag the route merges and reads again; what the workspace remembers by object
    // id starts no process, the merge does.
    expect(await fixture.get(url)).toEqual(first);
    expect(fixture.processes()).toEqual({ "for-each-ref": 1, "merge-tree": 1 });
  });

  // The review's poll: its 304 and its answer from the review cache read the
  // proposal's head and the target's with one `for-each-ref`, and start
  // nothing else.
  test("a review: 12, with a matching ETag and from the review cache: 1 each", async () => {
    const fixture = await setup();
    await staleProposal(fixture);
    const url = "/api/v1/proposals/1/review";
    const first = await fixture.get(url);
    expect(first.status).toBe(200);
    // Both heads, the merge, the whole-file rule's diffs, the compiles of the target head and of
    // the merged tree, and the trailers' two `git log`.
    expect(fixture.processes()).toEqual({
      "cat-file": 2,
      "diff-tree": 2,
      "for-each-ref": 1,
      log: 2,
      "ls-tree": 2,
      "merge-base": 1,
      "merge-tree": 1,
      version: 1,
    });

    expect(await fixture.get(url, first.etag)).toEqual({ status: 304, etag: first.etag });
    expect(fixture.processes()).toEqual({ "for-each-ref": 1 });

    // Another reader, or a cleared browser cache: the kept review, no merge and no compile.
    expect(await fixture.get(url)).toEqual(first);
    expect(fixture.processes()).toEqual({ "for-each-ref": 1 });
    expect(fixture.app.proposals.reviewCacheStats).toEqual({ hits: 1, reviews: 1 });
  });

  // As the conflicts route, plus the compile of the head (its files) and of the merged tree,
  // which `merge-tree` wrote (no type check of its own) and which is listed as the commit's tree
  // edit lists it.
  test("a refresh's preview: 10, was 16", async () => {
    const fixture = await setup();
    const heads = await staleProposal(fixture);
    await fixture.send("POST", "/api/v1/proposals/1/refresh/preview", {
      expectedHead: heads.head,
      expectedTargetHead: heads.target,
    });
    expect(fixture.processes()).toEqual({
      "cat-file": 2,
      "diff-tree": 2,
      "for-each-ref": 1,
      "ls-tree": 2,
      "merge-base": 1,
      "merge-tree": 1,
      version: 1,
    });
  });

  // The preview's processes, the merge commit, the compare-and-swap on both heads and the
  // scope's diff; the commit it wrote is known as one (no `cat-file` before the diff).
  test("a refresh: 13, was 20", async () => {
    const fixture = await setup();
    const heads = await staleProposal(fixture);
    await fixture.send("POST", "/api/v1/proposals/1/refresh", {
      expectedHead: heads.head,
      expectedTargetHead: heads.target,
    });
    expect(fixture.processes()).toEqual({
      "cat-file": 2,
      "commit-tree": 1,
      "diff-tree": 3,
      "for-each-ref": 1,
      "ls-tree": 2,
      "merge-base": 1,
      "merge-tree": 1,
      "update-ref": 1,
      version: 1,
    });
  });

  // Both heads with one `for-each-ref`, the head's listing once (the compile's and the commit's
  // tree edit's), one `cat-file` for the head commit and one for its blobs, no type check of the
  // merge base or of the new commit. The change summary reads the base's compile from
  // the cache, where the create's gate left it (the seed wrote the proposal without the service).
  test("an append: 11, was 15", async () => {
    const fixture = await setup();
    const [head] = await fixture.seedProposals([1]);
    await fixture.app.models.getCompiled(fixture.main);
    fixture.processes();
    await fixture.send("POST", "/api/v1/proposals/1/commits", {
      expectedHead: head,
      changes: { upsert: [{ path: VERTRIEB_FILE, content: VERTRIEB("Vertrieb und Service") }] },
      origin: "editor",
    });
    expect(fixture.processes()).toEqual({
      "cat-file": 2,
      "commit-tree": 1,
      "diff-tree": 2,
      "for-each-ref": 1,
      "hash-object": 1,
      "ls-tree": 1,
      "merge-base": 1,
      mktree: 1,
      "update-ref": 1,
    });
  });

  // The branches and the archive refs of every row with one `for-each-ref`; it was one for the
  // branches and one per row for its archive ref.
  test("a reconcile of three open rows: 1, was 4", async () => {
    const fixture = await setup();
    await fixture.seedProposals([1, 2, 3]);
    fixture.processes();
    expect(await fixture.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
    expect(fixture.processes()).toEqual({ "for-each-ref": 1 });
  });

  // Branches, tags and demo refs with their heads' dates and authors from one `for-each-ref`,
  // and the annotated tags from one `cat-file`; it was three listings, a `cat-file` for the tags
  // and one per ref.
  test("the ref list: 2, was 12", async () => {
    const fixture = await setup();
    const { main } = fixture;
    await fixture.seedProposals([1, 2, 3]);
    const [scenario] = await writeCommits(fixture.server.repoPath, [
      {
        ref: "scenario/soll",
        parent: main,
        files: { [EINKAUF_FILE]: EINKAUF("Einkauf Soll") },
        author: ERIKA,
      },
      { tag: "snapshot/ist-2026", at: main, tagger: ERIKA, message: "Stand Q4" },
      { ref: "refs/tags/snapshot/leicht", at: main },
      { ref: "refs/demo/main", at: main },
    ]);
    fixture.processes();
    const { refs } = RefsResponse.parse(await fixture.send("GET", "/api/v1/refs"));
    expect(fixture.processes()).toEqual({ "cat-file": 1, "for-each-ref": 1 });

    // What each head's commit says, as the commits themselves record it.
    for (const ref of refs) {
      const commit = await fixture.repository.readCommit(ref.commit);
      expect([ref.name, ref.committedAt, ref.author]).toEqual([
        ref.name,
        commit?.committer.date,
        commit?.author.name,
      ]);
    }
    expect(refs.map(({ name, kind, commit }) => [name, kind, commit])).toEqual([
      ["main", "main", main],
      ["scenario/soll", "scenario", scenario],
      ["proposal/1", "proposal", expect.any(String)],
      ["proposal/2", "proposal", expect.any(String)],
      ["proposal/3", "proposal", expect.any(String)],
      ["snapshot/ist-2026", "snapshot", main],
      ["snapshot/leicht", "snapshot", main],
      ["demo/main", "demo", main],
    ]);
    expect(refs.find((ref) => ref.name === "scenario/soll")?.author).toBe(ERIKA.name);
    expect(refs.find((ref) => ref.name === "snapshot/ist-2026")?.snapshot).toEqual({
      createdAt: expect.any(String),
      createdBy: ERIKA.name,
      note: "Stand Q4",
    });
    expect(refs.find((ref) => ref.name === "snapshot/leicht")?.snapshot).toBeUndefined();
  });

  // The source's head with one `for-each-ref`, the tag object and its ref, then the answer from
  // the tags' listing as the ref list reads it (one `for-each-ref`, one `cat-file` for the
  // annotated tags), which carries the tagged commit's date and author: no `cat-file` for that
  // commit.
  test("a snapshot: 5, was 6", async () => {
    const fixture = await setup();
    const { main } = fixture;
    fixture.processes();
    const created = RefInfo.parse(
      await fixture.send("POST", "/api/v1/snapshots", { name: "ist-2026-q4", ref: "main" }, 201),
    );
    expect(fixture.processes()).toEqual({
      "cat-file": 1,
      "for-each-ref": 2,
      mktag: 1,
      "update-ref": 1,
    });

    const commit = await fixture.repository.readCommit(main);
    expect(created).toMatchObject({
      name: "snapshot/ist-2026-q4",
      kind: "snapshot",
      commit: main,
      committedAt: commit?.committer.date,
      author: commit?.author.name,
    });
  });
});

test("startup restore diagnostics batch three missing merge receipts in one object read", async () => {
  const fixture = await setup();
  const heads = await fixture.seedProposals([1, 2, 3]);
  for (const [index, number] of [1, 2, 3].entries()) {
    await fixture.server.db
      .update(proposals)
      .set({ status: "merged", mergeCommit: String(number).repeat(40) })
      .where(eq(proposals.number, number));
    await processGitRunner.run("git", fixture.server.repoPath, [
      "update-ref",
      archiveRefOf(number),
      heads[index] as string,
      "",
    ]);
    await processGitRunner.run("git", fixture.server.repoPath, [
      "update-ref",
      "-d",
      `refs/heads/proposal/${number}`,
      heads[index] as string,
    ]);
  }
  fixture.processes();
  expect(await fixture.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
  expect(fixture.processes()).toEqual({ "for-each-ref": 1, "cat-file": 1 });
  expect(
    fixture.server.logs
      .map((line) => JSON.parse(line))
      .filter((entry) => entry.msg.includes("merge commit is missing"))
      .map(({ number }) => number)
      .sort(),
  ).toEqual([1, 2, 3]);
});
