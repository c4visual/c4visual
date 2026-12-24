import {
  PROCESS_COMMENT_LIMITS,
  ProcessComment,
  ProcessCommentsResponse,
} from "@c4visual/api-contract";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import { principalFromAuth } from "../src/auth/permissions.ts";
import { ProcessCommentService } from "../src/comments/service.ts";
import type { Database } from "../src/db/client.ts";
import { auditEvents, elementCommentReplies, elementComments } from "../src/db/schema.ts";
import { CompilePoolError } from "../src/model/compile-pool.ts";
import { diagramNodes } from "../src/model/diagram-nodes.ts";
import type { ModelService } from "../src/model/model-service.ts";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// Comments on processes and steps (ADR-0044): app data in PostgreSQL, anchored by the process key
// and a step id. Every reading role writes them, Experts, admins and the process department's
// KeyUsers resolve them, the author deletes before a reply and admins always (audited without
// text); an F2 rename onto main or merged with a proposal moves them; a removed or archived
// process keeps them. Every test copies one seeded repository.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";
const BPMN_FILE = "departments/vertrieb/auftrag.bpmn";

const vertrieb = (id = "auftrag", extra = "") =>
  [
    'department vertrieb "Vertrieb" {',
    `  process ${id} "Auftrag" {`,
    `    bpmn "auftrag.bpmn"${extra}`,
    '    step erfassen "Auftrag erfassen" { manual }',
    "  }",
    "}",
    "",
  ].join("\n");

const BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs" targetNamespace="https://example.invalid/bpmn">
  <bpmn:process id="p" isExecutable="false">
    <bpmn:task id="erfassen" name="Auftrag erfassen" />
    <bpmn:task id="pruefen" name="Auftrag prüfen" />
  </bpmn:process>
