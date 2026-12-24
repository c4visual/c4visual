import { CommitImportResponse, ImportPreview } from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { readImportFile } from "@c4visual/import";
import type { FastifyInstance } from "fastify";
import { describe, expect, test } from "vitest";
import { table, xlsx } from "../../../packages/import/test/import-fixtures.ts";
import { BRANDING_OFF } from "../src/config.ts";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT } from "./model-fixtures.ts";

// An empty install starts from a spreadsheet (ADR-0032 update 2026-11-14): on a `main`
// without a commit the template downloads (headers and the guide, the starter capability map),
// and an Expert's import is the first commit: `c4visual.json`, the company, and the departments,
// sites, systems and capabilities of the file. A scenario and a proposal still need a commit.

const LIMITS = { maxBytes: 10 * 1024 * 1024, maxFiles: 1000 };

/** An inventory as an IT lead keeps it: owner, sites and "used by" by name, and a capability map. */
const INVENTORY = xlsx([
  {
    name: "Systeme",
    data: table([
      ["Name", "Kategorie", "Hersteller", "Verantwortlich", "Werke", "Genutzt von"],
      ["ERP", "erp", "Beispiel ERP AG", "IT", "Werk A", "Vertrieb, Einkauf"],
      ["CRM", "crm", "", "Vertrieb", "Werk A", "Vertrieb"],
    ]),
  },
  {
    name: "Fähigkeiten",
    data: table([
      ["Fähigkeit", "Übergeordnet", "Unterstützt durch"],
      ["Vertrieb & Service", "", ""],
      ["Auftragsabwicklung", "Vertrieb & Service", "ERP, CRM"],
      ["Ersatzteilverkauf", "Vertrieb & Service", ""],
    ]),
  },
]);

const empty = useSeededRepository([]);
const startServer = useTestServer({ warm: true, compiles: true });

function fileOf(data: Uint8Array, name = "inventar.xlsx") {
  return { name, data: Buffer.from(data).toString("base64") };
}

async function post(app: FastifyInstance, cookie: string, path: string, payload: object) {
  const response = await app.inject({ method: "POST", url: path, headers: { cookie }, payload });
  return { status: response.statusCode, body: response.json() };
}

