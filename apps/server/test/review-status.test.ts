import {
  AuditEntry,
  ProcessReviewHistory,
  SetProcessReviewStatusResponse,
} from "@c4visual/api-contract";
import type { EditOperation } from "@c4visual/model";
import { type GitRunner, processGitRunner } from "@c4visual/workspace";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { type SeedCommit, useSeededRepository, writeCommits } from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// A process's review status (#402, ADR-0046): `setProcessReviewStatus` commits directly for
// Experts, admins and the KeyUsers of the process's department, refuses another department's
// KeyUser, a viewer and an archived process; every change is one `process-review-status` audit
// event; an Expert's form commit and a merged proposal log it too; a KeyUser batch with anything
// else stays a proposal; the „Statusverlauf“ names logged changes by their actor and the others
// (an editor commit) by the commit's author. Every test copies one repository.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const LOGISTIK = "departments/logistik/logistik.c4v";
/** A status text past the schemas' 200 characters (#424). */
const LONG_STATUS = `Wartet auf Freigabe ${"x".repeat(220)}`;

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  [VERTRIEB]: [
    'department vertrieb "Vertrieb" {',
    '  process angebot "Angebot erstellen" {',
    "    category core",
    '    step pruefen "Prüfen" { manual }',
    "  }",
    "}",
    "",
  ].join("\n"),
  [LOGISTIK]: [
    'department logistik "Logistik" {',
    '  process versand "Versand" {',
    '    step planen "Planen"',
    "  }",
    '  process lang "Lange Prüfung" {',
    `    properties { review_status "${LONG_STATUS}" }`,
    "  }",
    '  process alt "Alter Versand" {',
    '    properties { lifecycle "end_of_life" }',
    "  }",
    "}",
    "",
  ].join("\n"),
};

const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE }], {
  answerRepeats: true,
});

// A workspace with its own statuses (#424).
const scaled = useSeededRepository(
  [
    {
      ref: "main",
      parent: null,
      files: {
        ...BASE,
        "catalog/organization.c4v":
          'company muster "Muster GmbH" {\n}\n\npropertyScale review_status "neu", "geprueft"\n',
      },
    },
  ],
  { answerRepeats: true },
);

// A department file whose other process changed its status 101 times after angebot's (#424).
const PAGED_VERTRIEB = (b: string) =>
  [
    'department vertrieb "Vertrieb" {',
    '  process angebot "Angebot erstellen" {',
    '    properties { review_status "approved" }',
    "  }",
    '  process b "B" {',
    `    properties { review_status "${b}" }`,
    "  }",
    "}",
    "",
  ].join("\n");
const paged = useSeededRepository(
  [
    { ref: null, parent: null, files: { ...BASE, [VERTRIEB]: PAGED_VERTRIEB("draft") } },
    ...Array.from(
      { length: 101 },
      (_, index): SeedCommit => ({
        ref: index === 100 ? "main" : null,
        parent: index,
        files: { [VERTRIEB]: PAGED_VERTRIEB(index % 2 === 0 ? "in_review" : "draft") },
      }),
    ),
  ],
  { answerRepeats: true },
);

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown> & { code?: string; details?: Record<string, unknown> };
}

async function call(
  app: FastifyInstance,
  cookie: string,
  method: "GET" | "POST",
  url: string,
  payload?: Record<string, unknown>,
): Promise<Answer> {
  const response = await app.inject({
    method,
    url,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: response.statusCode, body: response.json() };
}

const setStatus = (app: FastifyInstance, cookie: string, process: string, status: unknown) =>
  call(app, cookie, "POST", `/api/v1/refs/main/elements/process:${process}/review-status`, {
    status,
  });

const historyOf = (app: FastifyInstance, cookie: string, process: string) =>
  call(app, cookie, "GET", `/api/v1/refs/main/elements/process:${process}/review-history`);

async function auditOf(server: TestServer): Promise<Record<string, unknown>[]> {
  const admin = await sessionFor(server, [{ role: "admin" }]);
  const answer = await call(
    server.app,
    admin.cookie,
    "GET",
    "/api/v1/admin/audit?kind=review-status",
  );
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return answer.body.events as Record<string, unknown>[];
}

async function setup(): Promise<{ server: TestServer; main: string }> {
  const { commits, copy } = seeded();
  const { repoPath, workspace } = await copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace } });
  return { server, main: commits[0] as string };
}

