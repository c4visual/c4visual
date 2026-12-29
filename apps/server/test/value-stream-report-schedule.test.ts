// The weekly schedule of the value stream reports (#398, ADR-0045 update 2026-12-12): the admins'
// setting (routes, audit), the hourly check's decision (main moved since the last report, the same
// commit, AI off, the budget used), the lease that keeps two server processes from running one
// report twice, and the mails: „Wertstrom-Bericht verfügbar“ to Experts and admins with the
// activity mails on (name, score and its change, the link; never the report's text) and
// „Bericht übersprungen“ to admins at most once a week. The scripted provider only.
import type { ServerResponse } from "node:http";
import {
  AuditEventsResponse,
  ROUTES,
  SetValueStreamReportScheduleResponse,
  ValueStreamReportSchedulesResponse,
} from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, test } from "vitest";
import type { defaultAiSettings } from "../src/ai/defaults.ts";
import { InterviewAnthropic } from "../src/ai/interview-anthropic.ts";
import { readAiSettings } from "../src/ai/settings.ts";
import { ValueStreamReportService } from "../src/ai/value-stream-report.ts";
import { nextRunAt, ValueStreamReportScheduler } from "../src/ai/value-stream-report-schedule.ts";
import { parseSmtpUrl } from "../src/config.ts";
import {
  aiSettings,
  areasOff,
  roleAssignments,
  userPreferences,
  users,
  valueStreamReportMails,
  valueStreamReportSchedules,
  valueStreamReports,
} from "../src/db/schema.ts";
import {
  renderValueStreamReportAvailable,
  renderValueStreamReportSkipped,
} from "../src/mail/texts.ts";
import type { MailMessage } from "../src/mail/transport.ts";
import { writeCommits } from "./git-seed.ts";
import {
  login,
  sessionFor,
  type TestServer,
  useSharedRepository,
  useTestServer,
} from "./helpers.ts";
import { scriptedAnthropic, scriptedEvents } from "./scripted-anthropic.ts";

const KEY = "test-secret-never-expose";
const OVERALL = "Geheimer Berichtstext, der nie in einer Mail steht.";

const FILES: Readonly<Record<string, string>> = {
  "c4visual.json": '{ "dslVersion": "0", "defaultLocale": "de" }',
  "catalog/organization.c4v": 'company muster "Muster Fertigung GmbH" {}',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n  owner it\n}',
  "catalog/data.c4v": 'transactionData kundenauftrag "Kundenauftrag" { origin erp }',
  "catalog/value-streams.c4v": 'valueStream o2c "Order-to-Cash" {\n  stage auftrag "Auftrag"\n}',
  "departments/it/it.c4v": 'department it "IT" {}',
  "departments/vertrieb/vertrieb.c4v": `department vertrieb "Vertrieb" {
  process auftrag_erfassen "Auftrag erfassen" {
    category core
    stage o2c.auftrag
    step auftrag_anlegen "Auftrag anlegen" {
      system erp
      writes kundenauftrag
    }
  }
}`,
};

const ANSWER = {
  overall: OVERALL,
  strengths: [
    {
      text: "Der Auftrag wird im ERP erfasst.",
      dimension: "systemSupport",
      severity: "low",
      refs: ["process:auftrag_erfassen"],
      alsoAffects: [],
    },
  ],
  weaknesses: [],
  ideas: [],
};

const repository = useSharedRepository(async (_workspace, repoPath) => {
  const [main] = await writeCommits(repoPath, [
    { ref: "main", parent: null, files: FILES, message: "initial" },
  ]);
  return { main: main as string };
});
/** The same workspace for the rename test, whose commit moves its main. */
const renameRepository = useSharedRepository(async (_workspace, repoPath) => {
  const [main] = await writeCommits(repoPath, [
    { ref: "main", parent: null, files: FILES, message: "initial" },
  ]);
  return { main: main as string };
});
/** One more each for the renames while a report is made (#435): each moves its own main. */
const weeklyRenameRepository = useSharedRepository(async (_workspace, repoPath) => {
  const [main] = await writeCommits(repoPath, [
    { ref: "main", parent: null, files: FILES, message: "initial" },
  ]);
  return { main: main as string };
});
const requestRenameRepository = useSharedRepository(async (_workspace, repoPath) => {
  const [main] = await writeCommits(repoPath, [
    { ref: "main", parent: null, files: FILES, message: "initial" },
  ]);
  return { main: main as string };
});
const startServer = useTestServer({ warm: true, compiles: true });

