// „Testfälle entwerfen“ over HTTP (#578): what a call would send, who may ask, what stops it before anything is sent, and that
// the answer changes nothing. The provider is scripted (the real SDK over loopback HTTP).
import { execFileSync } from "node:child_process";
import type { ServerResponse } from "node:http";
import { TestCaseDraft, TestCaseDraftBasis } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, test } from "vitest";
import type { defaultAiSettings } from "../src/ai/defaults.ts";
import { InterviewAnthropic } from "../src/ai/interview-anthropic.ts";
import { readAiSettings } from "../src/ai/settings.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { aiMonthlyUsage, aiSettings, auditEvents, proposals } from "../src/db/schema.ts";
import { writeCommits } from "./git-seed.ts";
import { sessionFor, type TestServer, useSharedRepository, useTestServer } from "./helpers.ts";
import { endedWith, scriptedAnthropic, scriptedEvents } from "./scripted-anthropic.ts";

const BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs" targetNamespace="https://example.invalid">
  <process id="p2p_process">
    <startEvent id="S"/>
    <task id="anlegen" name="Bestellung anlegen"/>
    <exclusiveGateway id="G" name="Über 5.000 €?"/>
    <task id="freigeben" name="Freigeben"/>
    <task id="senden" name="Senden"/>
    <sequenceFlow id="F1" sourceRef="S" targetRef="anlegen"/>
    <sequenceFlow id="F2" sourceRef="anlegen" targetRef="G"/>
    <sequenceFlow id="Ja" name="Ja" sourceRef="G" targetRef="freigeben"/>
    <sequenceFlow id="Nein" name="Nein" sourceRef="G" targetRef="senden"/>
    <sequenceFlow id="F3" sourceRef="freigeben" targetRef="senden"/>
  </process>
</definitions>
`;

const FILES: Readonly<Record<string, string>> = {
  "c4visual.json": '{ "dslVersion": "0", "defaultLocale": "de" }',
  "catalog/organization.c4v": 'company muster "Muster" {}',
  "catalog/systems.c4v": `system erp "ERP" { owner it }
