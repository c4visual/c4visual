import { type ImportInfo, INVALID_IMPORT_REASONS, type UserRole } from "@c4visual/api-contract";
import { getResources, locales } from "@c4visual/i18n";
import { describe, expect, test } from "vitest";
import { canImport } from "../src/features/import/access";
import { changedPreview, importProblem } from "../src/features/import/errors";
import { importFormat, requestFileName } from "../src/features/import/file";
import {
  canToggle,
  changeValueText,
  hasTablesSheet,
  importProposalTitle,
  infoKey,
  issueKey,
  isTaken,
  messageParams,
  submitBlock,
  tableSystemOptions,
  withRowTaken,
} from "../src/features/import/rows";
import { starterUrl, templateUrl } from "../src/features/import/templates";
import { ApiRequestError } from "../src/lib/api";
import { descriptionPreview } from "./edit-fixtures";
import { importPreview, SAMPLE_ROWS, SCHEMA_MODEL, schemaExportPreview } from "./import-fixtures";
import { REF_ERROR } from "./review-fixtures";

// The import dialog's rules without React: who gets it, the rows, the gate's reason, the
// texts of params and the refusals.

function refused(
  code: ConstructorParameters<typeof ApiRequestError>[0],
  status: number,
  details?: unknown,
) {
  return new ApiRequestError(code, status, code, details);
}

describe("canImport", () => {
  test.each<[UserRole | null, string, "management" | "keyuser" | "expert", boolean]>([
    ["expert", "main", "expert", true],
    ["admin", "scenario/erp-2027", "expert", true],
    ["expert", "main", "keyuser", false],
    ["admin", "main", "management", false],
    ["keyuser", "main", "expert", false],
    ["viewer", "main", "expert", false],
    [null, "main", "expert", false],
    ["expert", "proposal/12", "expert", false],
    ["expert", "snapshot/ist-2026-q4", "expert", false],
    ["expert", "0123456789abcdef0123456789abcdef01234567", "expert", false],
  ])("%s on %s in %s mode: %s", (role, ref, audience, expected) => {
    expect(canImport(role, ref, audience)).toBe(expected);
  });
});

describe("files", () => {
  test("the format by extension; anything else goes to the server", () => {
    expect(importFormat("Systeme.XLSX")).toBe("xlsx");
    expect(importFormat("liste.csv")).toBe("csv");
    expect(importFormat("alt.xls")).toBe("xls");
    expect(importFormat("tabelle.ods")).toBe("ods");
    expect(importFormat("alt.xlsb")).toBeUndefined();
  });

  test("a long name keeps its extension within 255 characters", () => {
    const name = `${"x".repeat(300)}.csv`;
    expect(requestFileName(name)).toHaveLength(255);
    expect(requestFileName(name).endsWith(".csv")).toBe(true);
    expect(requestFileName("kurz.xlsx")).toBe("kurz.xlsx");
  });
});