const status = (process: string, value: string | null): EditOperation => ({
  op: "setProcessReviewStatus",
  process: `process:${process}` as `process:${string}`,
  status: value as "draft" | null,
});

describe("setProcessReviewStatus", () => {
  test("a workspace with its own propertyScale review_status refuses a built-in status (#424)", async () => {
    const { repoPath, workspace } = await scaled().copy();
    const server = await startServer({ config: { repoPath }, deps: { workspace } });
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const set = await setStatus(server.app, expert.cookie, "angebot", "approved");
    expect(set.status, JSON.stringify(set.body)).toBe(422);
    expect(set.body).toMatchObject({
      code: "invalid_edit",
      details: { reason: "own_review_scale" },
    });
  });

  test("a status text over 200 characters is cut in the answer, the history and the log (#424)", async () => {
    const { server } = await setup();
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const set = await setStatus(server.app, expert.cookie, "lang", "draft");
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect(SetProcessReviewStatusResponse.safeParse(set.body).success).toBe(true);
    expect(set.body.old).toBe(LONG_STATUS.slice(0, 200));
    const history = await historyOf(server.app, expert.cookie, "lang");
    expect(history.status, JSON.stringify(history.body)).toBe(200);
    expect(ProcessReviewHistory.safeParse(history.body).success).toBe(true);
    const events = await auditOf(server);
    const entry = AuditEntry.parse(events[0]);
    expect(entry.reviewStatus).toMatchObject({ process: "process:lang", new: "draft" });
  });

  test("a KeyUser's token never commits it, even one with commit kept from an Expert role (#424)", async () => {
    const { server } = await setup();
    const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
    // Made while the person was an Expert; the stored scopes outlive the role.
    const token = await createApiToken(server.db, {
      userId: keyuser.userId,
      name: "frueher-expert",
      expiresInDays: 30,
      scopes: ["read", "propose", "commit"],
    });
    const response = await server.app.inject({
      method: "POST",
      url: "/api/v1/refs/main/elements/process:angebot/review-status",
      headers: { authorization: `Bearer ${token.token}` },
      payload: { status: "approved" },
    });
    expect(response.statusCode, response.body).toBe(403);
    expect(response.json().details).toMatchObject({ reason: "token-scope" });
    // From a session it works.
    expect((await setStatus(server.app, keyuser.cookie, "angebot", "approved")).status).toBe(200);
  });

  test(
    "the department's KeyUser commits directly and the change is logged; another department's is refused",
    async () => {
      const { server, main } = await setup();
      const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);

      const set = await setStatus(server.app, keyuser.cookie, "angebot", "approved");
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      expect(set.body).toMatchObject({ ref: "main", parent: main, old: null, new: "approved" });
      const commit = set.body.commit as string;
      expect(await server.app.models.readFile(commit, VERTRIEB)).toContain(
        '    category core\n    properties {\n      review_status "approved"\n    }\n',
      );
      // No proposal was made.
      const proposals = await call(server.app, keyuser.cookie, "GET", "/api/v1/proposals");
      expect(proposals.body.proposals).toEqual([]);

      // The same status again writes nothing.
      const again = await setStatus(server.app, keyuser.cookie, "angebot", "approved");
      expect(again.body).toMatchObject({ commit: null, old: "approved", new: "approved" });

      // „Rückgängig“: a second commit removes it.
      const undo = await setStatus(server.app, keyuser.cookie, "angebot", null);
      expect(undo.body).toMatchObject({ old: "approved", new: null });
      expect(await server.app.models.readFile(undo.body.commit as string, VERTRIEB)).toBe(
        BASE[VERTRIEB],
      );

      const foreign = await setStatus(server.app, keyuser.cookie, "versand", "draft");
      expect([foreign.status, foreign.body.code, foreign.body.details]).toEqual([
        403,
        "forbidden",
        { reason: "department", paths: [LOGISTIK] },
      ]);

      const events = await auditOf(server);
      expect(events.map((event) => event.reviewStatus)).toEqual([
        { process: "process:angebot", old: "approved", new: null, role: "keyuser" },
        { process: "process:angebot", old: null, new: "approved", role: "keyuser" },
      ]);
      expect(events[1]).toMatchObject({
        type: "process-review-status",
        ref: "main",
        new: commit,
        transport: "rest",
        actor: { id: keyuser.userId },
      });
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "Experts and admins commit any process; a viewer, an archived process and an unknown status are refused",
    async () => {
      const { server } = await setup();
      const expert = await sessionFor(server, [{ role: "expert" }]);
      const admin = await sessionFor(server, [{ role: "admin" }]);
      const viewer = await sessionFor(server, [{ role: "viewer" }]);

      expect((await setStatus(server.app, expert.cookie, "versand", "in_review")).status).toBe(200);
      const rework = await setStatus(server.app, admin.cookie, "versand", "rework");
      expect(rework.body).toMatchObject({ old: "in_review", new: "rework" });

      expect((await setStatus(server.app, viewer.cookie, "versand", "draft")).status).toBe(403);
      const archived = await setStatus(server.app, expert.cookie, "alt", "approved");
      expect([archived.status, archived.body.code, archived.body.details]).toMatchObject([
        422,
        "invalid_edit",
        { reason: "archived_process", params: { process: "process:alt" } },
      ]);
      expect((await setStatus(server.app, expert.cookie, "versand", "done")).status).toBe(400);
      const scenario = await call(
        server.app,
        expert.cookie,
        "POST",
        "/api/v1/refs/proposal%2F1/elements/process:versand/review-status",
        { status: "draft" },
      );
      expect(scenario.status).toBe(400);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a KeyUser's batch with anything else stays a proposal; its merge logs the status with its channel",
    async () => {
      const { server, main } = await setup();
      const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
      const expert = await sessionFor(server, [{ role: "expert" }]);
      const operations = [
        status("angebot", "in_review"),
        { op: "setDescription", element: "process:angebot", description: "Neu" } as EditOperation,
      ];
      // Never a direct commit through the forms' route.
      const preview = await call(
        server.app,
        keyuser.cookie,
        "POST",
        "/api/v1/refs/main/edits/preview",
        {
          operations,
        },
      );
      expect(preview.status, JSON.stringify(preview.body)).toBe(200);
      const direct = await call(server.app, keyuser.cookie, "POST", "/api/v1/refs/main/edits", {
        operations,
        expectedHead: preview.body.baseCommit,
        planHash: preview.body.planHash,
      });
      expect(direct.status).toBe(403);
      const proposed = await call(server.app, keyuser.cookie, "POST", "/api/v1/proposals", {
        source: "operations",
        title: "Angebot in Abstimmung",
        target: "main",
        base: main,
        operations,
      });
      expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
      expect(await auditOf(server)).toEqual([]);

      const merged = await call(
        server.app,
        expert.cookie,
        "POST",
        `/api/v1/proposals/${proposed.body.number}/merge`,
        { expectedHead: proposed.body.head, expectedTargetHead: main },
      );
      expect(merged.status, JSON.stringify(merged.body)).toBe(200);
      const events = await auditOf(server);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        transport: "rest",
        actor: { id: expert.userId },
        reviewStatus: { process: "process:angebot", old: null, new: "in_review", role: "expert" },
      });
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "an Expert's form commit logs the status; the history names it and an editor commit by its author",
    async () => {
      const { server } = await setup();
      const expert = await sessionFor(server, [{ role: "expert" }]);
      const viewer = await sessionFor(server, [{ role: "viewer" }]);
      const operations = [status("angebot", "draft")];
      const preview = await call(
        server.app,
        expert.cookie,
        "POST",
        "/api/v1/refs/main/edits/preview",
        {
          operations,
        },
      );
      const committed = await call(server.app, expert.cookie, "POST", "/api/v1/refs/main/edits", {
        operations,
        expectedHead: preview.body.baseCommit,
        planHash: preview.body.planHash,
      });
      expect(committed.status, JSON.stringify(committed.body)).toBe(200);
      expect((await auditOf(server)).map((event) => event.reviewStatus)).toEqual([
        { process: "process:angebot", old: null, new: "draft", role: "expert" },
      ]);

      // The editor writes the text: no audit event, the git history names the commit's author.
      const head = committed.body.commit as string;
      const text = (await server.app.models.readFile(head, VERTRIEB)) as string;
      const saved = await call(server.app, expert.cookie, "POST", "/api/v1/refs/main/commits", {
        expectedParent: head,
        origin: "editor",
        changes: {
          upsert: [{ path: VERTRIEB, content: text.replace('"draft"', '"approved"') }],
          delete: [],
        },
      });
      expect(saved.status, JSON.stringify(saved.body)).toBe(201);

      const history = await historyOf(server.app, viewer.cookie, "angebot");
      expect(history.status, JSON.stringify(history.body)).toBe(200);
      expect(history.body).toMatchObject({ process: "process:angebot", complete: true });
      const entries = history.body.entries as Record<string, unknown>[];
      expect(entries.map((entry) => [entry.old, entry.new, entry.source, entry.channel])).toEqual([
        ["draft", "approved", "git", null],
        [null, "draft", "log", "rest"],
      ]);
      expect(entries[0]?.commit).toBe(saved.body.commit);
      expect(typeof entries[0]?.person).toBe("string");
      expect((await historyOf(server.app, viewer.cookie, "unbekannt")).status).toBe(404);
      expect((await historyOf(server.app, viewer.cookie, "versand")).body.entries).toEqual([]);
    },
    UPLOAD_TIMEOUT,
  );
});

