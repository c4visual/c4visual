// The AI review reports of value streams (#397, ADR-0045): made by Experts and admins from a login
// session with the scripted provider (the real SDK over loopback HTTP), validated against the
// stream's context, stored as app data, read by every reading role, cached per commit, locale,
// prompt version and model, refused before anything is sent while AI is off or a limit is used.
import type { ServerResponse } from "node:http";
import {
  AiSettingsResponse,
  AuditEventsResponse,
  CreateValueStreamReportResponse,
  ROUTES,
  ValueStreamReport,
  ValueStreamReportCut,
  ValueStreamReportPoint,
  ValueStreamReportsResponse,
} from "@c4visual/api-contract";
import { valueStreamReviewContext } from "@c4visual/context-pack";
import { compile } from "@c4visual/engine";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, test } from "vitest";
import type { defaultAiSettings } from "../src/ai/defaults.ts";
import { InterviewAnthropic } from "../src/ai/interview-anthropic.ts";
import { readAiSettings } from "../src/ai/settings.ts";
import {
  VALUE_STREAM_DRAFT_PROMPT_VERSION,
  valueStreamDraftInstructions,
  valueStreamDraftRequest,
} from "../src/ai/value-stream-draft.ts";
import {
  VALUE_STREAM_REPORT_PROMPT_VERSION,
  VALUE_STREAM_REPORT_SCHEMA,
  validateReport,
  valueStreamReportInstructions,
  valueStreamReportRequest,
} from "../src/ai/value-stream-report.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { aiSettings, interviews, users, valueStreamReports } from "../src/db/schema.ts";
import { writeCommits } from "./git-seed.ts";
import {
  login,
  sessionFor,
  type TestServer,
  useSharedRepository,
  useTestServer,
} from "./helpers.ts";
import {
  anthropicEvents,
  endedWith,
  scriptedAnthropic,
  scriptedEvents,
} from "./scripted-anthropic.ts";

const KEY = "test-secret-never-expose";

/** Two value streams; `auftrag_erfassen` stands on both. */
const FILES: Readonly<Record<string, string>> = {
  "c4visual.json": '{ "dslVersion": "0", "defaultLocale": "de" }',
  "catalog/organization.c4v": 'company muster "Muster Fertigung GmbH" {}',
  "catalog/systems.c4v":
    'system crm "CRM" {\n  category crm\n  owner it\n}\n\nsystem erp "ERP" {\n  category erp\n  owner it\n}',
  "catalog/data.c4v":
    'masterData kunde "Kundenstamm" {\n  key "Kundennummer"\n  leading crm\n  maintainedBy vertrieb\n  consumers erp\n}\n\ntransactionData angebot "Angebot" { origin crm }\ntransactionData kundenauftrag "Kundenauftrag" { origin erp }',
  "catalog/value-streams.c4v":
    'valueStream o2c "Order-to-Cash" {\n  stage angebot "Angebot"\n  stage auftrag "Auftrag"\n}\n\nvalueStream service "Service" {\n  stage annahme "Annahme"\n}',
  "departments/it/it.c4v": 'department it "IT" {}',
  "departments/vertrieb/vertrieb.c4v": `department vertrieb "Vertrieb" {
  process angebot_erstellen "Angebot erstellen" {
    category core
    stage o2c.angebot
    triggers auftrag_erfassen
    step angebot_anlegen "Angebot anlegen" {
      system crm
      reads kunde
      writes angebot
    }
  }

  process auftrag_erfassen "Auftrag erfassen" {
    category core
    stage o2c.auftrag
    stage service.annahme
    step auftrag_anlegen "Auftrag anlegen" {
      system erp
      reads angebot, kunde
      writes kundenauftrag
    }
  }
}`,
};

const repository = useSharedRepository(async (_workspace, repoPath) => {
  const [main] = await writeCommits(repoPath, [
    { ref: "main", parent: null, files: FILES, message: "initial" },
  ]);
  return { main: main as string };
});
const startServer = useTestServer({ warm: true, compiles: true });