/** Monday 2026-12-14, 09:00 UTC: a schedule saved the week before is due on Mondays. */
const MONDAY = new Date("2026-12-14T09:00:00.000Z");
const LAST_WEEK = new Date("2026-12-08T10:00:00.000Z");
const OLD_COMMIT = "b".repeat(40);

const providers: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const provider of providers.splice(0)) await provider.close();
});

type Reply = (response: ServerResponse) => void | Promise<void>;
const generated: Reply = (response) => {
  response.writeHead(200, { "content-type": "text/event-stream" });
  for (const event of scriptedEvents([], JSON.stringify(ANSWER)))
    response.write(
      `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`,
    );
  response.end();
};

/** A server with mail (a recording transport), the key and the scripted provider. */
async function withServer(generation: Reply = generated, repoPath = repository().repoPath) {
  const provider = await scriptedAnthropic(async (request, response) => {
    if (request.path.endsWith("count_tokens")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end('{"input_tokens":1200}');
      return;
    }
    await generation(response);
  });
  providers.push(provider);
  const sent: MailMessage[] = [];
  const anthropic = new InterviewAnthropic({ apiKey: KEY, fetch: provider.fetch });
  const server = await startServer({
    config: {
      repoPath,
      ai: { apiKey: KEY, defaultModel: "claude-opus-5-5" },
      mail: {
        smtp: parseSmtpUrl("smtp://mailer:secret@mail.example.com:587"),
        from: "C4visual <c4visual@example.com>",
      },
      publicUrl: "http://c4visual.example.com",
    },
    deps: {
      reportAnthropic: anthropic,
      mail: { transport: async (message) => void sent.push(message), settleMs: 0 },
    },
  });
  await server.app.ready();
  await configure(server, { enabled: true });
  return { server, provider, sent, anthropic };
}

async function configure(
  server: TestServer,
  settings: Partial<ReturnType<typeof defaultAiSettings>>,
): Promise<void> {
  const current = await readAiSettings(server.db, "claude-opus-5-5");
  await server.db
    .update(aiSettings)
    .set({ settings: { ...current, ...settings } })
    .where(eq(aiSettings.id, 1));
}

/** A scheduler of its own (as a second server process would have) on the server's database. */
function schedulerOf(
  server: TestServer,
  anthropic: InterviewAnthropic,
  now = MONDAY,
  signal?: AbortSignal,
) {
  const log = { info() {}, warn() {}, error() {} };
  const reports = new ValueStreamReportService({
    db: server.db,
    compiledMain: () => server.app.models.getCompiled("main"),
    anthropic,
    recordAudit: async () => {},
    defaultModel: "claude-opus-5-5",
    log,
    models: server.app.models,
    ...(signal ? { signal } : {}),
  });
  return new ValueStreamReportScheduler({
    db: server.db,
    reports,
    compiledMain: () => server.app.models.getCompiled("main"),
    workspaceLocale: async () => "de",
    mail: server.app.mail,
    keyConfigured: true,
    defaultModel: "claude-opus-5-5",
    recordAudit: async () => {},
    now: () => now,
    log,
    ...(signal ? { signal } : {}),
  });
}

/** Schedules o2c on Mondays, saved last week. */
async function scheduleMondays(server: TestServer): Promise<void> {
  await server.db
    .insert(valueStreamReportSchedules)
    .values({ valueStream: "valueStream:o2c", weekday: 1, updatedAt: LAST_WEEK });
}

