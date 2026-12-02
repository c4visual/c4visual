import { CompileErrorsDetails } from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { type Diagnostic, type FileSet, movedPathsOf } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { ApiProblem } from "../src/errors.ts";
import { requireGate, writeGate } from "../src/write/gate.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The "no new errors" gate (ADR-0021) on real compiles: the base already carries C4V-MD-002 (two
// leading systems for `material.dispo`), an inherited error that must never block a write.

const SYSTEMS = (erp = "erp") =>
  `system ${erp} "ERP" {\n  category erp\n}\nsystem plm "PLM" {\n  category plm\n}\n`;
const MASTERDATA = (erp = "erp", extra = "") =>
  `masterData material "Material" {\n  group dispo "Dispo" {\n    leading ${erp}\n    leading plm\n  }\n${extra}}\n`;
/** A second group with two leading systems: one more C4V-MD-002. */
const BROKEN_GROUP = '  group einkauf "Einkauf" {\n    leading erp\n    leading plm\n  }\n';

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": SYSTEMS(),
  "catalog/masterdata.c4v": MASTERDATA(),
};

function fileSet(files: Readonly<Record<string, string>>): FileSet {
  return new Map(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

const errors = (diagnostics: readonly Diagnostic[]) =>
  diagnostics.filter((diagnostic) => diagnostic.severity === "error");

describe("writeGate", () => {
  test("the base fixture carries exactly one inherited error", async () => {
    const base = await compile(fileSet(BASE));
    expect(errors(base.diagnostics).map((d) => [d.code, d.target])).toEqual([
      ["C4V-MD-002", "data:material.dispo"],
    ]);
  });

  test("an inherited error does not block a change elsewhere", async () => {
    const base = await compile(fileSet(BASE));
    const staged = await compile(
      fileSet({
        ...BASE,
        "catalog/systems.c4v": `${SYSTEMS()}system crm "CRM" {\n  category crm\n}\n`,
      }),
    );
    expect(errors(staged.diagnostics)).toHaveLength(1);
    const gate = writeGate(base, staged);
    expect(gate.passes).toBe(true);
    expect(gate.introducedErrors).toEqual([]);
    expect(() => requireGate(gate)).not.toThrow();
  });

  test("an added error blocks with 422 compile_errors and details.introduced", async () => {
    const base = await compile(fileSet(BASE));
    const staged = await compile(
      fileSet({ ...BASE, "catalog/masterdata.c4v": MASTERDATA("erp", BROKEN_GROUP) }),
    );
    const gate = writeGate(base, staged);
    expect(gate.passes).toBe(false);
    expect(gate.introducedErrors.map((d) => [d.code, d.target])).toEqual([
      ["C4V-MD-002", "data:material.einkauf"],
    ]);
    let thrown: unknown;
    try {
      requireGate(gate);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ApiProblem);
    expect(thrown).toMatchObject({ code: "compile_errors" });
    const details = CompileErrorsDetails.parse((thrown as ApiProblem).details);
    expect(details.introduced).toEqual(gate.introducedErrors);
  });

  test("a rename of an element with an inherited error does not block (renamedKeys)", async () => {
    const base = await compile(fileSet(BASE));
    const staged = await compile(
      fileSet({
        ...BASE,
        "catalog/systems.c4v": SYSTEMS("sap"),
        "catalog/masterdata.c4v": MASTERDATA("sap"),
      }),
    );
    expect(errors(staged.diagnostics)).toHaveLength(1);
    expect(writeGate(base, staged, { renamedKeys: { "element:erp": "element:sap" } }).passes).toBe(
      true,
    );
    // A rename typed by hand carries no renamedKeys: the finding then counts as introduced.
    expect(writeGate(base, staged).passes).toBe(false);
  });

  test("a moved file keeps its inherited error (movedPaths)", async () => {
    const before = fileSet(BASE);
    const changes = {
      upsert: [{ path: "catalog/stammdaten.c4v", content: MASTERDATA() }],
      delete: ["catalog/masterdata.c4v"],
    };
    const movedPaths = movedPathsOf(changes, before);
    expect(movedPaths).toEqual({ "catalog/masterdata.c4v": "catalog/stammdaten.c4v" });
    const { "catalog/masterdata.c4v": _moved, ...rest } = BASE;
    const staged = await compile(fileSet({ ...rest, "catalog/stammdaten.c4v": MASTERDATA() }));
    const base = await compile(before);
    expect(writeGate(base, staged, { movedPaths }).passes).toBe(true);
    expect(writeGate(base, staged).passes).toBe(false);
  });

  test("new warnings never block; the empty base counts every error as introduced", async () => {
    const warning: Diagnostic = {
      code: "C4V-SYS-001",
      severity: "warning",
      params: { system: "element:crm" },
      target: "element:crm",
    };
    const gate = writeGate({ diagnostics: [] }, { diagnostics: [warning] });
    expect(gate).toMatchObject({ passes: true, introducedErrors: [] });
    expect(gate.delta.introduced).toEqual([warning]);

    const staged = await compile(fileSet(BASE));
    const fresh = writeGate(null, staged);
    expect(fresh.passes).toBe(false);
    expect(fresh.introducedErrors).toEqual(errors(staged.diagnostics));
  });
});
