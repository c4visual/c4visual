import {
  CATALOG_OPERATION_KINDS,
  type EditOperation,
  isCatalogOperationKind,
  keyUserFieldOperation,
} from "@c4visual/model";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import { type Grant, principalFromAuth } from "../src/auth/permissions.ts";
import { proposeOperations } from "../src/write/edits.ts";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, type TestServer, userWith, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The physical layer is IT's: the
// six schema operations are catalog operations no key-user exception covers, so a KeyUser's
// operation proposal, an interview grant, a viewer and an MCP `propose` below `expert` are refused
// server-side (invariant 8, ADR-0008, ADR-0022, ADR-0024, ADR-0017), and an Expert's proposal and
// commit pass. The interview's provider payload is interview-agent-schema.test.ts. Every test
// copies one repository seeded per file.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const SCHEMAS = "catalog/schemas.c4v";
/** Where `addSchema` writes without a `file` (`catalog/schemas/<system>.c4v`). */
const NEW_SCHEMAS = "catalog/schemas/erp.c4v";

const SCHEMAS_TEXT = `schema erp_dbo "dbo" {
  system erp
  table kopf "AUFTRAGSKOPF" {
    column nummer "AUFTRAG_NR"
  }
}
`;

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
  [SCHEMAS]: SCHEMAS_TEXT,
  "departments/vertrieb/vertrieb.c4v": 'department vertrieb "Vertrieb" {\n  uses erp\n}\n',
};

const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE }], {
  answerRepeats: true,
});

/** One operation of each schema kind, with the file it plans on `main`. */
const SCHEMA_OPERATIONS: readonly { readonly operation: EditOperation; readonly path: string }[] = [
  { operation: { op: "addSchema", name: "staging", system: "element:erp" }, path: NEW_SCHEMAS },
  {
    operation: {
      op: "addTable",
      schema: "schema:erp_dbo",
      name: "AUFTRAGSPOS",
      columns: [{ name: "POS_NR", key: true }],
    },
    path: SCHEMAS,
  },
  { operation: { op: "addColumn", table: "schema:erp_dbo.kopf", name: "DATUM" }, path: SCHEMAS },
  {
    operation: { op: "setSchemaField", schema: "schema:erp_dbo", database: "ERPDB" },
    path: SCHEMAS,
  },
  {
    operation: { op: "setTableField", table: "schema:erp_dbo.kopf", dbt: "stg_auftragskopf" },
    path: SCHEMAS,
  },
  {
    operation: { op: "setColumnField", column: "schema:erp_dbo.kopf.nummer", key: true },
    path: SCHEMAS,
  },
];
const OPERATIONS = SCHEMA_OPERATIONS.map(({ operation }) => operation);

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
    title: "Physische Tabellen",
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

test("the six schema operations are catalog operations no key-user exception covers", () => {
  // The filter the interview and the server read (ADR-0022 update 2026-11-29): the interview's
  // summary enum lists every operation, the refusal is the catalog filter.
  for (const operation of OPERATIONS) {
    expect(isCatalogOperationKind(operation.op), operation.op).toBe(true);
    expect(keyUserFieldOperation(operation as never), operation.op).toBeUndefined();
  }
  expect(CATALOG_OPERATION_KINDS).toEqual(
    expect.arrayContaining([
      "addSchema",
      "addTable",
      "addColumn",
      "setSchemaField",
      "setTableField",
      "setColumnField",
    ]),
  );
});