/** A report of an older commit of main with score 5. */
async function olderReport(server: TestServer, commit = OLD_COMMIT): Promise<void> {
  await server.db.insert(valueStreamReports).values({
    id: crypto.randomUUID(),
    valueStream: "valueStream:o2c",
    commit,
    locale: "de",
    promptVersion: "1",
    model: "claude-opus-5-5",
    score: 5,
    report: { overall: "alt", strengths: [], weaknesses: [], ideas: [] },
    authorKind: "schedule",
    authorId: null,
    createdAt: LAST_WEEK,
    inputTokens: 0,
    outputTokens: 0,
  });
}

async function person(
  server: TestServer,
  role: "keyuser" | "expert" | "admin",
  options: { email?: string | null; activity?: boolean; name?: string } = {},
): Promise<string> {
  const [user] = await server.db
    .insert(users)
    .values({
      provider: "test",
      subject: crypto.randomUUID(),
      displayName: options.name ?? `Person ${role}`,
      email: options.email === undefined ? `${crypto.randomUUID()}@example.com` : options.email,
    })
    .returning({ id: users.id });
  if (!user) throw new Error("no user");
  await server.db.insert(roleAssignments).values({ userId: user.id, role, department: null });
  if (options.activity !== undefined)
    await server.db
      .insert(userPreferences)
      .values({ userId: user.id, mailActivity: options.activity });
  return user.id;
}

async function scheduleRow(server: TestServer) {
  const [row] = await server.db
    .select()
    .from(valueStreamReportSchedules)
    .where(eq(valueStreamReportSchedules.valueStream, "valueStream:o2c"));
  return row;
}

const generations = (provider: { requests: { path: string }[] }) =>
  provider.requests.filter((request) => request.path === "/v1/messages").length;

describe("nextRunAt", () => {
  test("the weekday's 00:00 UTC after the given time, a week on when saved on the weekday", () => {
    // 2026-12-08 is a Tuesday.
    expect(nextRunAt(1, new Date("2026-12-08T10:00:00Z")).toISOString()).toBe(
      "2026-12-14T00:00:00.000Z",
    );
    expect(nextRunAt(3, new Date("2026-12-08T10:00:00Z")).toISOString()).toBe(
      "2026-12-09T00:00:00.000Z",
    );
    expect(nextRunAt(2, new Date("2026-12-08T00:00:00Z")).toISOString()).toBe(
      "2026-12-15T00:00:00.000Z",
    );
    // Sunday is 7.
    expect(nextRunAt(7, new Date("2026-12-14T09:00:00Z")).toISOString()).toBe(
      "2026-12-20T00:00:00.000Z",
    );
  });
});

describe("the setting", () => {
  test("admins only, session only: set, list, audited without content, turned off", async () => {
    const { server } = await withServer();
    const admin = await login(server.app);
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const put = (cookie: string, payload: object) =>
      server.app.inject({
        method: "PUT",
        url: ROUTES.setValueStreamReportSchedule.path,
        headers: { cookie },
        payload,
      });
    const byExpert = await put(expert.cookie, { valueStream: "valueStream:o2c", weekday: 1 });
    expect(byExpert.statusCode, byExpert.body).toBe(403);
    const listByExpert = await server.app.inject({
      method: "GET",
      url: ROUTES.valueStreamReportSchedules.path,
      headers: { cookie: expert.cookie },
    });
    expect(listByExpert.statusCode).toBe(403);
    const unknown = await put(admin, { valueStream: "valueStream:gibt_es_nicht", weekday: 1 });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().code).toBe("element_not_found");

    const saved = await put(admin, { valueStream: "valueStream:o2c", weekday: 3 });
    expect(saved.statusCode, saved.body).toBe(200);
    const { schedule } = SetValueStreamReportScheduleResponse.parse(saved.json());
    expect(schedule).toMatchObject({ valueStream: "valueStream:o2c", weekday: 3, lastRun: null });
    // From the next Wednesday's 00:00 UTC.
    expect(new Date(schedule?.nextRunAt ?? 0).getUTCDay()).toBe(3);
    expect(schedule?.nextRunAt.endsWith("T00:00:00.000Z")).toBe(true);

    const listed = ValueStreamReportSchedulesResponse.parse(
      (
        await server.app.inject({
          method: "GET",
          url: ROUTES.valueStreamReportSchedules.path,
          headers: { cookie: admin },
        })
      ).json(),
    );
    expect(listed).toMatchObject({ active: true, mail: true, schedules: [{ weekday: 3 }] });

    const off = await put(admin, { valueStream: "valueStream:o2c", weekday: null });
    expect(SetValueStreamReportScheduleResponse.parse(off.json())).toEqual({ schedule: null });
    expect(await scheduleRow(server)).toBeUndefined();

    const audit = AuditEventsResponse.parse(
      (
        await server.app.inject({
          method: "GET",
          url: `${ROUTES.listAuditEvents.path}?type=value-stream-report-schedule`,
          headers: { cookie: admin },
        })
      ).json(),
    );
    expect(audit.events.map((event) => event.valueStreamReportSchedule)).toEqual([
      { valueStream: "valueStream:o2c", weekday: null },
      { valueStream: "valueStream:o2c", weekday: 3 },
    ]);
  });
});

