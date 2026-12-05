import { type EditOperation, isCatalogOperationKind } from "@c4visual/model";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The value stream operations (ADR-0043, ADR-0022 update 2026-12-05) under planned-path
// authorization (ADR-0021, invariant 8): a value stream and its stages are catalog text, Experts'
// and admins' only; a process's place and hand-offs are its department's text, so a KeyUser
// proposes them for the own department's processes, naming another department's process
// read-only, and is refused on another department's process. Every test copies one repository.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const STREAMS = "catalog/value-streams.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const LOGISTIK = "departments/logistik/logistik.c4v";

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  [STREAMS]:
    'valueStream o2c "Order-to-Cash" {\n  stage auftrag "Auftrag"\n  stage versand "Versand"\n}\n',
  [VERTRIEB]:
    'department vertrieb "Vertrieb" {\n  process auftrag "Auftrag erfassen" {\n    step erfassen "Erfassen"\n  }\n}\n',
  [LOGISTIK]:
    'department logistik "Logistik" {\n  process versand "Versand planen" {\n    triggers auftrag\n    step planen "Planen"\n  }\n  process kommission "Kommissionieren" {}\n}\n',
};

const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE }], {
  answerRepeats: true,
});

const CATALOG: readonly EditOperation[] = [
  { op: "addValueStream", name: "Procure-to-Pay", stages: [{ name: "Bestellung" }] },
  { op: "addStage", valueStream: "valueStream:o2c", name: "Rechnung" },
];

/** Vertrieb's own process, naming Logistik's read-only. */
const OWN: readonly EditOperation[] = [
  {
    op: "setProcessStage",
    process: "process:auftrag",
    valueStream: "valueStream:o2c",
    stage: "stage:o2c.auftrag",
  },
  { op: "addFollowUp", process: "process:auftrag", followUp: "process:versand" },
];

/** Logistik's process, which a KeyUser of Vertrieb may only name. */
const OTHER: readonly EditOperation[] = [
  {
    op: "setProcessStage",
    process: "process:versand",
    valueStream: "valueStream:o2c",
    stage: "stage:o2c.versand",
  },
  { op: "addFollowUp", process: "process:versand", followUp: "process:kommission" },
  { op: "removeFollowUp", process: "process:versand", followUp: "process:auftrag" },
  { op: "declineHandOff", process: "process:versand", followUp: "process:kommission" },
];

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
    title: "Prozesskette",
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

test("the stream operations are catalog operations, the process ones department operations", () => {
  for (const { op } of CATALOG) expect(isCatalogOperationKind(op), op).toBe(true);
  for (const { op } of [...OWN, ...OTHER]) expect(isCatalogOperationKind(op), op).toBe(false);
});

describe("value stream operations by role", () => {
  test(
    "a KeyUser is refused on the catalog and on another department's process, not on its own",
    async () => {
      const { server, main } = await setup();
      const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
      for (const operation of CATALOG) {
        for (const answer of [
          await previewOf(server.app, keyuser.cookie, [operation]),
          await proposeOf(server.app, keyuser.cookie, main, [operation]),
        ]) {
          expect([answer.status, answer.body.code, answer.body.details], operation.op).toEqual([
            403,
            "forbidden",
            { reason: "department", paths: [STREAMS] },
          ]);
        }
      }
      for (const operation of OTHER) {
        const answer = await previewOf(server.app, keyuser.cookie, [operation]);
        expect([answer.status, answer.body.code, answer.body.details], operation.op).toEqual([
          403,
          "forbidden",
          { reason: "department", paths: [LOGISTIK] },
        ]);
      }
      const proposed = await proposeOf(server.app, keyuser.cookie, main, OWN);
      expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
      const text = await server.app.models.readFile(proposed.body.head as string, VERTRIEB);
      expect(text).toContain("    stage o2c.auftrag\n    triggers versand\n");
      // Logistik's file is untouched: its process is only named.
      expect(await server.app.models.readFile(proposed.body.head as string, LOGISTIK)).toBe(
        BASE[LOGISTIK],
      );
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "an Expert commits the stream operations and the hand-offs of any department",
    async () => {
      const { server } = await setup();
      const expert = await sessionFor(server, [{ role: "expert" }]);
      const operations = [...CATALOG, ...OTHER.slice(0, 2)];
      const preview = await previewOf(server.app, expert.cookie, operations);
      expect(preview.status, JSON.stringify(preview.body)).toBe(200);
      expect(preview.body).toMatchObject({
        files: [
          { path: STREAMS, change: "modified" },
          { path: LOGISTIK, change: "modified" },
        ],
        canSubmit: true,
      });
      const committed = await post(server.app, expert.cookie, "/api/v1/refs/main/edits", {
        operations,
        expectedHead: preview.body.baseCommit,
        planHash: preview.body.planHash,
      });
      expect(committed.status, JSON.stringify(committed.body)).toBe(200);
      const commit = committed.body.commit as string;
      const streams = await server.app.models.readFile(commit, STREAMS);
      expect(streams).toContain('valueStream procure_to_pay "Procure-to-Pay" {');
      expect(streams).toContain('  stage rechnung "Rechnung"\n}');
      expect(await server.app.models.readFile(commit, LOGISTIK)).toContain(
        "    stage o2c.versand\n    triggers auftrag, kommission\n",
      );
    },
    UPLOAD_TIMEOUT,
  );
});
