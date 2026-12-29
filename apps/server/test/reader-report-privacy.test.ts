import { ROUTES } from "@c4visual/api-contract";
import { getTableColumns, sql } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { auditEvents, readerReports } from "../src/db/schema.ts";
import { LoadMonitor } from "../src/load-monitor.ts";
import type { TestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT } from "./model-fixtures.ts";
import { DOCUMENT, useReportWorld } from "./reader-report-world.ts";

// The name of who reported something is stored nowhere (ADR-0052 §3): not in the table, the audit log, the server's log, an error or the order of
// the ids. Each test here is one way a name or a time would come back.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const world = useReportWorld();

const lines = (logs: readonly string[]) =>
  logs.map((line) => JSON.parse(line) as Record<string, unknown>);

/**
 * Empties the log once the server's look through the documents at its start is over: it runs in the background and logs what it recorded.
 * A sweep of no heads waits for the one before it.
 */
async function emptyLog({ app, logs }: TestServer) {
  await app.ready();
  await app.documentApprovals.sweep([], 0);
  logs.length = 0;
}

describe("who reported is stored nowhere", () => {
  test("the table has no column for a person or a time; whoever adds one reads ADR-0052 first", () => {
    const columns = Object.fromEntries(
      Object.values(getTableColumns(readerReports)).map((column) => [
        column.name,
        column.getSQLType(),
      ]),
    );
    expect(columns).toEqual({
      id: "uuid",
      kind: "text",
      state: "text",
      text: "text",
      element_key: "text",
      step: "text",
      read_ref: "text",
      commit: "text",
      ref: "text",
      department: "text",
      day: "date",
      closed_on: "date",
      proposal: "bigint",
      answer_commit: "text",
    });
  });

  test("no table holds the reporter beside the report, and no audit event says that one was sent", async () => {
    const s = await world({ deps: { now: () => new Date("2027-03-03T14:37:21.123Z") } });
    await s.report(s.viewer, DOCUMENT, { text: "Maske XK01 gibt es nicht mehr." });

    expect(await s.server.db.select().from(auditEvents)).toEqual([]);
    const [row] = await s.server.db.select().from(readerReports);
    expect(row).toMatchObject({ day: "2027-03-03", text: "Maske XK01 gibt es nicht mehr." });
    const stored = JSON.stringify(row);
    for (const trace of [s.viewer.userId, "Vera", "14:37", "T14", "127.0.0.1"]) {
      expect(stored).not.toContain(trace);
    }
    // The random part of a version 4 id: a sorted id (version 7) begins with the time.
    expect(row?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4/);
    // Nor does any other table hold a part of the report.
    const { rows: tables } = await s.server.client.query<{ name: string }>(
      "select tablename as name from pg_tables where schemaname = 'public' and tablename <> 'reader_reports'",
    );
    for (const { name } of tables) {
      const { rows } = await s.server.client.query(`select t::text from "${name}" t`);
      expect(JSON.stringify(rows), name).not.toContain("XK01");
      // An id beside a person or a time would tell who it was as well.
      expect(JSON.stringify(rows), name).not.toContain(row?.id);
    }
  });

  test("the answers name nobody and no time, to nobody", async () => {
    const s = await world();
    await s.report(s.viewer, DOCUMENT);
    for (const who of [s.keyuser, s.expert, s.admin]) {
      const answer = await s.call(who, "GET", "/api/v1/reader-reports");
      const [report] = answer.body.reports;
      expect(Object.keys(report).sort()).toEqual([
        "answer",
        "day",
        "department",
        "element",
        "gone",
        "id",
        "kind",
        "name",
        "read",
        "ref",
        "state",
        "stepName",
        "text",
      ]);
      expect(JSON.stringify(answer.body)).not.toContain(s.viewer.userId);
      expect(JSON.stringify(answer.body)).not.toMatch(/T\d\d:\d\d/);
    }
    // The sender gets nothing back that could be kept as a proof, such as the id.
    const sent = await s.send(s.viewer, DOCUMENT);
    expect([sent.status, sent.body]).toEqual([204, undefined]);
  });

  test("the order of the answers and the ids say nothing about which came first", async () => {
    const s = await world();
    for (let index = 0; index < 6; index++) {
      await s.report(s.viewer, DOCUMENT, { text: `Hinweis ${index}` });
    }
    const listed = await s.list(s.expert);
    expect(listed.map(({ id }) => id)).toEqual(listed.map(({ id }) => id).sort());
  });
});

