import { cp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ImportRowPreview } from "@c4visual/api-contract";
import { applyOperations, compile } from "@c4visual/engine";
import { planImport, readImportFile } from "@c4visual/import";
import { FolderWorkspace } from "@c4visual/workspace";
import { describe, expect, test } from "vitest";
import type { ImportJson } from "../src/commands/import";
import {
  CLEAN_FILES,
  EXAMPLE,
  expectedDiagnostics,
  REPO_ROOT,
  runCli,
  tempDir,
  tempWorkspace,
} from "./helpers";

// `c4visual import <file> [folder]`: the server's spreadsheet import on a local folder.
// The demo company's samples (`examples/demo-company-layer/import/`, whose README lists what
// each row does on the golden example, as `apps/server/test/import-sample.test.ts` pins for the
// server) on a copy of the golden example: the same rows, operations and plan, the server's
// refusals, and `--apply` writing the plan.

const SAMPLES = join(REPO_ROOT, "examples", "demo-company-layer", "import");
const XLSX = join(SAMPLES, "systeminventar.xlsx");
const CSV = join(SAMPLES, "systeme.csv");

/** The README's table of `systeminventar.xlsx`, in the order the import applies the sheets. */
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
];

const PLANNED_FILES = [
  { path: "catalog/interfaces.c4v", change: "modified" },
  { path: "catalog/masterdata.c4v", change: "modified" },
  { path: "catalog/systems.c4v", change: "modified" },
];

function actions(rows: readonly ImportRowPreview[]) {
  return rows.map((row) => [row.sheet, row.row, row.element ?? null, row.action]);
}

/** A copy of the golden example, removed after the test. */
async function exampleCopy(): Promise<string> {
  const root = join(await tempDir(), "ws");
  await cp(EXAMPLE, root, { recursive: true });
  return root;
}

async function importJson(argv: readonly string[]) {
  const outcome = await runCli(["import", ...argv, "--json"]);
  return { ...outcome, json: JSON.parse(outcome.stdout) as ImportJson };
}

describe("the demo workbook on the golden example", () => {
  test("each row as the server's import plans it; a preview writes nothing", async () => {
    const root = await exampleCopy();
    const { code, stderr, json } = await importJson([XLSX, root]);
    expect([code, stderr]).toEqual([0, ""]);
    expect(json).toMatchObject({ workspace: root, file: XLSX, locale: "de", format: "xlsx" });
    expect(json.sheets).toEqual([
      { name: "Systeme", kind: "systems", rows: 7 },
      { name: "Stammdaten", kind: "masterData", rows: 3 },
      { name: "Schnittstellen", kind: "interfaces", rows: 5 },
    ]);
    expect(actions(json.rows)).toEqual(XLSX_ROWS);
    expect(json.rows.flatMap((row) => row.issues)).toEqual([
      expect.objectContaining({ code: "unknown_reference", sheet: "Systeme", row: 8 }),
      expect.objectContaining({ code: "unknown_reference", sheet: "Schnittstellen", row: 6 }),
    ]);
    expect([json.operations, json.maxOperations, json.status]).toEqual([12, 500, "ready"]);
    expect(json.files).toEqual(PLANNED_FILES);
    expect(json.introduced.map((finding) => `${finding.severity} ${finding.code}`)).toEqual([
      "info C4V-SYS-002",
      "info C4V-SYS-002",
    ]);
    // The plan of the one loop the server runs too (`planImport` of `@c4visual/import`).
    const files = await new FolderWorkspace(EXAMPLE).readFiles();
    const base = await compile(files);
    const { applied } = await planImport({
      model: base.model,
      workbook: readImportFile(
        { name: "systeminventar.xlsx", data: await readFile(XLSX) },
        { maxBytes: 20 * 1024 * 1024, maxFiles: 2000 },
      ),
      apply: (operations) => applyOperations(files, operations, { base }),
    });
    expect(json.planHash).toBe(applied?.planHash);
    expect(await new FolderWorkspace(root).readFiles()).toEqual(files);
  });

  test("the human report: rows, files, new findings and the hint to --apply", async () => {
    // A preview writes nothing, so it runs on the example itself.
    const root = EXAMPLE;
    const { code, stdout } = await runCli(["import", XLSX, root, "--lang", "en"], { cwd: root });
    expect(code).toBe(0);
    const lines = stdout.split("\n");
    expect(lines[0]).toMatch(
      /^Read “.+systeminventar\.xlsx” \(Excel workbook\) against the workspace “\.”\.$/,
    );
    expect(lines).toContain("Systeme (Systems): 7 rows");
    expect(lines).toContain("  Row 3  Change     crm “CRM”");
    expect(lines).toContain("      Hersteller: Beispiel CRM GmbH → Beispiel CRM SE");
    expect(lines).toContain("  Row 8  Skipped    “Etikettendruck”");
    // An unknown ID: only a display name creates a department, and the text says so.
    expect(lines).toContain(
      "      Column Verantwortlich: the department “versand” does not exist yet. Name it in the “Systems” sheet (Owner or Used by) by its name, such as “Finance” instead of an ID, and the import creates it; or declare it first.",
    );
    expect(lines).toContain("Rows: 5 new, 4 changed, 4 unchanged, 2 skipped. Operations: 12.");
    expect(lines).toContain("  ~ catalog/systems.c4v");
    expect(stdout).toMatch(/^ {2}catalog\/systems\.c4v:\d+:\d+ {2}Info {2}C4V-SYS-002 {2}/m);
    expect(lines.at(-2)).toBe(
      "Preview only: nothing was written. Run the command again with --apply to write the files.",
    );
    const de = await runCli(["import", XLSX, root], { cwd: root });
    expect(de.stdout).toContain("  Zeile 5  Ändern        wms „Lagerverwaltung (LVS)“");
    expect(de.stdout).toContain("Zeilen: 5 neu, 4 geändert, 4 unverändert, 2 übersprungen.");
  });
});