describe("the import on a main without a commit", () => {
  test(
    "the template downloads: the headers, the guide and the starter capability map",
    async () => {
      const { repoPath, workspace } = await empty().copy();
      const server = await startServer({ config: { repoPath }, deps: { workspace } });
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const get = (url: string) => server.app.inject({ method: "GET", url, headers: { cookie } });

      const template = await get("/api/v1/refs/main/import/template?format=xlsx&locale=de");
      expect(template.statusCode).toBe(200);
      const sheets = readImportFile(
        { name: "vorlage.xlsx", data: new Uint8Array(template.rawPayload) },
        LIMITS,
      ).sheets;
      expect(sheets.map((sheet) => [sheet.name, sheet.rows.length > 1])).toEqual([
        ["Systeme", false],
        ["Schnittstellen", false],
        ["Stammdaten", false],
        ["Fähigkeiten", false],
        ["Kennzahlen", false],
        ["Felder", false],
        ["Tabellen", false],
        ["Anleitung", true],
      ]);
      const csv = await get(
        "/api/v1/refs/main/import/template?format=csv&content=capabilities&locale=en",
      );
      expect(csv.statusCode).toBe(200);
      expect(csv.headers["content-disposition"]).toBe(
        'attachment; filename="c4visual-template-capabilities-main.csv"',
      );

      const starter = await get(
        "/api/v1/refs/main/import/template?format=xlsx&locale=de&starter=capabilities",
      );
      expect(starter.statusCode).toBe(200);
      expect(starter.headers["content-disposition"]).toBe(
        'attachment; filename="c4visual-faehigkeiten-maschinenbau.xlsx"',
      );
      const map = readImportFile(
        { name: "start.xlsx", data: new Uint8Array(starter.rawPayload) },
        LIMITS,
      ).sheets;
      expect(map.map((sheet) => [sheet.name, sheet.rows.length])).toEqual([["Fähigkeiten", 21]]);

      // A scenario that does not exist is still no ref.
      const missing = await get(
        "/api/v1/refs/scenario%2Fnone/import/template?format=xlsx&locale=de",
      );
      expect([missing.statusCode, missing.json().code]).toEqual([404, "ref_not_found"]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "an inventory becomes the first commit: the company, departments, a site, systems and capabilities",
    async () => {
      const { repoPath, workspace } = await empty().copy();
      const server = await startServer({
        config: { repoPath, branding: { ...BRANDING_OFF, name: "Muster Fertigung GmbH" } },
        deps: { workspace },
      });
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);

      const previewed = await post(server.app, cookie, "/api/v1/refs/main/import/preview", {
        file: fileOf(INVENTORY),
      });
      expect(previewed.status, JSON.stringify(previewed.body)).toBe(200);
      const seen = ImportPreview.parse(previewed.body);
      expect(seen.baseCommit).toBeNull();
      expect(seen.plan?.baseCommit).toBeNull();
      expect(seen.infos).toEqual([
        {
          code: "new_workspace",
          sheet: "",
          params: { company: "Muster Fertigung GmbH", file: "catalog/organization.c4v" },
        },
      ]);
      expect(seen.rows.map((row) => [row.sheet, row.action, row.element])).toEqual([
        ["Systeme", "new", "element:erp"],
        ["Systeme", "new", "element:crm"],
        ["Fähigkeiten", "new", "capability:vertrieb_service"],
        ["Fähigkeiten", "new", "capability:auftragsabwicklung"],
        ["Fähigkeiten", "new", "capability:ersatzteilverkauf"],
      ]);
      expect(seen.rows[0]?.infos.map(({ code, params }) => [code, params.value])).toEqual([
        ["new_department", "IT"],
        ["new_department", "Vertrieb"],
        ["new_department", "Einkauf"],
        ["new_site", "Werk A"],
      ]);
      expect(seen.plan?.files).toEqual([
        { path: "c4visual.json", change: "added" },
        { path: "catalog/capabilities.c4v", change: "added" },
        { path: "catalog/organization.c4v", change: "added" },
        { path: "catalog/systems.c4v", change: "added" },
        { path: "departments/einkauf/einkauf.c4v", change: "added" },
        { path: "departments/it/it.c4v", change: "added" },
        { path: "departments/vertrieb/vertrieb.c4v", change: "added" },
      ]);
      // Only the gap of the capability nobody supports: no error, so the import may be written.
      expect(seen.plan?.introduced.filter(({ severity }) => severity === "error")).toEqual([]);
      expect(seen.plan?.resolved.map(({ code }) => code)).toEqual(["C4V-FILE-005"]);
      expect(seen.canSubmit).toBe(true);

      // A proposal needs a commit to stand on; a scenario has none either.
      const proposed = await post(server.app, cookie, "/api/v1/refs/main/import/proposals", {
        file: fileOf(INVENTORY),
        base: "a".repeat(40),
        title: "Inventar",
      });
      expect([proposed.status, proposed.body.code]).toEqual([404, "ref_not_found"]);
      const scenario = await post(
        server.app,
        cookie,
        "/api/v1/refs/scenario%2Fsoll/import/preview",
        { file: fileOf(INVENTORY) },
      );
      expect([scenario.status, scenario.body.code]).toEqual([404, "ref_not_found"]);

      const committed = await post(server.app, cookie, "/api/v1/refs/main/import", {
        file: fileOf(INVENTORY),
        expectedHead: seen.baseCommit,
        planHash: seen.plan?.planHash,
      });
      expect(committed.status, JSON.stringify(committed.body)).toBe(200);
      const written = CommitImportResponse.parse(committed.body);
      expect(written).toMatchObject({ ref: "main", parent: null, operations: seen.operations });

      const head = await workspace.resolve("refs/heads/main");
      expect(head).toBe(written.commit);
      const files = await workspace.readFiles(written.commit);
      expect(files.get("c4visual.json")).toBe(
        '{\n  "dslVersion": "0",\n  "defaultLocale": "de"\n}\n',
      );
      expect(files.get("catalog/organization.c4v")).toContain(
        'company muster_fertigung_gmbh "Muster Fertigung GmbH" {\n  site werk_a "Werk A"\n}',
      );
      expect(files.get("departments/vertrieb/vertrieb.c4v")).toBe(
        'department vertrieb "Vertrieb" { uses erp, crm }\n',
      );
      const result = await compile(files);
      expect(result.diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
      expect(result.model.elements["element:erp"]).toMatchObject({
        owner: "org:it",
        sites: ["org:werk_a"],
        supports: ["capability:auftragsabwicklung"],
      });
      expect(result.model.elements["capability:auftragsabwicklung"]).toMatchObject({
        parent: "capability:vertrieb_service",
      });

      // Importing the file again on the new head plans nothing.
      const again = await post(server.app, cookie, "/api/v1/refs/main/import/preview", {
        file: fileOf(INVENTORY),
      });
      const second = ImportPreview.parse(again.body);
      expect(second.baseCommit).toBe(written.commit);
      expect(second.operations).toBe(0);
      expect(second.rows.every((row) => row.action === "unchanged")).toBe(true);
      expect(second.infos).toEqual([]);

      // The previewed plan stood on the empty main: committing it again answers the new preview.
      const stale = await post(server.app, cookie, "/api/v1/refs/main/import", {
        file: fileOf(INVENTORY),
        expectedHead: null,
        planHash: seen.plan?.planHash,
      });
      expect([stale.status, stale.body.code]).toEqual([422, "invalid_changes"]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "the first commit refuses a different starter workspace hidden behind identical inventory rows",
    async () => {
      const { repoPath, workspace } = await empty().copy();
      const server = await startServer({ config: { repoPath }, deps: { workspace } });
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const german = fileOf(
        xlsx([
          {
            name: "Systeme",
            data: table([
              ["Name", "Kategorie", "Verantwortlich"],
              ["ERP", "erp", "IT"],
            ]),
          },
        ]),
      );
      const english = fileOf(
        xlsx([
          {
            name: "Systems",
            data: table([
              ["Name", "Category", "Owner"],
              ["ERP", "erp", "IT"],
            ]),
          },
        ]),
      );
      const preview = async (file: ReturnType<typeof fileOf>) => {
        const response = await post(server.app, cookie, "/api/v1/refs/main/import/preview", {
          file,
        });
        expect(response.status).toBe(200);
        return ImportPreview.parse(response.body);
      };
      const seen = await preview(german);
      const changed = await preview(english);
      expect(seen.infos[0]).toMatchObject({
        code: "new_workspace",
        params: { company: "Unser Unternehmen" },
      });
      expect(changed.infos[0]).toMatchObject({
        code: "new_workspace",
        params: { company: "Our company" },
      });

      // The rows mean the same, but the generated company and defaultLocale differ. Only the
      // complete previewed change set may be committed, including both starter files.
      const refused = await post(server.app, cookie, "/api/v1/refs/main/import", {
        file: english,
        expectedHead: null,
        planHash: seen.plan?.planHash,
      });
      expect([refused.status, refused.body.code]).toEqual([409, "ref_changed"]);
      expect(await workspace.resolve("refs/heads/main")).toBeNull();
      expect(changed.plan?.planHash).not.toBe(seen.plan?.planHash);

      const committed = await post(server.app, cookie, "/api/v1/refs/main/import", {
        file: english,
        expectedHead: null,
        planHash: changed.plan?.planHash,
      });
      expect(committed.status).toBe(200);
      const files = await workspace.readFiles(committed.body.commit);
      expect(files.get("c4visual.json")).toContain('"defaultLocale": "en"');
      expect(files.get("catalog/organization.c4v")).toContain('company our_company "Our company"');
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "without a brand name the company gets the default name in the file's language; KeyUsers are refused",
    async () => {
      const { repoPath, workspace } = await empty().copy();
      const server = await startServer({ config: { repoPath }, deps: { workspace } });
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const english = xlsx([
        {
          name: "Systems",
          data: table([
            ["Name", "Category", "Owner"],
            ["ERP", "erp", "IT"],
          ]),
        },
      ]);
      const previewed = await post(server.app, cookie, "/api/v1/refs/main/import/preview", {
        file: fileOf(english),
      });
      const seen = ImportPreview.parse(previewed.body);
      expect(seen.infos[0]).toMatchObject({
        code: "new_workspace",
        params: { company: "Our company" },
      });
      const committed = await post(server.app, cookie, "/api/v1/refs/main/import", {
        file: fileOf(english),
        expectedHead: null,
        planHash: seen.plan?.planHash,
      });
      expect(committed.status, JSON.stringify(committed.body)).toBe(200);
      const files = await workspace.readFiles(committed.body.commit);
      expect(files.get("c4visual.json")).toContain('"defaultLocale": "en"');
      expect(files.get("catalog/organization.c4v")).toContain('company our_company "Our company"');

      const keyuser = await sessionFor(server, [{ role: "keyuser", department: "it" }]);
      const refused = await post(server.app, keyuser.cookie, "/api/v1/refs/main/import/preview", {
        file: fileOf(english),
      });
      expect([refused.status, refused.body.code]).toEqual([403, "forbidden"]);
    },
    UPLOAD_TIMEOUT,
  );
});