describe("the hourly check", () => {
  test("main moved since the last report: a report as author schedule, mailed to Experts and admins", async () => {
    const { server, provider, sent, anthropic } = await withServer();
    await scheduleMondays(server);
    await olderReport(server);
    const expert = await person(server, "expert", { name: "Erika Expert" });
    const admin = await person(server, "admin", { name: "Anton Admin" });
    await person(server, "expert", { activity: false });
    await person(server, "expert", { email: null });
    await person(server, "keyuser");
    const scheduler = schedulerOf(server, anthropic);

    // Not due before Monday.
    expect(await schedulerOf(server, anthropic, new Date("2026-12-13T23:00:00Z")).runDue()).toBe(0);
    expect(await scheduler.runDue()).toBe(1);
    expect(generations(provider)).toBe(1);
    const [report] = await server.db
      .select()
      .from(valueStreamReports)
      .where(eq(valueStreamReports.commit, repository().seeded.main));
    expect(report).toMatchObject({ authorKind: "schedule", authorId: null, locale: "de" });
    expect(await scheduleRow(server)).toMatchObject({
      lastOutcome: "created",
      lastReason: null,
      lastReportId: report?.id,
      lastRunAt: MONDAY,
      leaseOwner: null,
    });

    // The mails: the Expert and the admin, not the one who turned activity off, not without an
    // address, not the KeyUser.
    await server.app.mail.tick();
    expect(sent.map((mail) => mail.subject).sort()).toEqual([
      "C4visual: Wertstrom-Bericht verfügbar: Order-to-Cash",
      "C4visual: Wertstrom-Bericht verfügbar: Order-to-Cash",
    ]);
    const mail = sent[0] as MailMessage;
    const score = new Intl.NumberFormat("de", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }).format(report?.score ?? 0);
    expect(mail.text).toContain(`Reifegrad: ${score} / 10`);
    expect(mail.text).toMatch(/seit dem letzten Bericht/);
    expect(mail.text).toContain(
      `http://c4visual.example.com/r/main/process?stream=o2c&report=${report?.id}`,
    );
    expect(mail.text).toContain("http://c4visual.example.com/account/notifications");
    expect(mail.text).not.toContain(OVERALL);
    expect(mail.html).not.toContain(OVERALL);
    expect(mail.text).not.toContain("Der Auftrag wird im ERP erfasst");
    const rows = await server.db.select().from(valueStreamReportMails);
    expect(rows.map((row) => row.userId).sort()).toEqual([expert, admin].sort());

    // The week's run is used: the next check does nothing.
    expect(await scheduler.runDue()).toBe(0);
    expect(generations(provider)).toBe(1);
  });

  test("while value streams are switched off nothing is made or mailed, and it goes on afterwards (ADR-0055)", async () => {
    const { server, provider, sent, anthropic } = await withServer();
    await scheduleMondays(server);
    await olderReport(server);
    await person(server, "expert", { name: "Erika Expert" });
    const before = await scheduleRow(server);
    await server.db.insert(areasOff).values({ area: "valueStreams" });
    expect(await schedulerOf(server, anthropic).runDue()).toBe(0);
    expect(generations(provider)).toBe(0);
    // Not even a look is recorded: the schedule is as an admin left it.
    expect(await scheduleRow(server)).toEqual(before);

    await server.db.delete(areasOff);
    expect(await schedulerOf(server, anthropic).runDue()).toBe(1);
    expect(generations(provider)).toBe(1);
    // Switched off between the report and its mail: the link would lead nowhere.
    await server.db.insert(areasOff).values({ area: "valueStreams" });
    await server.app.mail.tick();
    expect(sent).toEqual([]);
    await server.db.delete(areasOff);
    await server.app.mail.tick();
    expect(sent).toHaveLength(1);
  });

  test("the last report already judged main's head: unchanged, nothing sent, also while AI is off", async () => {
    const { server, provider, sent, anthropic } = await withServer();
    await scheduleMondays(server);
    await olderReport(server, repository().seeded.main);
    await person(server, "expert");
    await configure(server, { enabled: false });
    expect(await schedulerOf(server, anthropic).runDue()).toBe(1);
    expect(provider.requests).toHaveLength(0);
    expect(await scheduleRow(server)).toMatchObject({
      lastOutcome: "unchanged",
      lastRunAt: MONDAY,
    });
    await server.app.mail.tick();
    expect(sent).toHaveLength(0);
  });

  test("AI off: skipped with the reason, nothing sent, tried again at the next check", async () => {
    const { server, provider, sent, anthropic } = await withServer();
    await scheduleMondays(server);
    await person(server, "admin");
    await configure(server, { enabled: false });
    const scheduler = schedulerOf(server, anthropic);
    expect(await scheduler.runDue()).toBe(1);
    expect(await scheduleRow(server)).toMatchObject({
      lastOutcome: "skipped",
      lastReason: "disabled",
      lastRunAt: null,
    });
    expect(provider.requests).toHaveLength(0);
    // Still due: an hour later the AI is on again and the report runs.
    await configure(server, { enabled: true });
    expect(await schedulerOf(server, anthropic, new Date("2026-12-14T10:00:00Z")).runDue()).toBe(1);
    expect(await scheduleRow(server)).toMatchObject({ lastOutcome: "created" });
    await server.app.mail.tick();
    // The AI off mails nobody; the report mails the admin.
    expect(sent.map((mail) => mail.subject)).toEqual([
      "C4visual: Wertstrom-Bericht verfügbar: Order-to-Cash",
    ]);
  });

  test("the budget used: skipped before anything is sent, the admins mailed once a week", async () => {
    const { server, provider, sent, anthropic } = await withServer();
    await scheduleMondays(server);
    await person(server, "admin", { name: "Anton Admin" });
    await person(server, "expert");
    await configure(server, { reportMonthlyTokenLimit: 1 });
    expect(await schedulerOf(server, anthropic).runDue()).toBe(1);
    expect(await scheduleRow(server)).toMatchObject({
      lastOutcome: "skipped",
      lastReason: "report_month",
      lastRunAt: null,
    });
    expect(provider.requests).toHaveLength(0);
    await server.app.mail.tick();
    expect(sent.map((mail) => mail.subject)).toEqual([
      "C4visual: Bericht übersprungen: Budget erschöpft",
    ]);
    expect(sent[0]?.text).toContain("„Order-to-Cash“ wurde übersprungen");
    expect(sent[0]?.text).toContain("die Monatsgrenze der Wertstrom-Bewertungen ist aufgebraucht");
    expect(sent[0]?.text).toContain("http://c4visual.example.com/admin/ai-settings");
    // An hour later: skipped again, no second mail within the week.
    expect(await schedulerOf(server, anthropic, new Date("2026-12-14T10:00:00Z")).runDue()).toBe(1);
    await server.app.mail.tick();
    expect(sent).toHaveLength(1);
  });

  test("a limit that refuses only after the count uses the week: the context is not sent every hour (#423)", async () => {
    const { server, provider, sent, anthropic } = await withServer();
    await scheduleMondays(server);
    await person(server, "admin");
    // The smallest report (256 + 1000) fits, the counted one (1200 + 120 + 256 + 1000) does not.
    await configure(server, { maxOutputTokens: 1000, reportTokenLimit: 1300 });
    expect(await schedulerOf(server, anthropic).runDue()).toBe(1);
    expect(await scheduleRow(server)).toMatchObject({
      lastOutcome: "skipped",
      lastReason: "report",
      lastRunAt: MONDAY,
    });
    expect(await schedulerOf(server, anthropic, new Date("2026-12-14T10:00:00Z")).runDue()).toBe(0);
    expect(provider.requests.map((request) => request.path)).toEqual(["/v1/messages/count_tokens"]);
    await server.app.mail.tick();
    expect(sent.map((mail) => mail.subject)).toEqual([
      "C4visual: Bericht übersprungen: Budget erschöpft",
    ]);
  });

  test("a shutdown during the check leaves the running and the remaining schedules due (#423)", async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started: () => void = () => {};
    const generating = new Promise<void>((resolve) => {
      started = resolve;
    });
    const { server, anthropic } = await withServer(async (response) => {
      started();
      await held;
      generated(response);
    });
    await scheduleMondays(server);
    // Checked after o2c; main has no such stream, which would use its week.
    await server.db
      .insert(valueStreamReportSchedules)
      .values({ valueStream: "valueStream:zzz", weekday: 1, updatedAt: LAST_WEEK });
    const closing = new AbortController();
    try {
      const run = schedulerOf(server, anthropic, MONDAY, closing.signal).runDue();
      await generating;
      closing.abort();
      expect(await run).toBe(0);
    } finally {
      release();
    }
    const rows = await server.db
      .select()
      .from(valueStreamReportSchedules)
      .orderBy(valueStreamReportSchedules.valueStream);
    expect(
      rows.map((row) => ({
        valueStream: row.valueStream,
        lastOutcome: row.lastOutcome,
        lastRunAt: row.lastRunAt,
        leaseOwner: row.leaseOwner,
      })),
    ).toEqual([
      { valueStream: "valueStream:o2c", lastOutcome: null, lastRunAt: null, leaseOwner: null },
      { valueStream: "valueStream:zzz", lastOutcome: null, lastRunAt: null, leaseOwner: null },
    ]);
  });

  test("two server processes at once: one takes the lease, the report runs once", async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started: () => void = () => {};
    const generating = new Promise<void>((resolve) => {
      started = resolve;
    });
    const { server, provider, anthropic } = await withServer(async (response) => {
      started();
      await held;
      generated(response);
    });
    await scheduleMondays(server);
    const first = schedulerOf(server, anthropic).runDue();
    await generating;
    // The second process finds the lease taken and leaves the schedule alone.
    expect(await schedulerOf(server, anthropic).runDue()).toBe(0);
    release();
    expect(await first).toBe(1);
    // After the first one ended, the week's run is used for every process.
    expect(await schedulerOf(server, anthropic).runDue()).toBe(0);
    expect(generations(provider)).toBe(1);
    const reports = await server.db
      .select()
      .from(valueStreamReports)
      .where(eq(valueStreamReports.valueStream, "valueStream:o2c"));
    expect(reports).toHaveLength(1);
  });
});