describe("schema operations are IT only", () => {
  test(
    "a KeyUser's and a viewer's preview and proposal of each schema operation get 403",
    async () => {
      const { server, main } = await setup();
      const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
      const viewer = await sessionFor(server, [{ role: "viewer" }]);
      for (const { operation, path } of SCHEMA_OPERATIONS) {
        for (const answer of [
          await previewOf(server.app, keyuser.cookie, [operation]),
          await proposeOf(server.app, keyuser.cookie, main, [operation]),
        ]) {
          expect([answer.status, answer.body.code, answer.body.details], operation.op).toEqual([
            403,
            "forbidden",
            { reason: "department", paths: [path] },
          ]);
        }
        for (const answer of [
          await previewOf(server.app, viewer.cookie, [operation]),
          await proposeOf(server.app, viewer.cookie, main, [operation]),
        ]) {
          expect([answer.status, answer.body.code], operation.op).toEqual([403, "forbidden"]);
        }
      }
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "an interview grant's operations and an MCP propose of each schema operation's files get 403",
    async () => {
      const { server, main } = await setup();
      await server.app.ready();
      const deps = {
        models: server.app.models,
        proposals: server.app.proposals,
        limits: { maxBytes: 1_000_000, maxFiles: 100 },
      };
      // The interview (ADR-0017): a grant-only principal of the department.
      const invitee = await userWith(server, []);
      const grants: Grant[] = [
        { actions: ["read", "propose"], department: "vertrieb", transport: "interview" },
      ];
      const interview = {
        author: { name: "Vera Vertrieb", email: "vera@example.invalid" },
        target: "main",
        base: main,
        title: "Interview Vertrieb",
        origin: "interview" as const,
        transport: "interview" as const,
        principal: principalFromAuth(
          { userId: invitee, role: null, departments: [], grants },
          "interview",
        ),
      };
      // MCP `propose_change` sends files: a KeyUser's token with `propose` (ADR-0024).
      const userId = await userWith(server, [{ role: "keyuser", department: "vertrieb" }]);
      const overMcp = principalFromAuth(
        {
          userId,
          role: "keyuser",
          departments: ["vertrieb"],
          scopes: ["read", "propose"],
          tokenId: "00000000-0000-4000-8000-000000000001",
        },
        "mcp",
      );
      const files = new Map(Object.entries(BASE));
      for (const { operation, path } of SCHEMA_OPERATIONS) {
        await expect(
          proposeOperations(deps, { ...interview, operations: [operation] }),
          operation.op,
        ).rejects.toMatchObject({ code: "forbidden", details: { paths: [path] } });

        // The text the operation writes, typed by hand and sent over MCP.
        const planned = await server.app.models.applyOperations(files, [operation]);
        if (!planned.ok) throw new Error(`${operation.op} refused`);
        expect([...planned.files.keys()], operation.op).toEqual([path]);
        await expect(
          server.app.proposals.create({
            principal: overMcp,
            transport: "mcp",
            author: { name: "Key User", email: "key@example.invalid" },
            target: "main",
            baseCommit: main,
            title: "Physische Tabellen",
            origin: "mcp",
            changes: {
              upsert: [...planned.files].map(([file, content]) => ({ path: file, content })),
              delete: [],
            },
          }),
          operation.op,
        ).rejects.toMatchObject({ code: "forbidden", details: { reason: "department" } });
      }
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "an Expert proposes and commits every schema operation; an admin previews them",
    async () => {
      const { server, main } = await setup();
      const expert = await sessionFor(server, [{ role: "expert" }]);
      const admin = await sessionFor(server, [{ role: "admin" }]);

      const proposed = await proposeOf(server.app, expert.cookie, main, OPERATIONS);
      expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
      expect(proposed.body).toMatchObject({ touchesCatalog: true });
      const head = proposed.body.head as string;
      expect(await server.app.models.readFile(head, NEW_SCHEMAS)).toContain(
        'schema erp_staging "staging"',
      );

      const byAdmin = await previewOf(server.app, admin.cookie, OPERATIONS);
      expect(byAdmin.status, JSON.stringify(byAdmin.body)).toBe(200);

      const preview = await previewOf(server.app, expert.cookie, OPERATIONS);
      expect(preview.status, JSON.stringify(preview.body)).toBe(200);
      expect(preview.body).toMatchObject({
        baseCommit: main,
        files: [
          { path: SCHEMAS, change: "modified" },
          { path: NEW_SCHEMAS, change: "added" },
        ],
        canSubmit: true,
      });
      const committed = await post(server.app, expert.cookie, "/api/v1/refs/main/edits", {
        operations: OPERATIONS,
        expectedHead: preview.body.baseCommit,
        planHash: preview.body.planHash,
      });
      expect(committed.status, JSON.stringify(committed.body)).toBe(200);
      const text = await server.app.models.readFile(committed.body.commit as string, SCHEMAS);
      for (const expected of [
        'database "ERPDB"',
        'table auftragspos "AUFTRAGSPOS"',
        'column datum "DATUM"',
        'dbt "stg_auftragskopf"',
      ])
        expect(text).toContain(expected);
    },
    UPLOAD_TIMEOUT,
  );
});