</bpmn:definitions>
`;

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  [VERTRIEB]: vertrieb(),
  [BPMN_FILE]: BPMN,
  [EINKAUF]: [
    'department einkauf "Einkauf" {',
    '  process bestellung "Bestellung" {',
    '    step bestellen "Bestellen" { manual }',
    '    step "prüfen" "Ware prüfen" { manual }',
    "  }",
    "}",
    "",
  ].join("\n"),
};

const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE }], {
  answerRepeats: true,
});

const URL = "/api/v1/process-comments";

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown> & { code?: string; details?: Record<string, unknown> };
}

async function call(
  app: FastifyInstance,
  cookie: string,
  method: "GET" | "POST" | "PUT" | "DELETE",
  url: string,
  payload?: Record<string, unknown>,
): Promise<Answer> {
  const response = await app.inject({
    method,
    url,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload }),
  });
  return {
    status: response.statusCode,
    body: response.body === "" ? {} : (response.json() as Answer["body"]),
  };
}

async function setup(): Promise<{ server: TestServer; main: string }> {
  const { commits, copy } = seeded();
  const { repoPath, workspace } = await copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace } });
  return { server, main: commits[0] as string };
}

async function comment(
  app: FastifyInstance,
  cookie: string,
  body: Record<string, unknown>,
): Promise<ProcessComment> {
  const created = await call(app, cookie, "POST", URL, body);
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  return ProcessComment.parse(created.body);
}

async function list(app: FastifyInstance, cookie: string, query = "") {
  const answer = await call(app, cookie, "GET", `${URL}${query}`);
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return ProcessCommentsResponse.parse(answer.body);
}

describe("process comments", () => {
  test("every reading role comments on a process and its steps; the anchor is checked on main", async () => {
    const { server, main } = await setup();
    const viewer = await sessionFor(server, [{ role: "viewer" }]);

    const onProcess = await comment(server.app, viewer.cookie, {
      process: "process:auftrag",
      body: "Freigabe läuft hier eigentlich per Mail",
    });
    expect(onProcess).toMatchObject({
      process: "process:auftrag",
      kind: "note",
      state: "open",
      commit: main,
      changedSince: false,
      replies: [],
      canResolve: false,
      canDelete: true,
      author: { id: viewer.userId },
    });
    expect(onProcess.step).toBeUndefined();

    // A DSL step, and a flow node of the BPMN file no DSL step maps.
    const onStep = await comment(server.app, viewer.cookie, {
      process: "process:auftrag",
      step: "erfassen",
      kind: "change_request",
      body: "Schritt fällt bei Rahmenverträgen weg",
    });
    expect(onStep).toMatchObject({ step: "erfassen", kind: "change_request" });
    await comment(server.app, viewer.cookie, {
      process: "process:auftrag",
      step: "pruefen",
      body: "Lieferantenportal soll das ablösen",
    });

    for (const [body, code] of [
      [{ process: "process:gibtsnicht", body: "x" }, "element_not_found"],
      [{ process: "process:auftrag", step: "fehlt", body: "x" }, "element_not_found"],
      [{ process: "process:bestellung", step: "erfassen", body: "x" }, "element_not_found"],
      [{ process: "element:erp", body: "x" }, "bad_request"],
    ] as const) {
      const refused = await call(server.app, viewer.cookie, "POST", URL, body);
      expect([refused.status, refused.body.code], JSON.stringify(body)).toEqual([
        code === "bad_request" ? 400 : 404,
        code,
      ]);
    }

    const all = await list(server.app, viewer.cookie);
    expect(all.commit).toBe(main);
    expect(all.comments.map((entry) => [entry.step ?? null, entry.kind])).toEqual([
      [null, "note"],
      ["erfassen", "change_request"],
      ["pruefen", "note"],
    ]);
    const counts = await call(server.app, viewer.cookie, "GET", `${URL}/open-counts`);
    expect(counts.body).toEqual({ open: { "process:auftrag": 3 } });
    expect((await list(server.app, viewer.cookie, "?process=process:bestellung")).comments).toEqual(
      [],
    );
    // Nothing of a comment lands in git.
    expect(await server.app.models.resolve("main")).toBe(main);
  });

  test("the step check reads a diagram's nodes through the compile worker, once per head", async () => {
    const { commits, copy } = seeded();
    const { repoPath, workspace } = await copy();
    let reads = 0;
    let fail = true;
    const server = await startServer({
      config: { repoPath },
      deps: {
        workspace,
        diagramNodes: async (xml) => {
          reads += 1;
          if (fail) throw new CompilePoolError("overloaded");
          return diagramNodes(xml);
        },
      },
    });
    expect(commits).toHaveLength(1);
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    const write = (step: string) =>
      call(server.app, viewer.cookie, "POST", URL, { process: "process:auftrag", step, body: "x" });

    // A DSL step needs no diagram; a refused read is answered as such and not kept.
    expect((await write("erfassen")).status).toBe(201);
    expect(reads).toBe(0);
    expect(await write("pruefen")).toMatchObject({
      status: 503,
      body: { details: { reason: "overloaded" } },
    });
    fail = false;
    expect((await write("pruefen")).status).toBe(201);
    expect((await write("fehlt")).body.code).toBe("element_not_found");
    expect((await write("fehlt")).body.code).toBe("element_not_found");
    expect(reads).toBe(2);
  });

  test("a diagram file that could not be read once is read again for the next comment", async () => {
    const { server } = await setup();
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    let reads = 0;
    const models = new Proxy(server.app.models, {
      get(target, property, receiver) {
        if (property === "readFile") {
          return async (commit: string, path: string) => {
            reads += 1;
            if (reads === 1) throw new Error("spawn git EAGAIN");
            return target.readFile(commit, path);
          };
        }
        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }) as ModelService;
    const service = new ProcessCommentService({
      db: server.db,
      models,
      recordAudit: async () => {},
      log: { info: () => {}, error: () => {} },
    });
    const write = () =>
      service.create(
        principalFromAuth({ userId: viewer.userId, role: "viewer", departments: [] }, "rest"),
        { process: "process:auftrag", step: "pruefen", body: "x" },
      );
    await expect(write()).rejects.toThrow("spawn git EAGAIN");
    expect(await write()).toMatchObject({ step: "pruefen" });
  });

  test("a step id with a non-ASCII letter takes a comment, as a modeler may write it (#425)", async () => {
    const { server } = await setup();
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    const umlaut = await comment(server.app, viewer.cookie, {
      process: "process:bestellung",
      step: "prüfen",
      body: "Prüfung entfällt bei Rahmenverträgen",
    });
    expect(umlaut).toMatchObject({ step: "prüfen" });
    const listed = await list(server.app, viewer.cookie, "?process=process:bestellung");
    expect(listed.comments.map((entry) => entry.step)).toEqual(["prüfen"]);
  });

  test("Experts, admins and the department's KeyUsers resolve; others are refused", async () => {
    const { server } = await setup();
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    const own = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
    const other = await sessionFor(server, [{ role: "keyuser", department: "einkauf" }]);
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const created = await comment(server.app, viewer.cookie, {
      process: "process:auftrag",
      kind: "question",
      body: "Wer gibt frei?",
    });
    const stateUrl = `${URL}/${created.id}/state`;

    for (const [who, reason] of [
      [viewer, "role"],
      [other, "department"],
    ] as const) {
      const refused = await call(server.app, who.cookie, "PUT", stateUrl, { state: "done" });
      expect([refused.status, refused.body.code, refused.body.details]).toEqual([
        403,
        "forbidden",
        { reason },
      ]);
    }
    expect((await list(server.app, other.cookie)).comments[0]?.canResolve).toBe(false);
    expect((await list(server.app, own.cookie)).comments[0]?.canResolve).toBe(true);

    const done = await call(server.app, own.cookie, "PUT", stateUrl, { state: "done" });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body).toMatchObject({ state: "done", stateChangedBy: { id: own.userId } });
    const rejected = await call(server.app, expert.cookie, "PUT", stateUrl, { state: "rejected" });
    expect(rejected.body).toMatchObject({
      state: "rejected",
      stateChangedBy: { id: expert.userId },
    });
    expect((await list(server.app, viewer.cookie, "?state=open")).comments).toEqual([]);
    expect(
      (await list(server.app, viewer.cookie, "?state=rejected&state=done")).comments,
    ).toHaveLength(1);
    expect((await call(server.app, viewer.cookie, "GET", `${URL}/open-counts`)).body).toEqual({
      open: {},
    });
    const missing = await call(server.app, expert.cookie, "PUT", `${URL}/999/state`, {
      state: "done",
    });
    expect([missing.status, missing.body.code]).toEqual([404, "comment_not_found"]);
  });

  test("replies; the author deletes before a reply, admins always, audited without text", async () => {
    const { server } = await setup();
    const author = await sessionFor(server, [{ role: "viewer" }]);
    const someone = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
    const admin = await sessionFor(server, [{ role: "admin" }]);

    const lonely = await comment(server.app, author.cookie, {
      process: "process:bestellung",
      body: "Tippfehler",
    });
    const foreign = await call(server.app, someone.cookie, "DELETE", `${URL}/${lonely.id}`);
    expect([foreign.status, foreign.body.code]).toEqual([403, "forbidden"]);
    const own = await call(server.app, author.cookie, "DELETE", `${URL}/${lonely.id}`);
    expect(own.status).toBe(204);

    const discussed = await comment(server.app, author.cookie, {
      process: "process:auftrag",
      body: "Wird das noch gefaxt?",
    });
    const replied = await call(
      server.app,
      someone.cookie,
      "POST",
      `${URL}/${discussed.id}/replies`,
      {
        body: "Nur noch bei Altkunden",
      },
    );
    expect(replied.status, JSON.stringify(replied.body)).toBe(201);
    const thread = ProcessComment.parse(replied.body);
    expect(thread.replies).toMatchObject([
      { body: "Nur noch bei Altkunden", author: { id: someone.userId }, canDelete: true },
    ]);
    expect(thread.canDelete).toBe(false);
    const late = await call(server.app, author.cookie, "DELETE", `${URL}/${discussed.id}`);
    expect([late.status, late.body.code]).toEqual([409, "conflict"]);
    const replyUrl = `${URL}/${discussed.id}/replies/${thread.replies[0]?.id}`;
    const notTheirs = await call(server.app, author.cookie, "DELETE", replyUrl);
    expect([notTheirs.status, notTheirs.body.code]).toEqual([403, "forbidden"]);
    expect((await call(server.app, admin.cookie, "DELETE", replyUrl)).status).toBe(204);
    // A second reply, and the admin deletes the comment with it.
    await call(server.app, someone.cookie, "POST", `${URL}/${discussed.id}/replies`, {
      body: "Stimmt",
    });
    expect((await call(server.app, admin.cookie, "DELETE", `${URL}/${discussed.id}`)).status).toBe(
      204,
    );
    expect((await list(server.app, author.cookie)).comments).toEqual([]);
    const gone = await call(server.app, author.cookie, "POST", `${URL}/${discussed.id}/replies`, {
      body: "Noch da?",
    });
    expect([gone.status, gone.body.code]).toEqual([404, "comment_not_found"]);

    // The text is gone from the database, the replies' with an admin's delete too (#425); the
    // audit names ids and the process only.
    const rows = await server.db.select().from(elementComments);
    expect(rows.map((row) => [row.body, row.deletedAt !== null])).toEqual([
      ["", true],
      ["", true],
    ]);
    const replyRows = await server.db.select().from(elementCommentReplies);
    expect(replyRows.map((row) => [row.body, row.deletedAt !== null])).toEqual([
      ["", true],
      ["", true],
    ]);
    const events = await server.db.select().from(auditEvents);
    const deletes = events.filter((event) => event.type === "process-comment-delete");
    expect(deletes.map((event) => event.details)).toEqual([
      { comment: lonely.id, process: "process:bestellung", reply: null },
      { comment: discussed.id, process: "process:auftrag", reply: thread.replies[0]?.id },
      { comment: discussed.id, process: "process:auftrag", reply: null },
    ]);
    expect(JSON.stringify(events)).not.toContain("Tippfehler");
    const audit = await call(
      server.app,
      admin.cookie,
      "GET",
      "/api/v1/admin/audit?kind=process-comments",
    );
    expect(audit.status, JSON.stringify(audit.body)).toBe(200);
    expect(
      (audit.body.events as { processComment: unknown }[]).map((e) => e.processComment),
    ).toEqual([
      { id: discussed.id, process: "process:auftrag", reply: null },
      { id: discussed.id, process: "process:auftrag", reply: thread.replies[0]?.id },
      { id: lonely.id, process: "process:bestellung", reply: null },
    ]);
  });

  test("an F2 rename on main and one merged with a proposal move the comments; a change shows", async () => {
    const { server, main } = await setup();
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const created = await comment(server.app, expert.cookie, {
      process: "process:auftrag",
      step: "erfassen",
      body: "Hinweis",
    });

    // The editor's F2 rename, saved onto main.
    const renamed = await call(server.app, expert.cookie, "POST", "/api/v1/refs/main/commits", {
      expectedParent: main,
      changes: { upsert: [{ path: VERTRIEB, content: vertrieb("kundenauftrag") }] },
      origin: "editor",
      renamedKeys: { "process:auftrag": "process:kundenauftrag" },
    });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(201);
    let [moved] = (await list(server.app, expert.cookie)).comments;
    expect(moved).toMatchObject({
      id: created.id,
      process: "process:kundenauftrag",
      step: "erfassen",
      // A rename alone is no change of the process.
      changedSince: false,
    });

    // A proposal renames it again; its merge moves the comment.
    const head = renamed.body.commit as string;
    const proposed = await call(server.app, expert.cookie, "POST", "/api/v1/proposals", {
      title: "Umbenennen",
      target: "main",
      baseCommit: head,
      changes: { upsert: [{ path: VERTRIEB, content: vertrieb("auftragseingang") }] },
      origin: "editor",
      renamedKeys: { "process:kundenauftrag": "process:auftragseingang" },
    });
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    const number = proposed.body.number as number;
    const merged = await call(
      server.app,
      expert.cookie,
      "POST",
      `/api/v1/proposals/${number}/merge`,
      {
        expectedHead: proposed.body.head,
        expectedTargetHead: head,
      },
    );
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    [moved] = (await list(server.app, expert.cookie)).comments;
    expect(moved).toMatchObject({ process: "process:auftragseingang", changedSince: false });

    // renameProcess keeps the key: the comment stays, and the new name is a change.
    const preview = await call(
      server.app,
      expert.cookie,
      "POST",
      "/api/v1/refs/main/edits/preview",
      {
        operations: [{ op: "renameProcess", process: "process:auftragseingang", name: "Eingang" }],
      },
    );
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    const committed = await call(server.app, expert.cookie, "POST", "/api/v1/refs/main/edits", {
      operations: [{ op: "renameProcess", process: "process:auftragseingang", name: "Eingang" }],
      expectedHead: preview.body.baseCommit,
      planHash: preview.body.planHash,
    });
    expect(committed.status, JSON.stringify(committed.body)).toBe(200);
    [moved] = (await list(server.app, expert.cookie)).comments;
    expect(moved).toMatchObject({ process: "process:auftragseingang", changedSince: true });
  });

  test("a removed or archived process keeps its comments", async () => {
    const { server, main } = await setup();
    const expert = await sessionFor(server, [{ role: "expert" }]);
    await comment(server.app, expert.cookie, { process: "process:auftrag", body: "A" });
    await comment(server.app, expert.cookie, { process: "process:bestellung", body: "B" });

    const archived = await call(server.app, expert.cookie, "POST", "/api/v1/refs/main/commits", {
      expectedParent: main,
      changes: {
        upsert: [
          {
            path: VERTRIEB,
            content: vertrieb("auftrag", '\n    properties { lifecycle "end_of_life" }'),
          },
        ],
        delete: [EINKAUF],
      },
      origin: "editor",
    });
    expect(archived.status, JSON.stringify(archived.body)).toBe(201);
    const after = await list(server.app, expert.cookie);
    expect(after.comments.map((entry) => [entry.process, entry.changedSince])).toEqual([
      ["process:auftrag", true],
      // Gone from main: kept, never "changed", resolved by Experts and admins only.
      ["process:bestellung", false],
    ]);
    const keyuser = await sessionFor(server, [{ role: "keyuser", department: "einkauf" }]);
    expect((await list(server.app, keyuser.cookie)).comments[1]?.canResolve).toBe(false);
    // A comment on a process no longer on main cannot be written.
    const refused = await call(server.app, expert.cookie, "POST", URL, {
      process: "process:bestellung",
      body: "C",
    });
    expect(refused.body.code).toBe("element_not_found");
  });

  test("setting the review status is no change of the process (#425)", async () => {
    const { server, main } = await setup();
    const expert = await sessionFor(server, [{ role: "expert" }]);
    await comment(server.app, expert.cookie, { process: "process:auftrag", body: "Prüfen" });
    const reviewed = await call(server.app, expert.cookie, "POST", "/api/v1/refs/main/commits", {
      expectedParent: main,
      changes: {
        upsert: [
          {
            path: VERTRIEB,
            content: vertrieb("auftrag", '\n    properties { review_status "rework" }'),
          },
        ],
      },
      origin: "editor",
    });
    expect(reviewed.status, JSON.stringify(reviewed.body)).toBe(201);
    const [listed] = (await list(server.app, expert.cookie)).comments;
    expect(listed).toMatchObject({ process: "process:auftrag", changedSince: false });
  });

  test("a process holds a bounded number of comments, a comment of replies (#425)", async () => {
    const { server, main } = await setup();
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    await server.db.execute(sql`
      insert into element_comments (element_key, kind, body, author, commit, fingerprint)
      select 'process:auftrag', 'note', 'x', ${viewer.userId}, ${main}, 'f'
      from generate_series(1, ${PROCESS_COMMENT_LIMITS.comments})`);
    const refused = await call(server.app, viewer.cookie, "POST", URL, {
      process: "process:auftrag",
      body: "Noch einer",
    });
    expect([refused.status, refused.body.code, refused.body.details]).toEqual([
      409,
      "conflict",
      { limit: "comments", max: PROCESS_COMMENT_LIMITS.comments },
    ]);
    // Another process still takes one.
    const own = await comment(server.app, viewer.cookie, {
      process: "process:bestellung",
      body: "Hier",
    });
    await server.db.execute(sql`
      insert into element_comment_replies (comment, body, author)
      select ${Number(own.id)}, 'x', ${viewer.userId}
      from generate_series(1, ${PROCESS_COMMENT_LIMITS.replies})`);
    const late = await call(server.app, viewer.cookie, "POST", `${URL}/${own.id}/replies`, {
      body: "Noch eine",
    });
    expect([late.status, late.body.code, late.body.details]).toEqual([
      409,
      "conflict",
      { limit: "replies", max: PROCESS_COMMENT_LIMITS.replies },
    ]);
  });

  test("a reply sent while its author deletes the comment is never stored under a deleted one (#425)", async () => {
    const { server } = await setup();
    const author = await sessionFor(server, [{ role: "viewer" }]);
    const other = await sessionFor(server, [{ role: "viewer" }]);
    const written = await comment(server.app, author.cookie, {
      process: "process:auftrag",
      body: "Gleich weg",
    });
    // The author's delete stops where it writes; the reply runs meanwhile.
    let reached = (): void => {};
    const arrived = new Promise<void>((resolve) => {
      reached = resolve;
    });
    let release = (): void => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let first = true;
    const db = new Proxy(server.db, {
      get(target, property, receiver) {
        if (property === "transaction" && first) {
          return async (...args: Parameters<Database["transaction"]>) => {
            first = false;
            reached();
            await released;
            return target.transaction(...args);
          };
        }
        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }) as Database;
    const service = new ProcessCommentService({
      db,
      models: server.app.models,
      recordAudit: async () => {},
      log: { info: () => {}, error: () => {} },
    });
    const principal = (userId: string) =>
      principalFromAuth({ userId, role: "viewer", departments: [] }, "rest");
    const deleting = service.delete(principal(author.userId), "rest", written.id).then(
      () => "deleted",
      (error: { code?: string }) => error.code,
    );
    await arrived;
    first = false;
    const replied = await service.reply(principal(other.userId), written.id, "Moment!");
    expect(replied.replies).toHaveLength(1);
    release();
    expect(await deleting).toBe("conflict");
    const [shown] = (await list(server.app, author.cookie)).comments;
    expect(shown?.replies.map((entry) => entry.body)).toEqual(["Moment!"]);
  });

  test("a comment written while its process is renamed never stays on the old key (#425)", async () => {
    const { server, main } = await setup();
    const expert = await sessionFor(server, [{ role: "expert" }]);
    let reached = (): void => {};
    const arrived = new Promise<void>((resolve) => {
      reached = resolve;
    });
    let release = (): void => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let first = true;
    const models = new Proxy(server.app.models, {
      get(target, property, receiver) {
        if (property === "readFile") {
          return async (commit: string, path: string) => {
            if (first && path === BPMN_FILE) {
              first = false;
              reached();
              await released;
            }
            return target.readFile(commit, path);
          };
        }
        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }) as ModelService;
    const service = new ProcessCommentService({
      db: server.db,
      models,
      recordAudit: async () => {},
      log: { info: () => {}, error: () => {} },
    });
    // The step is in the BPMN file only, so the anchor check reads it: the rename lands then.
    const writing = service
      .create(
        principalFromAuth({ userId: expert.userId, role: "expert", departments: [] }, "rest"),
        {
          process: "process:auftrag",
          step: "pruefen",
          body: "Mitten drin",
        },
      )
      .then(
        (created) => created.process as string,
        (error: { code?: string }) => error.code,
      );
    await arrived;
    const renamed = await call(server.app, expert.cookie, "POST", "/api/v1/refs/main/commits", {
      expectedParent: main,
      changes: { upsert: [{ path: VERTRIEB, content: vertrieb("kundenauftrag") }] },
      origin: "editor",
      renamedKeys: { "process:auftrag": "process:kundenauftrag" },
    });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(201);
    release();
    expect(await writing).toBe("element_not_found");
    const rows = await server.db.select().from(elementComments);
    expect(rows.map((row) => row.elementKey)).not.toContain("process:auftrag");
  });

  test("the list reads replies by one subquery, never a parameter per comment (#425)", async () => {
    const { server, main } = await setup();
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    // More comments than PostgreSQL's 65,535 bind parameters, on a key that is no process.
    await server.db.execute(sql`
      insert into element_comments (element_key, kind, body, author, commit, fingerprint)
      select 'process:alt', 'note', '', ${viewer.userId}, ${main}, 'f'
      from generate_series(1, 65536)`);
    const service = new ProcessCommentService({
      db: server.db,
      models: server.app.models,
      recordAudit: async () => {},
      log: { info: () => {}, error: () => {} },
    });
    const principal = principalFromAuth(
      { userId: viewer.userId, role: "viewer", departments: [] },
      "rest",
    );
    const listed = await service.list(principal, { process: "process:alt" });
    expect(listed.comments).toHaveLength(65536);
  });

  test("comments a stopped process left on a renamed key follow the rename at startup (#425)", async () => {
    const { server, main } = await setup();
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const left = await comment(server.app, expert.cookie, {
      process: "process:auftrag",
      body: "A",
    });
    const kept = await comment(server.app, expert.cookie, {
      process: "process:bestellung",
      body: "B",
    });
    let parent = main;
    for (const [from, to] of [
      ["auftrag", "kundenauftrag"],
      ["kundenauftrag", "eingang"],
    ] as const) {
      const renamed = await call(server.app, expert.cookie, "POST", "/api/v1/refs/main/commits", {
        expectedParent: parent,
        changes: {
          upsert: [{ path: VERTRIEB, content: vertrieb(to) }],
          ...(to === "eingang" ? { delete: [EINKAUF] } : {}),
        },
        origin: "editor",
        renamedKeys: { [`process:${from}`]: `process:${to}` },
      });
      expect(renamed.status, JSON.stringify(renamed.body)).toBe(201);
      parent = renamed.body.commit as string;
    }
    // As if the process had stopped before the rename listener ran.
    await server.db.execute(
      sql`update element_comments set element_key = 'process:auftrag' where id = ${Number(left.id)}`,
    );
    const service = new ProcessCommentService({
      db: server.db,
      models: server.app.models,
      recordAudit: async () => {},
      log: { info: () => {}, error: () => {} },
    });
    expect(await service.followMissedRenames()).toBe(1);
    const listed = (await list(server.app, expert.cookie)).comments;
    expect(listed.map((entry) => [entry.id, entry.process])).toEqual([
      [left.id, "process:eingang"],
      // A removed process keeps its comments.
      [kept.id, "process:bestellung"],
    ]);
    expect(await service.followMissedRenames()).toBe(0);
  });
});