/** The F2 rename of o2c to order_to_cash on `main`, saved by an Expert in the editor. */
async function renameO2c(server: TestServer, main: string): Promise<void> {
  const expert = await sessionFor(server, [{ role: "expert" }]);
  const renamed = await server.app.inject({
    method: "POST",
    url: "/api/v1/refs/main/commits",
    headers: { cookie: expert.cookie },
    payload: {
      expectedParent: main,
      changes: {
        upsert: [
          {
            path: "catalog/value-streams.c4v",
            content: 'valueStream order_to_cash "Order-to-Cash" {\n  stage auftrag "Auftrag"\n}',
          },
          {
            path: "departments/vertrieb/vertrieb.c4v",
            content: (FILES["departments/vertrieb/vertrieb.c4v"] ?? "").replace(
              "stage o2c.auftrag",
              "stage order_to_cash.auftrag",
            ),
          },
        ],
      },
      origin: "editor",
      renamedKeys: {
        "valueStream:o2c": "valueStream:order_to_cash",
        "stage:o2c.auftrag": "stage:order_to_cash.auftrag",
      },
    },
  });
  expect(renamed.statusCode, renamed.body).toBe(201);
}

/** A provider reply held until `release`, and a promise for the moment it was asked. */
function heldReply() {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started: () => void = () => {};
  const generating = new Promise<void>((resolve) => {
    started = resolve;
  });
  const reply: Reply = async (response) => {
    started();
    await held;
    generated(response);
  };
  return { reply, generating, release };
}

