import {
  API_ERROR_CODES,
  API_ERROR_STATUS,
  CommitImportRequest,
  CommitImportResponse,
  FIELD_SHEET_COLUMNS,
  IGNORED_SHEET_REASONS,
  IMPORT_INFO_CODES,
  IMPORT_ISSUE_CODES,
  IMPORT_LIMITS,
  IMPORT_ROW_ACTIONS,
  IMPORT_SHEET_KINDS,
  IMPORT_TEMPLATE_STARTERS,
  ImportOperationLimitDetails,
  ImportPreview,
  ImportRowPreview,
  ImportTargetParams,
  ImportTemplateQuery,
  INVALID_IMPORT_REASONS,
  InvalidImportDetails,
  MEASURE_BUSINESS_COLUMNS,
  MEASURE_DISPLAY_ONLY_COLUMNS,
  MEASURE_SHEET_COLUMNS,
  PreviewImportRequest,
  PreviewLocalImportRequest,
  ProposeImportRequest,
  ProposeLocalImportRequest,
  parseRequest,
  ROUTES,
  TABLE_SHEET_COLUMNS,
} from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";

const FILE = { name: "inventar.xlsx", data: "UEsDBA==" };
const HEAD = "a".repeat(40);

describe("import file problems", () => {
  test("invalid_import is a 422 with the closed reasons, no_known_headers appended", () => {
    expect(API_ERROR_CODES).toContain("invalid_import");
    expect(API_ERROR_STATUS.invalid_import).toBe(422);
    expect(INVALID_IMPORT_REASONS).toEqual([
      "unsupported_format",
      "encrypted",
      "empty",
      "too_many_rows",
      "no_known_headers",
    ]);
    expect(IMPORT_LIMITS.maxRows).toBe(1000);
  });

  test("details carry the reason and, for too_many_rows, the sheet and the limit", () => {
    expect(InvalidImportDetails.safeParse({ reason: "encrypted" }).success).toBe(true);
    expect(
      InvalidImportDetails.safeParse({ reason: "too_many_rows", sheet: "Systeme", maxRows: 1000 })
        .success,
    ).toBe(true);
    expect(InvalidImportDetails.safeParse({ reason: "no_such_reason" }).success).toBe(false);
    expect(InvalidImportDetails.safeParse({ reason: "too_many_rows", maxRows: 0 }).success).toBe(
      false,
    );
  });
});