/** What the scripted model answers: a valid point, invalid refs, a point with no valid ref. */
const ANSWER = {
  overall: "Die Kette ist kurz und durchgängig.",
  strengths: [
    {
      text: "Das Angebot geht über eine Folgebeziehung in den Auftrag über.",
      dimension: "flow",
      severity: "medium",
      refs: ["process:angebot_erstellen", "process:gibt_es_nicht"],
      alsoAffects: [],
    },
  ],
  weaknesses: [
    {
      text: "Der Auftrag hat keinen Nachfolger; eine Folgebeziehung ändert auch den Service.",
      dimension: "flow",
      severity: "high",
      refs: ["process:auftrag_erfassen"],
      // The process also stands on Service; o2c itself and an unknown stream are dropped.
      alsoAffects: ["valueStream:service", "valueStream:o2c", "valueStream:erfunden"],
    },
    {
      text: "Nur erfundene Elemente.",
      dimension: "data",
      severity: "low",
      refs: ["element:sap", "<b>x</b>"],
      alsoAffects: [],
    },
  ],
  ideas: [
    {
      text: "Prozessinterview zum Auftrag führen.",
      dimension: "steering",
      severity: "low",
      refs: ["process:auftrag_erfassen"],
      alsoAffects: [],
    },
  ],
};

const providers: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const provider of providers.splice(0)) await provider.close();
});

type Reply = (response: ServerResponse) => void;
const counted: Reply = (response) => {
  response.writeHead(200, { "content-type": "application/json" });
  response.end('{"input_tokens":1200}');
};
const answer =
  (value: unknown, stop = "end_turn"): Reply =>
  (response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    for (const event of endedWith(scriptedEvents([], JSON.stringify(value)), stop))
      response.write(
        `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`,
      );
    response.end();
  };

