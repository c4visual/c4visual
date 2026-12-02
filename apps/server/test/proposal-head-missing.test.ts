// After a partial restore (a database newer than the repository bundle) a proposal's head
// commit can be gone. Every proposal read and write answers a declared error or a plain answer,
// never a 500: the conflicts, the refresh, an anchored comment and an append, an upload
// staged onto the proposal, its propose, a form's operations and a merge answer 404
// `proposal_head_missing` when the branch and the head commit are gone, and MCP's
// `get_proposal` and `list_proposals` read the proposal as it is stored. `commitEdits` on its ref,
// a withdraw and a decline answer the same, and so does `previewEdits` on its ref, a form
// edit's first call; `commitChanges` takes no proposal ref. Such an open row stays open
// until the startup reconcile declines it, unarchived. The reconcile of closed rows without
// an archive ref is tested with the reconcile (proposals.test.ts).
// Real git and PGlite; per test one server and few proposals, so each makes few compiles.
// Every test copies one repository seeded per file; the proposals are written without the
// service.

import type { FileChanges } from "@c4visual/api-contract";
import { processGitRunner } from "@c4visual/workspace";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { FastifyInstance } from "fastify";
import { expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { loadAuthContext } from "../src/auth/grants.ts";
import { principalFromAuth } from "../src/auth/permissions.ts";
import { archiveRefOf } from "../src/proposals/proposal-service.ts";
import { updateProposal } from "../src/proposals/store.ts";
import { seedProposal, useSeededRepository } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { filesBody, UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer();

const VERTRIEB_FILE = "departments/vertrieb/vertrieb.c4v";
const VERTRIEB = (name: string) => `department vertrieb "${name}" {\n  uses erp\n}\n`;

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
  [VERTRIEB_FILE]: VERTRIEB("Vertrieb"),
};

const AUTHOR = { name: "Vera Vertrieb", email: "vera@example.invalid" };

// `main` holds BASE; every test copies it.
const seededBase = useSeededRepository([
  { ref: "main", parent: null, files: BASE, author: AUTHOR },
]);

function upsert(files: Record<string, string>): FileChanges {
  return {
    upsert: Object.entries(files).map(([path, content]) => ({ path, content })),
    delete: [],
  };
}

type CallResult = Awaited<ReturnType<Client["callTool"]>>;

/** The JSON text of a tool answer, parsed. */
function jsonOf(result: CallResult) {
  const content = result.content as ReadonlyArray<{ type: string; text?: string }>;
  return JSON.parse(content.map((item) => item.text ?? "").join(""));
}

/**
 * A server on a copy of the seeded `main` with a Vertrieb KeyUser (`session`); `propose(name)`
 * opens a proposal that renames Vertrieb, written without the service and as loose objects
 * (`seedProposal`), so a prune can remove its head; `dropBranch(proposal)` deletes its branch
 * and keeps its head under the archive ref (a close that stopped halfway, or a restore the startup
 * reconcile did not repair); `prune(numbers)` removes those archive refs and every commit no ref
 * reaches (the repository restored from a bundle without the heads). One git process each, but
 * the prune's two.
 */
async function setup() {
  const seeded = seededBase();
  // The prunes below stand for a restore, which stops the server (docs/operate/backup.md):
  // the server keeps no memory of the objects it read.
  const { repoPath, workspace: repository } = await seeded.copy({ objectCacheBytes: 0 });
  const server = await startServer({ config: { repoPath }, deps: { workspace: repository } });
  const { app } = server;
  // Ready first (sessionFor): the startup reconcile would repair the rows the tests break.
  const session = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
  const [main] = seeded.commits as [string];
  const keyuser = principalFromAuth(
    await loadAuthContext(server.db, session.userId, "session"),
    "rest",
  );
  let proposals = 0;
  const propose = async (name: string) => {
    const number = ++proposals;
    const head = await seedProposal(server, {
      number,
      base: main,
      files: { [VERTRIEB_FILE]: VERTRIEB(name) },
      createdBy: session.userId,
      title: `Vertrieb heißt ${name}`,
      author: AUTHOR,
      loose: true,
    });
    return { number, head, ref: `proposal/${number}` };
  };
  const updateRefs = (commands: readonly string[]) =>
    processGitRunner.run("git", repoPath, ["update-ref", "--stdin"], {
      input: Buffer.from(commands.map((command) => `${command}\n`).join(""), "utf8"),
    });
  const dropBranch = ({ number, head }: { number: number; head: string }) =>
    updateRefs([
      `create ${archiveRefOf(number)} ${head}`,
      `delete refs/heads/proposal/${number} ${head}`,
    ]);
  const prune = async (numbers: readonly number[]) => {
    await updateRefs(numbers.map((number) => `delete ${archiveRefOf(number)}`));
    await processGitRunner.run("git", repoPath, ["prune", "--expire=now"]);
  };
  return { server, app, session, keyuser, repository, main, propose, dropBranch, prune };
}

/** `[status, code]` of a request as `cookie`. */
async function answer(
  app: FastifyInstance,
  method: "GET" | "POST",
  url: string,
  cookie: string,
  payload?: object,
): Promise<[number, string | undefined]> {
  const response = await app.inject({
    method,
    url,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload }),
  });
  return [response.statusCode, response.json().code];
}