describe("„Statusverlauf“ after review (#424)", () => {
  const entriesOf = (body: Record<string, unknown>) =>
    (body.entries as Record<string, unknown>[]).map((entry) => [
      entry.old,
      entry.new,
      entry.source,
      entry.channel,
    ]);

  test("pages past other processes' changes, compiling no whole model of the history", async () => {
    const processes: string[] = [];
    const runner: GitRunner = {
      run: (binary, gitDir, args, options) => {
        processes.push(args.find((arg) => !arg.startsWith("-")) ?? "");
        return processGitRunner.run(binary, gitDir, args, options);
      },
      start: (binary, gitDir, args, options) =>
        processGitRunner.start(binary, gitDir, args, options),
    };
    const { repoPath, workspace } = await paged().copy({ runner });
    const server = await startServer({ config: { repoPath }, deps: { workspace } });
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    const readCompiled = vi.spyOn(server.app.models, "readCompiled");
    // The startup's look for documents (#558) is over: it has listed the head's tree.
    await server.app.documentApprovals.sweep([], 0);
    processes.length = 0;
    const history = await historyOf(server.app, viewer.cookie, "angebot");
    expect(history.status, JSON.stringify(history.body)).toBe(200);
    expect(entriesOf(history.body)).toEqual([[null, "approved", "git", null]]);
    expect(history.body.complete).toBe(true);
    // The head's model only: the history's statuses come from one file at a time.
    expect(readCompiled).toHaveBeenCalledTimes(1);
    // The 102 commits of two pages cost no git process each: the head's model, then per page the
    // candidates, their files' blob ids and the blobs not read before.
    expect(processes).toEqual([
      ...["for-each-ref", "cat-file"],
      ...["log", "cat-file", "cat-file"],
      ...["log", "cat-file"],
    ]);
  });

  test("follows an F2 rename and a recorded move of the file", async () => {
    const { server } = await setup();
    const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    const set = await setStatus(server.app, keyuser.cookie, "angebot", "approved");
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    const text = (await server.app.models.readFile(set.body.commit as string, VERTRIEB)) as string;
    const renamed = await call(server.app, expert.cookie, "POST", "/api/v1/refs/main/commits", {
      expectedParent: set.body.commit,
      origin: "editor",
      changes: {
        upsert: [
          { path: VERTRIEB, content: text.replace("process angebot ", "process angebot_neu ") },
        ],
        delete: [],
      },
      renamedKeys: { "process:angebot": "process:angebot_neu" },
    });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(201);
    const after = await historyOf(server.app, viewer.cookie, "angebot_neu");
    expect(after.status, JSON.stringify(after.body)).toBe(200);
    expect(entriesOf(after.body)).toEqual([[null, "approved", "log", "rest"]]);
    expect(after.body.complete).toBe(true);

    const moved = "departments/vertrieb/prozesse.c4v";
    const renamedText = (await server.app.models.readFile(
      renamed.body.commit as string,
      VERTRIEB,
    )) as string;
    const move = await call(server.app, expert.cookie, "POST", "/api/v1/refs/main/commits", {
      expectedParent: renamed.body.commit,
      origin: "editor",
      changes: { upsert: [{ path: moved, content: renamedText }], delete: [VERTRIEB] },
      movedPaths: { [VERTRIEB]: moved },
    });
    expect(move.status, JSON.stringify(move.body)).toBe(201);
    const later = await historyOf(server.app, viewer.cookie, "angebot_neu");
    expect(entriesOf(later.body)).toEqual([[null, "approved", "log", "rest"]]);

    // Also from and to a path with a space.
    for (const [from, to] of [
      [moved, "departments/vertrieb/Neue Prozesse.c4v"],
      ["departments/vertrieb/Neue Prozesse.c4v", VERTRIEB],
    ] as const) {
      const again = await call(server.app, expert.cookie, "POST", "/api/v1/refs/main/commits", {
        expectedParent: (await server.app.models.resolve("main")) as string,
        origin: "editor",
        changes: { upsert: [{ path: to, content: renamedText }], delete: [from] },
        movedPaths: { [from]: to },
      });
      expect(again.status, JSON.stringify(again.body)).toBe(201);
      const now = await historyOf(server.app, viewer.cookie, "angebot_neu");
      expect(entriesOf(now.body), to).toEqual([[null, "approved", "log", "rest"]]);
    }
  });

  test("a change merged in by a pushed `git pull` keeps its logged person", async () => {
    const { server, main } = await setup();
    const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    const set = await setStatus(server.app, keyuser.cookie, "angebot", "approved");
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    const approved = set.body.commit as string;
    const text = (await server.app.models.readFile(approved, VERTRIEB)) as string;
    // An Expert's local commit on the older main, then `git pull` (parents [local, approved]).
    await writeCommits(server.repoPath, [
      { ref: null, parent: main, files: { "catalog/notiz.c4v": "// Notiz\n" } },
      { ref: "main", parent: 0, merge: approved, files: { [VERTRIEB]: text } },
    ]);
    const history = await historyOf(server.app, viewer.cookie, "angebot");
    expect(history.status, JSON.stringify(history.body)).toBe(200);
    expect(entriesOf(history.body)).toEqual([[null, "approved", "log", "rest"]]);
    expect((history.body.entries as Record<string, unknown>[])[0]?.commit).toBe(approved);
  });

  test("a merge logs every status it changes, under the keys after the proposal's renames", async () => {
    const { server, main } = await setup();
    const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const proposed = await call(server.app, keyuser.cookie, "POST", "/api/v1/proposals", {
      source: "operations",
      title: "Angebot in Abstimmung",
      target: "main",
      base: main,
      operations: [status("angebot", "in_review")],
    });
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    const text = (await server.app.models.readFile(
      proposed.body.head as string,
      VERTRIEB,
    )) as string;
    const renamed = await call(
      server.app,
      expert.cookie,
      "POST",
      `/api/v1/proposals/${proposed.body.number}/commits`,
      {
        expectedHead: proposed.body.head,
        origin: "editor",
        changes: {
          upsert: [
            { path: VERTRIEB, content: text.replace("process angebot ", "process angebot_neu ") },
          ],
          delete: [],
        },
        renamedKeys: { "process:angebot": "process:angebot_neu" },
      },
    );
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    const merged = await call(
      server.app,
      expert.cookie,
      "POST",
      `/api/v1/proposals/${proposed.body.number}/merge`,
      { expectedHead: renamed.body.head, expectedTargetHead: main },
    );
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    expect((await auditOf(server)).map((event) => event.reviewStatus)).toEqual([
      { process: "process:angebot_neu", old: null, new: "in_review", role: "expert" },
    ]);
  });

  test("a merged proposal from files logs the status it sets", async () => {
    const { server, main } = await setup();
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const text = (await server.app.models.readFile(main, VERTRIEB)) as string;
    const proposed = await call(server.app, expert.cookie, "POST", "/api/v1/proposals", {
      title: "Angebot abgestimmt",
      target: "main",
      baseCommit: main,
      origin: "editor",
      changes: {
        upsert: [
          {
            path: VERTRIEB,
            content: text.replace(
              "    category core\n",
              '    category core\n    properties { review_status "approved" }\n',
            ),
          },
        ],
        delete: [],
      },
    });
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    const merged = await call(
      server.app,
      expert.cookie,
      "POST",
      `/api/v1/proposals/${proposed.body.number}/merge`,
      { expectedHead: proposed.body.head, expectedTargetHead: main },
    );
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    expect((await auditOf(server)).map((event) => event.reviewStatus)).toEqual([
      { process: "process:angebot", old: null, new: "approved", role: "expert" },
    ]);
  });
});