describe("rows", () => {
  const [added, changed, same, skipped] = SAMPLE_ROWS;

  test("only rows that plan something, or unticked ones, can change their checkbox", () => {
    expect([added, changed, same, skipped].map((row) => row && canToggle(row))).toEqual([
      true,
      true,
      false,
      false,
    ]);
    const unticked = {
      ...(changed as NonNullable<typeof changed>),
      action: "skipped" as const,
      excluded: true,
    };
    expect(canToggle(unticked)).toBe(true);
    expect(isTaken(unticked)).toBe(false);
    expect(isTaken(changed as NonNullable<typeof changed>)).toBe(true);
  });

  test("unticking adds a row once, ticking removes it", () => {
    const one = withRowTaken([], { sheet: "Systeme", row: 3 }, false);
    expect(one).toEqual([{ sheet: "Systeme", row: 3 }]);
    const two = withRowTaken(one, { sheet: "Systeme", row: 3 }, false);
    expect(two).toEqual(one);
    const both = withRowTaken(two, { sheet: "Schnittstellen", row: 3 }, false);
    expect(withRowTaken(both, { sheet: "Systeme", row: 3 }, true)).toEqual([
      { sheet: "Schnittstellen", row: 3 },
    ]);
  });

  test("params and values read element keys as DSL paths", () => {
    expect(
      messageParams({
        sheet: "Stammdaten",
        column: "MES",
        params: {
          element: "data:artikel.stamm",
          current: "element:erp, element:plm",
          value: "element:mes",
          elements: ["element:erp", "element:erp.pps"],
          count: 2,
        },
      }),
    ).toEqual({
      sheet: "Stammdaten",
      column: "MES",
      element: "artikel.stamm",
      current: "erp, plm",
      value: "mes",
      elements: "erp, erp.pps",
      count: 2,
    });
    expect(changeValueText(["element:erp", "element:crm"])).toBe("erp, crm");
    expect(changeValueText("proALPHA")).toBe("proALPHA");
  });

  test("an ignored sheet's note by its reason", () => {
    const info = (reason: string): ImportInfo => ({
      code: "ignored_sheet",
      sheet: "Anleitung",
      params: { reason },
    });
    expect(infoKey(info("no_known_headers"))).toBe("import.info.ignored_sheet_no_known_headers");
    expect(infoKey(info("other"))).toBe("import.info.ignored_sheet");
    expect(infoKey({ code: "unknown_column", sheet: "Systeme", column: "Farbe", params: {} })).toBe(
      "import.info.unknown_column",
    );
  });

  test("the proposal's title fits ProposalTitle", () => {
    expect(importProposalTitle("Import aus systeme.xlsx")).toBe("Import aus systeme.xlsx");
    const long = importProposalTitle(`Import aus ${"x".repeat(200)}.xlsx`);
    expect(long).toHaveLength(120);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("submitBlock", () => {
  test("none while the preview can be submitted", () => {
    expect(submitBlock(importPreview())).toBeUndefined();
  });

  test("introduced errors are counted (warnings do not block)", () => {
    const preview = importPreview({
      plan: descriptionPreview({ introduced: [REF_ERROR], canSubmit: false }),
      canSubmit: false,
    });
    expect(submitBlock(preview)).toEqual({ kind: "introduced", count: 1 });
  });

  test("plan null: nothing to plan, or more than the limit", () => {
    expect(submitBlock(importPreview({ operations: 0, plan: null, canSubmit: false }))).toEqual({
      kind: "nothing",
    });
    expect(submitBlock(importPreview({ operations: 501, plan: null, canSubmit: false }))).toEqual({
      kind: "tooMany",
      count: 501,
      max: 500,
    });
  });
});

describe("importProblem", () => {
  test("each invalid_import reason has its own text in both languages", () => {
    const keys = INVALID_IMPORT_REASONS.map(
      (reason) => importProblem(refused("invalid_import", 422, { reason }), "main").key,
    );
    expect(new Set(keys).size).toBe(INVALID_IMPORT_REASONS.length);
    for (const locale of locales) {
      const errors = getResources(locale, "ui").import.errors as Record<string, string>;
      for (const key of keys) expect(errors[key.replace("import.errors.", "")]).toBeTruthy();
    }
  });

  test("too_many_rows names the sheet and the limit; no_known_headers of a CSV its sheet", () => {
    expect(
      importProblem(
        refused("invalid_import", 422, {
          reason: "too_many_rows",
          sheet: "Systeme",
          maxRows: 1000,
        }),
        "main",
      ),
    ).toEqual({
      key: "import.errors.too_many_rows",
      params: { sheet: "Systeme", maxRows: 1000 },
      replan: false,
    });
    expect(
      importProblem(
        refused("invalid_import", 422, { reason: "no_known_headers", sheet: "x" }),
        "main",
      ).key,
    ).toBe("import.errors.no_known_headers_sheet");
  });

  test("413: the file's size, or the operations of a submit", () => {
    expect(
      importProblem(
        refused("payload_too_large", 413, {
          limit: "maxBytes",
          maxBytes: 20 * 1024 * 1024,
          maxFiles: 500,
        }),
        "main",
      ),
    ).toMatchObject({ key: "import.errors.tooLargeBytes", params: { max: 20 } });
    expect(
      importProblem(
        refused("payload_too_large", 413, {
          limit: "maxOperations",
          maxOperations: 500,
          operations: 612,
        }),
        "main",
      ),
    ).toMatchObject({ key: "import.errors.tooManyOperations", params: { count: 612, max: 500 } });
  });

  test("a moved ref without a new preview, or a base off the history, asks to check again", () => {
    expect(importProblem(refused("ref_changed", 409), "main")).toMatchObject({ replan: true });
    expect(
      importProblem(refused("invalid_changes", 422, { reason: "base-not-on-target" }), "main"),
    ).toMatchObject({ key: "import.errors.refChanged", replan: true });
    expect(importProblem(new Error("boom"), "main").key).toBe("import.errors.readFailed");
  });

  test("changedPreview reads the new preview of a 409 ref_changed only", () => {
    const preview = importPreview();
    expect(changedPreview(refused("ref_changed", 409, { preview }))).toEqual(preview);
    expect(changedPreview(refused("ref_changed", 409))).toBeUndefined();
    expect(changedPreview(refused("compile_errors", 422, { preview }))).toBeUndefined();
  });
});

describe("an inventory from zero", () => {
  const issue = (code: "unknown_reference" | "parent_changed", params: Record<string, string>) =>
    ({ code, sheet: "Systeme", row: 2, column: "Verantwortlich", params }) as const;

  test("an unknown department or site reads by its kind, a moved capability by its level", () => {
    expect(issueKey(issue("unknown_reference", { value: "XYZ" }))).toBe(
      "import.issue.unknown_reference",
    );
    for (const kind of ["department", "site", "noCompany"] as const) {
      expect(issueKey(issue("unknown_reference", { value: "versand", kind }))).toBe(
        `import.issue.unknown_reference_${kind}`,
      );
    }
    expect(issueKey(issue("unknown_reference", { value: "x", kind: "other" }))).toBe(
      "import.issue.unknown_reference",
    );
    expect(issueKey(issue("parent_changed", { current: "capability:fertigung" }))).toBe(
      "import.issue.parent_changed",
    );
    expect(issueKey(issue("parent_changed", { current: "" }))).toBe(
      "import.issue.parent_changed_top",
    );
  });

  test("every variant and the new notes have their text in de and en", () => {
    for (const locale of locales) {
      const texts = getResources(locale, "ui").import;
      for (const key of [
        "unknown_reference_department",
        "unknown_reference_site",
        "unknown_reference_noCompany",
        "parent_changed",
        "parent_changed_top",
      ] as const) {
        expect(texts.issue[key], `${locale}:${key}`).toContain("{{column}}");
      }
      for (const key of ["new_department", "new_site", "new_workspace"] as const) {
        expect(texts.info[key], `${locale}:${key}`).toBeTruthy();
      }
    }
  });

  test("the starter capability map is the template route's .xlsx with starter=capabilities", () => {
    expect(starterUrl("main", "de")).toBe(
      "/api/v1/refs/main/import/template?format=xlsx&locale=de&starter=capabilities",
    );
    expect(templateUrl("main", "csv", "capabilities", "en")).toBe(
      "/api/v1/refs/main/import/template?content=capabilities&format=csv&locale=en",
    );
  });
});

describe("the tables sheet's system", () => {
  test("only a preview with a tables sheet names a system", () => {
    expect(hasTablesSheet(importPreview())).toBe(false);
    expect(hasTablesSheet(schemaExportPreview(false))).toBe(true);
  });

  test("the catalog's systems and containers by name, each container after its system", () => {
    expect(tableSystemOptions(SCHEMA_MODEL, "de")).toEqual([
      { key: "element:crm", label: "CRM (crm)" },
      { key: "element:erp", label: "ERP (erp)" },
      { key: "element:erp.db", label: "ERP · ERP-Datenbank (erp.db)" },
    ]);
  });
});