/** A server on the shared repository with the key, the scripted provider and AI as given. */
async function withProvider(
  generation: Reply = answer(ANSWER),
  settings: Partial<ReturnType<typeof defaultAiSettings>> = {},
  count: Reply = counted,
) {
  const provider = await scriptedAnthropic((request, response) =>
    request.path.endsWith("count_tokens") ? count(response) : generation(response),
  );
  providers.push(provider);
  const server = await startServer({
    config: {
      repoPath: repository().repoPath,
      ai: { apiKey: KEY, defaultModel: "claude-opus-5-5" },
    },
    deps: { reportAnthropic: new InterviewAnthropic({ apiKey: KEY, fetch: provider.fetch }) },
  });
  await configure(server, { enabled: true, ...settings });
  const admin = await login(server.app);
  const expert = await sessionFor(server, [{ role: "expert" }]);
  return { server, provider, admin, expert };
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

async function create(server: TestServer, cookie: string, valueStream = "valueStream:o2c") {
  return server.app.inject({
    method: "POST",
    url: ROUTES.createValueStreamReport.path,
    headers: { cookie },
    payload: { valueStream, locale: "de" },
  });
}

async function list(server: TestServer, cookie: string, valueStream = "valueStream:o2c") {
  const response = await server.app.inject({
    method: "GET",
    url: `${ROUTES.valueStreamReports.path}?valueStream=${encodeURIComponent(valueStream)}`,
    headers: { cookie },
  });
  expect(response.statusCode, response.body).toBe(200);
  return ValueStreamReportsResponse.parse(response.json());
}

describe("value stream reports", () => {
  test("an Expert's report: refs and alsoAffects checked against the context, stored, audited, charged", async () => {
    const { server, provider, expert, admin } = await withProvider();
    const response = await create(server, expert.cookie);
    expect(response.statusCode, response.body).toBe(200);
    const { report, cached } = CreateValueStreamReportResponse.parse(response.json());
    expect(cached).toBe(false);
    expect(report).toMatchObject({
      valueStream: "valueStream:o2c",
      commit: repository().seeded.main,
      locale: "de",
      promptVersion: VALUE_STREAM_REPORT_PROMPT_VERSION,
      model: "claude-opus-5-5",
      author: { kind: "user", id: expert.userId },
      overall: ANSWER.overall,
      interviews: [],
    });
    // The unknown ref is dropped, the point without a valid ref too; only Service stays affected.
    expect(report.strengths.map((point) => point.refs)).toEqual([["process:angebot_erstellen"]]);
    expect(report.weaknesses).toEqual([
      {
        text: ANSWER.weaknesses[0]?.text,
        dimension: "flow",
        severity: "high",
        refs: ["process:auftrag_erfassen"],
        alsoAffects: ["valueStream:service"],
      },
    ]);
    expect(report.ideas).toHaveLength(1);
    expect(report.score).toBeGreaterThanOrEqual(1);
    // One count, one generation: the context, the instructions and the output schema.
    expect(provider.requests.map((request) => request.path)).toEqual([
      "/v1/messages/count_tokens",
      "/v1/messages",
    ]);
    const body = provider.requests[1]?.body as {
      system: { text: string }[];
      output_config: { effort: string; format: { type: string } };
      messages: { content: { text: string }[] }[];
    };
    expect(body.output_config.format.type).toBe("json_schema");
    expect(body.system[0]?.text).toContain("otherStreams");
    expect(body.system[0]?.text).toContain("German");
    const sent = body.messages[0]?.content[0]?.text ?? "";
    expect(sent).toContain('"valueStream:service"');
    expect(sent).toContain("process:auftrag_erfassen");
    // The usage of the scripted stream (11 + 5 + 6 input, 7 output) is the report's.
    expect(report.tokens).toEqual({ input: 22, output: 7 });
    // The admin page sees the month's report spend.
    const settings = AiSettingsResponse.parse(
      (
        await server.app.inject({
          method: "GET",
          url: ROUTES.aiSettings.path,
          headers: { cookie: admin },
        })
      ).json(),
    );
    expect(settings.usage.reportConsumedTokens).toBe(29);
    // One audit event, without the text.
    const audit = AuditEventsResponse.parse(
      (
        await server.app.inject({
          method: "GET",
          url: `${ROUTES.listAuditEvents.path}?type=value-stream-report`,
          headers: { cookie: admin },
        })
      ).json(),
    );
    expect(audit.events).toHaveLength(1);
    expect(audit.events[0]?.valueStreamReport).toEqual({
      id: report.id,
      valueStream: "valueStream:o2c",
      commit: repository().seeded.main,
    });
    expect(JSON.stringify(audit)).not.toContain(ANSWER.overall);

    // The same commit, locale, prompt and model: the stored report, nothing sent, nothing audited,
    // also once AI is off.
    await configure(server, { enabled: false });
    const again = CreateValueStreamReportResponse.parse(
      (await create(server, expert.cookie)).json(),
    );
    expect(again).toEqual({ report, cached: true });
    expect(provider.requests).toHaveLength(2);

    // Every reading role reads it; the list names main's commit and the stored score.
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    const listed = await list(server, viewer.cookie);
    expect(listed).toMatchObject({
      mainCommit: repository().seeded.main,
      reports: [{ id: report.id, score: report.score }],
      latest: { id: report.id },
      start: { availability: "disabled", blocked: null },
    });
    const byId = await server.app.inject({
      method: "GET",
      url: `/api/v1/value-stream-reports/${report.id}`,
      headers: { cookie: viewer.cookie },
    });
    expect(ValueStreamReport.parse(byId.json()).id).toBe(report.id);

    // Process interviews about a process a weakness names, after the report: an invitation not
    // taken up, a cancelled and an expired one are no „Interview gestartet“ (#423); a begun one is.
    for (const status of ["invited", "cancelled", "expired"] as const)
      await server.db.insert(interviews).values({
        userId: viewer.userId,
        department: "vertrieb",
        expiresAt: new Date(Date.now() + 86_400_000),
        process: "process:auftrag_erfassen",
        status,
      });
    const reread = async () =>
      ValueStreamReport.parse(
        (
          await server.app.inject({
            method: "GET",
            url: `/api/v1/value-stream-reports/${report.id}`,
            headers: { cookie: viewer.cookie },
          })
        ).json(),
      );
    expect((await reread()).interviews).toEqual([]);
    const participant = await sessionFor(server, [{ role: "keyuser" }]);
    const [invited] = await server.db
      .insert(interviews)
      .values({
        userId: participant.userId,
        department: "vertrieb",
        expiresAt: new Date(Date.now() + 86_400_000),
        process: "process:auftrag_erfassen",
        status: "active",
      })
      .returning({ createdAt: interviews.createdAt });
    const withInterview = ValueStreamReport.parse(
      (
        await server.app.inject({
          method: "GET",
          url: `/api/v1/value-stream-reports/${report.id}`,
          headers: { cookie: viewer.cookie },
        })
      ).json(),
    );
    expect(withInterview.interviews).toEqual([
      { process: "process:auftrag_erfassen", startedAt: invited?.createdAt.toISOString() },
    ]);
    // The author's name comes from the account; the report outlives it.
    await server.db.delete(users).where(eq(users.id, expert.userId));
    expect((await list(server, viewer.cookie)).latest?.author).toEqual({
      kind: "user",
      id: expert.userId,
      name: null,
    });
  });

  test("only Experts and admins start a report, and only from a login session", async () => {
    const { server, provider, expert } = await withProvider();
    for (const role of ["viewer", "keyuser"] as const) {
      const { cookie } = await sessionFor(server, [{ role }]);
      expect((await create(server, cookie)).statusCode, role).toBe(403);
    }
    const token = await createApiToken(server.db, {
      userId: expert.userId,
      name: "expert-token",
      expiresInDays: 1,
      scopes: ["read", "propose", "commit"],
    });
    const byToken = await server.app.inject({
      method: "POST",
      url: ROUTES.createValueStreamReport.path,
      headers: { authorization: `Bearer ${token.token}` },
      payload: { valueStream: "valueStream:o2c", locale: "de" },
    });
    expect(byToken.statusCode).toBe(403);
    expect(byToken.json().code).toBe("session_required");
    // A token reads them.
    const read = await server.app.inject({
      method: "GET",
      url: `${ROUTES.valueStreamReports.path}?valueStream=valueStream%3Ao2c`,
      headers: { authorization: `Bearer ${token.token}` },
    });
    expect(read.statusCode).toBe(200);
    expect(provider.requests).toEqual([]);
  });

  test("refused before anything is sent: AI off, a limit used, an unknown value stream", async () => {
    const { server, provider, expert } = await withProvider(answer(ANSWER), { enabled: false });
    const off = await create(server, expert.cookie);
    expect(off.statusCode).toBe(409);
    expect(off.json()).toMatchObject({
      code: "ai_unavailable",
      details: { availability: "disabled" },
    });
    // The smallest report (margin and output allowance) no longer fits the per-report limit.
    await configure(server, { enabled: true, reportTokenLimit: 1000 });
    expect((await list(server, expert.cookie)).start).toEqual({
      availability: "available",
      blocked: "report",
    });
    const limited = await create(server, expert.cookie);
    expect(limited.statusCode).toBe(409);
    expect(limited.json()).toMatchObject({
      code: "ai_budget_exhausted",
      details: { scope: "report" },
    });
    await configure(server, { reportTokenLimit: 200_000 });
    const unknown = await create(server, expert.cookie, "valueStream:gibt_es_nicht");
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().code).toBe("element_not_found");
    expect(provider.requests).toEqual([]);
    expect(await server.db.select().from(valueStreamReports)).toEqual([]);
  });

  test("an answer without a valid point, a refusal and a broken answer store nothing", async () => {
    let next: Reply = answer({ overall: "x", strengths: [], weaknesses: [], ideas: [] });
    const { server, expert } = await withProvider((response) => next(response));
    const empty = await create(server, expert.cookie);
    expect(empty.statusCode).toBe(502);
    expect(empty.json()).toMatchObject({
      code: "ai_report_failed",
      details: { reason: "no_valid_points" },
    });
    next = (response) => {
      response.writeHead(200, { "content-type": "text/event-stream" });
      for (const event of anthropicEvents({ stop: "refusal" }))
        response.write(
          `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`,
        );
      response.end();
    };
    const refused = await create(server, expert.cookie);
    expect(refused.json()).toMatchObject({
      code: "ai_report_failed",
      details: { reason: "refusal" },
    });
    next = (response) => {
      response.writeHead(200, { "content-type": "text/event-stream" });
      for (const event of scriptedEvents([], "not json"))
        response.write(
          `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`,
        );
      response.end();
    };
    const broken = await create(server, expert.cookie);
    expect(broken.json()).toMatchObject({
      code: "ai_report_failed",
      details: { reason: "invalid_response" },
    });
    // An answer that reads well, but ended because it missed the schema (Claude Opus 5.6).
    next = answer(ANSWER, "schema_enforcement_failed");
    expect((await create(server, expert.cookie)).json()).toMatchObject({
      code: "ai_report_failed",
      details: { reason: "invalid_response" },
    });
    expect(await server.db.select().from(valueStreamReports)).toEqual([]);
    // Nothing stored, but every call stays charged (#423): a failing answer is no free retry.
    const { usage } = AiSettingsResponse.parse(
      (
        await server.app.inject({
          method: "GET",
          url: ROUTES.aiSettings.path,
          headers: { cookie: await login(server.app) },
        })
      ).json(),
    );
    expect(usage.reportReservedTokens).toBe(0);
    // The scripted usage of each call: 11 + 5 + 6 input, 7 output.
    expect(usage.reportConsumedTokens).toBe(4 * 29);
  });
});

