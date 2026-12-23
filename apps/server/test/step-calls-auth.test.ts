import { type EditOperation, isCatalogOperationKind } from "@c4visual/model";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// A step's called process (`calls`, ADR-0048; ADR-0022 update 2026-12-23) under planned-path
// authorization (ADR-0021, invariant 8): `linkStep` plans the calling process's own department
// file, so a KeyUser proposes it for the own department's steps, naming another department's
// process read-only, and is refused on another department's step. `removeProcess` with
// `removeReferences` clears the own department's `calls`; another department's stop the gate.
// Every test copies one repository.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const LOGISTIK = "departments/logistik/logistik.c4v";

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  [VERTRIEB]: [
    'department vertrieb "Vertrieb" {',
    '  process auftrag "Auftrag" {',
    '    step erfassen "Erfassen"',
    "    // Ein eigener Prozess.",
    '    step pruefen "Prüfen" {',
    "      manual",
    "      calls bonitaet",
    "    }",
    "  }",
    '  process bonitaet "Bonität prüfen" {}',
    '  process rabatt "Rabatt freigeben" {}',
    "}",
    "",
  ].join("\n"),
  [LOGISTIK]: [
    'department logistik "Logistik" {',
    '  process versand "Versand" {',
    '    step planen "Planen" { calls rabatt }',
    "  }",
    "}",
    "",
  ].join("\n"),
};

const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE }], {
  answerRepeats: true,
});

const link = (
  process: "auftrag" | "versand",
  step: string,
  calls: "bonitaet" | "rabatt" | "versand" | "auftrag" | null,
): EditOperation => ({
  op: "linkStep",
  process: `process:${process}`,
  step,
  calls: calls === null ? null : `process:${calls}`,
});

/** Vertrieb's own steps: one calls Logistik's process, the other loses its link. */
const OWN: readonly EditOperation[] = [
  link("auftrag", "erfassen", "versand"),
  link("auftrag", "pruefen", null),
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
    title: "Prozess verknüpfen",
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

test("linkStep stays a department operation", () => {
  expect(isCatalogOperationKind("linkStep")).toBe(false);
});

describe("a step's called process by role", () => {
  test(
    "a KeyUser proposes it for the own department's steps, naming another department's process",
    async () => {
      const { server, main } = await setup();
      const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
      const preview = await previewOf(server.app, keyuser.cookie, OWN);
      expect(preview.status, JSON.stringify(preview.body)).toBe(200);
      expect(preview.body).toMatchObject({
        files: [{ path: VERTRIEB, change: "modified" }],
        introduced: [],
        canSubmit: true,
        // The called process is named for the summary's sentence.
        names: { "process:versand": "Versand" },
        summaries: [
          {
            op: "linkStep",
            params: { process: "process:auftrag", step: "erfassen", calls: "process:versand" },
          },
          {
            op: "linkStep",
            params: { process: "process:auftrag", step: "pruefen", removed: ["calls"] },
          },
        ],
      });
      const proposed = await proposeOf(server.app, keyuser.cookie, main, OWN);
      expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
      const head = proposed.body.head as string;
      expect(await server.app.models.readFile(head, VERTRIEB)).toBe(
        (BASE[VERTRIEB] as string)
          .replace(
            'step erfassen "Erfassen"',
            'step erfassen "Erfassen" {\n      calls versand\n    }',
          )
          .replace("      calls bonitaet\n", ""),
      );
      expect(await server.app.models.readFile(head, LOGISTIK)).toBe(BASE[LOGISTIK]);
      // A KeyUser never saves directly.
      const commit = await post(server.app, keyuser.cookie, "/api/v1/refs/main/edits", {
        operations: OWN,
        expectedHead: preview.body.baseCommit,
        planHash: preview.body.planHash,
      });
      expect(commit.status).toBe(403);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "another department's step is refused, also when it calls the own process; a viewer writes nothing",
    async () => {
      const { server, main } = await setup();
      const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
      for (const operation of [
        link("versand", "planen", "auftrag"),
        link("versand", "planen", null),
      ]) {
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
      const viewer = await sessionFor(server, [{ role: "viewer" }]);
      expect((await previewOf(server.app, viewer.cookie, OWN)).status).toBe(403);
      expect((await proposeOf(server.app, viewer.cookie, main, OWN)).status).toBe(403);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "an Expert commits it on any department's step",
    async () => {
      const { server } = await setup();
      const expert = await sessionFor(server, [{ role: "expert" }]);
      const operations = [link("versand", "planen", "auftrag")];
      const preview = await previewOf(server.app, expert.cookie, operations);
      expect(preview.status, JSON.stringify(preview.body)).toBe(200);
      const committed = await post(server.app, expert.cookie, "/api/v1/refs/main/edits", {
        operations,
        expectedHead: preview.body.baseCommit,
        planHash: preview.body.planHash,
      });
      expect(committed.status, JSON.stringify(committed.body)).toBe(200);
      expect(await server.app.models.readFile(committed.body.commit as string, LOGISTIK)).toContain(
        '    step planen "Planen" { calls auftrag }\n',
      );
    },
    UPLOAD_TIMEOUT,
  );
});

describe("deleting a called process", () => {
  const remove = (
    process: "process:bonitaet" | "process:rabatt",
    removeReferences?: true,
  ): EditOperation => ({
    op: "removeProcess",
    process,
    ...(removeReferences === undefined ? {} : { removeReferences }),
  });

  test(
    "removeReferences clears the own department's `calls`; without it the gate refuses",
    async () => {
      const { server, main } = await setup();
      const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
      const kept = await previewOf(server.app, keyuser.cookie, [remove("process:bonitaet")]);
      expect(kept.body).toMatchObject({
        canSubmit: false,
        introduced: [{ code: "C4V-REF-001", source: { file: VERTRIEB } }],
      });
      const proposed = await proposeOf(server.app, keyuser.cookie, main, [
        remove("process:bonitaet", true),
      ]);
      expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
      expect(await server.app.models.readFile(proposed.body.head as string, VERTRIEB)).toBe(
        (BASE[VERTRIEB] as string)
          .replace("      calls bonitaet\n", "")
          .replace('  process bonitaet "Bonität prüfen" {}\n', ""),
      );
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "another department's `calls` stays, so the gate refuses the delete also with the flag",
    async () => {
      const { server, main } = await setup();
      const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
      const operations = [remove("process:rabatt", true)];
      const preview = await previewOf(server.app, keyuser.cookie, operations);
      expect(preview.body).toMatchObject({
        canSubmit: false,
        introduced: [{ code: "C4V-REF-001", source: { file: LOGISTIK } }],
      });
      const proposed = await proposeOf(server.app, keyuser.cookie, main, operations);
      expect([proposed.status, proposed.body.code]).toEqual([422, "compile_errors"]);
    },
    UPLOAD_TIMEOUT,
  );
});
