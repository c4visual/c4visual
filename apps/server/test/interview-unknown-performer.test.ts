import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { MessageCreateParamsStreaming } from "@anthropic-ai/sdk/resources/messages";
import { InterviewWriter } from "@c4visual/api-contract";
import type { ProcessDescription } from "@c4visual/model";
import { eq } from "drizzle-orm";
import { afterEach, expect, test } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { DEPARTMENT_PERSONAS } from "../src/ai/eval/department-personas.ts";
import { InterviewWorkflowEvaluator } from "../src/ai/eval/interview-workflow.ts";
import { controlledPersonaBase, readPersonaFixture } from "../src/ai/eval/persona-fixture.ts";
import { InterviewAnthropic } from "../src/ai/interview-anthropic.ts";
import type { InterviewDraftActor } from "../src/ai/interview-drafts.ts";
import { invitationGrantSource } from "../src/ai/invitations.ts";
import { principalFromAuth } from "../src/auth/permissions.ts";
import { hashToken, resolveSession } from "../src/auth/sessions.ts";
import { aiSettings, interviewSessions, users } from "../src/db/schema.ts";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { EXAMPLE_UPLOAD_TIMEOUT } from "./model-fixtures.ts";
import { anthropicEvents, scriptedAnthropic, sendAnthropicEvents } from "./scripted-anthropic.ts";

// A step `versenden` (EDI, no performer) must survive a draft_process lane for a performer nobody
// named: the refusal names the department lane (`invalid_input` on description.lanes.1.performer)
// and the step stays instead of becoming an open point. A scripted provider replays that through the real turn, SQL session,
// worker planner, write gate and workflow scorer on the Muster fixture with Einkauf withheld. It
// proves the tool contract and the scoring, not real-model quality.
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const PERSONA = DEPARTMENT_PERSONAS.find((persona) => persona.department === "org:einkauf");
if (!PERSONA) throw new Error("Missing Einkauf persona");
const DEPARTMENT = "org:einkauf" as const;
const BPMN = "departments/einkauf/processes/p2p.bpmn";
let golden: Map<string, string> | undefined;
const seeded = useSeededRepository(
  async () => {
    golden = await readPersonaFixture(join(ROOT, "examples/muster-fertigung"));
    const base = controlledPersonaBase(golden, PERSONA);
    return [{ ref: "main", parent: null, files: Object.fromEntries(base.files) }];
  },
  { answerRepeats: true, followRefs: true },
);
const startServer = useTestServer({ warm: true, compiles: true });
const providers: Awaited<ReturnType<typeof scriptedAnthropic>>[] = [];
afterEach(async () => {
  for (const provider of providers.splice(0)) await provider.close();
});

/** Procure-to-Pay as the persona tells it; `versenden` runs on EDI and nobody named its performer. */
function procureToPay(unknown: unknown): ProcessDescription {
  const role = "Lane_einkaeufer";
  return {
    id: "p2p",
    name: "Procure-to-Pay",
    department: DEPARTMENT,
    pool: { id: "Pool_p2p" },
    lanes: [
      { id: role, name: "Einkäufer/in", performer: "role:einkauf.einkaeufer" },
      { id: "Lane_einkauf", name: "Einkauf", performer: unknown },
      { id: "Lane_lager", name: "Lagermitarbeiter/in", performer: "role:logistik.lager" },
    ],
    nodes: [
      { id: "Start", kind: "noneStart", lane: role },
      {
        id: "bedarf",
        kind: "task",
        name: "Bedarf ermitteln",
        lane: role,
        links: { system: "element:erp.pps", reads: ["data:material"] },
      },
      {
        id: "bestellen",
        kind: "task",
        name: "Bestellung anlegen",
        lane: role,
        links: {
          system: "element:erp.einkauf",
          reads: ["data:lieferant", "data:material"],
          writes: ["data:bestellung"],
        },
      },
      {
        id: "freigabe",
        kind: "task",
        name: "Bestellung freigeben (Unterschrift)",
        lane: role,
        links: { manual: true },
      },
      {
        id: "versenden",
        kind: "task",
        name: "Bestellung an Lieferanten senden",
        lane: "Lane_einkauf",
        links: {
          system: "element:edi",
          reads: ["data:bestellung"],
          via: ["interface:erp_edi_bestellung", "interface:edi_lieferant_bestellung"],
        },
      },
      {
        id: "wareneingang",
        kind: "task",
        name: "Wareneingang buchen",
        lane: "Lane_lager",
        links: {
          system: "element:wms",
          reads: ["data:bestellung"],
          writes: ["data:wareneingang"],
        },
      },
      {
        id: "rechnungspruefung",
        kind: "task",
        name: "Rechnung prüfen und buchen",
        lane: role,
        links: {
          system: "element:erp.fibu",
          reads: ["data:wareneingang", "data:bestellung"],
          writes: ["data:eingangsrechnung"],
        },
      },
      { id: "End", kind: "noneEnd", lane: role },
    ],
    flows: [
      { id: "f1", source: "Start", target: "bedarf" },
      { id: "f2", source: "bedarf", target: "bestellen" },
      { id: "f3", source: "bestellen", target: "freigabe" },
      { id: "f4", source: "freigabe", target: "versenden" },
      { id: "f5", source: "versenden", target: "wareneingang" },
      { id: "f6", source: "wareneingang", target: "rechnungspruefung" },
      { id: "f7", source: "rechnungspruefung", target: "End" },
    ],
    openPoints: [
      {
        reason: "unknown_reference",
        statement:
          "Wer „Bestellung an Lieferanten senden“ ausführt, ist nicht festgelegt; der Schritt liegt in der Lane des Einkaufs.",
      },
    ],
  } as ProcessDescription;
}
function useTool(name: string, input: unknown, index: number) {
  return anthropicEvents({ toolJson: JSON.stringify(input) }).map((event) => {
    const value = event as { type: string; content_block?: object };
    return value.type === "content_block_start"
      ? {
          ...value,
          content_block: { type: "tool_use", id: `toolu_unknown_${index}`, name, input: {} },
        }
      : event;
  });
}
function answer(text: string) {
  return anthropicEvents().map((event) =>
    (event as { type: string }).type === "content_block_delta"
      ? { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }
      : event,
  );
}