describe("an F2 rename while a report is made (#435)", () => {
  test("the weekly run stores its report under the new key, records its outcome and runs once", async () => {
    const { reply, generating, release } = heldReply();
    const repo = weeklyRenameRepository();
    const { server, provider, sent, anthropic } = await withServer(reply, repo.repoPath);
    await scheduleMondays(server);
    await person(server, "expert", { name: "Erika Expert" });
    const run = schedulerOf(server, anthropic).runDue();
    await generating;
    await renameO2c(server, repo.seeded.main);
    release();
    expect(await run).toBe(1);

    const reports = await server.db.select().from(valueStreamReports);
    expect(reports.map((report) => [report.valueStream, report.commit])).toEqual([
      // The commit it read stays: the report is of the stream as it was evaluated.
      ["valueStream:order_to_cash", repo.seeded.main],
    ]);
    const [schedule] = await server.db.select().from(valueStreamReportSchedules);
    expect(schedule).toMatchObject({
      valueStream: "valueStream:order_to_cash",
      lastOutcome: "created",
      lastReportId: reports[0]?.id,
      leaseOwner: null,
      leaseUntil: null,
    });
    expect(schedule?.lastRunAt).not.toBeNull();
    const mails = await server.db.select().from(valueStreamReportMails);
    expect(mails.map((mail) => mail.valueStream)).toEqual(["valueStream:order_to_cash"]);
    await server.app.mail.tick();
    expect(sent.map((mail) => mail.text).join("\n")).toContain(
      `/r/main/process?stream=order_to_cash&report=${reports[0]?.id}`,
    );
    // An hour later the week's run is used: no second paid report.
    const later = new Date(MONDAY.getTime() + 60 * 60 * 1000);
    expect(await schedulerOf(server, anthropic, later).runDue()).toBe(0);
    expect(generations(provider)).toBe(1);
  });

  test("a report asked for by an Expert follows the rename too", async () => {
    const { reply, generating, release } = heldReply();
    const repo = requestRenameRepository();
    const { server, anthropic } = await withServer(reply, repo.repoPath);
    const reports = new ValueStreamReportService({
      db: server.db,
      compiledMain: () => server.app.models.getCompiled("main"),
      anthropic,
      recordAudit: async () => {},
      defaultModel: "claude-opus-5-5",
      log: { error() {} },
      models: server.app.models,
    });
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const made = reports.create({
      valueStream: "valueStream:o2c",
      locale: "de",
      actor: { userId: expert.userId, tokenId: null, transport: "rest" },
    });
    await generating;
    await renameO2c(server, repo.seeded.main);
    release();
    const { report } = await made;
    expect(report.valueStream).toBe("valueStream:order_to_cash");
    expect(
      (await server.db.select().from(valueStreamReports)).map((row) => row.valueStream),
    ).toEqual(["valueStream:order_to_cash"]);
  });
});