describe("--apply", () => {
  test("writes the plan; the folder then has two infos more and the file changes nothing", async () => {
    const root = await exampleCopy();
    const { code, stdout } = await runCli(["import", XLSX, root, "--apply", "--lang", "en"]);
    expect(code).toBe(0);
    expect(stdout.trimEnd().split("\n").at(-1)).toMatch(/^Wrote 3 files in “.+”\.$/);
    const validated = await runCli(["validate", root, "--json"]);
    const found = (
      JSON.parse(validated.stdout).diagnostics as {
        severity: string;
        code: string;
        target?: string;
      }[]
    )
      .map((finding) => `${finding.severity} ${finding.code} ${finding.target}`)
      .sort();
    expect(found).toEqual(
      [
        ...(await expectedDiagnostics()),
        "info C4V-SYS-002 element:caq",
        "info C4V-SYS-002 element:pmv",
      ].sort(),
    );
    for (const file of [XLSX, CSV]) {
      const again = await importJson([file, root]);
      expect([again.code, again.json.status, again.json.operations, again.json.files]).toEqual([
        0,
        "nothing",
        0,
        [],
      ]);
    }
  });

  test("keeps a file's CRLF line endings and byte order mark", async () => {
    const root = await exampleCopy();
    const path = join(root, "catalog", "systems.c4v");
    const lf = await readFile(path, "utf8");
    await writeFile(path, `\uFEFF${lf.replaceAll("\n", "\r\n")}`, "utf8");
    const { code } = await runCli(["import", CSV, root, "--apply"]);
    expect(code).toBe(0);
    const written = await readFile(path, "utf8");
    expect(written.startsWith("\uFEFF")).toBe(true);
    expect(written.replaceAll("\r\n", "")).not.toContain("\n");
    expect(written).toContain("Prüfmittelverwaltung");
    expect(written.length).toBeGreaterThan(lf.length);
  });

  test("a file that mixes CRLF and LF keeps each untouched line's ending", async () => {
    // One line of an LF file ends in CRLF (#318): the import must not turn the whole file CRLF.
    const root = await exampleCopy();
    const path = join(root, "catalog", "systems.c4v");
    const lf = await readFile(path, "utf8");
    const first = lf.indexOf("\n");
    await writeFile(path, `${lf.slice(0, first)}\r\n${lf.slice(first + 1)}`, "utf8");
    const { code } = await runCli(["import", CSV, root, "--apply"]);
    expect(code).toBe(0);
    const written = await readFile(path, "utf8");
    expect(written).toContain("Prüfmittelverwaltung");
    expect(written.split("\r\n")).toHaveLength(2);
    expect(written.indexOf("\r\n")).toBe(first);
  });

  test("reads a fields sheet: a field with its type, key and code list", async () => {
    const root = await exampleCopy();
    const csv = join(await tempDir(), "felder.csv");
    await writeFile(
      csv,
      [
        "Datenobjekt;Feld;Typ;Schlüsselfeld;Codeliste",
        "lieferant;Lieferantennummer;Text;ja;",
        "Lieferantenstamm;Lieferantenklasse;Code;;A = Hauptlieferant, B",
        "",
      ].join("\n"),
      "utf8",
    );
    const preview = await importJson([csv, root, "--content", "fields"]);
    expect(preview.code).toBe(0);
    expect(preview.json.rows.map((row) => [row.row, row.element, row.action])).toEqual([
      [2, "field:lieferant.lieferantennummer", "new"],
      [3, "field:lieferant.lieferantenklasse", "new"],
    ]);
    const { code } = await runCli(["import", csv, root, "--content", "fields", "--apply"]);
    expect(code).toBe(0);
    const written = await readFile(join(root, "catalog", "masterdata.c4v"), "utf8");
    expect(written).toContain('field lieferantenklasse "Lieferantenklasse" {');
    expect(written).toContain('value "A" "Hauptlieferant"');
    const again = await importJson([csv, root, "--content", "fields"]);
    expect([again.code, again.json.status, again.json.operations]).toEqual([0, "nothing", 0]);
  });
});

