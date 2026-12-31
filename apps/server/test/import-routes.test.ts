import { execFileSync } from "node:child_process";
import {
  CommitImportResponse,
  ImportChangedDetails,
  ImportPreview,
  ProposalSummary,
} from "@c4visual/api-contract";
import type { GitWorkspace } from "@c4visual/workspace";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { describe, expect, test } from "vitest";
import { table, xlsx } from "../../../packages/import/test/import-fixtures.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { principalFromAuth, type Transport } from "../src/auth/permissions.ts";
import { auditEvents, proposalOperations, proposals } from "../src/db/schema.ts";
import { ApiProblem } from "../src/errors.ts";
import { previewImport } from "../src/write/imports.ts";
import { useSeededRepository, writeCommit } from "./git-seed.ts";
import { sessionFor, type TestServer, userWith, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The import routes (ADR-0032) on real git: an Expert previews a spreadsheet on `main` or a
// scenario, commits it as one commit with the origin `import` (audited), or proposes it. The
// import is additive: re-importing the same file plans nothing, an empty cell leaves a value,
// nothing is deleted or renamed. Only Experts and admins import, over REST.

const SYSTEMS = "catalog/systems.c4v";
const MASTER_DATA = "catalog/masterdata.c4v";

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n  site werk_a "Werk A" {}\n}\n',
  [SYSTEMS]: [
    'system erp "ERP" {',
    "  category erp",
    '  vendor "Alt AG"',
    "  owner it",
    '  tags "kern"',
    "}",
    "",
    "// Fertigung",
    'system mes "MES" {',
    "  category mes",
    "  owner it",
    "}",
    "",
  ].join("\n"),
  [MASTER_DATA]: [
    'masterData material "Materialstamm" {',
    "  owner it",
    '  group dispo "Dispositionsdaten" {',
    "    leading erp",
    "    maintainedBy it",
    "    consumers mes",
    "  }",
    "}",
    "",
  ].join("\n"),
  "catalog/interfaces.c4v":
    'interface erp_mes erp -> mes "Fertigungsaufträge" {\n  protocol rest\n  carries material.dispo\n}\n',
  "departments/it/it.c4v": 'department it "IT" {}\n',
};

/** The sample: three sheets, in another order than they are applied. */
const SAMPLE = xlsx([
  {
    name: "Schnittstellen",
    data: table([
      ["ID", "Name", "Quelle", "Ziel", "Protokoll", "Daten"],
      ["erp_mes", "Fertigungsaufträge", "ERP", "MES", "REST", "material.dispo"],
      ["plm_erp", "Stücklisten an ERP", "PLM", "ERP", "REST", "Stückliste"],
    ]),
  },
  {
    name: "Systeme",
    data: table([
      ["ID", "Name", "Kategorie", "Hersteller", "Verantwortlich", "Tags"],
      ["erp", "ERP", "ERP", "", "IT", "kern, cloud"],
      ["mes", "MES", "mes", "", "IT", ""],
      ["plm", "PLM", "PLM", "Beispiel PLM GmbH", "IT", ""],
    ]),
  },
  {
    name: "Stammdaten",
    data: table([
      ["Stammdaten", "ID", "Gruppe", "ERP", "MES", "PLM", "Pflege"],
      ["Materialstamm", "material", "Dispositionsdaten", "L", "C", "C", "IT"],
      ["Stückliste", "stueckliste", "", "C", "", "L", "IT"],
    ]),
  },
  {
    name: "Anleitung",
    data: table([
      ["Schritt", "Hinweis"],
      ["1", "Ausfüllen"],
    ]),
  },
]);

const seeded = useSeededRepository([
  { ref: "main", parent: null, files: BASE },
  { ref: "scenario/soll", at: 0 },
]);

const startServer = useTestServer({ warm: true, compiles: true });

async function serverOn(): Promise<{
  server: TestServer;
  workspace: GitWorkspace;
  main: string;
}> {
  const { repoPath, workspace } = await seeded().copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace } });
  return { server, workspace, main: seeded().commits[0] as string };
}

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown> & { code?: string; details?: Record<string, unknown> };
}

