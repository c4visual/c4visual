import type { EditOperation } from "@c4visual/model";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// `removeProcess` (ADR-0022 update 2026-12-06) under planned-path authorization (ADR-0021,
// invariant 8) and the "no new errors" gate: it plans the process's department file and its
// `.bpmn` file, so a KeyUser proposes it for the own department's processes and is refused on
// another department's; a reference that stays (another department's `triggers`, or the own
// department's without `removeReferences`) breaks and the gate refuses; Experts and admins also
// commit it. Every test copies one repository.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const LOGISTIK = "departments/logistik/logistik.c4v";
const TEST_BPMN = "departments/vertrieb/processes/test.bpmn";

const BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs" targetNamespace="https://example.invalid/bpmn">
  <bpmn:process id="x" isExecutable="false">
    <bpmn:task id="pruefen" name="Prüfen" />
  </bpmn:process>
</bpmn:definitions>
`;

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  [VERTRIEB]: [
    'department vertrieb "Vertrieb" {',
    '  process angebot "Angebot" {',
    "    triggers testprozess",
    '    step bauen "Bauen"',
    "  }",
    "",
    '  process testprozess "Testprozess" {',
    '    bpmn "processes/test.bpmn"',
    "  }",
    "",
    '  process auftrag "Auftrag" {',
    '    step erfassen "Erfassen"',
    "  }",
    "}",
    "",
  ].join("\n"),
  [TEST_BPMN]: BPMN,
  [LOGISTIK]: [
    'department logistik "Logistik" {',
    '  process versand "Versand" {',
    "    triggers auftrag",
    '    step planen "Planen"',
    "  }",
    "}",
    "",
  ].join("\n"),
};

const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE }], {
  answerRepeats: true,
});

const removeTest = (removeReferences?: boolean): EditOperation => ({
  op: "removeProcess",
  process: "process:testprozess",
  ...(removeReferences === undefined ? {} : { removeReferences }),
});

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown> & { code?: string; details?: Record<string, unknown> };
}

async function post(
  app: FastifyInstance,
  cookie: string,
  url: string,
  payload: Record<string, unknown>,
): Promise<Answer> {
  const response = await app.inject({ method: "POST", url, headers: { cookie }, payload });
  return { status: response.statusCode, body: response.json() };
}

const previewOf = (app: FastifyInstance, cookie: string, operations: readonly EditOperation[]) =>
  post(app, cookie, "/api/v1/refs/main/edits/preview", { operations });

const proposeOf = (
  app: FastifyInstance,
  cookie: string,
  base: string,
  operations: readonly EditOperation[],
) =>
  post(app, cookie, "/api/v1/proposals", {
    source: "operations",
    title: "Testprozess löschen",
    target: "main",
    base,
    operations,
  });

async function setup(): Promise<{ server: TestServer; main: string }> {
  const { commits, copy } = seeded();
  const { repoPath, workspace } = await copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace } });
  return { server, main: commits[0] as string };
}

describe("removeProcess by role", () => {
  test(
    "a KeyUser proposes the own department's delete with its references and BPMN file",
    async () => {
      const { server, main } = await setup();
      const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);

      // The own department's `triggers` stays without the flag: the gate refuses.
      const refused = await previewOf(server.app, keyuser.cookie, [removeTest()]);
      expect(refused.status, JSON.stringify(refused.body)).toBe(200);
      expect(refused.body).toMatchObject({
        canSubmit: false,
        introduced: [{ code: "C4V-REF-001" }],
      });

      const preview = await previewOf(server.app, keyuser.cookie, [removeTest(true)]);
      expect(preview.status, JSON.stringify(preview.body)).toBe(200);
      expect(preview.body).toMatchObject({
        files: [
          { path: TEST_BPMN, change: "deleted" },
          { path: VERTRIEB, change: "modified" },
        ],
        introduced: [],
        canSubmit: true,
        summaries: [
          {
            op: "removeProcess",
            params: { process: "process:testprozess", removeReferences: true },
          },
        ],
      });

      const proposed = await proposeOf(server.app, keyuser.cookie, main, [removeTest(true)]);
      expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
      const head = proposed.body.head as string;
      const text = await server.app.models.readFile(head, VERTRIEB);
      expect(text).not.toContain("testprozess");
      expect(text).toContain('  process angebot "Angebot" {\n    step bauen "Bauen"\n  }\n');
      expect(await server.app.models.readFile(head, TEST_BPMN)).toBeNull();
      // A KeyUser never saves directly.
      const commit = await post(server.app, keyuser.cookie, "/api/v1/refs/main/edits", {
        operations: [removeTest(true)],
        expectedHead: preview.body.baseCommit,
        planHash: preview.body.planHash,
      });
      expect(commit.status).toBe(403);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "another department's process is refused; another department's reference stops the gate",
    async () => {
      const { server, main } = await setup();
      const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
      const other: EditOperation = { op: "removeProcess", process: "process:versand" };
      for (const answer of [
        await previewOf(server.app, keyuser.cookie, [other]),
        await proposeOf(server.app, keyuser.cookie, main, [other]),
      ]) {
        expect([answer.status, answer.body.code, answer.body.details]).toEqual([
          403,
          "forbidden",
          { reason: "department", paths: [LOGISTIK] },
        ]);
      }
      // Logistik's `triggers auftrag` stays, also with the flag: the gate refuses the delete.
      const own: EditOperation = {
        op: "removeProcess",
        process: "process:auftrag",
        removeReferences: true,
      };
      const preview = await previewOf(server.app, keyuser.cookie, [own]);
      expect(preview.body).toMatchObject({
        canSubmit: false,
        introduced: [{ code: "C4V-REF-001", source: { file: LOGISTIK } }],
      });
      const proposed = await proposeOf(server.app, keyuser.cookie, main, [own]);
      expect([proposed.status, proposed.body.code]).toEqual([422, "compile_errors"]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "an Expert commits the delete directly",
    async () => {
      const { server } = await setup();
      const expert = await sessionFor(server, [{ role: "expert" }]);
      const preview = await previewOf(server.app, expert.cookie, [removeTest(true)]);
      expect(preview.status, JSON.stringify(preview.body)).toBe(200);
      const committed = await post(server.app, expert.cookie, "/api/v1/refs/main/edits", {
        operations: [removeTest(true)],
        expectedHead: preview.body.baseCommit,
        planHash: preview.body.planHash,
      });
      expect(committed.status, JSON.stringify(committed.body)).toBe(200);
      const commit = committed.body.commit as string;
      expect(await server.app.models.readFile(commit, VERTRIEB)).not.toContain("testprozess");
      expect(await server.app.models.readFile(commit, TEST_BPMN)).toBeNull();
    },
    UPLOAD_TIMEOUT,
  );
});