// One case per test: each does the seed, a few requests before and after the prune.

test("reads of a proposal whose head commit is gone: 404 proposal_head_missing, its row 200", async () => {
  const { app, session, repository, main, propose, dropBranch, prune } = await setup();
  const open = await propose("Vertrieb neu");
  await dropBranch(open);
  const send = (method: "GET" | "POST", path: string, payload?: object) =>
    answer(app, method, `/api/v1/proposals/${open.number}${path}`, session.cookie, payload);
  const conflicts = () => send("GET", "/conflicts");
  const refresh = () =>
    send("POST", "/refresh", { expectedHead: open.head, expectedTargetHead: main });
  const anchored = () =>
    send("POST", "/comments", { body: "Warum der neue Name?", elementKey: "org:vertrieb" });
  // While the head commit is there, a gone branch is a proposal that changed: reload it.
  expect(await conflicts()).toEqual([409, "proposal_changed"]);

  // The repository restored from a bundle without the head.
  await prune([open.number]);
  expect(await repository.readCommit(open.head)).toBeNull();

  expect(await conflicts()).toEqual([404, "proposal_head_missing"]);
  expect(await refresh()).toEqual([404, "proposal_head_missing"]);
  expect(await anchored()).toEqual([404, "proposal_head_missing"]);
  expect(await send("GET", "/review")).toEqual([404, "proposal_head_missing"]);
  expect((await send("GET", ""))[0]).toBe(200);
});

