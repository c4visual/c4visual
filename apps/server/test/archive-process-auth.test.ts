import type { EditOperation } from "@c4visual/model";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// `archiveProcess` and `restoreProcess` (ADR-0022 update 2026-12-06, #272) under planned-path
// authorization (ADR-0021, invariant 8): they plan the process's department file, so a KeyUser
// proposes them for the own department's processes and is refused on another department's;
// Experts and admins also commit them. Archiving a process another one still `triggers` brings
// C4V-VS-009, a warning the "no new errors" gate lets pass. Every test copies one repository.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const LOGISTIK = "departments/logistik/logistik.c4v";

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  [VERTRIEB]: [
    'department vertrieb "Vertrieb" {',
    '  process fax "Auftrag per Fax" {',
    "    category core",
    '    step abtippen "Abtippen" { manual }',
    "  }",
    "}",
    "",
  ].join("\n"),
  [LOGISTIK]: [
    'department logistik "Logistik" {',
    '  process versand "Versand" {',
    '    step planen "Planen"',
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

const archive = (process: string): EditOperation => ({
  op: "archiveProcess",
  process: `process:${process}` as `process:${string}`,
});
const restore = (process: string): EditOperation => ({
  op: "restoreProcess",
  process: `process:${process}` as `process:${string}`,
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
    title: "Prozess archivieren",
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

describe("archiveProcess and restoreProcess by role", () => {
  test(
    "a KeyUser proposes archiving the own department's process, never another's",
    async () => {
      const { server, main } = await setup();
      const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);

      const preview = await previewOf(server.app, keyuser.cookie, [archive("fax")]);
      expect(preview.status, JSON.stringify(preview.body)).toBe(200);
      expect(preview.body).toMatchObject({
        files: [{ path: VERTRIEB, change: "modified" }],
        canSubmit: true,
        summaries: [{ op: "archiveProcess", params: { process: "process:fax" } }],
      });
      const proposed = await proposeOf(server.app, keyuser.cookie, main, [archive("fax")]);
      expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
      const text = await server.app.models.readFile(proposed.body.head as string, VERTRIEB);
      expect(text).toContain(
        '    category core\n    properties {\n      lifecycle "end_of_life"\n    }\n',
      );
      // A KeyUser never saves directly.
      const commit = await post(server.app, keyuser.cookie, "/api/v1/refs/main/edits", {
        operations: [archive("fax")],
        expectedHead: preview.body.baseCommit,
        planHash: preview.body.planHash,
      });
      expect(commit.status).toBe(403);

      for (const operation of [archive("versand"), restore("alt")]) {
        for (const answer of [
          await previewOf(server.app, keyuser.cookie, [operation]),
          await proposeOf(server.app, keyuser.cookie, main, [operation]),
        ]) {
          expect([answer.status, answer.body.code, answer.body.details]).toEqual([
            403,
            "forbidden",
            { reason: "department", paths: [LOGISTIK] },
          ]);
        }
      }
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "an Expert archives and restores directly; a follow-up of another process brings C4V-VS-009",
    async () => {
      const { server } = await setup();
      const expert = await sessionFor(server, [{ role: "expert" }]);
      const commitOf = async (operations: readonly EditOperation[]) => {
        const preview = await previewOf(server.app, expert.cookie, operations);
        expect(preview.status, JSON.stringify(preview.body)).toBe(200);
        const committed = await post(server.app, expert.cookie, "/api/v1/refs/main/edits", {
          operations,
          expectedHead: preview.body.baseCommit,
          planHash: preview.body.planHash,
        });
        expect(committed.status, JSON.stringify(committed.body)).toBe(200);
        return { preview: preview.body, commit: committed.body.commit as string };
      };

      // Logistik's Versand names the Fax process as its follow-up, then the Fax is archived.
      await commitOf([{ op: "addFollowUp", process: "process:versand", followUp: "process:fax" }]);
      const archived = await commitOf([archive("fax")]);
      expect(archived.preview).toMatchObject({
        canSubmit: true,
        introduced: [{ code: "C4V-VS-009", severity: "warning", target: "process:versand" }],
      });
      expect(await server.app.models.readFile(archived.commit, VERTRIEB)).toContain(
        'lifecycle "end_of_life"',
      );

      const restored = await commitOf([restore("fax")]);
      expect(restored.preview).toMatchObject({ resolved: [{ code: "C4V-VS-009" }] });
      expect(await server.app.models.readFile(restored.commit, VERTRIEB)).toBe(BASE[VERTRIEB]);
    },
    UPLOAD_TIMEOUT,
  );
});