describe("an F2 rename of the value stream (#423)", () => {
  test("its reports and weekly schedule follow the new key", async () => {
    const { server, anthropic } = await withServer(generated, renameRepository().repoPath);
    await scheduleMondays(server);
    await olderReport(server);
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const renamed = await server.app.inject({
      method: "POST",
      url: "/api/v1/refs/main/commits",
      headers: { cookie: expert.cookie },
      payload: {
        expectedParent: renameRepository().seeded.main,
        changes: {
          upsert: [
            {
              path: "catalog/value-streams.c4v",
              content: 'valueStream order_to_cash "Order-to-Cash" {\n  stage auftrag "Auftrag"\n}',
            },
            {
              path: "departments/vertrieb/vertrieb.c4v",
              content: (FILES["departments/vertrieb/vertrieb.c4v"] ?? "").replace(
                "stage o2c.auftrag",
                "stage order_to_cash.auftrag",
              ),
            },
          ],
        },
        origin: "editor",
        renamedKeys: {
          "valueStream:o2c": "valueStream:order_to_cash",
          "stage:o2c.auftrag": "stage:order_to_cash.auftrag",
        },
      },
    });
    expect(renamed.statusCode, renamed.body).toBe(201);
    const reports = await server.db
      .select({ valueStream: valueStreamReports.valueStream })
      .from(valueStreamReports);
    expect(reports).toEqual([{ valueStream: "valueStream:order_to_cash" }]);
    const schedules = ValueStreamReportSchedulesResponse.parse(
      (
        await server.app.inject({
          method: "GET",
          url: ROUTES.valueStreamReportSchedules.path,
          headers: { cookie: await login(server.app) },
        })
      ).json(),
    );
    expect(schedules.schedules.map((entry) => entry.valueStream)).toEqual([
      "valueStream:order_to_cash",
    ]);
    // The next Monday's check reports on the renamed stream.
    expect(await schedulerOf(server, anthropic).runDue()).toBe(1);
    const [row] = await server.db.select().from(valueStreamReportSchedules);
    expect(row).toMatchObject({ valueStream: "valueStream:order_to_cash", lastOutcome: "created" });
  });
});

