import { ImportPreview, ProposalSummary } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { describe, expect, test } from "vitest";
import { table, xlsx } from "../../../packages/import/test/import-fixtures.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { principalFromAuth, type Transport } from "../src/auth/permissions.ts";
import { proposalOperations } from "../src/db/schema.ts";
import { ApiProblem } from "../src/errors.ts";
import { requireDepartmentPaths, requireLocalImporter } from "../src/write/imports.ts";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// A department's import of local tools (ADR-0032 update 2026-11-14) on real git: a KeyUser
// imports a sheet of local tools into their own department as one proposal (origin `import`) that
// changes only `departments/<id>/`; another department, a department declared in the catalog and
// the catalog import itself are refused.

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  // Lager is declared in the catalog's organization file: its local tools would land there.
  "catalog/organization.c4v":
    'company muster "Muster GmbH" {\n  site werk_a "Werk A" {}\n}\ndepartment lager "Lager" {}\n',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n  owner it\n}\n',
  "departments/it/it.c4v": 'department it "IT" {}\n',
  "departments/vertrieb/vertrieb.c4v": 'department vertrieb "Vertrieb" {}\n',
  "departments/einkauf/einkauf.c4v": 'department einkauf "Einkauf" {\n  // Werkzeuge\n}\n',
};

const TOOLS = xlsx([
  {
    name: "Systeme",
    data: table([
      ["Name", "Kategorie", "Beschreibung"],
      ["Bestellliste", "database", "Access-Datenbank"],
    ]),
  },
  {
    name: "Schnittstellen",
    data: table([
      ["Name", "Quelle", "Ziel", "Protokoll"],
      ["Bestellungen an Access", "ERP", "Bestellliste", "manual"],
    ]),
  },
]);

const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE }]);

const startServer = useTestServer({ warm: true, compiles: true });

async function serverOn(): Promise<{ server: TestServer; main: string }> {
  const { repoPath, workspace } = await seeded().copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace } });
  return { server, main: seeded().commits[0] as string };
}

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown> & { code?: string; details?: Record<string, unknown> };
}

async function post(
  app: FastifyInstance,
  cookie: string,
  path: string,
  payload: Record<string, unknown>,
  headers: Record<string, string> = { cookie },
): Promise<Answer> {
  const response = await app.inject({ method: "POST", url: path, headers, payload });
  return { status: response.statusCode, body: response.json() };
}

const file = { name: "werkzeuge.xlsx", data: Buffer.from(TOOLS).toString("base64") };

function preview(app: FastifyInstance, cookie: string, department: string) {
  return post(app, cookie, "/api/v1/refs/main/import/local/preview", { file, department });
}

function propose(app: FastifyInstance, cookie: string, department: string, base: string) {
  return post(app, cookie, "/api/v1/refs/main/import/local/proposals", {
    file,
    department,
    base,
    title: "Werkzeuge des Einkaufs",
  });
}

