import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { ImportSheetKind } from "@c4visual/api-contract";
import {
  type AppliedOperations,
  applyOperations,
  type CompileResult,
  compile,
} from "@c4visual/engine";
import { type ImportRows, type ImportWorkbook, importRows, readImportFile } from "@c4visual/import";
import type { FileSet } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import type { UploadConfig } from "../src/config.ts";
import { translateDemo } from "../src/demo/demo-exchange.ts";
import { readDemoLayer } from "../src/demo/demo-layer.ts";

// The import samples of the demo company: `examples/demo-company-layer/
// import/`, saved by Excel. `systeminventar.xlsx` has the three content sheets with new, changed,
// unchanged and skipped rows; `systeme.csv` is its "Systeme" sheet as Excel's "CSV
// (Trennzeichen-getrennt)" (`;`, Windows-1252). On the demo's `main` (the demo company) and on
// `scenario/soll-2027` each row does exactly what the folder's README says, the plan adds no error
// (two C4V-SYS-002 infos: nobody uses the new systems yet), and importing the file again on the
// result plans nothing. The E2E spec `apps/web/e2e/writes/spreadsheet-import.spec.ts` imports the
// same files in the browser.

const LIMITS: UploadConfig = { maxBytes: 10 * 1024 * 1024, maxFiles: 1000 };

const DEMO_DIR = fileURLToPath(new URL("../../../examples/demo-company-layer/", import.meta.url));
const IMPORT_DIR = new URL("../../../examples/demo-company-layer/import/", import.meta.url);

const XLSX = "systeminventar.xlsx";
const CSV = "systeme.csv";

async function sample(name: string): Promise<ImportWorkbook> {
  return readImportFile({ name, data: await readFile(new URL(name, IMPORT_DIR)) }, LIMITS);
}

function rowsOf(
  model: CompileResult["model"],
  workbook: ImportWorkbook,
  content?: ImportSheetKind,
) {
  return importRows({ model, workbook, content, excluded: new Set(), failed: new Map() });
}

/** Each row as `[sheet, row, element, action]`, in the applied order. */
function actions(rows: ImportRows) {
  return rows.rows.map((row) => [row.sheet, row.row, row.element ?? null, row.action]);
}

/** The README's table of `systeminventar.xlsx`: the sheets in the order the import applies them. */
const XLSX_ROWS = [
  ["Systeme", 2, "element:erp", "unchanged"],
  ["Systeme", 3, "element:crm", "changed"],
  ["Systeme", 4, "element:plm", "unchanged"],
  ["Systeme", 5, "element:wms", "changed"],
  ["Systeme", 6, "element:caq", "new"],
  ["Systeme", 7, "element:pmv", "new"],
  ["Systeme", 8, null, "skipped"],
  ["Stammdaten", 2, "data:lieferant", "unchanged"],
  ["Stammdaten", 3, "data:pruefmerkmal", "new"],
  ["Stammdaten", 4, "data:arbeitsplan", "changed"],
  ["Schnittstellen", 2, "interface:erp_mes_fa", "unchanged"],
  ["Schnittstellen", 3, "interface:erp_dms_belege", "changed"],
  ["Schnittstellen", 4, "interface:erp_caq_pruefauftrag", "new"],
  ["Schnittstellen", 5, "interface:caq_mes_merkmale", "new"],
  ["Schnittstellen", 6, null, "skipped"],
] as const;

/** The two skipped rows: each names its sheet, row and column. */
const SKIPPED = [
  {
    code: "unknown_reference",
    sheet: "Systeme",
    row: 8,
    column: "Verantwortlich",
    // An unknown ID: only a display name creates a department.
    params: { value: "versand", kind: "department" },
  },
  {
    code: "unknown_reference",
    sheet: "Schnittstellen",
    row: 6,
    column: "Quelle",
    params: { value: "etikettendruck" },
  },
];

/** The demo's refs an Expert imports onto: `main` and the Soll scenario. */
async function demoRefs(): Promise<ReadonlyMap<string, FileSet>> {
  const refs = new Map<string, FileSet>();
  for (const step of await readDemoLayer(DEMO_DIR)) {
    if (step.kind === "commit") refs.set(step.ref, step.files);
  }
  return refs;
}