describe("the mail texts", () => {
  const base = {
    product: "C4visual",
    recipient: "Erika <Expert>",
    name: "Order-to-Cash",
    url: "http://c4visual.example.com/r/main/process?stream=o2c",
    settingsUrl: "http://c4visual.example.com/account/notifications",
  };
  test("the score and its change against the previous report, as the app rounds them", () => {
    const line = (score: number | null, previousScore: number | null, locale: "de" | "en" = "de") =>
      renderValueStreamReportAvailable({ ...base, locale, score, previousScore })
        .text.split("\n")
        .find((text) => text.startsWith("Reifegrad") || text.startsWith("Maturity"));
    expect(line(6.44, 6.1)).toBe("Reifegrad: 6,4 / 10 (+0,3 seit dem letzten Bericht)");
    expect(line(5.96, 6.04)).toBe("Reifegrad: 6,0 / 10 (unverändert seit dem letzten Bericht)");
    expect(line(5, 6.2)).toBe("Reifegrad: 5,0 / 10 (-1,2 seit dem letzten Bericht)");
    expect(line(7, null)).toBe("Reifegrad: 7,0 / 10 (kein früherer Bericht zum Vergleich)");
    expect(line(null, 6)).toBe("Reifegrad: noch nicht bewertbar");
    expect(line(6.44, 6.1, "en")).toBe("Maturity: 6.4 / 10 (+0.3 since the last report)");
  });

  test("names, never markup: the HTML part escapes every value", () => {
    const mail = renderValueStreamReportAvailable({
      ...base,
      locale: "en",
      name: "<b>O2C</b>",
      score: 6,
      previousScore: 5,
    });
    expect(mail.subject).toBe("C4visual: Value stream report available: <b>O2C</b>");
    expect(mail.html).toContain("&lt;b&gt;O2C&lt;/b&gt;");
    expect(mail.html).toContain("Hello Erika &lt;Expert&gt;,");
    expect(mail.html).not.toContain("<b>O2C</b>");
    const skipped = renderValueStreamReportSkipped({
      ...base,
      locale: "en",
      reason: "month",
      url: "http://c4visual.example.com/admin/ai-settings",
    });
    expect(skipped.subject).toBe("C4visual: Report skipped: budget exhausted");
    expect(skipped.text).toContain("was skipped: the AI assistant's monthly limit is used up.");
    expect(skipped.text).toContain("at most once a week");
  });
});