document erp_fehler "Bekannte Fehler" {
  kind system_guide
  file "erp-fehler.md"
  describes erp
}`,
  "catalog/erp-fehler.md": "Meldung E1: Lieferant gesperrt.\n",
  "departments/it/it.c4v": 'department it "IT" {}',
  "departments/einkauf/einkauf.c4v": `department einkauf "Einkauf" {
  process p2p "Beschaffung" {
    bpmn "p2p.bpmn"
    step "anlegen" { system erp }
  }
  process leer "Ohne Anleitung" { step a "Prüfen" { manual } }
  process nichts "Ohne Schritte" {}
  process abruf "Abruf" { step holen "Holen" { manual calls empfang } }
  document anlegen "Bestellung anlegen" {
    kind work_instruction
    file "anlegen.md"
    describes p2p step "anlegen"
  }
  document freigabe "Freigabe" {
    kind work_instruction
    url "https://dms.example/7"
    describes p2p step "freigeben"
  }
  document test_senden "Testfall: senden" {
    kind test_case
    file "test-senden.md"
    describes p2p step "senden"
  }
}`,
  "departments/lager/lager.c4v": `department lager "Lager" {
  process empfang "Wareneingang" { step a "A" { manual } }
  document annehmen "Lieferung annehmen" { kind work_instruction file "annehmen.md" describes empfang }
  document test "Testfall Lager" { kind test_case file "test.md" describes empfang }
}`,
  "departments/lager/annehmen.md": "Teillieferung einzeln buchen\n",
  "departments/lager/test.md": "Testtext des Lagers\n",
  "departments/einkauf/p2p.bpmn": BPMN,
  "departments/einkauf/anlegen.md": "Geheimtext der Anweisung\n",
  "departments/einkauf/test-senden.md": "| Schritt | Erwartetes Ergebnis |\n",
};

const repository = useSharedRepository(async (_workspace, repoPath) => {
  const [main] = await writeCommits(repoPath, [
    { ref: "main", parent: null, files: FILES, message: "initial" },
  ]);
  return { main: main as string };
});
const startServer = useTestServer({ warm: true, compiles: true });
const providers: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const provider of providers.splice(0)) await provider.close();
});

const CASE = {
  name: "Bestellung über 5.000 €",
  kind: "branch",
  steps: ["anlegen", "freigeben"],
  branches: ["Ja"],
  initial: "",
  data: "",
  rows: [
    { action: "Speichern", expected: "Nummer erscheint", source: "document:einkauf.anlegen" },
    { action: "Freigeben", expected: "Wer wird benachrichtigt?", source: "" },
  ],
};
const answer =
  (value: unknown, stop = "end_turn") =>
  (response: ServerResponse) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    const events = endedWith(scriptedEvents([], JSON.stringify(value)), stop);
    for (const event of events)
      response.write(
        `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`,
      );
    response.end();
  };

async function start(
  generation: (response: ServerResponse) => void = answer({ cases: [CASE] }),
  settings: Partial<ReturnType<typeof defaultAiSettings>> = {},
) {
  const provider = await scriptedAnthropic((request, response) => {
    if (!request.path.endsWith("count_tokens")) return generation(response);
    response.writeHead(200, { "content-type": "application/json" });
    response.end('{"input_tokens":1200}');
  });
  providers.push(provider);
  const server = await startServer({
    config: {
      repoPath: repository().repoPath,
      ai: { apiKey: "test-secret", defaultModel: "claude-opus-5-5" },
    },
    deps: {
      documentDraftAnthropic: new InterviewAnthropic({
        apiKey: "test-secret",
        fetch: provider.fetch,
      }),
    },
  });
  const current = await readAiSettings(server.db, "claude-opus-5-5");
  await server.db
    .update(aiSettings)
    .set({ settings: { ...current, enabled: true, documentDraftsEnabled: true, ...settings } })
    .where(eq(aiSettings.id, 1));
  return { server, provider };
}

const keyUser = (server: TestServer, department = "einkauf") =>
  sessionFor(server, [{ role: "keyuser", department }]);
const url = (process: string, ref = "main") =>
  `/api/v1/refs/${encodeURIComponent(ref)}/processes/${encodeURIComponent(process)}/test-case-draft`;
const read = (server: TestServer, cookie: string, process = "process:p2p", ref = "main") =>
  server.app.inject({ url: `${url(process, ref)}?locale=de`, headers: { cookie } });
/** The draft of the process once its call has ended. */
const ended = async (server: TestServer, cookie: string, process = "process:p2p") => {
  await server.app.draftRuns.settled();
  return TestCaseDraftBasis.parse((await read(server, cookie, process)).json()).draft;
};
const create = (
  server: TestServer,
  headers: Record<string, string>,
  commit = repository().seeded.main,
  process = "process:p2p",
  named?: readonly string[],
) =>
  server.app.inject({
    method: "POST",
    url: url(process),
    headers,
    payload: { commit, locale: "de", confirmed: true, ...(named === undefined ? {} : { named }) },
  });

describe("what is open and what would be sent", () => {
  test("the rule's answer and the documents by name, and nothing goes out", async () => {
    const { server, provider } = await start();
    const { cookie } = await keyUser(server);
    const response = await read(server, cookie);
    expect(response.statusCode, response.body).toBe(200);
    const basis = TestCaseDraftBasis.parse(response.json());
    expect(basis).toMatchObject({
      commit: repository().seeded.main,
      steps: [
        { id: "anlegen", name: "Bestellung anlegen" },
        { id: "freigeben", name: "Freigeben" },
        { id: "senden", name: "Senden" },
      ],
      coverage: {
        steps: 3,
        untested: [
          { id: "anlegen", name: "Bestellung anlegen" },
          { id: "freigeben", name: "Freigeben", branch: "Ja" },
        ],
        uncheckedBranches: ["Nein"],
        branchesKnown: true,
      },
      blocked: null,
    });
    expect(basis.documents).toEqual([
      { key: "document:einkauf.anlegen", name: "Bestellung anlegen", source: "instruction" },
      {
        key: "document:einkauf.freigabe",
        name: "Freigabe",
        source: "instruction",
        missing: "elsewhere",
      },
      { key: "document:erp_fehler", name: "Bekannte Fehler", source: "guide" },
      { key: "document:einkauf.test_senden", name: "Testfall: senden", source: "testCase" },
    ]);
    expect(response.body).not.toContain("Geheimtext");
    expect(provider.requests).toEqual([]);
  });

  test("a limit that is used up is told before", async () => {
    const { server } = await start(undefined, { draftTokenLimit: 1 });
    const { cookie } = await keyUser(server);
    expect((await read(server, cookie)).json().blocked).toBe("draft");
  });
});

describe("the draft", () => {
  test("sends the named texts and answers the checked cases; git and the proposals stay as they are", async () => {
    const { server, provider } = await start();
    const { cookie } = await keyUser(server);
    const response = await create(server, { cookie });
    expect(response.statusCode, response.body).toBe(200);
    expect(TestCaseDraft.parse(response.json())).toMatchObject({ state: "running", result: null });
    const draft = await ended(server, cookie);
    expect(draft).toMatchObject({ state: "ready", process: "process:p2p", failure: null });
    expect(draft?.result?.commit).toBe(repository().seeded.main);
    expect(draft?.result?.cases).toEqual([
      {
        ...CASE,
        rows: [
          { ...CASE.rows[0], open: false },
          { action: "Freigeben", expected: "Wer wird benachrichtigt?", open: true },
        ],
      },
    ]);
    expect(provider.requests.map(({ path }) => path)).toEqual([
      "/v1/messages/count_tokens",
      "/v1/messages",
    ]);
    const sent = JSON.stringify(provider.requests[1]?.body);
    expect(sent).toContain("Geheimtext der Anweisung");
    expect(sent).toContain("Meldung E1");
    expect(sent).not.toContain("dms.example");
    expect(sent).not.toContain('"tools"');
    const main = execFileSync("git", ["rev-parse", "main"], { cwd: repository().repoPath });
    expect(main.toString().trim()).toBe(repository().seeded.main);
    expect(await server.db.select().from(proposals)).toEqual([]);
    const [usage] = await server.db.select().from(aiMonthlyUsage);
    expect(usage?.draftConsumedTokens).toBeGreaterThan(0);
    const [event] = await server.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.type, "document-draft"));
    expect(JSON.stringify(event)).toContain("process:p2p");
    expect(JSON.stringify(event)).not.toContain("Bestellung über");
  });

  test("it waits for its person only, stays until it is discarded, and is then gone", async () => {
    const { server } = await start();
    const { cookie } = await keyUser(server);
    await create(server, { cookie });
    const first = await ended(server, cookie);
    const at = (id = "") => `/api/v1/test-case-drafts/${id}`;
    const other = await keyUser(server);
    expect(
      (await server.app.inject({ url: at(first?.id), headers: { cookie: other.cookie } }))
        .statusCode,
    ).toBe(404);
    expect((await read(server, other.cookie)).json().draft).toBeNull();
    // A draft of a document and one of test cases are no draft of each other.
    const documents = await server.app.inject({
      url: "/api/v1/document-drafts",
      headers: { cookie },
    });
    expect(documents.json().drafts).toEqual([]);

    // It has cost tokens: a start from a page that does not know of it takes nothing away.
    const again = await create(server, { cookie });
    expect([again.statusCode, again.json().code]).toEqual([409, "conflict"]);
    const elsewhere = (await read(server, cookie, "process:leer")).json();
    expect(elsewhere).toMatchObject({ draft: null, others: [{ process: "process:p2p" }] });
    const gone = await server.app.inject({
      method: "DELETE",
      url: at(first?.id),
      headers: { cookie },
    });
    expect(gone.statusCode).toBe(204);
    expect((await read(server, cookie)).json().draft).toBeNull();
  });

  test("a process without instructions: every result without a source is open", async () => {
    const { server } = await start(
      answer({
        cases: [
          {
            ...CASE,
            kind: "normal",
            steps: ["a"],
            branches: [],
            rows: [
              { action: "Prüfen", expected: "Alles gut", source: "document:einkauf.anlegen" },
              { action: "Ablegen", expected: "Wo wird abgelegt?", source: "" },
            ],
          },
        ],
      }),
    );
    const { cookie } = await keyUser(server);
    const response = await create(server, { cookie }, undefined, "process:leer");
    expect(response.statusCode, response.body).toBe(200);
    // The other process's instruction was not sent, so it proves nothing.
    expect((await ended(server, cookie, "process:leer"))?.result?.cases[0]?.rows).toEqual([
      { action: "Prüfen", expected: "", open: true },
      { action: "Ablegen", expected: "Wo wird abgelegt?", open: true },
    ]);
  });

  test("a called process: its instruction is named with the process, sent and a source; nothing else of it (#695)", async () => {
    const rows = [
      { action: "Buchen", expected: "Einzeln", source: "document:lager.annehmen" },
      { action: "Prüfen", expected: "Alles gut", source: "document:lager.test" },
    ];
    const { server, provider } = await start(
      answer({ cases: [{ ...CASE, kind: "normal", steps: ["holen"], branches: [], rows }] }),
    );
    // A KeyUser of the calling department only.
    const { cookie } = await keyUser(server);
    const basis = (await read(server, cookie, "process:abruf")).json();
    expect(basis.documents).toEqual([
      {
        key: "document:lager.annehmen",
        name: "Lieferung annehmen",
        source: "instruction",
        calledProcesses: ["Wareneingang"],
      },
    ]);
    const response = await create(server, { cookie }, undefined, "process:abruf", [
      "document:lager.annehmen",
    ]);
    expect(response.statusCode, response.body).toBe(200);
    const draft = await ended(server, cookie, "process:abruf");
    expect(draft?.result?.cases[0]?.rows).toEqual([
      { ...rows[0], open: false },
      { action: "Prüfen", expected: "", open: true },
    ]);
    const sent = JSON.stringify(provider.requests.map(({ body }) => body));
    expect(sent).toContain("Teillieferung einzeln buchen");
    expect(sent).not.toMatch(/Testtext des Lagers|Testfall Lager|document:lager.test/);
  });

  test.each([
    ["not the agreed JSON", answer("nein"), "invalid_response"],
    ["cut off", answer({ cases: [CASE] }, "max_tokens"), "max_tokens"],
    ["no case of it usable", answer({ cases: [{ ...CASE, steps: ["x"] }] }), "invalid_response"],
  ] as const)("no usable answer: %s", async (_, generation, reason) => {
    const { server } = await start(generation);
    const { cookie } = await keyUser(server);
    expect((await create(server, { cookie })).statusCode).toBe(200);
    expect(await ended(server, cookie)).toMatchObject({
      state: "failed",
      failure: { reason },
      result: null,
    });
  });
});

describe("refused, and nothing is sent", () => {
  test("switched off: neither the page's data nor a draft, also with the main switch on", async () => {
    const { server, provider } = await start(undefined, { documentDraftsEnabled: false });
    const { cookie } = await keyUser(server);
    for (const response of [await read(server, cookie), await create(server, { cookie })])
      expect([response.statusCode, response.json().code]).toEqual([409, "ai_unavailable"]);
    expect(provider.requests).toEqual([]);
  });

  test("a page from before the upgrade: the called process's text it never named stays here, everything else works", async () => {
    const { server, provider } = await start(
      answer({ cases: [{ ...CASE, kind: "normal", steps: ["holen"], branches: [] }] }),
    );
    const { cookie } = await keyUser(server);
    const response = await create(server, { cookie }, undefined, "process:abruf");
    expect(response.statusCode, response.body).toBe(200);
    expect((await ended(server, cookie, "process:abruf"))?.result).toMatchObject({
      documents: [],
      cases: [{ steps: ["holen"] }],
    });
    const sent = JSON.stringify(provider.requests.map(({ body }) => body));
    expect(sent).toContain("Holen");
    expect(sent).not.toMatch(/Teillieferung|Lieferung annehmen/);
  });

  test("the notice named other documents than would be sent now, in the same version", async () => {
    const { server, provider } = await start();
    const { cookie } = await keyUser(server);
    const [own, guide, test] = [
      "document:einkauf.anlegen",
      "document:erp_fehler",
      "document:einkauf.test_senden",
    ];
    // One less, one more, one of them twice.
    for (const named of [
      [own, guide],
      [own, guide, test, "document:x"],
      [own, guide, guide],
    ]) {
      const response = await create(server, { cookie }, undefined, undefined, named);
      expect([response.statusCode, response.json().code]).toEqual([409, "ref_changed"]);
    }
    expect(provider.requests).toEqual([]);
    const all = await create(server, { cookie }, undefined, undefined, [test, own, guide]);
    expect(all.statusCode, all.body).toBe(200);
  });

  test("the version moved on since the notice was shown", async () => {
    const { server, provider } = await start();
    const { cookie } = await keyUser(server);
    const response = await create(server, { cookie }, "0".repeat(40));
    expect([response.statusCode, response.json().code]).toEqual([409, "ref_changed"]);
    expect(provider.requests).toEqual([]);
  });

  test("only who may write the department's documents, and never with a token", async () => {
    const { server, provider } = await start();
    const other = await keyUser(server, "it");
    for (const response of [
      await read(server, other.cookie),
      await create(server, { cookie: other.cookie }),
    ])
      expect([response.statusCode, response.json().details?.reason]).toEqual([403, "department"]);
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    expect((await create(server, { cookie: viewer.cookie })).statusCode).toBe(403);
    const expert = await sessionFor(server, [{ role: "expert" }]);
    expect((await read(server, expert.cookie)).statusCode).toBe(200);
    const { token } = await createApiToken(server.db, {
      userId: expert.userId,
      name: "t",
      scopes: ["read", "propose", "commit"],
      expiresInDays: 1,
    });
    const response = await create(server, { authorization: `Bearer ${token}` });
    expect([response.statusCode, response.json().code]).toEqual([403, "session_required"]);
    expect(provider.requests).toEqual([]);
  });

  test("a limit that is used up, and an unknown process", async () => {
    const { server, provider } = await start(undefined, { draftTokenLimit: 1 });
    const { cookie } = await keyUser(server);
    const response = await create(server, { cookie });
    expect(response.json()).toMatchObject({
      code: "ai_budget_exhausted",
      details: { scope: "draft" },
    });
    expect((await read(server, cookie, "process:nein")).json().code).toBe("element_not_found");
    // Nothing could come of it.
    const nothing = await create(server, { cookie }, undefined, "process:nichts");
    expect([nothing.statusCode, nothing.json().code]).toEqual([422, "invalid_edit"]);
    expect((await read(server, cookie, "process:nichts")).json().coverage.steps).toBe(0);
    expect(provider.requests).toEqual([]);
  });
});