describe("import preview and submit", () => {
  test("the closed lists: sheet kinds in applied order, row actions, issue and info codes", () => {
    // The capability map is applied after the catalog: its "supported by" names systems;
    // the Kennzahlenhandbuch after it.
    expect(IMPORT_SHEET_KINDS).toEqual([
      "systems",
      "masterData",
      "interfaces",
      "capabilities",
      "measures",
      // The fields, after the Stammdaten objects they name.
      "fields",
      // The physical tables and columns, after the fields their "Bildet ab" names.
      "tables",
    ]);
    expect(IMPORT_ROW_ACTIONS).toEqual(["new", "changed", "unchanged", "skipped"]);
    // ADR-0032's list, then the codes appended to it.
    expect(IMPORT_ISSUE_CODES).toEqual([
      "missing_required",
      "invalid_id",
      "invalid_value",
      "too_long",
      "unknown_reference",
      "ambiguous_name",
      "wrong_kind",
      "duplicate_row",
      "mixed_groups",
      "leading_count",
      "leading_changed",
      "planner_failed",
      "endpoint_changed",
      "origin_changed",
      "local_changed",
      "parent_changed",
      // The import never moves a KPI to another department.
      "department_changed",
      // The import never changes a field's group, type, key or references.
      "field_changed",
      // The import never moves a schema, never un-keys or re-points a column.
      "schema_changed",
      "column_changed",
    ]);
    expect(IMPORT_INFO_CODES).toEqual([
      "unknown_column",
      "ignored_sheet",
      "local_name",
      "same_name",
      "catalog_column",
      // The organization a systems sheet names, a capability's name, an empty main.
      "new_department",
      "new_site",
      "new_workspace",
      // The Kennzahlenhandbuch's data-link columns, a KPI's name the import keeps.
      "display_only_column",
      "name_kept",
      // The tables sheet's unmapped rows, a physical name the import keeps.
      "unmapped_rows",
      "physical_name_kept",
    ]);
    expect(IMPORT_LIMITS.maxOperations).toBe(500);
  });

  test("the Kennzahlenhandbuch's column ids: the business columns, then the display-only data links", () => {
    expect(MEASURE_BUSINESS_COLUMNS).toEqual([
      "id",
      "name",
      "department",
      "description",
      "unit",
      "direction",
      "target",
      "aliases",
      "caveats",
      "questions",
    ]);
    expect(MEASURE_DISPLAY_ONLY_COLUMNS).toEqual([
      "from",
      "aggregation",
      "time",
      "overTime",
      "by",
      "where",
      "formula",
      "reports",
      "data",
    ]);
    expect(MEASURE_SHEET_COLUMNS).toEqual([
      ...MEASURE_BUSINESS_COLUMNS,
      ...MEASURE_DISPLAY_ONLY_COLUMNS,
    ]);
    // A department's import of local tools ignores the handbook: an Expert imports it.
    expect(IGNORED_SHEET_REASONS).toEqual([
      "hidden",
      "no_known_headers",
      "duplicate_kind",
      "catalog_only",
      "experts_only",
    ]);
    expect(IMPORT_LIMITS.maxExcludedRows).toBe(IMPORT_SHEET_KINDS.length * IMPORT_LIMITS.maxRows);
  });

  test("the fields sheet's column ids, in the template's order", () => {
    expect(FIELD_SHEET_COLUMNS).toEqual([
      "object",
      "group",
      "id",
      "name",
      "type",
      "key",
      "references",
      "unit",
      "values",
      "description",
      "aliases",
      "caveats",
    ]);
  });

  test("the tables sheet's column ids, in the template's order", () => {
    expect(TABLE_SHEET_COLUMNS).toEqual([
      "id",
      "system",
      "database",
      "schema",
      "table",
      "tableId",
      "column",
      "columnId",
      "datatype",
      "key",
      "maps",
      "description",
    ]);
  });

  test("the catalog import's requests may name the tables sheet's system; a department's may not", () => {
    const file = { name: "tabellen.csv", data: "YQ==" };
    expect(PreviewImportRequest.safeParse({ file, system: "element:erp.db" }).success).toBe(true);
    expect(PreviewImportRequest.safeParse({ file, system: "erp.db" }).success).toBe(false);
    expect(PreviewImportRequest.safeParse({ file, system: "data:kunde" }).success).toBe(false);
    expect(PreviewImportRequest.safeParse({ file, content: "tables" }).success).toBe(true);
    // A KeyUser's import of local tools reads systems and interfaces only.
    const department = "org:vertrieb";
    expect(
      PreviewLocalImportRequest.safeParse({ file, department, system: "element:erp" }).success,
    ).toBe(false);
    expect(
      PreviewLocalImportRequest.safeParse({ file, department, content: "tables" }).success,
    ).toBe(false);
  });

  test("the routes: Experts over REST, not grantAware, preview read, commit commit, propose propose", () => {
    const routes = [ROUTES.previewImport, ROUTES.commitImport, ROUTES.proposeImport];
    expect(routes.map((route) => [route.method, route.path, route.role, route.tokenScope])).toEqual(
      [
        ["POST", "/api/v1/refs/:ref/import/preview", "expert", "read"],
        ["POST", "/api/v1/refs/:ref/import", "expert", "commit"],
        ["POST", "/api/v1/refs/:ref/import/proposals", "expert", "propose"],
      ],
    );
    for (const route of routes) expect("grantAware" in route).toBe(false);
    expect(ROUTES.commitImport.errors).toContain("ref_changed");
  });

  test("a department's import of local tools: KeyUsers over REST, preview read, propose only", () => {
    const routes = [ROUTES.previewLocalImport, ROUTES.proposeLocalImport];
    expect(routes.map((route) => [route.method, route.path, route.role, route.tokenScope])).toEqual(
      [
        ["POST", "/api/v1/refs/:ref/import/local/preview", "keyuser", "read"],
        ["POST", "/api/v1/refs/:ref/import/local/proposals", "keyuser", "propose"],
      ],
    );
    for (const route of routes) expect("grantAware" in route).toBe(false);
    expect(
      PreviewLocalImportRequest.safeParse({ file: FILE, department: "org:einkauf" }).success,
    ).toBe(true);
    // No Stammdaten (the catalog's), no department missing, no commit fields.
    expect(
      PreviewLocalImportRequest.safeParse({
        file: FILE,
        department: "org:einkauf",
        content: "masterData",
      }).success,
    ).toBe(false);
    expect(PreviewLocalImportRequest.safeParse({ file: FILE }).success).toBe(false);
    expect(
      ProposeLocalImportRequest.safeParse({
        file: FILE,
        department: "org:einkauf",
        base: HEAD,
        title: "Werkzeuge",
      }).success,
    ).toBe(true);
    expect(
      ProposeLocalImportRequest.safeParse({
        file: FILE,
        department: "einkauf",
        base: HEAD,
        title: "Werkzeuge",
      }).success,
    ).toBe(false);
  });

  test("an import targets main or a scenario, never a proposal ref or a tag", () => {
    expect(ImportTargetParams.safeParse({ ref: "main" }).success).toBe(true);
    expect(ImportTargetParams.safeParse({ ref: "scenario/soll-2027" }).success).toBe(true);
    expect(ImportTargetParams.safeParse({ ref: "proposal/3" }).success).toBe(false);
    expect(ImportTargetParams.safeParse({ ref: "snapshot/ist" }).success).toBe(false);
  });

  test("requests send the file again; the origin and the limit are never the client's", () => {
    expect(PreviewImportRequest.safeParse({ file: FILE }).success).toBe(true);
    expect(
      PreviewImportRequest.safeParse({
        file: { name: "systeme.csv", data: "SUQ7TmFtZQ==" },
        content: "systems",
        excludedRows: [{ sheet: "systeme", row: 4 }],
      }).success,
    ).toBe(true);
    expect(PreviewImportRequest.safeParse({ file: { ...FILE, data: "not base64!" } }).success).toBe(
      false,
    );
    expect(PreviewImportRequest.safeParse({ file: FILE, content: "processes" }).success).toBe(
      false,
    );
    expect(PreviewImportRequest.safeParse({ file: FILE, origin: "form" }).success).toBe(false);
    expect(PreviewImportRequest.safeParse({ file: FILE, maxOperations: 5000 }).success).toBe(false);
    expect(
      CommitImportRequest.safeParse({ file: FILE, expectedHead: HEAD, planHash: "h".repeat(64) })
        .success,
    ).toBe(true);
    expect(CommitImportRequest.safeParse({ file: FILE, expectedHead: HEAD }).success).toBe(false);
    expect(
      ProposeImportRequest.safeParse({ file: FILE, base: HEAD, title: "Systeminventar" }).success,
    ).toBe(true);
    const parsed = parseRequest(ROUTES.proposeImport, {
      params: { ref: "proposal/2" },
      body: { file: FILE, base: HEAD, title: "x" },
    });
    expect(parsed.success).toBe(false);
  });

  test("a preview row names sheet, row and column for every issue", () => {
    const issue = {
      code: "unknown_reference",
      sheet: "Schnittstellen",
      row: 7,
      column: "Ziel",
      params: { value: "XYZ" },
    };
    const row = {
      sheet: "Schnittstellen",
      kind: "interfaces",
      row: 7,
      name: "MES → XYZ",
      action: "skipped",
      excluded: false,
      changes: [],
      issues: [issue],
      infos: [],
      operations: 0,
    };
    expect(ImportRowPreview.safeParse(row).success).toBe(true);
    const { column: _column, ...withoutColumn } = issue;
    expect(ImportRowPreview.safeParse({ ...row, issues: [withoutColumn] }).success).toBe(false);
    const preview = {
      format: "csv",
      csv: { delimiter: ";", encoding: "windows-1252" },
      baseCommit: HEAD,
      sheets: [{ name: "Schnittstellen", kind: "interfaces", rows: 1 }],
      rows: [row],
      infos: [],
      operations: 0,
      maxOperations: 500,
      plan: null,
      canSubmit: false,
    };
    expect(ImportPreview.safeParse(preview).success).toBe(true);
    expect(ImportPreview.safeParse({ ...preview, maxOperations: 50 }).success).toBe(false);
  });

  test("an empty main: the preview and the commit carry no base commit", () => {
    const preview = {
      format: "xlsx",
      baseCommit: null,
      sheets: [{ name: "Fähigkeiten", kind: "capabilities", rows: 0 }],
      rows: [],
      infos: [
        {
          code: "new_workspace",
          sheet: "",
          params: { company: "Muster GmbH", file: "catalog/organization.c4v" },
        },
      ],
      operations: 0,
      maxOperations: 500,
      plan: null,
      canSubmit: false,
    };
    expect(ImportPreview.safeParse(preview).success).toBe(true);
    const commit = { file: FILE, expectedHead: null, planHash: "a".repeat(64) };
    expect(CommitImportRequest.safeParse(commit).success).toBe(true);
    expect(CommitImportRequest.safeParse({ file: FILE, planHash: "a".repeat(64) }).success).toBe(
      false,
    );
    expect(
      CommitImportResponse.safeParse({ ref: "main", commit: HEAD, parent: null, operations: 3 })
        .success,
    ).toBe(true);
    // A proposal needs a commit to stand on.
    expect(
      ProposeImportRequest.safeParse({ file: FILE, base: null, title: "Import" }).success,
    ).toBe(false);
  });

  test("the template query: a starter capability map as an .xlsx only", () => {
    expect(IMPORT_TEMPLATE_STARTERS).toEqual(["capabilities"]);
    expect(
      ImportTemplateQuery.safeParse({ format: "xlsx", locale: "de", starter: "capabilities" })
        .success,
    ).toBe(true);
    expect(
      ImportTemplateQuery.safeParse({ format: "csv", content: "capabilities", locale: "en" })
        .success,
    ).toBe(true);
    expect(
      ImportTemplateQuery.safeParse({
        format: "csv",
        content: "capabilities",
        locale: "en",
        starter: "capabilities",
      }).success,
    ).toBe(false);
    expect(
      ImportTemplateQuery.safeParse({ format: "xlsx", locale: "de", starter: "systems" }).success,
    ).toBe(false);
  });

  test("the operation limit's details name the limit and the count", () => {
    const details = { limit: "maxOperations", maxOperations: 500, operations: 612 };
    expect(ImportOperationLimitDetails.safeParse(details).success).toBe(true);
    expect(ImportOperationLimitDetails.safeParse({ ...details, maxOperations: 600 }).success).toBe(
      false,
    );
  });
});