describe("the server's refusals", () => {
  test("a new error refuses the import with exit code 1, also with --apply; nothing is written", async () => {
    const root = await tempWorkspace({
      ...CLEAN_FILES,
      "catalog/systems.c4v": 'system erp "ERP" {\n  owner it\n}\n',
    });
    const file = join(await tempDir(), "stammdaten.csv");
    // A new master data object without a group: C4V-MD-001, an error (as the server's route test).
    await writeFile(file, "Stammdaten;Gruppe;ERP;Kasse\nArbeitsplan;;;\nLieferant;Kopf;L;C\n");
    const before = await new FolderWorkspace(root).readFiles();
    const { code, json } = await importJson([file, root, "--apply"]);
    expect([code, json.status]).toEqual([1, "introducedErrors"]);
    expect(json.introduced.map((finding) => finding.code)).toContain("C4V-MD-001");
    expect(json.rows[1]?.issues).toEqual([
      {
        code: "unknown_reference",
        sheet: "stammdaten",
        row: 3,
        column: "Kasse",
        params: { value: "Kasse" },
      },
    ]);
    expect(await new FolderWorkspace(root).readFiles()).toEqual(before);
    const human = await runCli(["import", file, root, "--lang", "en"]);
    expect(human.code).toBe(1);
    expect(human.stdout).toMatch(
      /The import would bring \d+ new errors?\. Nothing was written\.\n$/,
    );
  });

  test("more than 500 operations are counted, not planned, and refused with exit code 1", async () => {
    const root = await tempWorkspace(CLEAN_FILES);
    const file = join(await tempDir(), "systeme.csv");
    const rows = Array.from({ length: 501 }, (_, index) => `s${index};System ${index}`);
    await writeFile(file, ["ID;Name", ...rows, ""].join("\n"));
    const { code, json } = await importJson([file, root, "--apply"]);
    expect([code, json.status, json.operations, json.files]).toEqual([
      1,
      "tooManyOperations",
      501,
      [],
    ]);
    expect(json).not.toHaveProperty("planHash");
    const human = await runCli(["import", file, root]);
    expect(human.stdout).toContain(
      "501 operations; one import writes at most 500. Split the file. Nothing was written.",
    );
  });

  test("a file the import cannot read is exit code 2 with the web app's reason", async () => {
    const root = await tempWorkspace(CLEAN_FILES);
    const dir = await tempDir();
    await writeFile(join(dir, "liste.json"), "{}");
    await writeFile(join(dir, "leer.csv"), "");
    const cases = [
      [
        "liste.json",
        "This file cannot be read. Expected an Excel workbook (.xlsx, .xls), an OpenDocument spreadsheet (.ods) or a CSV file; workbooks from Excel 95 and older and damaged files do not work.",
      ],
      ["leer.csv", "The file contains no values."],
    ];
    for (const [name, reason] of cases) {
      expect(await runCli(["import", name as string, root], { cwd: dir })).toEqual({
        code: 2,
        stdout: "",
        stderr: `c4visual: Could not import “${name}”: ${reason}\n`,
      });
    }
    const missing = await runCli(["import", "fehlt.xlsx", root], { cwd: dir });
    expect([missing.code, missing.stderr]).toEqual([
      2,
      "c4visual: Could not read “fehlt.xlsx”: ENOENT\n",
    ]);
  });
});