type Headers = Readonly<Record<string, string>>;

async function post(
  app: FastifyInstance,
  headers: Headers,
  path: string,
  payload: Record<string, unknown>,
): Promise<Answer> {
  const response = await app.inject({ method: "POST", url: path, headers, payload });
  return { status: response.statusCode, body: response.json() };
}

function fileOf(data: Uint8Array, name = "inventar.xlsx") {
  return { name, data: Buffer.from(data).toString("base64") };
}

const url = (ref: string, suffix: string) =>
  `/api/v1/refs/${encodeURIComponent(ref)}/import${suffix}`;

function preview(app: FastifyInstance, headers: Headers, ref: string, data = SAMPLE, extra = {}) {
  return post(app, headers, url(ref, "/preview"), { file: fileOf(data), ...extra });
}

function commit(
  app: FastifyInstance,
  headers: Headers,
  ref: string,
  seen: ImportPreview,
  data = SAMPLE,
) {
  return post(app, headers, url(ref, ""), {
    file: fileOf(data),
    expectedHead: seen.baseCommit,
    planHash: seen.plan?.planHash ?? "0".repeat(64),
  });
}

function propose(app: FastifyInstance, headers: Headers, ref: string, base: string, data = SAMPLE) {
  return post(app, headers, url(ref, "/proposals"), {
    file: fileOf(data),
    base,
    title: "Systeminventar",
  });
}

/** What git itself reads as the trailers of a commit message. */
function gitTrailers(message: string): string {
  return execFileSync("git", ["interpret-trailers", "--parse"], { input: message }).toString();
}