describe("a department's import of local tools", () => {
  test(
    "a KeyUser proposes their department's tools; other departments and the catalog are refused",
    async () => {
      const { server, main } = await serverOn();
      const keyuser = await sessionFor(server, [
        { role: "keyuser", department: "einkauf" },
        { role: "keyuser", department: "lager" },
      ]);

      const answer = await preview(server.app, keyuser.cookie, "org:einkauf");
      expect(answer.status).toBe(200);
      const seen = ImportPreview.parse(answer.body);
      expect(seen.rows.map((row) => [row.sheet, row.action, row.element])).toEqual([
        ["Systeme", "new", "element:einkauf.bestellliste"],
        ["Schnittstellen", "new", "interface:einkauf.bestellungen_an_access"],
      ]);
      expect(seen).toMatchObject({ operations: 2, canSubmit: true });
      expect(seen.plan?.files.map((changed) => changed.path)).toEqual([
        "departments/einkauf/einkauf.c4v",
      ]);

      const proposed = await propose(server.app, keyuser.cookie, "org:einkauf", main);
      expect(proposed.status).toBe(201);
      const proposal = ProposalSummary.parse(proposed.body);
      expect(proposal).toMatchObject({ origin: "import", target: "main" });
      expect(await server.app.models.resolve("main")).toBe(main);
      const head = await server.app.models.resolve(`proposal/${proposal.number}`);
      const text = await server.app.models.readFile(
        head as string,
        "departments/einkauf/einkauf.c4v",
      );
      expect(text).toContain("  // Werkzeuge");
      expect(text).toContain('local system bestellliste "Bestellliste"');
      expect(text).toContain("local interface bestellungen_an_access erp -> bestellliste");
      expect(await server.app.models.readFile(head as string, "catalog/systems.c4v")).toBe(
        BASE["catalog/systems.c4v"],
      );
      const stored = await server.db
        .select()
        .from(proposalOperations)
        .where(eq(proposalOperations.number, proposal.number));
      expect(stored.map((row) => (row.operations as unknown[]).length)).toEqual([2]);

      // Another department: refused before anything is read.
      for (const refused of [
        await preview(server.app, keyuser.cookie, "org:vertrieb"),
        await propose(server.app, keyuser.cookie, "org:vertrieb", main),
      ]) {
        expect([refused.status, refused.body.code, refused.body.details]).toEqual([
          403,
          "forbidden",
          { reason: "department" },
        ]);
      }
      // Lager is declared in catalog/: its tools would land there, so the planner refuses every
      // row (and the rows naming them are unknown): nothing to propose, for every role.
      const expert = await sessionFor(server, [{ role: "expert" }]);
      for (const cookie of [keyuser.cookie, expert.cookie]) {
        const lager = ImportPreview.parse((await preview(server.app, cookie, "org:lager")).body);
        expect(lager.rows.map((row) => [row.action, row.issues[0]?.code])).toEqual([
          ["skipped", "planner_failed"],
          ["skipped", "unknown_reference"],
        ]);
        expect(lager.rows[0]?.issues[0]?.params).toMatchObject({ reason: "not_department_owned" });
        const refused = await propose(server.app, cookie, "org:lager", main);
        expect([refused.status, refused.body.code, refused.body.details]).toEqual([
          422,
          "invalid_changes",
          { reason: "no-changes" },
        ]);
      }
      // No such department; the catalog import stays the Experts'; viewers import nothing.
      const missing = await preview(server.app, expert.cookie, "org:lagerr");
      expect([missing.status, missing.body.code]).toEqual([404, "element_not_found"]);
      const catalog = await post(server.app, keyuser.cookie, "/api/v1/refs/main/import/preview", {
        file,
      });
      expect([catalog.status, catalog.body.code]).toEqual([403, "forbidden"]);
      const viewer = await sessionFor(server, [{ role: "viewer" }]);
      const denied = await preview(server.app, viewer.cookie, "org:einkauf");
      expect([denied.status, denied.body.code]).toEqual([403, "forbidden"]);
      // An ADR-0017 invitee has no role: the routes admit no grants.
      const invitee = await sessionFor(server, []);
      const uninvited = await preview(server.app, invitee.cookie, "org:einkauf");
      expect([uninvited.status, uninvited.body.code]).toEqual([403, "forbidden"]);

      // A read token previews and may not propose.
      const { token } = await createApiToken(server.db, {
        userId: keyuser.userId,
        name: "read",
        expiresInDays: 1,
        scopes: ["read"],
      });
      const bearer = { authorization: `Bearer ${token}` };
      const path = "/api/v1/refs/main/import/local";
      const read = await post(
        server.app,
        "",
        `${path}/preview`,
        { file, department: "org:einkauf" },
        bearer,
      );
      expect(read.status).toBe(200);
      const unscoped = await post(
        server.app,
        "",
        `${path}/proposals`,
        { file, department: "org:einkauf", base: main, title: "Werkzeuge" },
        bearer,
      );
      expect([unscoped.status, unscoped.body.code]).toEqual([403, "forbidden"]);

      // The tables sheet is the catalog's: a CSV content `tables` and a system are no
      // part of a department's request, a CSV of the sheet names no column a department reads.
      const local = "/api/v1/refs/main/import/local/preview";
      for (const extra of [{ content: "tables" }, { system: "element:erp" }]) {
        const refused = await post(server.app, keyuser.cookie, local, {
          file,
          department: "org:einkauf",
          ...extra,
        });
        expect([refused.status, refused.body.code]).toEqual([400, "bad_request"]);
      }
      const columns = {
        name: "spalten.csv",
        data: Buffer.from("Tabelle;Spalte;Schlüssel\r\nMARA;MATNR;ja\r\n").toString("base64"),
      };
      const unread = await post(server.app, keyuser.cookie, local, {
        file: columns,
        department: "org:einkauf",
      });
      expect([unread.status, unread.body.code, unread.body.details?.reason]).toEqual([
        422,
        "invalid_import",
        "no_known_headers",
      ]);
    },
    UPLOAD_TIMEOUT,
  );

  test("the service refuses other transports, other departments and paths outside the folder", () => {
    const refusal = (run: () => void) => {
      try {
        run();
      } catch (error) {
        expect(error).toBeInstanceOf(ApiProblem);
        return [(error as ApiProblem).code, (error as ApiProblem).details];
      }
      return null;
    };
    const keyuser = (transport: Transport) =>
      principalFromAuth(
        {
          userId: "u1",
          role: "keyuser",
          departments: ["einkauf"],
          grants: [{ actions: ["read", "propose"], department: "einkauf", transport }],
        },
        transport,
      );
    for (const transport of ["interview", "mcp"] as const) {
      expect(
        refusal(() => requireLocalImporter(keyuser(transport), transport, "org:einkauf")),
      ).toEqual(["forbidden", { reason: "transport" }]);
    }
    expect(refusal(() => requireLocalImporter(keyuser("rest"), "rest", "org:einkauf"))).toBeNull();

    // The safety net behind the planners: a plan that would write outside departments/<id>/.
    expect(
      refusal(() =>
        requireDepartmentPaths(
          {
            paths: [
              "catalog/systems.c4v",
              "departments/einkauf/einkauf.c4v",
              "departments/lager/lager.c4v",
            ],
          },
          "org:einkauf",
        ),
      ),
    ).toEqual([
      "forbidden",
      { reason: "department", paths: ["catalog/systems.c4v", "departments/lager/lager.c4v"] },
    ]);
    expect(
      refusal(() =>
        requireDepartmentPaths({ paths: ["departments/einkauf/einkauf.c4v"] }, "org:einkauf"),
      ),
    ).toBeNull();
  });
});