describe("value stream reports: provider and budget (#423)", () => {
  async function adminSettings(server: TestServer) {
    return AiSettingsResponse.parse(
      (
        await server.app.inject({
          method: "GET",
          url: ROUTES.aiSettings.path,
          headers: { cookie: await login(server.app) },
        })
      ).json(),
    );
  }

  test("a refused key at the token count reaches the admin's last failure", async () => {
    const { server, expert } = await withProvider(answer(ANSWER), {}, (response) => {
      response.writeHead(401, { "content-type": "application/json" });
      response.end(
        '{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}',
      );
    });
    const response = await create(server, expert.cookie);
    expect(response.statusCode).toBe(502);
    expect(response.json()).toMatchObject({
      code: "ai_report_failed",
      details: { reason: "provider" },
    });
    expect((await adminSettings(server)).lastFailure).toMatchObject({ reason: "key_refused" });
  });

  test("a limit that refuses only after the count says the context was sent", async () => {
    // The smallest report (256 + 1000) fits, the counted one (1200 + 120 + 256 + 1000) does not.
    const { server, provider, expert } = await withProvider(answer(ANSWER), {
      maxOutputTokens: 1000,
      reportTokenLimit: 1300,
    });
    expect((await list(server, expert.cookie)).start.blocked).toBeNull();
    const response = await create(server, expert.cookie);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      code: "ai_budget_exhausted",
      details: { scope: "report", sent: true },
    });
    expect(provider.requests.map((request) => request.path)).toEqual(["/v1/messages/count_tokens"]);
  });

  test("a save without the report limits is refused and keeps the stored ones", async () => {
    const { server } = await withProvider(answer(ANSWER), { reportMonthlyTokenLimit: 500_000 });
    const { settings } = await adminSettings(server);
    const { reportTokenLimit: _a, reportMonthlyTokenLimit: _b, ...older } = settings;
    const saved = await server.app.inject({
      method: "PUT",
      url: ROUTES.updateAiSettings.path,
      headers: { cookie: await login(server.app) },
      payload: { ...older, effort: "high" },
    });
    expect(saved.statusCode).toBe(400);
    expect((await adminSettings(server)).settings.reportMonthlyTokenLimit).toBe(500_000);
  });

  test("a report of an earlier prompt version is shown as before, a new one judges anew (#497)", async () => {
    const { server, provider, expert } = await withProvider();
    const id = crypto.randomUUID();
    await server.db.insert(valueStreamReports).values({
      id,
      valueStream: "valueStream:o2c",
      commit: repository().seeded.main,
      locale: "de",
      promptVersion: "3",
      model: "claude-opus-5-5",
      score: 5,
      report: { overall: "Früher.", strengths: [], weaknesses: [], ideas: [] },
      authorKind: "schedule",
      authorId: null,
      createdAt: new Date(Date.now() - 60_000),
      inputTokens: 0,
      outputTokens: 0,
    });
    expect((await list(server, expert.cookie)).latest).toMatchObject({
      id,
      promptVersion: "3",
      overall: "Früher.",
    });
    expect(provider.requests).toEqual([]);
    const made = CreateValueStreamReportResponse.parse(
      (await create(server, expert.cookie)).json(),
    );
    expect(made.cached).toBe(false);
    expect(made.report.promptVersion).toBe("4");
    expect(provider.requests).toHaveLength(2);
    const listed = await list(server, expert.cookie);
    expect(listed.latest?.id).toBe(made.report.id);
    expect(listed.reports.map((entry) => entry.id)).toEqual([made.report.id, id]);
  });

  test("a report made from a cut context says what was left out", async () => {
    const { server, expert } = await withProvider();
    const id = crypto.randomUUID();
    const cut = { processes: 4, processesWithStepsCut: 2 };
    await server.db.insert(valueStreamReports).values({
      id,
      valueStream: "valueStream:o2c",
      commit: repository().seeded.main,
      locale: "de",
      promptVersion: "1",
      model: "claude-opus-5-5",
      score: 5,
      report: { overall: "x", strengths: [], weaknesses: [], ideas: [], cut },
      authorKind: "schedule",
      authorId: null,
      createdAt: new Date(),
      inputTokens: 0,
      outputTokens: 0,
    });
    expect((await list(server, expert.cookie)).latest).toMatchObject({ id, cut });
  });
});

