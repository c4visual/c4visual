import { ProcessComment, ProcessCommentsResponse } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import { auditEvents, elementComments } from "../src/db/schema.ts";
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

    // The text is gone from the database; the audit names ids and the process only.
    const rows = await server.db.select().from(elementComments);
    expect(rows.map((row) => [row.body, row.deletedAt !== null])).toEqual([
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
});
