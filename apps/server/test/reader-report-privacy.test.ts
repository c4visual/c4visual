import { ROUTES } from "@c4visual/api-contract";
import { eq, getTableColumns, sql } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { auditEvents, compiledModels, proposalReads, readerReports } from "../src/db/schema.ts";
import { LoadMonitor } from "../src/load-monitor.ts";
import { READER_REPORT_UPKEEP_INTERVAL_MS } from "../src/reader-reports/service.ts";
import { UPLOAD_TIMEOUT } from "./model-fixtures.ts";
import { DOCUMENT, SCAN, STEP, useReportWorld } from "./reader-report-world.ts";

// Nobody can find out who reported something (ADR-0052 §3): not from the table, the audit log, the server's log, an error or the order of
// the ids. Each test here is one way a name or a time would come back.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const world = useReportWorld();

const lines = (logs: readonly string[]) =>
  logs.map((line) => JSON.parse(line) as Record<string, unknown>);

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

  test("the place and the transaction of a row say nothing once the hourly upkeep ran", async () => {
    const s = await world();
    for (let index = 0; index < 12; index++) {
      await s.report(s.viewer, index % 2 === 0 ? DOCUMENT : STEP, { text: `${index}` });
    }
    const physical = async () =>
      (
        await s.server.client.query<{ text: string; xmin: string }>(
          "select text, xmin::text from reader_reports order by ctid",
        )
      ).rows;
    const before = await physical();
    expect(before.map(({ text }) => Number(text))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(new Set(before.map(({ xmin }) => xmin)).size).toBe(12);
    await s.server.app.readerReports.upkeep();
    const after = await physical();
    expect(new Set(after.map(({ xmin }) => xmin)).size).toBe(1);
    // One order of 479 million is the old one.
    expect(after.map(({ text }) => text)).not.toEqual(before.map(({ text }) => text));
    expect(after.map(({ text }) => Number(text)).sort((a, b) => a - b)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
    ]);
    expect(READER_REPORT_UPKEEP_INTERVAL_MS).toBe(60 * 60_000);
  });

  test("a report deleted for good is gone from the table's file as well", async () => {
    const s = await world();
    await s.report(s.viewer, DOCUMENT);
    const size = async () =>
      (
        await s.server.client.query<{ size: number }>(
          "select pg_relation_size('reader_reports')::int as size",
        )
      ).rows[0]?.size;
    expect(await size()).toBeGreaterThan(0);
    const [report] = await s.list(s.keyuser);
    await s.ok(s.call(s.keyuser, "DELETE", `/api/v1/reader-reports/${report?.id}`));
    expect(await size()).toBe(0);
  });
});

describe("clocks beside the report", () => {
  test("Retry-After counts to the full hour, never from somebody's first report", async () => {
    let now = new Date("2027-03-03T14:37:21Z");
    const s = await world({ deps: { now: () => now } });
    await s.report(s.viewer, DOCUMENT);
    now = new Date("2027-03-03T14:40:00Z");
    const spy = await s.person("Sven Spitzel", [{ role: "viewer" }]);
    let answer = await s.send(spy, { element: "document:lager.weg" });
    while (answer.status !== 429) answer = await s.send(spy, { element: "document:lager.weg" });
    expect(answer.headers["retry-after"]).toBe(String(20 * 60));
  });

  test("the cache of the models does not tell when an old version was read", async () => {
    const s = await world();
    const old = await s.head();
    await s.commit(s.expert, { [SCAN]: "# Neu\n" });
    const rows = () =>
      s.server.db.select().from(compiledModels).where(eq(compiledModels.commitSha, old));
    // A page left open: neither a mark on the row, nor a new row.
    const long = new Date("2020-01-01T00:00:00Z");
    await s.server.db.update(compiledModels).set({ lastUsedAt: long });
    await s.report(s.viewer, DOCUMENT, { commit: old });
    expect((await rows()).map(({ lastUsedAt }) => lastUsedAt)).toEqual([long]);
    await s.server.db.delete(compiledModels);
    await s.report(s.viewer, DOCUMENT, { commit: old });
    expect(await rows()).toEqual([]);
  });

  test("who opened a proposal is kept without a time", async () => {
    expect(Object.keys(getTableColumns(proposalReads)).sort()).toEqual([
      "lastEventId",
      "number",
      "userId",
    ]);
  });
});

describe("the server's log", () => {
  test("a report leaves no line at all, at the most talkative level", async () => {
    const s = await world({ config: { logLevel: "trace" } });
    await s.open(s.viewer);
    s.server.logs.length = 0;
    await s.report(s.viewer, DOCUMENT);
    await s.report(s.viewer, { element: "process:annehmen", step: "buchen" });
    expect(s.server.logs).toEqual([]);
  });

  test("a refusal and a failure are logged with route and status, without address, user and place", async () => {
    const s = await world();
    await s.report(s.viewer, DOCUMENT);
    s.server.logs.length = 0;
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

  test("the lines of other requests do not tell who opened which document or that one is missing between them", async () => {
    const s = await world();
    s.server.logs.length = 0;
    const read = [
      "/api/v1/refs/main/documents/document:lager.scan",
      "/api/v1/refs/main/documents/document:lager.scan/versions",
      "/api/v1/documents/document:lager.scan?scenario=neues-erp",
      "/api/v1/refs/main/elements/document:lager.scan",
      "/api/v1/process-comments?process=process:annehmen",
      "/api/v1/refs/main/files/departments%2Flager%2Fscan.md",
    ];
    for (const url of read) expect((await s.call(s.viewer, "GET", url)).status, url).toBe(200);
    // Not only what is read: the search names the version, a change of a report its id.
    await s.call(s.viewer, "POST", "/api/v1/refs/scenario%2Fneues-erp/documents/search", {
      query: "scannen",
    });
    // A page of the web app, as a printed code opens it.
    await s.server.app.inject("/d/document:lager.scan?scenario=neues-erp");
    await s.server.app.inject("/r/main/process/annehmen?step=scannen");
    const written = s.server.logs.splice(0);
    for (const trace of ["lager.scan", "annehmen", "scannen", "neues-erp"]) {
      expect(written.join("")).not.toContain(trace);
    }
    const urls = lines(written).flatMap(({ req }) => (req as { url?: string })?.url ?? []);
    expect(urls).toEqual([
      "/api/v1/refs/:ref/documents/:key",
      "/api/v1/refs/:ref/documents/:key/versions",
      "/api/v1/documents/:key",
      "/api/v1/refs/:ref/elements/:key",
      "/api/v1/process-comments",
      "/api/v1/refs/:ref/files/:path",
      "/api/v1/refs/:ref/documents/search",
      "/d/[…]",
      "/r/[…]",
    ]);
    // Fastify's own ids are counted: `req-7` after `req-5` would show a request nobody wrote down.
    const ids = lines(written).flatMap(({ reqId }) => (reqId as string | undefined) ?? []);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4/);
  });

  test("a slow report is not named, neither by itself nor as the holder of a connection", async () => {
    let clock = 0;
    const monitor = new LoadMonitor({ slowMs: 0, now: () => clock++ });
    const s = await world({ deps: { loadMonitor: monitor } });
    await s.open(s.viewer);
    s.server.logs.length = 0;
    await s.report(s.viewer, DOCUMENT);
    expect(s.server.logs).toEqual([]);
    await s.open(s.viewer);
    const slow = lines(s.server.logs).filter(({ msg }) => msg === "slow request");
    expect(slow.map(({ route }) => route)).toEqual([`GET ${ROUTES.openReaderReports.path}`]);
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