describe("the server's log", () => {
  test("a report leaves no line at all, at the most talkative level", async () => {
    const s = await world({ config: { logLevel: "trace" } });
    await s.open(s.viewer);
    await emptyLog(s.server);
    await s.report(s.viewer, DOCUMENT);
    await s.report(s.viewer, { element: "process:annehmen", step: "buchen" });
    expect(s.server.logs).toEqual([]);
  });

  test("a refusal and a failure are logged with route and status, without address, user and place", async () => {
    const s = await world();
    await s.report(s.viewer, DOCUMENT);
    await emptyLog(s.server);
    const route = `POST ${ROUTES.createReaderReport.path}`;
    const refused = async (expected: number, answer: Promise<{ status: number }>) => {
      expect((await answer).status).toBe(expected);
      const written = lines(s.server.logs.splice(0));
      expect(written).toEqual([
        expect.objectContaining({ msg: "refused", route, statusCode: expected }),
      ]);
      // Pino's own fields and nothing else.
      expect(Object.keys(written[0] ?? {}).sort()).toEqual(
        ["hostname", "level", "msg", "pid", "route", "statusCode", "time"].sort(),
      );
    };
    await refused(404, s.send(s.viewer, { element: "document:lager.weg" }));
    await refused(400, s.send(s.viewer, DOCUMENT, { text: " " }));
    await refused(409, s.send(s.viewer, DOCUMENT, { commit: "a".repeat(40) }));
    await refused(401, s.send({ cookie: "", userId: "" }, DOCUMENT));
    const { token } = await createApiToken(s.server.db, {
      userId: s.viewer.userId,
      name: "Skript",
      scopes: ["read", "propose"],
      expiresInDays: 30,
    });
    await refused(403, s.send({ token }, DOCUMENT));

    // The database fails: the cause is logged, and nothing about the request.
    await s.server.client.query("alter table reader_reports rename to away");
    expect((await s.send(s.viewer, DOCUMENT, { text: "Geheimer Text" })).status).toBe(500);
    await s.server.client.query("alter table away rename to reader_reports");
    const failed = s.server.logs.splice(0);
    expect(lines(failed).map(({ msg }) => msg)).toEqual(["request failed", "refused"]);
    for (const trace of [s.viewer.userId, "127.0.0.1", "Geheimer", "lager.scan", "reqId"]) {
      expect(failed.join("")).not.toContain(trace);
    }
  });

  test("an ordinary request is logged as before: its address, the client and a counted id", async () => {
    const s = await world();
    await emptyLog(s.server);
    const url = "/api/v1/refs/main/documents/document:lager.scan";
    expect((await s.call(s.viewer, "GET", url)).status).toBe(200);
    await s.report(s.viewer, DOCUMENT);
    const written = lines(s.server.logs);
    const incoming = written.find(({ msg }) => msg === "incoming request");
    expect(incoming?.req).toMatchObject({ method: "GET", url, remoteAddress: "127.0.0.1" });
    expect(incoming?.reqId).toMatch(/^req-/);
    expect(written.filter(({ msg }) => msg === "incoming request")).toHaveLength(1);
    expect(written.find(({ msg }) => msg === "request completed")).toMatchObject({
      reqId: incoming?.reqId,
      userId: s.viewer.userId,
    });
  });

  test("the refusal of the limit does not say when somebody's first report came", async () => {
    const s = await world();
    let answer = await s.send(s.viewer, { element: "document:lager.weg" });
    while (answer.status !== 429) {
      answer = await s.send(s.viewer, { element: "document:lager.weg" });
    }
    expect(answer.headers["retry-after"]).toBeUndefined();
    expect(answer.body.details).toBeUndefined();
  });

  test("a slow report leaves no line of its own", async () => {
    let clock = 0;
    const monitor = new LoadMonitor({ slowMs: 0, now: () => clock++ });
    const s = await world({ deps: { loadMonitor: monitor } });
    await s.open(s.viewer);
    await emptyLog(s.server);
    await s.report(s.viewer, DOCUMENT);
    expect(s.server.logs).toEqual([]);
  });
});

test("what the page asks for names no place, so its line cannot either", () => {
  for (const name of ["openReaderReports", "createReaderReport", "listReaderReports"] as const) {
    expect(ROUTES[name].path, name).not.toMatch(/:key|:element|:step/);
  }
});

test("a closed report does not say who closed it", async () => {
  const s = await world();
  await s.report(s.viewer, DOCUMENT);
  const [report] = await s.list(s.keyuser);
  await s.ok(
    s.call(s.keyuser, "PUT", `/api/v1/reader-reports/${report?.id}/state`, { state: "done" }),
  );
  const { rows } = await s.server.db.execute(sql`select t::text as row from reader_reports t`);
  expect(JSON.stringify(rows)).not.toContain(s.keyuser.userId);
});