describe("import routes", () => {
  test(
    "the sample onto a scenario: one commit with origin import and an audit event; again, nothing",
    async () => {
      const { server, workspace, main } = await serverOn();
      const { cookie, userId } = await sessionFor(server, [{ role: "expert" }]);
      const headers = { cookie };

      const answer = await preview(server.app, headers, "scenario/soll");
      expect(answer.status).toBe(200);
      const seen = ImportPreview.parse(answer.body);
      expect(seen.sheets).toEqual([
        { name: "Systeme", kind: "systems", rows: 3 },
        { name: "Stammdaten", kind: "masterData", rows: 2 },
        { name: "Schnittstellen", kind: "interfaces", rows: 2 },
      ]);
      expect(seen.infos).toEqual([
        { code: "ignored_sheet", sheet: "Anleitung", params: { reason: "no_known_headers" } },
      ]);
      expect(seen.rows.map((row) => [row.sheet, row.row, row.action, row.element])).toEqual([
        ["Systeme", 2, "changed", "element:erp"],
        ["Systeme", 3, "unchanged", "element:mes"],
        ["Systeme", 4, "new", "element:plm"],
        ["Stammdaten", 2, "changed", "data:material.dispo"],
        ["Stammdaten", 3, "new", "data:stueckliste"],
        ["Schnittstellen", 2, "unchanged", "interface:erp_mes"],
        ["Schnittstellen", 3, "new", "interface:plm_erp"],
      ]);
      expect(seen.rows[0]?.changes).toEqual([
        { field: "tags", column: "Tags", old: ["kern"], new: ["kern", "cloud"] },
      ]);
      expect(seen).toMatchObject({ baseCommit: main, operations: 6, canSubmit: true });
      expect(seen.plan).toMatchObject({ renamedKeys: {}, canSubmit: true });
      expect(seen.plan?.introduced.filter((finding) => finding.severity === "error")).toEqual([]);
      expect(seen.plan?.changes.removed).toEqual([]);

      const committed = await commit(server.app, headers, "scenario/soll", seen);
      expect(committed.status).toBe(200);
      const result = CommitImportResponse.parse(committed.body);
      expect(result).toEqual({
        ref: "scenario/soll",
        commit: expect.any(String),
        parent: main,
        operations: 6,
      });
      expect(await server.app.models.resolve("scenario/soll")).toBe(result.commit);
      expect(await server.app.models.resolve("main")).toBe(main);
      const info = await workspace.readCommit(result.commit);
      expect(info?.parents).toEqual([main]);
      expect(info?.message.split("\n")[0]).toBe(
        "Import to scenario/soll: inventar.xlsx (6 operations)",
      );
      expect(gitTrailers(info?.message ?? "")).toBe("C4visual-Origin: import\n");

      const events = await server.db
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.newCommit, result.commit));
      expect(events.map((event) => [event.type, event.origin, event.ref, event.actorId])).toEqual([
        ["ref-update", "import", "scenario/soll", userId],
      ]);

      // An empty cell left the vendor; the list only gained; the comment and the ids stayed.
      const systems = await server.app.models.readFile(result.commit, SYSTEMS);
      expect(systems).toContain('vendor "Alt AG"');
      expect(systems).toContain("// Fertigung");
      expect(systems).toMatch(/tags "kern", "cloud"/);
      const before = (await server.app.models.getCompiled(main))?.result.model.elements ?? {};
      const after = (await server.app.models.getCompiled(result.commit))?.result.model.elements;
      for (const key of Object.keys(before))
        expect(after?.[key as keyof typeof after], key).toBeDefined();
      expect(after?.["data:material.dispo"]).toMatchObject({
        leadingSystems: ["element:erp"],
        consumers: ["element:mes", "element:plm"],
      });

      // The same file again: every row unchanged, nothing to commit.
      const again = ImportPreview.parse((await preview(server.app, headers, "scenario/soll")).body);
      expect(again.rows.map((row) => row.action)).toEqual(Array(7).fill("unchanged"));
      expect(again).toMatchObject({ operations: 0, plan: null, canSubmit: false });
      const empty = await commit(server.app, headers, "scenario/soll", again);
      expect([empty.status, empty.body.code, empty.body.details]).toEqual([
        422,
        "invalid_changes",
        { reason: "no-changes" },
      ]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "an introduced error refuses the commit; row issues name sheet, row and column",
    async () => {
      const { server } = await serverOn();
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const file = xlsx([
        {
          name: "Stammdaten",
          data: table([
            ["Stammdaten", "Gruppe", "ERP", "Kasse"],
            ["Arbeitsplan", "", "", ""],
            ["Lieferant", "Kopf", "L", "C"],
          ]),
        },
      ]);
      const seen = ImportPreview.parse((await preview(server.app, { cookie }, "main", file)).body);
      expect(seen.rows[1]?.issues).toEqual([
        {
          code: "unknown_reference",
          sheet: "Stammdaten",
          row: 3,
          column: "Kasse",
          params: { value: "Kasse" },
        },
      ]);
      // A master data object without a group: C4V-MD-001, an error.
      expect(seen.plan?.introduced.map((finding) => finding.code)).toContain("C4V-MD-001");
      expect(seen.canSubmit).toBe(false);
      const refused = await commit(server.app, { cookie }, "main", seen, file);
      expect([refused.status, refused.body.code]).toEqual([422, "compile_errors"]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a head that moved under the plan is 409 ref_changed with the new preview",
    async () => {
      const { server, main } = await serverOn();
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const seen = ImportPreview.parse((await preview(server.app, { cookie }, "main")).body);
      const moved = await writeCommit(server.repoPath, {
        ref: "main",
        parent: main,
        files: { [SYSTEMS]: `${BASE[SYSTEMS]}system crm "CRM" {\n  category crm\n}\n` },
      });
      const answer = await commit(server.app, { cookie }, "main", seen);
      expect([answer.status, answer.body.code]).toEqual([409, "ref_changed"]);
      const { preview: fresh } = ImportChangedDetails.parse(answer.body.details);
      expect(fresh.baseCommit).toBe(moved);
      expect(fresh.plan?.planHash).not.toBe(seen.plan?.planHash);
      const confirmed = await commit(server.app, { cookie }, "main", fresh);
      expect(confirmed.status).toBe(200);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a value that somebody else has changed since the preview is not replaced unasked (#1047)",
    async () => {
      const { server, main } = await serverOn();
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const file = xlsx([
        {
          name: "Systeme",
          data: table([
            ["ID", "Name", "Hersteller"],
            ["erp", "ERP", "Muster AG"],
          ]),
        },
      ]);
      const vendor = (name: string) => (BASE[SYSTEMS] ?? "").replace("Alt AG", name);
      const seen = ImportPreview.parse((await preview(server.app, { cookie }, "main", file)).body);
      expect(seen.operations).toBe(1);
      await writeCommit(server.repoPath, {
        ref: "main",
        parent: main,
        files: { [SYSTEMS]: vendor("Neu AG") },
      });
      const answer = await commit(server.app, { cookie }, "main", seen, file);
      expect([answer.status, answer.body.code]).toEqual([409, "ref_changed"]);
      const { preview: fresh } = ImportChangedDetails.parse(answer.body.details);
      expect((await commit(server.app, { cookie }, "main", fresh, file)).status).toBe(200);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "more than 500 operations: the preview counts them, the submit is 413 naming the limit",
    async () => {
      const { server, main } = await serverOn();
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const rows = [["Name"], ...Array.from({ length: 501 }, (_, i) => [`System ${i + 1}`])];
      const file = xlsx([{ name: "Systeme", data: table(rows) }]);
      const seen = ImportPreview.parse((await preview(server.app, { cookie }, "main", file)).body);
      expect(seen).toMatchObject({
        operations: 501,
        maxOperations: 500,
        plan: null,
        canSubmit: false,
      });
      const refused = await commit(server.app, { cookie }, "main", seen, file);
      expect([refused.status, refused.body.code, refused.body.details]).toEqual([
        413,
        "payload_too_large",
        { limit: "maxOperations", maxOperations: 500, operations: 501 },
      ]);
      const proposed = await propose(server.app, { cookie }, "main", main, file);
      expect([proposed.status, proposed.body.code]).toEqual([413, "payload_too_large"]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "long cells: a preview clips a row's name, and a workbook over the cell or character limits is 422",
    async () => {
      const { server } = await serverOn();
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      // 200 names of 20,000 characters: each row is skipped as too long and names itself clipped.
      const names = Array.from({ length: 200 }, (_, i) => [`System ${i} ${"n".repeat(20_000)}`]);
      const long = xlsx([{ name: "Systeme", data: table([["Name"], ...names]) }]);
      const answer = await server.app.inject({
        method: "POST",
        url: url("main", "/preview"),
        headers: { cookie },
        payload: { file: fileOf(long) },
      });
      expect(answer.statusCode).toBe(200);
      // It was 200 × 20,000 characters of names.
      expect(answer.body.length).toBeLessThan(200_000);
      const seen = ImportPreview.parse(answer.json());
      expect(seen.rows).toHaveLength(200);
      expect(seen.rows.every((row) => row.action === "skipped" && row.name?.length === 80)).toBe(
        true,
      );
      // One cell over Excel's 32,767 characters.
      const cell = xlsx([{ name: "Systeme", data: table([["Name"], ["x".repeat(32_768)]]) }]);
      const refused = await preview(server.app, { cookie }, "main", cell);
      expect([refused.status, refused.body.code, refused.body.details]).toEqual([
        422,
        "invalid_import",
        { reason: "unsupported_format" },
      ]);
      // 2,000 cells that name one shared string of 30,000 characters: 60 million characters.
      const sharing = `<row>${'<c t="s"><v>0</v></c>'.repeat(4)}</row>`.repeat(500);
      const shared = xlsx(
        [{ name: "Systeme", data: sharing }],
        `<si><t>${"x".repeat(30_000)}</t></si>`,
      );
      const budget = await preview(server.app, { cookie }, "main", shared);
      expect([budget.status, budget.body.code, budget.body.details]).toEqual([
        422,
        "invalid_import",
        { reason: "unsupported_format" },
      ]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a proposal from an import: origin import, its operations stored",
    async () => {
      const { server, main } = await serverOn();
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const answer = await propose(server.app, { cookie }, "main", main);
      expect(answer.status).toBe(201);
      const proposal = ProposalSummary.parse(answer.body);
      expect(proposal).toMatchObject({ origin: "import", target: "main", title: "Systeminventar" });
      expect(await server.app.models.resolve("main")).toBe(main);
      const stored = await server.db
        .select()
        .from(proposalOperations)
        .where(eq(proposalOperations.number, proposal.number));
      expect(stored.map((row) => (row.operations as unknown[]).length)).toEqual([6]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "the Kennzahlenhandbuch: KPIs into the departments it names, one commit or one proposal; data links never read",
    async () => {
      const { server, main } = await serverOn();
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const file = xlsx([
        {
          name: "Kennzahlen",
          data: table([
            ["ID", "Kennzahl", "Abteilung", "Definition", "Einheit", "Richtung", "Formel", "Daten"],
            [
              "",
              "Verfügbarkeit",
              "IT",
              "Anteil der Betriebszeit.",
              "%",
              "up",
              "x / y",
              "verknüpft",
            ],
            ["", "Tickets", "it", "", "Stück", "Niedriger ist besser", "", ""],
          ]),
        },
      ]);
      const seen = ImportPreview.parse(
        (await preview(server.app, { cookie }, "scenario/soll", file)).body,
      );
      expect(seen.sheets).toEqual([{ name: "Kennzahlen", kind: "measures", rows: 2 }]);
      expect(seen.infos).toEqual([
        { code: "display_only_column", sheet: "Kennzahlen", column: "Formel", params: {} },
        { code: "display_only_column", sheet: "Kennzahlen", column: "Daten", params: {} },
      ]);
      expect(seen.rows.map((row) => [row.action, row.element, row.issues])).toEqual([
        ["new", "measure:verfuegbarkeit", []],
        ["new", "measure:tickets", []],
      ]);
      expect(seen).toMatchObject({ operations: 2, canSubmit: true });
      expect(seen.plan?.files).toEqual([{ path: "departments/it/it.c4v", change: "modified" }]);

      const committed = await commit(server.app, { cookie }, "scenario/soll", seen, file);
      expect(committed.status).toBe(200);
      const result = CommitImportResponse.parse(committed.body);
      const after = (await server.app.models.getCompiled(result.commit))?.result.model.elements;
      expect(after?.["measure:verfuegbarkeit"]).toMatchObject({
        department: "org:it",
        unit: "%",
        direction: "up",
        description: "Anteil der Betriebszeit.",
      });
      expect(after?.["measure:tickets"]).toMatchObject({ department: "org:it", direction: "down" });

      // The same file onto main as one proposal of its two operations.
      const proposed = await propose(server.app, { cookie }, "main", main, file);
      expect(proposed.status).toBe(201);
      const proposal = ProposalSummary.parse(proposed.body);
      expect(proposal).toMatchObject({ origin: "import", target: "main" });
      const stored = await server.db
        .select()
        .from(proposalOperations)
        .where(eq(proposalOperations.number, proposal.number));
      expect(
        stored.map((row) => (row.operations as readonly { op: string }[]).map(({ op }) => op)),
      ).toEqual([["addMeasure", "addMeasure"]]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "the fields sheet: fields with types, keys, references and code lists in one commit or one proposal; an empty cell leaves the value",
    async () => {
      const { server, main } = await serverOn();
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const header = ["Datenobjekt", "Gruppe", "ID", "Feld", "Typ", "Schlüsselfeld"];
      const file = xlsx([
        {
          name: "Felder",
          data: table([
            [...header, "Verweist auf", "Einheit", "Codeliste"],
            [
              "material",
              "Dispositionsdaten",
              "",
              "Dispositionsverfahren",
              "Code",
              "",
              "",
              "",
              "PD = Plangesteuert, VB",
            ],
            ["material", "dispo", "nummer", "Materialnummer", "text", "ja", "", "", ""],
            // Transaction data the Stammdaten sheet of the same file declares.
            ["Ausgangsrechnung", "", "", "Rechnungsnummer", "", "ja", "", "", ""],
            ["Ausgangsrechnung", "", "", "Artikel", "", "", "Materialstamm", "", ""],
            ["Ausgangsrechnung", "", "", "Nettowert", "Betrag", "", "", "EUR", ""],
          ]),
        },
        {
          name: "Stammdaten",
          data: table([
            ["Stammdaten", "Art", "ERP"],
            ["Ausgangsrechnung", "Bewegungsdaten", "L"],
          ]),
        },
      ]);
      const seen = ImportPreview.parse(
        (await preview(server.app, { cookie }, "scenario/soll", file)).body,
      );
      expect(seen.sheets).toEqual([
        { name: "Stammdaten", kind: "masterData", rows: 1 },
        { name: "Felder", kind: "fields", rows: 5 },
      ]);
      expect(seen.rows.map((row) => [row.action, row.element, row.issues])).toEqual([
        ["new", "data:ausgangsrechnung", []],
        ["new", "field:material.dispositionsverfahren", []],
        ["new", "field:material.nummer", []],
        ["new", "field:ausgangsrechnung.rechnungsnummer", []],
        ["new", "field:ausgangsrechnung.artikel", []],
        ["new", "field:ausgangsrechnung.nettowert", []],
      ]);
      expect(seen).toMatchObject({ operations: 6, canSubmit: true });
      expect(seen.plan?.files).toEqual([{ path: MASTER_DATA, change: "modified" }]);

      const committed = await commit(server.app, { cookie }, "scenario/soll", seen, file);
      expect(committed.status).toBe(200);
      const result = CommitImportResponse.parse(committed.body);
      const after = (await server.app.models.getCompiled(result.commit))?.result.model.elements;
      expect(after?.["field:material.dispositionsverfahren"]).toMatchObject({
        group: "data:material.dispo",
        type: "code",
        values: [{ code: "PD", label: "Plangesteuert" }, { code: "VB" }],
      });
      expect(after?.["field:material.nummer"]).toMatchObject({ keyField: true, type: "text" });
      expect(after?.["field:ausgangsrechnung.artikel"]).toMatchObject({
        references: "data:material",
      });
      expect(after?.["field:ausgangsrechnung.nettowert"]).toMatchObject({
        type: "amount",
        unit: "EUR",
      });

      // On the new head: empty cells leave type, key and code list; a filled meaning is set.
      const again = xlsx([
        {
          name: "Felder",
          data: table([
            [...header, "Codeliste", "Bedeutung"],
            [
              "material",
              "dispo",
              "dispositionsverfahren",
              "Dispositionsverfahren",
              "",
              "",
              "PD",
              "Wie disponiert wird.",
            ],
          ]),
        },
      ]);
      const next = ImportPreview.parse(
        (await preview(server.app, { cookie }, "scenario/soll", again)).body,
      );
      expect(
        next.rows.map((row) => [row.action, row.changes.map((change) => change.field)]),
      ).toEqual([["changed", ["description"]]]);
      expect(next).toMatchObject({ operations: 1, canSubmit: true });

      // The first file onto main as one proposal of its six operations.
      const proposed = await propose(server.app, { cookie }, "main", main, file);
      expect(proposed.status).toBe(201);
      const proposal = ProposalSummary.parse(proposed.body);
      expect(proposal).toMatchObject({ origin: "import", target: "main" });
      const stored = await server.db
        .select()
        .from(proposalOperations)
        .where(eq(proposalOperations.number, proposal.number));
      expect(
        stored.map((row) => (row.operations as readonly { op: string }[]).map(({ op }) => op)),
      ).toEqual([
        ["addTransactionData", "addField", "addField", "addField", "addField", "addField"],
      ]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "the tables sheet: a raw schema export with the request's system in one commit or one proposal; unmapped rows are counted",
    async () => {
      const { server, main } = await serverOn();
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const lines = [
        "TABLE_CATALOG;TABLE_SCHEMA;TABLE_NAME;COLUMN_NAME;DATA_TYPE;IS_KEY",
        "ERPDB;dbo;MARA;MATNR;NVARCHAR(18);YES",
        "ERPDB;dbo;MARA;MTART;NVARCHAR(4);NO",
        "ERPDB;dbo;MARC;MATNR;NVARCHAR(18);YES",
        "ERPDB;dbo;MARC;WERKS;NVARCHAR(4);YES",
      ];
      const file = fileOf(new TextEncoder().encode(`${lines.join("\r\n")}\r\n`), "spalten.csv");
      const system = "element:erp";
      const seen = ImportPreview.parse(
        (await post(server.app, { cookie }, url("main", "/preview"), { file, system })).body,
      );
      expect(seen.sheets.map((sheet) => [sheet.kind, sheet.rows])).toEqual([["tables", 4]]);
      expect(seen.infos).toContainEqual({
        code: "unmapped_rows",
        sheet: seen.sheets[0]?.name,
        params: { count: 1 },
      });
      expect(seen.rows.map((row) => [row.row, row.action, row.element, row.operations])).toEqual([
        [2, "new", "schema:erp_dbo.mara.matnr", 2],
        [4, "new", "schema:erp_dbo.marc.matnr", 1],
        [5, "new", "schema:erp_dbo.marc.werks", 0],
      ]);
      expect(seen).toMatchObject({ operations: 3, canSubmit: true });
      expect(seen.plan?.files).toEqual([{ path: "catalog/schemas/erp.c4v", change: "added" }]);

      // Without the system the export names no schema; an ID that is no element key is refused.
      const none = ImportPreview.parse(
        (await post(server.app, { cookie }, url("main", "/preview"), { file })).body,
      );
      expect(none.rows.map((row) => row.issues[0]?.code)).toEqual([
        "missing_required",
        "missing_required",
        "missing_required",
      ]);
      expect(none).toMatchObject({ operations: 0, plan: null });
      const bad = await post(server.app, { cookie }, url("main", "/preview"), {
        file,
        system: "erp",
      });
      expect([bad.status, bad.body.code]).toEqual([400, "bad_request"]);

      const committed = await post(server.app, { cookie }, url("scenario/soll", ""), {
        file,
        system,
        expectedHead: seen.baseCommit,
        planHash: seen.plan?.planHash,
      });
      expect(committed.status).toBe(200);
      const result = CommitImportResponse.parse(committed.body);
      expect(result.operations).toBe(3);
      const after = (await server.app.models.getCompiled(result.commit))?.result.model.elements;
      expect(after?.["schema:erp_dbo"]).toMatchObject({
        name: "dbo",
        system: "element:erp",
        database: "ERPDB",
      });
      expect(after?.["schema:erp_dbo.marc.werks"]).toMatchObject({
        name: "WERKS",
        keyColumn: true,
        datatype: "NVARCHAR(4)",
      });

      const proposed = await post(server.app, { cookie }, url("main", "/proposals"), {
        file,
        system,
        base: main,
        title: "Tabellen des ERP",
      });
      expect(proposed.status).toBe(201);
      const proposal = ProposalSummary.parse(proposed.body);
      expect(proposal).toMatchObject({ origin: "import", target: "main" });
      const stored = await server.db
        .select()
        .from(proposalOperations)
        .where(eq(proposalOperations.number, proposal.number));
      expect(
        stored.map((row) => (row.operations as readonly { op: string }[]).map(({ op }) => op)),
      ).toEqual([["addSchema", "addTable", "addTable"]]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "KeyUsers, viewers, interview grants, MCP and the interview get 403; a propose token only proposes",
    async () => {
      const { server, main } = await serverOn();
      const expert = await sessionFor(server, [{ role: "expert" }]);
      const keyuser = await sessionFor(server, [{ role: "keyuser", department: "it" }]);
      const viewer = await sessionFor(server, [{ role: "viewer" }]);
      // An ADR-0017 invitee has no role: the routes admit no grants.
      const invitee = await sessionFor(server, []);
      for (const { cookie } of [keyuser, viewer, invitee]) {
        const seen = await preview(server.app, { cookie }, "main");
        expect([seen.status, seen.body.code]).toEqual([403, "forbidden"]);
        const proposed = await propose(server.app, { cookie }, "main", main);
        expect([proposed.status, proposed.body.code]).toEqual([403, "forbidden"]);
      }

      // The service refuses every transport but REST and every principal below Expert.
      const refusal = async (role: "expert" | "keyuser" | null, transport: Transport) => {
        const userId = await userWith(server, role === null ? [] : [{ role }]);
        const principal = principalFromAuth(
          {
            userId,
            role,
            departments: role === "keyuser" ? ["it"] : [],
            grants:
              role === null ? [{ actions: ["read", "propose"], department: "it", transport }] : [],
          },
          transport,
        );
        const thrown = await previewImport(
          {
            models: server.app.models,
            proposals: server.app.proposals,
            limits: { maxBytes: 1 << 24, maxFiles: 2000 },
            readImport: async () => {
              throw new Error("no file is read before the caller is checked");
            },
          },
          { principal, transport, ref: "main", file: { name: "x.xlsx", data: SAMPLE } },
        ).then(
          () => null,
          (error: unknown) => error,
        );
        expect(thrown).toBeInstanceOf(ApiProblem);
        return [(thrown as ApiProblem).code, (thrown as ApiProblem).details];
      };
      expect(await refusal("expert", "mcp")).toEqual(["forbidden", { reason: "transport" }]);
      expect(await refusal("expert", "interview")).toEqual(["forbidden", { reason: "transport" }]);
      expect(await refusal(null, "interview")).toEqual(["forbidden", { reason: "transport" }]);
      expect(await refusal(null, "rest")).toEqual(["forbidden", { reason: "role" }]);
      expect(await refusal("keyuser", "rest")).toEqual(["forbidden", { reason: "role" }]);

      // A [read, propose] token previews and proposes, and may not commit.
      const { token } = await createApiToken(server.db, {
        userId: expert.userId,
        name: "propose",
        expiresInDays: 1,
        scopes: ["read", "propose"],
      });
      const bearer = { authorization: `Bearer ${token}` };
      const seen = ImportPreview.parse((await preview(server.app, bearer, "main")).body);
      const committed = await commit(server.app, bearer, "main", seen);
      expect([committed.status, committed.body.code, committed.body.details]).toEqual([
        403,
        "forbidden",
        { scope: "commit" },
      ]);
      expect(await server.app.models.resolve("main")).toBe(main);
      const proposed = await propose(server.app, bearer, "main", main);
      expect([proposed.status, proposed.body.origin]).toEqual([201, "import"]);
      expect((await server.db.select().from(proposals)).map((row) => row.origin)).toEqual([
        "import",
      ]);
    },
    UPLOAD_TIMEOUT,
  );
});

test("while too many others are read, the answer says to try again", async () => {
  const { repoPath, workspace } = await seeded().copy();
  const readImport = async () => {
    throw new ApiProblem("service_unavailable", "The reader of imported files is unavailable", {
      dependency: "import_reader",
      reason: "overloaded",
      retryable: true,
    });
  };
  const server = await startServer({ config: { repoPath }, deps: { workspace, readImport } });
  const { cookie } = await sessionFor(server, [{ role: "expert" }]);
  const answer = await preview(server.app, { cookie }, "main");
  expect([answer.status, answer.body.code, answer.body.details?.retryable]).toEqual([
    503,
    "service_unavailable",
    true,
  ]);
});