test("MCP reads proposals whose head commit is gone as stored", async () => {
  const { server, app, session, repository, propose, dropBranch, prune } = await setup();
  // 1: withdrawn (its row as a withdraw leaves it, its head archived); 2: open, its branch gone;
  // then the repository restored without both heads.
  const withdrawn = await propose("Vertrieb alt");
  await updateProposal(server.db, withdrawn.number, {
    status: "withdrawn",
    closedAt: new Date(),
    closedBy: session.userId,
  });
  await dropBranch(withdrawn);
  const open = await propose("Vertrieb neu");
  await dropBranch(open);
  await prune([withdrawn.number, open.number]);
  expect(await repository.readCommit(withdrawn.head)).toBeNull();
  expect(await repository.readCommit(open.head)).toBeNull();

  // The timeline and the stored head, names from the default ref.
  const { token } = await createApiToken(server.db, {
    userId: session.userId,
    name: "mcp client",
    expiresInDays: 1,
    scopes: ["read", "propose"],
  });
  const base = await app.listen({ host: "127.0.0.1", port: 0 });
  const client = new Client({ name: "c4visual-test", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp?lang=en", base), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  try {
    for (const { number, head } of [withdrawn, open]) {
      const read = await client.callTool({ name: "get_proposal", arguments: { proposal: number } });
      expect(read.isError, JSON.stringify(read.content)).toBeFalsy();
      expect(jsonOf(read)).toMatchObject({
        number,
        head,
        names: { "org:vertrieb": expect.any(String) },
      });
    }
    const listed = await client.callTool({
      name: "list_proposals",
      arguments: { status: ["open", "withdrawn"] },
    });
    expect(listed.isError, JSON.stringify(listed.content)).toBeFalsy();
    expect(
      jsonOf(listed).proposals.map((item: { number: number; head: string }) => [
        item.number,
        item.head,
      ]),
    ).toEqual([
      [open.number, open.head],
      [withdrawn.number, withdrawn.head],
    ]);
  } finally {
    await client.close();
  }
});

test("an append, a form's operations and a merge on a proposal whose head commit is gone: 404 proposal_head_missing", async () => {
  const { server, app, session, repository, main, propose, dropBranch, prune } = await setup();
  const expert = await sessionFor(server, [{ role: "expert" }]);
  const open = await propose("Vertrieb neu");
  await dropBranch(open);
  const commits = `/api/v1/proposals/${open.number}/commits`;
  const append = () =>
    answer(app, "POST", commits, session.cookie, {
      expectedHead: open.head,
      changes: upsert({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb neuer") }),
      origin: "form",
    });
  // A form's "Zum Vorschlag hinzufügen": the same answers before anything is planned.
  const appendOperations = () =>
    answer(app, "POST", commits, session.cookie, {
      source: "operations",
      expectedHead: open.head,
      operations: [{ op: "setDescription", element: "org:vertrieb", description: "Verkauft" }],
    });
  const merge = () =>
    answer(app, "POST", `/api/v1/proposals/${open.number}/merge`, expert.cookie, {
      expectedHead: open.head,
      expectedTargetHead: main,
    });
  // While the head commit is there, a gone branch is a proposal that changed: reload it. Neither
  // writes anything (the merge refuses before its close intent).
  expect(await append()).toEqual([409, "proposal_changed"]);
  expect(await appendOperations()).toEqual([409, "proposal_changed"]);
  expect(await merge()).toEqual([409, "proposal_changed"]);

  await prune([open.number]);
  expect(await repository.readCommit(open.head)).toBeNull();

  expect(await append()).toEqual([404, "proposal_head_missing"]);
  expect(await appendOperations()).toEqual([404, "proposal_head_missing"]);
  expect(await merge()).toEqual([404, "proposal_head_missing"]);
});

test("an upload staged onto a proposal whose head commit is gone: its propose and staging again answer 404 proposal_head_missing", async () => {
  const { app, session, repository, propose, dropBranch, prune } = await setup();
  const open = await propose("Vertrieb neu");
  // Staged while the branch is there, proposed after the restore.
  const uploads = `/api/v1/refs/${encodeURIComponent(open.ref)}/uploads`;
  const upload = filesBody({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb hochgeladen") });
  const stagedResponse = await app.inject({
    method: "POST",
    url: uploads,
    headers: { cookie: session.cookie },
    payload: upload,
  });
  expect(stagedResponse.statusCode, stagedResponse.body).toBe(201);
  const staged = stagedResponse.json();
  await dropBranch(open);
  await prune([open.number]);
  expect(await repository.readCommit(open.head)).toBeNull();

  // The staged upload's propose (append) and staging again (authorizeAppend).
  expect(
    await answer(app, "POST", `${uploads}/${String(staged.id)}/propose`, session.cookie, {}),
  ).toEqual([404, "proposal_head_missing"]);
  expect(await answer(app, "POST", uploads, session.cookie, upload)).toEqual([
    404,
    "proposal_head_missing",
  ]);
});

test("previewEdits, commitEdits and commitChanges on a proposal whose branch or head commit is gone", async () => {
  const { server, app, session, repository, propose, dropBranch, prune } = await setup();
  const expert = await sessionFor(server, [{ role: "expert" }]);
  const open = await propose("Vertrieb neu");
  const refPath = `/api/v1/refs/${encodeURIComponent(open.ref)}`;
  // The Expert's form edit, previewed while the branch is there.
  const operations = [{ op: "setDescription", element: "org:vertrieb", description: "Verkauft" }];
  const previewed = await app.inject({
    method: "POST",
    url: `${refPath}/edits/preview`,
    headers: { cookie: expert.cookie },
    payload: { operations },
  });
  expect(previewed.statusCode, previewed.body).toBe(200);
  const preview = previewed.json();
  await dropBranch(open);

  // The form edit's first call, by the Expert and by the proposal's KeyUser author: the
  // codes its commit answers, never `ref_not_found`.
  const previewEdits = (cookie: string) =>
    answer(app, "POST", `${refPath}/edits/preview`, cookie, { operations });
  const commitEdits = () =>
    answer(app, "POST", `${refPath}/edits`, expert.cookie, {
      operations,
      expectedHead: preview.baseCommit,
      planHash: preview.planHash,
    });
  // An editor save names a proposal ref nowhere: the params refuse it before anything reads it.
  const commitChanges = () =>
    answer(app, "POST", `${refPath}/commits`, expert.cookie, {
      expectedParent: open.head,
      changes: upsert({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb gespeichert") }),
      origin: "editor",
    });

  // While the head commit is there, a gone branch is a proposal that changed: reload it.
  expect(await previewEdits(expert.cookie)).toEqual([409, "proposal_changed"]);
  expect(await previewEdits(session.cookie)).toEqual([409, "proposal_changed"]);
  expect(await commitEdits()).toEqual([409, "proposal_changed"]);
  expect(await commitChanges()).toEqual([400, "bad_request"]);

  await prune([open.number]);
  expect(await repository.readCommit(open.head)).toBeNull();

  expect(await previewEdits(expert.cookie)).toEqual([404, "proposal_head_missing"]);
  expect(await previewEdits(session.cookie)).toEqual([404, "proposal_head_missing"]);
  expect(await commitEdits()).toEqual([404, "proposal_head_missing"]);
  expect(await commitChanges()).toEqual([400, "bad_request"]);
});

test("the closes of a proposal whose branch or head commit is gone, until the reconcile declines it", async () => {
  const { server, app, session, repository, propose, dropBranch, prune } = await setup();
  const expert = await sessionFor(server, [{ role: "expert" }]);
  const open = await propose("Vertrieb neu");
  await dropBranch(open);
  const withdraw = () =>
    answer(app, "POST", `/api/v1/proposals/${open.number}/withdraw`, session.cookie);
  const decline = () =>
    answer(app, "POST", `/api/v1/proposals/${open.number}/decline`, expert.cookie, {
      reason: "Doppelt",
    });

  // While the head commit is there, a gone branch is a proposal that changed: reload it.
  expect(await withdraw()).toEqual([409, "proposal_changed"]);
  expect(await decline()).toEqual([409, "proposal_changed"]);

  await prune([open.number]);
  expect(await repository.readCommit(open.head)).toBeNull();

  expect(await withdraw()).toEqual([404, "proposal_head_missing"]);
  expect(await decline()).toEqual([404, "proposal_head_missing"]);
  // Nothing was written: the closes refuse before their close intent.
  const stored = await app.proposals.get(open.number);
  expect(stored?.status).toBe("open");
  expect(stored?.events.map((event) => event.type)).toEqual(["created"]);

  // No close without its archive ref; the next startup's reconcile declines the
  // row, its head unarchived, and tells an admin once. Then the closes answer as for any closed row.
  const logsBefore = server.logs.length;
  expect(await app.proposals.reconcile()).toEqual({
    deleted: [],
    closed: [{ number: open.number, status: "declined", reconciled: true }],
  });
  const reconciled = await app.proposals.get(open.number);
  expect([reconciled?.status, reconciled?.head]).toEqual(["declined", open.head]);
  expect(reconciled?.events.map((event) => [event.type, event.by?.id ?? null])).toEqual([
    ["created", session.userId],
    ["reconciled", null],
  ]);
  expect(await repository.resolve(archiveRefOf(open.number))).toBeNull();
  const errors = server.logs
    .slice(logsBefore)
    .map((line) => JSON.parse(line))
    .filter((line) => line.level >= 50)
    .map((line) => [line.number, line.msg]);
  expect(errors).toEqual([
    [
      open.number,
      "reconcile: no commit of the proposal is in the repository; an admin must restore it",
    ],
  ]);
  expect(await withdraw()).toEqual([409, "proposal_not_open"]);
  expect(await decline()).toEqual([409, "proposal_not_open"]);
});