test(
  "an Einkauf step without a known performer drafts in the department lane, passes the gate and scores TP",
  async () => {
    const steps: unknown[][] = [
      useTool(
        "draft_operation",
        {
          operation: {
            op: "addRole",
            department: DEPARTMENT,
            id: "einkaeufer",
            name: "Einkäufer/in",
            count: 4,
          },
        },
        0,
      ),
      // The eval's refused shape: no performer for the step nobody named.
      useTool("draft_process", { description: procureToPay(null) }, 1),
      useTool("draft_process", { description: procureToPay(DEPARTMENT) }, 2),
      answer("Wer führt den EDI-Versand aus?"),
    ];
    const results: unknown[] = [];
    let generated = 0;
    const provider = await scriptedAnthropic((request, response) => {
      if (request.path.endsWith("count_tokens")) {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ input_tokens: 100 }));
        return;
      }
      const body = request.body as MessageCreateParamsStreaming;
      const last = body.messages.at(-1);
      if (last?.role === "user" && Array.isArray(last.content))
        for (const block of last.content)
          if (block.type === "tool_result") results.push(block.content);
      sendAnthropicEvents(response, steps[generated++] ?? answer("Fertig"));
    });
    providers.push(provider);
    const repo = await seeded().copy();
    const now = new Date("2026-11-09T00:00:00Z");
    const server = await startServer({
      config: {
        repoPath: repo.repoPath,
        compileWorkers: 1,
        ai: { apiKey: "fictional-local-test-only", defaultModel: "claude-opus-5-5" },
      },
      deps: {
        workspace: repo.workspace,
        now: () => now,
        interviewAnthropic: new InterviewAnthropic({
          apiKey: "fictional-local-test-only",
          fetch: provider.fetch,
        }),
      },
    });
    const admin = await sessionFor(server, [{ role: "admin" }]);
    const owner = await sessionFor(server, []);
    await server.db.update(users).set({ lastLoginAt: now }).where(eq(users.id, owner.userId));
    const settings = { ...defaultAiSettings("claude-opus-5-5"), enabled: true };
    await server.db
      .insert(aiSettings)
      .values({ id: 1, settings })
      .onConflictDoUpdate({ target: aiSettings.id, set: { settings } });
    const invited = await server.app.inject({
      method: "POST",
      url: "/api/v1/interview-invitations",
      headers: { cookie: admin.cookie },
      payload: { userId: owner.userId, department: DEPARTMENT },
    });
    expect(invited.statusCode, invited.body).toBe(201);
    const id = invited.json().invitation.id as string;
    const post = (suffix: string, payload: object) =>
      server.app.inject({
        method: "POST",
        url: `/api/v1/interviews/${id}/${suffix}`,
        headers: { cookie: owner.cookie },
        payload,
      });
    expect((await post("begin", { noticeVersion: "7" })).statusCode).toBe(200);
    const lease = await post("writer", { takeover: false });
    expect(lease.statusCode, lease.body).toBe(200);
    const writer = InterviewWriter.parse(lease.json().writer);
    const token = server.app.unsignCookie(owner.cookie.slice(owner.cookie.indexOf("=") + 1)).value;
    if (token === null) throw new Error("Missing fictional login token");
    const actor: InterviewDraftActor = {
      userId: owner.userId,
      loginSessionHash: hashToken(token),
      principal: async () => {
        const auth = await resolveSession(server.db, token, now);
        return auth === null
          ? null
          : principalFromAuth(
              { ...auth, grants: await invitationGrantSource(server.db, () => now)(owner.userId) },
              "interview",
            );
      },
    };
    const current = async () => {
      const [row] = await server.db
        .select()
        .from(interviewSessions)
        .where(eq(interviewSessions.interviewId, id));
      if (!row) throw new Error("Missing interview session");
      return row;
    };

    const turn = await server.app.interviewAgent.turn({
      id,
      actor,
      writer,
      revision: (await current()).revision,
      requestId: randomUUID(),
      text: PERSONA.answers[4] ?? "",
      locale: "de",
    });
    expect(turn.kind).toBe("complete");
    // results[n] answers steps[n]: the refusal names the department lane, the correction lands.
    expect(results.map((result) => JSON.parse(String(result)))).toEqual([
      { ok: true, data: { accepted: true, op: "addRole", freeText: false } },
      {
        ok: false,
        error: {
          code: "invalid_input",
          issues: [
            {
              field: "description.lanes.1.performer",
              reason: expect.stringContaining(
                "use org:einkauf (the department lane) and add an openPoint with reason unknown_reference",
              ),
              allowedValues: [DEPARTMENT],
            },
          ],
        },
      },
      { ok: true, data: { accepted: true, kind: "process" } },
    ]);
    // Every step is drawn, the EDI step in the department lane.
    const drafted = await current();
    expect(drafted.content.generatedBpmn.map((file) => file.path)).toEqual([BPMN]);
    const xml = drafted.content.generatedBpmn[0]?.content ?? "";
    for (const step of [
      "bedarf",
      "bestellen",
      "freigabe",
      "versenden",
      "wareneingang",
      "rechnungspruefung",
    ])
      expect(xml).toContain(`id="${step}"`);
    expect(drafted.content.operations).toContainEqual({
      op: "setLanePerformer",
      process: "process:p2p",
      lane: "Lane_einkauf",
      performer: DEPARTMENT,
    });

    // Confirmed submit runs the write gate.
    const prepared = await post("confirmation/prepare", {
      writer,
      revision: (await current()).revision,
    });
    expect(prepared.statusCode, prepared.body).toBe(200);
    const version = prepared.json(),
      consent = {
        writer,
        revision: version.revision,
        confirmationId: version.id,
        confirmationHash: version.confirmationHash,
      };
    expect((await post("confirmation", { ...consent, accepted: true })).statusCode).toBe(200);
    const submitted = await post("submit", consent);
    expect(submitted.statusCode, submitted.body).toBe(200);
    expect(submitted.json().state).toBe("submitted");

    if (!golden) throw new Error("Missing golden fixture");
    const report = await new InterviewWorkflowEvaluator({
      db: server.db,
      workspace: repo.workspace,
      pool: server.app.interviewDrafts.options.pool,
      proposals: server.app.proposals,
      limits: server.app.interviewDrafts.options.limits,
    }).evaluate({
      interviewId: id,
      ownerId: owner.userId,
      department: DEPARTMENT,
      expectedFiles: golden,
    });
    expect(report.status).toBe("measured");
    expect(report.checks.initialGate.status).toBe("verified");
    expect(report.checks.bpmn.status).toBe("verified");
    // Against the unedited golden: the step without a performer, its four links and the department
    // lane (= no performer, interview-score/5) are true positives; nothing is missing or invented.
    const categories = report.scoring?.categories;
    expect(categories?.steps).toMatchObject({ tp: 6, fp: 0, fn: 0 });
    expect(categories?.links).toMatchObject({ tp: 17, fp: 0, fn: 0 });
    expect(categories?.lanePerformers).toMatchObject({ tp: 6, fp: 0, fn: 0 });
    expect(categories?.order).toMatchObject({ fp: 0, fn: 0 });
    // The department lane introduces no finding. Parity still differs: the only missing findings
    // belong to the local system and interface (C4V-LOC-001, C4V-IF-002) this scripted draft omits.
    const parity = report.checks.findingsParityAfterMerge.evidence as
      | { introduced: readonly unknown[]; missing: readonly { code: string }[] }
      | undefined;
    expect(parity?.introduced).toEqual([]);
    expect([...new Set(parity?.missing.map((finding) => finding.code))].sort()).toEqual([
      "C4V-IF-002",
      "C4V-LOC-001",
    ]);
  },
  EXAMPLE_UPLOAD_TIMEOUT,
);
