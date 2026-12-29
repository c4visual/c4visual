// „Als Vorschlag entwerfen“ (#399): an idea of a value stream's AI review report becomes a draft
// change proposal with the scripted provider (the real SDK over loopback HTTP). The AI's answer
// holds only the agreed operations (anything else refuses the whole draft), is planned on `main`
// through the one write path and its "no new errors" gate, shows its impact on every value
// stream a changed process stands on, and becomes an ordinary proposal of origin `ai` only when an
// Expert creates it. AI never commits.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import {
  AuditEventsResponse,
  CreateValueStreamDraftProposalResponse,
  CreateValueStreamIdeaDraftResponse,
  ProposalDetail,
  ROUTES,
  ValueStreamDraftChangedDetails,
  ValueStreamIdeaDraft,
  type ValueStreamImpact,
  ValueStreamReport,
} from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, test } from "vitest";
import type { defaultAiSettings } from "../src/ai/defaults.ts";
import { InterviewAnthropic } from "../src/ai/interview-anthropic.ts";
import { readAiSettings } from "../src/ai/settings.ts";
import {
  checkDraftAnswer,
  draftProposalDescription,
  draftProposalTitle,
} from "../src/ai/value-stream-draft.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import {
  aiSettings,
  auditEvents,
  proposals,
  valueStreamReportDrafts,
  valueStreamReports,
} from "../src/db/schema.ts";
import { writeCommits } from "./git-seed.ts";
import { sessionFor, type TestServer, useSharedRepository, useTestServer } from "./helpers.ts";
import {
  anthropicEvents,
  endedWith,
  scriptedAnthropic,
  scriptedEvents,
} from "./scripted-anthropic.ts";

const KEY = "test-secret-never-expose";

const BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs" targetNamespace="https://example.invalid/bpmn">
  <bpmn:process id="rechnung" isExecutable="false">
    <bpmn:task id="rechnung_pruefen" name="Rechnung prüfen" />
  </bpmn:process>