describe.each(["main", "scenario/soll-2027"])("the samples on %s of the demo", (ref) => {
  let files: FileSet;
  let base: CompileResult;
  let rows: ImportRows;
  let applied: AppliedOperations;

  beforeAll(async () => {
    const found = (await demoRefs()).get(ref);
    if (found === undefined) throw new Error(`The demo layer has no commit onto ${ref}`);
    files = found;
    base = await compile(files);
    rows = rowsOf(base.model, await sample(XLSX));
    const result = await applyOperations(files, rows.operations, { base });
    if (!result.ok) throw new Error(`Operation ${result.index} refused: ${result.failure.reason}`);
    applied = result;
  });

  test("the .xlsx: each row Neu, Ändern, Unverändert or Übersprungen; a skip names its column", () => {
    expect(rows.sheets).toEqual([
      { name: "Systeme", kind: "systems", rows: 7 },
      { name: "Stammdaten", kind: "masterData", rows: 3 },
      { name: "Schnittstellen", kind: "interfaces", rows: 5 },
    ]);
    expect(rows.infos).toEqual([]);
    expect(actions(rows)).toEqual(XLSX_ROWS);
    expect(rows.rows.flatMap((row) => row.issues)).toEqual(SKIPPED);
    // "Hersteller: alt → neu"; the LVS row has no ID and is matched by its name.
    expect(rows.rows.find((row) => row.element === "element:crm")?.changes).toEqual([
      { field: "vendor", column: "Hersteller", old: "Beispiel CRM GmbH", new: "Beispiel CRM SE" },
    ]);
    expect(rows.rows.find((row) => row.element === "element:wms")).toMatchObject({
      name: "Lagerverwaltung (LVS)",
      changes: [{ field: "vendor", column: "Hersteller", new: "Beispiel LVS AG" }],
    });
  });

  test("one change of three catalog files without a new error; importing it again plans nothing", async () => {
    expect(rows.operations).toHaveLength(12);
    const changed = [...applied.files.keys()].filter(
      (path) => applied.files.get(path) !== files.get(path),
    );
    expect(changed.sort()).toEqual([
      "catalog/interfaces.c4v",
      "catalog/masterdata.c4v",
      "catalog/systems.c4v",
    ]);
    expect(applied.deleted).toEqual([]);
    expect(applied.renamedKeys).toEqual({});
    // In source order: each new system follows its id neighbour, `pmv` after `plm`
    // and `caq` after `cad`, which stands below `plm` in the demo's systems file.
    expect(applied.introduced.map((d) => [d.code, d.severity, d.target])).toEqual([
      ["C4V-SYS-002", "info", "element:pmv"],
      ["C4V-SYS-002", "info", "element:caq"],
    ]);
    expect(applied.resolved).toEqual([]);

    for (const name of [XLSX, CSV]) {
      const again = rowsOf(applied.result.model, await sample(name));
      expect(again.operations, name).toEqual([]);
      expect(
        again.rows.filter((row) => row.action !== "unchanged").map((row) => [row.row, row.action]),
        name,
      ).toEqual(
        name === XLSX
          ? [
              [8, "skipped"],
              [6, "skipped"],
            ]
          : [[8, "skipped"]],
      );
    }
  });

  test("the .csv: `;` and Windows-1252, its umlauts kept; the rows of the workbook's Systeme sheet", async () => {
    const workbook = await sample(CSV);
    expect(workbook).toMatchObject({ format: "csv", delimiter: ";", encoding: "windows-1252" });
    const csv = rowsOf(base.model, workbook);
    expect(csv.sheets).toEqual([{ name: "systeme", kind: "systems", rows: 7 }]);
    const systems = rows.rows.filter((row) => row.sheet === "Systeme");
    expect(csv.rows.map(({ sheet: _sheet, issues, ...row }) => row)).toEqual(
      systems.map(({ sheet: _sheet, issues, ...row }) => row),
    );
    expect(csv.rows.map((row) => row.name)).toContain("Prüfmittelverwaltung");
    expect(csv.operations).toEqual(rows.operations.slice(0, csv.operations.length));
  });
});

// The English demo company has a sample of its own (`scripts/demo-import-sample.mjs`): the same rows with English names do the same there.
describe.each(["main", "scenario/soll-2027"])(
  "the English samples on %s of the English demo",
  (ref) => {
    const read = async (name: string) =>
      readImportFile(
        { name, data: await readFile(new URL(`../translations/en/import/${name}`, IMPORT_DIR)) },
        LIMITS,
      );
    let files: FileSet;
    beforeAll(async () => {
      const steps = await readDemoLayer(DEMO_DIR, { language: "en", translate: translateDemo });
      for (const step of steps) if (step.kind === "commit" && step.ref === ref) files = step.files;
    });

    test("each row does what the German one does, and again it changes nothing", async () => {
      const base = await compile(files);
      const rows = rowsOf(base.model, await read("system-inventory.xlsx"));
      const sheets = {
        Systems: "Systeme",
        "Master data": "Stammdaten",
        Interfaces: "Schnittstellen",
      };
      expect(
        actions(rows).map(([sheet, ...rest]) => [sheets[sheet as keyof typeof sheets], ...rest]),
      ).toEqual(XLSX_ROWS);
      expect(rows.operations).toHaveLength(12);
      const applied = await applyOperations(files, rows.operations, { base });
      if (!applied.ok) throw new Error(`Operation ${applied.index} refused`);
      expect(applied.introduced.map(({ code, target }) => [code, target])).toEqual([
        ["C4V-SYS-002", "element:pmv"],
        ["C4V-SYS-002", "element:caq"],
      ]);
      const csv = rowsOf(base.model, await read("systems.csv"));
      expect(csv.operations).toEqual(rows.operations.slice(0, csv.operations.length));
      for (const name of ["system-inventory.xlsx", "systems.csv"])
        expect(rowsOf(applied.result.model, await read(name)).operations, name).toEqual([]);
    });
  },
);