describe("validateReport", () => {
  test("the target (spec 1.4, #407): „Zielbild“ is a point dimension, the prompt reads `targets`", () => {
    expect(
      VALUE_STREAM_REPORT_SCHEMA.properties.strengths.items.properties.dimension.enum,
    ).toContain("targetFit");
    expect(valueStreamReportInstructions("de")).toContain("`targets`");
    // The draft of an idea (#399) reads the same context.
    expect(valueStreamDraftInstructions("de")).toContain("`targets`");
    const context = {
      processes: [],
      maturity: {
        assessable: true,
        dimensions: [{ dimension: "flow" }, { dimension: "targetFit" }],
      },
      names: { "process:a": "A" },
    } as unknown as Parameters<typeof validateReport>[1];
    const result = validateReport(
      JSON.stringify({
        overall: "Gut.",
        strengths: [],
        weaknesses: [
          {
            text: "Excel statt ERP.",
            dimension: "targetFit",
            severity: "high",
            refs: ["process:a"],
          },
        ],
        ideas: [],
      }),
      context,
    );
    expect(result.ok && result.report.weaknesses.map((point) => point.dimension)).toEqual([
      "targetFit",
    ]);
  });

  test("the linked process of a step (#497): sent by key and name, explained, a valid ref", async () => {
    // 4: the context names a step's called process; the draft of an idea reads the same context.
    expect(VALUE_STREAM_REPORT_PROMPT_VERSION).toBe("4");
    expect(VALUE_STREAM_DRAFT_PROMPT_VERSION).toBe("4");
    // The offer's step calls Quality's process, which is on no value stream and calls another one.
    const files = new Map(Object.entries(FILES));
    files.set(
      "departments/vertrieb/vertrieb.c4v",
      (FILES["departments/vertrieb/vertrieb.c4v"] as string).replace(
        "      writes angebot\n",
        "      writes angebot\n      calls ware_pruefen\n",
      ),
    );
    files.set(
      "departments/qualitaet/qualitaet.c4v",
      'department qualitaet "Qualität" {\n  process ware_pruefen "Ware prüfen" {\n    step messen_lassen {\n      calls messen\n    }\n  }\n\n  process messen "Messen" {}\n}',
    );
    const context = valueStreamReviewContext(await compile(files), "valueStream:o2c", {
      locale: "de",
    });
    if (context === undefined) throw new Error("no context");
    const settings = { model: "m", effort: "low", maxOutputTokens: 10 } as const;
    const idea = { text: "x", dimension: "flow", severity: "low", refs: ["process:ware_pruefen"] };
    for (const request of [
      valueStreamReportRequest(settings, context),
      valueStreamDraftRequest(settings, context, idea as never),
    ] as unknown as {
      system: { text: string }[];
      messages: { content: { text: string }[] }[];
    }[]) {
      const sent = request.messages[0]?.content[0]?.text ?? "";
      expect(sent).toContain('"calls":"process:ware_pruefen"');
      expect(sent).toContain('"process:ware_pruefen":"Ware prüfen"');
      expect(sent).not.toContain("process:messen");
      expect(request.system[0]?.text).toContain("Linked processes: a step's `calls`");
    }
    const instructions = valueStreamReportInstructions("de");
    expect(instructions).toContain("runs inside the step");
    expect(instructions).toContain("do not report a missing, open or unclear hand-off");
    expect(instructions).toContain("do not suggest either one as a follow-up of the other");
    expect(instructions).toContain("Data is not checked across the link");
    // Only `removeStep` drops the link, with every other link of the step (ADR-0022).
    const draft = valueStreamDraftInstructions("de");
    expect(draft).toContain("`linkStep` cannot set, change or remove a linked process");
    expect(draft).toContain("`removeStep` drops it together with all other links of the step");
    expect(draft).toContain("never use it only to remove the link");
    expect(draft).not.toContain("You cannot set, change or remove a linked process");

    // The rule for references is the old one: a key of the context's `names` stays, also the
    // called process's; the process that one calls is outside the context and dropped.
    const point = (refs: readonly string[]) => ({
      text: "Punkt.",
      dimension: "flow",
      severity: "low",
      refs,
      alsoAffects: ["valueStream:service"],
    });
    const result = validateReport(
      JSON.stringify({
        overall: "Gut.",
        strengths: [point(["process:ware_pruefen", "process:messen"])],
        weaknesses: [point(["process:messen"])],
        ideas: [],
      }),
      context,
    );
    expect(result.ok && result.report.strengths).toEqual([
      { text: "Punkt.", dimension: "flow", severity: "low", refs: ["process:ware_pruefen"] },
    ]);
    expect(result.ok && result.report.weaknesses).toEqual([]);
  });

  test("„Zielbild“ only on a stream that has it: no target, no such point or dimension (#423)", () => {
    const answer = JSON.stringify({
      overall: "Gut.",
      strengths: [],
      weaknesses: [
        { text: "Excel statt ERP.", dimension: "targetFit", severity: "high", refs: ["process:a"] },
      ],
      ideas: [],
    });
    for (const maturity of [
      { assessable: true, dimensions: [{ dimension: "flow" }] },
      { assessable: false, reason: "no_stages" },
    ]) {
      const context = {
        locale: "de",
        processes: [],
        maturity,
        names: { "process:a": "A" },
      } as unknown as Parameters<typeof validateReport>[1];
      expect(validateReport(answer, context)).toEqual({ ok: false, reason: "no_valid_points" });
      const request = valueStreamReportRequest(
        { model: "m", effort: "low", maxOutputTokens: 10 },
        context,
      ) as { output_config: { format: { schema: typeof VALUE_STREAM_REPORT_SCHEMA } } };
      expect(
        request.output_config.format.schema.properties.ideas.items.properties.dimension.enum,
      ).not.toContain("targetFit");
    }
  });

  test("a cut context is said in the instructions and kept with the report (#423)", () => {
    expect(valueStreamReportInstructions("de")).toContain("`processesCut`");
    expect(valueStreamReportInstructions("de")).toContain("`stepsCut`");
    const context = {
      processes: [{ key: "process:a", stepsCut: 3 }, { key: "process:b" }],
      truncated: { processes: 2, findings: 5 },
      maturity: { assessable: false, reason: "no_stages" },
      names: { "process:a": "A" },
    } as unknown as Parameters<typeof validateReport>[1];
    const result = validateReport(
      JSON.stringify({
        overall: "Gut.",
        strengths: [{ text: "A.", dimension: "flow", severity: "low", refs: ["process:a"] }],
        weaknesses: [],
        ideas: [],
      }),
      context,
    );
    expect(result.ok && result.report.cut).toEqual({
      processes: 2,
      findings: 5,
      processesWithStepsCut: 1,
    });
    expect(ValueStreamReportCut.safeParse(result.ok && result.report.cut).success).toBe(true);
  });

  test("cuts a text at the contract's UTF-16 length, never inside a surrogate pair (#423)", () => {
    const context = {
      processes: [],
      maturity: { assessable: false, reason: "no_stages" },
      names: { "process:a": "A" },
    } as unknown as Parameters<typeof validateReport>[1];
    const result = validateReport(
      JSON.stringify({
        overall: `${"o".repeat(1999)}\u{1F534}`,
        strengths: [
          {
            text: `${"x".repeat(999)}\u{1F534}${"y".repeat(200)}`,
            dimension: "flow",
            severity: "low",
            refs: ["process:a"],
          },
        ],
        weaknesses: [],
        ideas: [],
      }),
      context,
    );
    if (!result.ok) throw new Error("no report");
    const [point] = result.report.strengths;
    expect(ValueStreamReportPoint.safeParse(point).success).toBe(true);
    expect(point?.text).toBe("x".repeat(999));
    expect(result.report.overall).toBe("o".repeat(1999));
  });

  test("drops HTML-looking refs, cuts long texts and keeps plain text as it is", () => {
    const context = {
      processes: [],
      maturity: { assessable: false, reason: "no_stages" },
      names: { "process:a": "A" },
    } as unknown as Parameters<typeof validateReport>[1];
    const result = validateReport(
      JSON.stringify({
        overall: "  <script>alert(1)</script>  ",
        strengths: [
          {
            text: "x".repeat(5000),
            dimension: "flow",
            severity: "low",
            refs: ["process:a", "process:a", "<img>"],
            alsoAffects: ["valueStream:any"],
          },
          { text: "", dimension: "flow", severity: "low", refs: ["process:a"] },
          { text: "ok", dimension: "made-up", severity: "low", refs: ["process:a"] },
        ],
        weaknesses: "not a list",
        ideas: [],
      }),
      context,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Stored as text; the web shows it as plain text, never as HTML.
    expect(result.report.overall).toBe("<script>alert(1)</script>");
    expect(result.report.strengths).toEqual([
      { text: "x".repeat(1000), dimension: "flow", severity: "low", refs: ["process:a"] },
    ]);
    expect(result.report.weaknesses).toEqual([]);
  });
});