</bpmn:definitions>
`;

/**
 * Order-to-Cash with three stages and Service; `auftrag_erfassen` stands on both. It writes the
 * Kundenauftrag that `rechnung_stellen` reads at a later stage without a follow-up: a hand-off
 * hint on Order-to-Cash.
 */
const FILES: Readonly<Record<string, string>> = {
  "c4visual.json": '{ "dslVersion": "0", "defaultLocale": "de" }',
  "catalog/organization.c4v": 'company muster "Muster Fertigung GmbH" {}',
  "catalog/systems.c4v":
    'system crm "CRM" {\n  category crm\n  owner it\n}\n\nsystem erp "ERP" {\n  category erp\n  owner it\n}',
  "catalog/data.c4v":
    'transactionData angebot "Angebot" { origin crm }\ntransactionData kundenauftrag "Kundenauftrag" { origin erp }',
  "catalog/value-streams.c4v":
    'valueStream o2c "Order-to-Cash" {\n  stage angebot "Angebot"\n  stage auftrag "Auftrag"\n  stage rechnung "Rechnung"\n}\n\nvalueStream service "Service" {\n  stage annahme "Annahme"\n}',
  "departments/it/it.c4v": 'department it "IT" {}',
  "departments/vertrieb/vertrieb.c4v": `department vertrieb "Vertrieb" {
  process angebot_erstellen "Angebot erstellen" {
    category core
    stage o2c.angebot
    triggers auftrag_erfassen
    step angebot_anlegen "Angebot anlegen" {
      system crm
      writes angebot
    }
  }

  process auftrag_erfassen "Auftrag erfassen" {
    category core
    stage o2c.auftrag
    stage service.annahme
    step auftrag_anlegen "Auftrag anlegen" {
      system erp
      reads angebot
      writes kundenauftrag
    }
  }

  process rechnung_stellen "Rechnung stellen" {
    category core
    stage o2c.rechnung
    bpmn "processes/rechnung.bpmn"
    step rechnung_pruefen {
      system erp
      reads kundenauftrag
    }
  }

  document pruefung "Rechnungen prüfen" {
    kind work_instruction
    url "https://dms.example/1"
    describes rechnung_stellen step "rechnung_pruefen"
  }
}`,
  "departments/vertrieb/processes/rechnung.bpmn": BPMN,
};

const repository = useSharedRepository(async (_workspace, repoPath) => {
  const [main] = await writeCommits(repoPath, [
    { ref: "main", parent: null, files: FILES, message: "initial" },
  ]);
  return { main: main as string };
});
/** The same workspace for a test whose commit moves its main. */
const movedRepository = useSharedRepository(async (_workspace, repoPath) => {
  const [main] = await writeCommits(repoPath, [
    { ref: "main", parent: null, files: FILES, message: "initial" },
  ]);
  return { main: main as string };
});
const startServer = useTestServer({ warm: true, compiles: true });

const IDEA =
  "Auftrag erfassen übergibt an Rechnung stellen, ohne dass eine Folgebeziehung erklärt ist.";

/** The drafted operations of the first idea: the follow-up that answers the hint. */
const FOLLOW_UP = {
  explanation: "Rechnung stellen folgt auf Auftrag erfassen.",
  operations: [
    {
      op: "addFollowUp",
      process: "process:auftrag_erfassen",
      followUp: "process:rechnung_stellen",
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
    for (const event of endedWith(
      scriptedEvents([], typeof value === "string" ? value : JSON.stringify(value)),
      stop,
    ))
      response.write(
        `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`,
      );
    response.end();
  };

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

/** A server with the key and the scripted provider, AI on, and a stored report of Order-to-Cash. */
async function withProvider(
  generation: (response: ServerResponse) => void,
  shared: () => {
    readonly repoPath: string;
    readonly seeded: { readonly main: string };
  } = repository,
) {
  const provider = await scriptedAnthropic((request, response) =>
    request.path.endsWith("count_tokens") ? counted(response) : generation(response),
  );
  providers.push(provider);
  const server = await startServer({
    config: {
      repoPath: shared().repoPath,
      ai: { apiKey: KEY, defaultModel: "claude-opus-5-5" },
    },
    deps: { reportAnthropic: new InterviewAnthropic({ apiKey: KEY, fetch: provider.fetch }) },
  });
  await configure(server, { enabled: true });
  const expert = await sessionFor(server, [{ role: "expert" }]);
  const reportId = randomUUID();
  await server.db.insert(valueStreamReports).values({
    id: reportId,
    valueStream: "valueStream:o2c",
    commit: shared().seeded.main,
    locale: "de",
    promptVersion: "1",
    model: "claude-opus-5-5",
    score: 5,
    report: {
      overall: "Kurz.",
      strengths: [],
      weaknesses: [],
      ideas: [
        {
          text: IDEA,
          dimension: "flow",
          severity: "high",
          refs: ["process:auftrag_erfassen", "process:rechnung_stellen"],
          alsoAffects: ["valueStream:service"],
        },
        {
          text: "Eine zweite Idee.",
          dimension: "flow",
          severity: "low",
          refs: ["process:rechnung_stellen"],
        },
      ],
    },
    authorKind: "user",
    authorId: expert.userId,
    createdAt: new Date(),
    inputTokens: 0,
    outputTokens: 0,
  });
  return { server, provider, expert, reportId };
}

async function draft(server: TestServer, cookie: string, reportId: string, idea = 0) {
  return server.app.inject({
    method: "POST",
    url: `/api/v1/value-stream-reports/${reportId}/drafts`,
    headers: { cookie },
    payload: { idea, locale: "de" },
  });
}

async function propose(server: TestServer, cookie: string, id: string, planHash: string) {
  return server.app.inject({
    method: "POST",
    url: `/api/v1/value-stream-report-drafts/${id}/proposal`,
    headers: { cookie },
    payload: { planHash },
  });
}

/** How often the audit log says that somebody asked the AI for such a draft (#690). */
async function asked(server: TestServer): Promise<number> {
  const rows = await server.db
    .select({ id: auditEvents.id })
    .from(auditEvents)
    .where(eq(auditEvents.type, "value-stream-idea-draft"));
  return rows.length;
}

async function report(server: TestServer, cookie: string, id: string) {
  const response = await server.app.inject({
    method: "GET",
    url: `/api/v1/value-stream-reports/${id}`,
    headers: { cookie },
  });
  expect(response.statusCode, response.body).toBe(200);
  return ValueStreamReport.parse(response.json());
}

describe("drafts from a report's idea", () => {
  test("a ready draft with its impact on every stream, then an ordinary proposal of origin ai", async () => {
    const { server, provider, expert, reportId } = await withProvider(answer(FOLLOW_UP));
    const response = await draft(server, expert.cookie, reportId);
    expect(response.statusCode, response.body).toBe(200);
    const { draft: made, cached } = CreateValueStreamIdeaDraftResponse.parse(response.json());
    expect(cached).toBe(false);
    expect(made).toMatchObject({
      report: reportId,
      idea: 0,
      valueStream: "valueStream:o2c",
      baseCommit: repository().seeded.main,
      status: "ready",
      refusal: null,
      proposal: null,
      explanation: FOLLOW_UP.explanation,
      operations: FOLLOW_UP.operations,
      tokens: { input: 22, output: 7 },
    });
    expect(made.preview?.summaries.map((summary) => summary.op)).toEqual(["addFollowUp"]);
    // Order-to-Cash: the follow-up appears and answers the hint; Service gets it too.
    expect(made.impact.map((entry) => [entry.valueStream, entry.primary])).toEqual([
      ["valueStream:o2c", true],
      ["valueStream:service", false],
    ]);
    const [o2c, service] = made.impact;
    expect(o2c?.followUps.added).toEqual([
      { from: "process:auftrag_erfassen", to: "process:rechnung_stellen" },
    ]);
    expect(o2c?.hints.removed).toEqual([
      {
        from: "process:auftrag_erfassen",
        to: "process:rechnung_stellen",
        data: ["data:kundenauftrag"],
      },
    ]);
    expect(o2c?.after).not.toBeNull();
    expect(service?.followUps.added).toEqual(o2c?.followUps.added);
    // The provider got the context, the idea and the schema; nothing was written to git.
    expect(provider.requests.map((request) => request.path)).toEqual([
      "/v1/messages/count_tokens",
      "/v1/messages",
    ]);
    const body = provider.requests[1]?.body as {
      output_config: { format: { type: string; schema: unknown } };
      messages: { content: { text: string }[] }[];
    };
    expect(body.output_config.format.type).toBe("json_schema");
    const sent = body.messages[0]?.content[0]?.text ?? "";
    expect(sent).toContain("<value_stream_context>");
    expect(sent).toContain(IDEA);
    expect(sent).toContain('"alsoAffects":["valueStream:service"]');
    expect(JSON.stringify(body.output_config.format.schema)).not.toContain("addProcess");
    const head = () =>
      execFileSync("git", ["rev-parse", "main"], { cwd: repository().repoPath }).toString().trim();
    expect(head()).toBe(repository().seeded.main);

    // One audit event: who, the value stream and the version, never the idea or the draft.
    const events = async () => {
      const admin = await sessionFor(server, [{ role: "admin" }]);
      const audit = await server.app.inject({
        method: "GET",
        url: `${ROUTES.listAuditEvents.path}?type=value-stream-idea-draft&kind=ai-settings`,
        headers: { cookie: admin.cookie },
      });
      return AuditEventsResponse.parse(audit.json()).events;
    };
    const [event, ...more] = await events();
    expect(more).toEqual([]);
    expect(event).toMatchObject({ actor: { id: expert.userId }, token: null, transport: "rest" });
    expect(event?.valueStreamIdeaDraft).toEqual({
      valueStream: "valueStream:o2c",
      commit: repository().seeded.main,
    });
    const stored = await server.db
      .select({ details: auditEvents.details })
      .from(auditEvents)
      .where(eq(auditEvents.type, "value-stream-idea-draft"));
    expect(stored).toEqual([{ details: event?.valueStreamIdeaDraft }]);

    // The same idea on the same commit: the stored draft, nothing sent, nothing audited.
    const again = CreateValueStreamIdeaDraftResponse.parse(
      (await draft(server, expert.cookie, reportId)).json(),
    );
    expect(again.cached).toBe(true);
    expect(again.draft.id).toBe(made.id);
    expect(await events()).toHaveLength(1);
    expect(provider.requests).toHaveLength(2);
    expect((await report(server, expert.cookie, reportId)).drafts).toEqual([
      { idea: 0, draft: made.id, status: "ready", proposal: null },
    ]);

    // „Vorschlag erstellen“: an ordinary proposal onto main, origin ai, the AI as author.
    const created = await propose(server, expert.cookie, made.id, made.preview?.planHash ?? "");
    expect(created.statusCode, created.body).toBe(200);
    const { proposal } = CreateValueStreamDraftProposalResponse.parse(created.json());
    expect(proposal.status).toBe("open");
    const detail = ProposalDetail.parse(
      (
        await server.app.inject({
          method: "GET",
          url: `/api/v1/proposals/${proposal.number}`,
          headers: { cookie: expert.cookie },
        })
      ).json(),
    );
    expect(detail.origin).toBe("ai");
    expect(detail.target).toBe("main");
    expect(detail.title).toBe(`KI-Idee: ${IDEA}`);
    expect(detail.description).toContain(`> ${IDEA}`);
    expect(detail.description).toContain(
      `KI-Bewertung: /r/main/process?stream=o2c&report=${reportId}`,
    );
    expect(detail.description).toContain("betrifft auch: Service");
    expect(detail.description).toContain("Neue Nachfolger: Auftrag erfassen → Rechnung stellen");
    expect(detail.description).toContain(
      "Entfallende Übergabehinweise: Auftrag erfassen → Rechnung stellen",
    );
    expect(detail.operations?.[0]?.summaries.map((summary) => summary.op)).toEqual(["addFollowUp"]);
    const author = execFileSync("git", ["log", "-1", "--format=%an", detail.head], {
      cwd: repository().repoPath,
    })
      .toString()
      .trim();
    expect(author).toMatch(/^C4visual AI on behalf of /);
    // main stays where it was: a proposal, never a commit (invariant 10).
    expect(head()).toBe(repository().seeded.main);
    // The report shows the idea's proposal and its state; a second create answers it.
    expect((await report(server, expert.cookie, reportId)).drafts).toEqual([
      {
        idea: 0,
        draft: made.id,
        status: "ready",
        proposal: { number: proposal.number, status: "open" },
      },
    ]);
    const twice = CreateValueStreamDraftProposalResponse.parse(
      (await propose(server, expert.cookie, made.id, made.preview?.planHash ?? "")).json(),
    );
    expect(twice.proposal.number).toBe(proposal.number);
    // The draft itself, for Experts.
    const read = await server.app.inject({
      method: "GET",
      url: `/api/v1/value-stream-report-drafts/${made.id}`,
      headers: { cookie: expert.cookie },
    });
    expect(ValueStreamIdeaDraft.parse(read.json()).proposal?.number).toBe(proposal.number);
  });

  test("an operation outside the agreed list refuses the whole draft; nothing can be proposed", async () => {
    const { server, expert, reportId } = await withProvider(
      answer({
        explanation: "x",
        operations: [
          FOLLOW_UP.operations[0],
          { op: "addProcess", department: "org:vertrieb", name: "Neu" },
        ],
      }),
    );
    const response = await draft(server, expert.cookie, reportId);
    expect(response.statusCode, response.body).toBe(200);
    const { draft: refused } = CreateValueStreamIdeaDraftResponse.parse(response.json());
    expect(refused).toMatchObject({
      status: "refused",
      refusal: { reason: "operation_not_allowed", index: 1, op: "addProcess" },
      operations: [],
      preview: null,
      impact: [],
    });
    const proposal = await propose(server, expert.cookie, refused.id, "x".repeat(16));
    expect(proposal.statusCode).toBe(409);
    expect(proposal.json().code).toBe("conflict");
    expect((await report(server, expert.cookie, reportId)).drafts).toEqual([
      { idea: 0, draft: refused.id, status: "refused", proposal: null },
    ]);
  });

  test("the gate and the planners refuse a draft; refusals are drafted anew", async () => {
    let next: Reply = answer({
      explanation: "x",
      // A step the drawing does not have: C4V-PR-002, an error the gate refuses.
      operations: [
        {
          op: "linkStep",
          process: "process:rechnung_stellen",
          step: "nicht_gezeichnet",
          name: "Nicht gezeichnet",
        },
      ],
    });
    const { server, provider, expert, reportId } = await withProvider((response) => next(response));
    const gated = CreateValueStreamIdeaDraftResponse.parse(
      (await draft(server, expert.cookie, reportId, 1)).json(),
    ).draft;
    expect(gated.status).toBe("refused");
    expect(gated.refusal?.reason).toBe("compile_errors");
    expect(gated.refusal?.introduced?.length).toBeGreaterThan(0);
    // A refused draft is no cache: the next request asks again.
    next = answer({
      explanation: "x",
      operations: [
        {
          op: "addFollowUp",
          process: "process:gibt_es_nicht",
          followUp: "process:auftrag_erfassen",
        },
      ],
    });
    const unknown = CreateValueStreamIdeaDraftResponse.parse(
      (await draft(server, expert.cookie, reportId, 1)).json(),
    ).draft;
    expect(unknown.refusal).toMatchObject({
      reason: "unknown_target",
      key: "process:gibt_es_nicht",
    });
    next = answer({
      explanation: "x",
      operations: [
        {
          op: "setProcessStage",
          process: "process:rechnung_stellen",
          valueStream: "valueStream:o2c",
          stage: "stage:service.annahme",
        },
      ],
    });
    const planner = CreateValueStreamIdeaDraftResponse.parse(
      (await draft(server, expert.cookie, reportId, 1)).json(),
    ).draft;
    expect(planner.refusal?.reason).toBe("invalid_edit");
    next = answer({ explanation: "Dafür gibt es keine erlaubte Änderung.", operations: [] });
    const none = CreateValueStreamIdeaDraftResponse.parse(
      (await draft(server, expert.cookie, reportId, 1)).json(),
    ).draft;
    expect(none).toMatchObject({
      refusal: { reason: "no_operations" },
      explanation: "Dafür gibt es keine erlaubte Änderung.",
    });
    expect(provider.requests.filter((request) => request.path === "/v1/messages")).toHaveLength(4);
    // A broken answer and a refusal of the provider store nothing.
    next = answer("not json");
    const broken = await draft(server, expert.cookie, reportId, 1);
    expect(broken.json()).toMatchObject({
      code: "ai_report_failed",
      details: { reason: "invalid_response" },
    });
    // Readable, but it ended because it missed the schema (Claude Opus 5.6).
    next = answer({ explanation: "x", operations: [] }, "schema_enforcement_failed");
    expect((await draft(server, expert.cookie, reportId, 1)).json()).toMatchObject({
      code: "ai_report_failed",
      details: { reason: "invalid_response" },
    });
    next = (response) => {
      response.writeHead(200, { "content-type": "text/event-stream" });
      for (const event of anthropicEvents({ stop: "refusal" }))
        response.write(
          `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`,
        );
      response.end();
    };
    expect((await draft(server, expert.cookie, reportId, 1)).json()).toMatchObject({
      code: "ai_report_failed",
      details: { reason: "refusal" },
    });
    expect(await server.db.select().from(valueStreamReportDrafts)).toHaveLength(4);
    // The AI was asked seven times, also where nothing came of it.
    expect(await asked(server)).toBe(7);
  });

  test("removeStep: allowed on a drawn process (the task stays), refused on one without BPMN", async () => {
    let next: Reply = answer({
      explanation: "Die Prüfung läuft nicht mehr im ERP.",
      operations: [
        { op: "removeStep", process: "process:rechnung_stellen", step: "rechnung_pruefen" },
      ],
    });
    const { server, expert, reportId } = await withProvider((response) => next(response));
    const drawn = CreateValueStreamIdeaDraftResponse.parse(
      (await draft(server, expert.cookie, reportId, 1)).json(),
    ).draft;
    expect(drawn).toMatchObject({ status: "ready", refusal: null });
    expect(drawn.preview?.summaries.map((summary) => summary.op)).toEqual(["removeStep"]);
    // The task stays drawn, so its document keeps the line and nobody has to be asked (ADR-0049 §3).
    expect(drawn.preview?.changes.changed.map(({ key }) => key)).toEqual([
      "process:rechnung_stellen",
    ]);
    // Only the .c4v changes: the drawing keeps its task.
    expect(drawn.preview?.files.map((file) => file.path)).toEqual([
      "departments/vertrieb/vertrieb.c4v",
    ]);
    next = answer({
      explanation: "x",
      operations: [
        { op: "removeStep", process: "process:auftrag_erfassen", step: "auftrag_anlegen" },
      ],
    });
    // Another idea: the first one's ready draft would be answered from the store.
    const undrawn = CreateValueStreamIdeaDraftResponse.parse(
      (await draft(server, expert.cookie, reportId, 0)).json(),
    ).draft;
    expect(undrawn).toMatchObject({
      status: "refused",
      operations: [],
      preview: null,
      refusal: {
        reason: "step_without_bpmn",
        index: 0,
        op: "removeStep",
        key: "process:auftrag_erfassen",
      },
    });
    const proposal = await propose(server, expert.cookie, undrawn.id, "x".repeat(16));
    expect(proposal.statusCode).toBe(409);
  });

  test("a draft planned on an older main is re-planned before its proposal", async () => {
    const { server, expert, reportId } = await withProvider(answer(FOLLOW_UP));
    const { draft: made } = CreateValueStreamIdeaDraftResponse.parse(
      (await draft(server, expert.cookie, reportId)).json(),
    );
    // The hint is answered on main meanwhile by a decline: the draft's impact changes.
    const [row] = await server.db
      .select()
      .from(valueStreamReportDrafts)
      .where(eq(valueStreamReportDrafts.id, made.id));
    await server.db
      .update(valueStreamReportDrafts)
      .set({
        baseCommit: "0".repeat(40),
        draft: { ...(row?.draft as NonNullable<typeof row>["draft"]), impact: [] },
      })
      .where(eq(valueStreamReportDrafts.id, made.id));
    const changed = await propose(server, expert.cookie, made.id, made.preview?.planHash ?? "");
    expect(changed.statusCode, changed.body).toBe(409);
    expect(changed.json().code).toBe("ref_changed");
    const { draft: replanned } = ValueStreamDraftChangedDetails.parse(changed.json().details);
    expect(replanned.baseCommit).toBe(repository().seeded.main);
    expect(replanned.impact).toEqual(made.impact);
    // Confirmed with the re-planned draft: the proposal is made.
    const created = await propose(
      server,
      expert.cookie,
      made.id,
      replanned.preview?.planHash ?? "",
    );
    expect(created.statusCode, created.body).toBe(200);
  });

  test("removeStep is checked again on main's head: a process that lost its diagram refuses (#423)", async () => {
    const { server, expert, reportId } = await withProvider(
      answer({
        explanation: "Die Prüfung läuft nicht mehr im ERP.",
        operations: [
          { op: "removeStep", process: "process:rechnung_stellen", step: "rechnung_pruefen" },
        ],
      }),
      movedRepository,
    );
    const { draft: made } = CreateValueStreamIdeaDraftResponse.parse(
      (await draft(server, expert.cookie, reportId, 1)).json(),
    );
    expect(made.status).toBe("ready");
    // main moves: the process's diagram link goes.
    const moved = await server.app.inject({
      method: "POST",
      url: "/api/v1/refs/main/commits",
      headers: { cookie: expert.cookie },
      payload: {
        expectedParent: movedRepository().seeded.main,
        changes: {
          upsert: [
            {
              path: "departments/vertrieb/vertrieb.c4v",
              content: (FILES["departments/vertrieb/vertrieb.c4v"] ?? "")
                .replace('    bpmn "processes/rechnung.bpmn"\n', "")
                .replace("step rechnung_pruefen {", 'step rechnung_pruefen "Rechnung prüfen" {'),
            },
          ],
        },
        origin: "editor",
      },
    });
    expect(moved.statusCode, moved.body).toBe(201);
    const refused = await propose(server, expert.cookie, made.id, made.preview?.planHash ?? "");
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json()).toMatchObject({
      code: "conflict",
      details: { reason: "draft_refused" },
    });
    const [row] = await server.db
      .select()
      .from(valueStreamReportDrafts)
      .where(eq(valueStreamReportDrafts.id, made.id));
    expect(row).toMatchObject({ status: "refused", planHash: null, proposalNumber: null });
    expect(row?.draft.refusal).toMatchObject({
      reason: "step_without_bpmn",
      key: "process:rechnung_stellen",
    });
    expect((await propose(server, expert.cookie, made.id, "x".repeat(16))).statusCode).toBe(409);
    expect(
      await server.db.select().from(proposals).where(eq(proposals.originRef, made.id)),
    ).toEqual([]);
  });

  test("a proposal made but not linked to its draft is found, never made twice (#423)", async () => {
    const { server, expert, reportId } = await withProvider(answer(FOLLOW_UP));
    const { draft: made } = CreateValueStreamIdeaDraftResponse.parse(
      (await draft(server, expert.cookie, reportId)).json(),
    );
    const first = CreateValueStreamDraftProposalResponse.parse(
      (await propose(server, expert.cookie, made.id, made.preview?.planHash ?? "")).json(),
    );
    // The server stopped between the proposal and the draft's link.
    await server.db
      .update(valueStreamReportDrafts)
      .set({ proposalNumber: null })
      .where(eq(valueStreamReportDrafts.id, made.id));
    const other = await sessionFor(server, [{ role: "expert" }]);
    const second = await propose(server, other.cookie, made.id, made.preview?.planHash ?? "");
    expect(second.statusCode, second.body).toBe(200);
    const recovered = CreateValueStreamDraftProposalResponse.parse(second.json());
    expect(recovered.proposal.number).toBe(first.proposal.number);
    // The answer's draft shows the recovered link too, so no second „Vorschlag erstellen“ (#439).
    expect(recovered.draft.proposal).toEqual(recovered.proposal);
    expect(
      await server.db
        .select({ number: proposals.number })
        .from(proposals)
        .where(eq(proposals.originRef, made.id)),
    ).toEqual([{ number: first.proposal.number }]);
    const [row] = await server.db
      .select()
      .from(valueStreamReportDrafts)
      .where(eq(valueStreamReportDrafts.id, made.id));
    expect(row?.proposalNumber).toBe(first.proposal.number);
  });

  test("a newer draft of an idea never hides the proposal made from an older one (#423)", async () => {
    const { server, expert, reportId } = await withProvider(answer(FOLLOW_UP));
    const { draft: older } = CreateValueStreamIdeaDraftResponse.parse(
      (await draft(server, expert.cookie, reportId)).json(),
    );
    // Another Expert drafts the same idea in English: a draft of its own, made later.
    const english = await server.app.inject({
      method: "POST",
      url: `/api/v1/value-stream-reports/${reportId}/drafts`,
      headers: { cookie: (await sessionFor(server, [{ role: "expert" }])).cookie },
      payload: { idea: 0, locale: "en" },
    });
    const { draft: newer } = CreateValueStreamIdeaDraftResponse.parse(english.json());
    expect(newer.id).not.toBe(older.id);
    const made = CreateValueStreamDraftProposalResponse.parse(
      (await propose(server, expert.cookie, older.id, older.preview?.planHash ?? "")).json(),
    );
    expect((await report(server, expert.cookie, reportId)).drafts).toEqual([
      {
        idea: 0,
        draft: older.id,
        status: "ready",
        proposal: { number: made.proposal.number, status: "open" },
      },
    ]);
  });

  test("only Experts and admins draft and propose, from a login session; unknown ids are 404", async () => {
    const { server, provider, expert, reportId } = await withProvider(answer(FOLLOW_UP));
    for (const role of ["viewer", "keyuser"] as const) {
      const { cookie } = await sessionFor(server, [{ role }]);
      expect((await draft(server, cookie, reportId)).statusCode, role).toBe(403);
      const read = await server.app.inject({
        method: "GET",
        url: `/api/v1/value-stream-report-drafts/${randomUUID()}`,
        headers: { cookie },
      });
      expect(read.statusCode, role).toBe(403);
    }
    const token = await createApiToken(server.db, {
      userId: expert.userId,
      name: "expert-token",
      expiresInDays: 1,
      scopes: ["read", "propose", "commit"],
    });
    const byToken = await server.app.inject({
      method: "POST",
      url: `/api/v1/value-stream-reports/${reportId}/drafts`,
      headers: { authorization: `Bearer ${token.token}` },
      payload: { idea: 0, locale: "de" },
    });
    expect(byToken.json().code).toBe("session_required");
    expect((await draft(server, expert.cookie, randomUUID())).statusCode).toBe(404);
    expect((await draft(server, expert.cookie, reportId, 5)).statusCode).toBe(404);
    const missing = await propose(server, expert.cookie, randomUUID(), "x".repeat(16));
    expect(missing.statusCode).toBe(404);
    // AI off: refused before anything is sent.
    await configure(server, { enabled: false });
    const off = await draft(server, expert.cookie, reportId);
    expect(off.json()).toMatchObject({ code: "ai_unavailable" });
    expect(await asked(server)).toBe(0);
    expect(provider.requests).toEqual([]);
    expect(ROUTES.createValueStreamIdeaDraft.tokenScope).toBe("none");
  });
});

describe("checkDraftAnswer", () => {
  const context = {
    processes: [{ key: "process:a", bpmn: true }],
    names: { "process:a": "A", "process:b": "B", "valueStream:s": "S" },
  } as unknown as Parameters<typeof checkDraftAnswer>[1];

  test("removeStep only on a process with a BPMN diagram (owner, 2026-12-12)", () => {
    const answer = (process: string) =>
      JSON.stringify({ explanation: "", operations: [{ op: "removeStep", process, step: "s1" }] });
    // The context's flags by default: process:a is drawn, process:b is not.
    expect(checkDraftAnswer(answer("process:a"), context).kind).toBe("operations");
    expect(checkDraftAnswer(answer("process:b"), context)).toMatchObject({
      kind: "refused",
      operations: [],
      refusal: { reason: "step_without_bpmn", index: 0, op: "removeStep", key: "process:b" },
    });
    // The service asks the planned commit's model.
    expect(checkDraftAnswer(answer("process:b"), context, { hasBpmn: () => true }).kind).toBe(
      "operations",
    );
    expect(checkDraftAnswer(answer("process:a"), context, { hasBpmn: () => false })).toMatchObject({
      refusal: { reason: "step_without_bpmn" },
    });
  });

  test("never an answer for a document, which is a person's (#562)", () => {
    for (const field of ["keepDocuments", "removeDocuments"]) {
      const operation = {
        op: "removeStep",
        process: "process:a",
        step: "s1",
        [field]: ["document:a.x"],
      };
      expect(
        checkDraftAnswer(JSON.stringify({ explanation: "", operations: [operation] }), context),
      ).toMatchObject({ refusal: { reason: "operation_not_allowed", index: 0, op: "removeStep" } });
    }
  });

  test("the agreed operations pass; the first fault refuses the whole answer", () => {
    const ok = checkDraftAnswer(
      JSON.stringify({
        explanation: "  e  ",
        operations: [
          { op: "declineHandOff", process: "process:a", followUp: "process:b" },
          { op: "setLanePerformer", process: "process:a", lane: "l1", performer: null },
          { op: "removeStep", process: "process:a", step: "s1" },
          { op: "addStage", valueStream: "valueStream:s", name: "Neu" },
        ],
      }),
      context,
    );
    expect(ok).toMatchObject({ kind: "operations", explanation: "e" });
    for (const [operation, reason] of [
      [{ op: "renameProcess", process: "process:a", name: "x" }, "operation_not_allowed"],
      [{ op: "writeDepartmentText", department: "org:x", text: "x" }, "operation_not_allowed"],
      [{ op: "addFollowUp", process: "process:a" }, "invalid_operation"],
      [{ op: 3 }, "invalid_operation"],
      [{ op: "addStage", valueStream: "valueStream:other", name: "x" }, "unknown_target"],
      // `linkStep` with a step's called process (ADR-0022 update 2026-12-23); `removeStep` may
      // still remove it with the step's other links.
      [
        { op: "linkStep", process: "process:a", step: "s1", calls: "process:b" },
        "operation_not_allowed",
      ],
      [{ op: "linkStep", process: "process:a", step: "s1", calls: null }, "operation_not_allowed"],
    ] as const) {
      const checked = checkDraftAnswer(
        JSON.stringify({ explanation: "", operations: [operation] }),
        context,
      );
      expect(checked.kind === "refused" && checked.refusal.reason, JSON.stringify(operation)).toBe(
        reason,
      );
    }
    expect(
      checkDraftAnswer(
        JSON.stringify({
          explanation: "",
          operations: [
            { op: "linkStep", process: "process:a", step: "s1", system: "element:erp" },
            { op: "linkStep", process: "process:a", step: "s1", calls: "process:b" },
          ],
        }),
        context,
      ),
    ).toMatchObject({
      kind: "refused",
      operations: [],
      refusal: { reason: "operation_not_allowed", index: 1, op: "linkStep" },
    });
    const many = Array.from({ length: 41 }, () => ({
      op: "removeStep",
      process: "process:a",
      step: "s",
    }));
    expect(
      checkDraftAnswer(JSON.stringify({ explanation: "", operations: many }), context),
    ).toMatchObject({
      refusal: { reason: "too_many_operations" },
    });
    expect(checkDraftAnswer("[]", context).kind).toBe("invalid_response");
    expect(checkDraftAnswer(JSON.stringify({ explanation: "x" }), context).kind).toBe(
      "invalid_response",
    );
  });

  test("the title and description stay within the proposal's limits", () => {
    expect(draftProposalTitle("en", "x".repeat(500)).length).toBe(120);
    const many: ValueStreamImpact[] = Array.from({ length: 80 }, (_, index) => ({
      valueStream: `valueStream:s${index}` as const,
      primary: index === 0,
      before: 4.25,
      after: null,
      followUps: {
        added: [{ from: "process:a" as const, to: "process:b" as const }],
        removed: [],
        cut: 0,
      },
      hints: { added: [], removed: [], cut: 0 },
    }));
    const text = draftProposalDescription({
      locale: "de",
      idea: "Zeile 1\nZeile 2",
      valueStream: "valueStream:s0",
      report: "r",
      impact: many,
      names: (key) => `Name ${key} ${"y".repeat(40)}`,
    });
    expect(text.length).toBeLessThanOrEqual(4000);
    expect(text).toContain("> Zeile 1\n> Zeile 2");
    expect(text).toContain("Reifegrad 4,3 → nicht bewertbar");
    expect(text.endsWith("(weitere Auswirkungen gekürzt)")).toBe(true);
  });
});
