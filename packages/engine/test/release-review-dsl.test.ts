import { compile } from "@c4visual/engine";
import type { Process } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { fileSet, summary } from "./helpers";

// The release review's DSL findings, through the whole compile: a repeated step or lane
// id is C4V-PR-009, and an id that error recovery made up declares nothing, so no rule reports an
// element the author never wrote.

const CATALOG = {
  "catalog/org.c4v": `company muster "Muster GmbH" { }`,
  "catalog/systems.c4v": [`system crm "CRM" { owner it }`, `system erp "ERP" { owner it }`].join(
    "\n",
  ),
  "catalog/data.c4v": `transactionData auftrag "Auftrag" { origin crm }`,
};

describe("C4V-PR-009: a step id or lane id used twice in one process", () => {
  const files = fileSet({
    ...CATALOG,
    "departments/it/it.c4v": [
      `department it "IT" {`,
      `  uses crm, erp`,
      `  role admin "Admin"`,
      `  process p "P" {`,
      `    lane L1 { role admin }`,
      `    lane L1 { department it }`,
      `    step s1 "S1" { system crm manual }`,
      `    step s1 "S1 again" { system erp manual }`,
      `    step "s1" "S1 as a string" { manual }`,
      `    step s2 "S2" { manual }`,
      `  }`,
      `  process q "Q" {`,
      `    step s1 "Another process may use the id" { manual }`,
      `  }`,
      `}`,
    ].join("\n"),
  });

  test("is an error at every copy after the first, with the keyword and the id", async () => {
    const result = await compile(files);
    const repeated = result.diagnostics.filter(({ code }) => code === "C4V-PR-009");
    expect(summary(repeated)).toEqual([
      "error C4V-PR-009 process:p @departments/it/it.c4v:5:9-5:11",
      "error C4V-PR-009 process:p @departments/it/it.c4v:7:9-7:11",
      "error C4V-PR-009 process:p @departments/it/it.c4v:8:9-8:13",
    ]);
    expect(repeated.map(({ params }) => params)).toEqual([
      { process: "process:p", kind: "lane", id: "L1" },
      { process: "process:p", kind: "step", id: "s1" },
      { process: "process:p", kind: "step", id: "s1" },
    ]);
    expect(result.stats.diagnostics.error).toBe(3);
  });

  test("the model keeps every copy: the rule alone reports, nothing is dropped silently", async () => {
    const process = (await compile(files)).model.elements["process:p"] as Process;
    expect(process.steps.map((step) => step.id)).toEqual(["s1", "s1", "s1", "s2"]);
    expect(process.lanes.map((lane) => lane.id)).toEqual(["L1", "L1"]);
  });
});

describe("an id made up by error recovery declares no element", () => {
  test.each([
    ["an umlaut cuts the id (st)", `system stück "Stück" { }`, "C4V-SYN-003"],
    ["a hyphen cuts the id (a)", `system a-b "AB" { }`, "C4V-SYN-003"],
    ["a digit is skipped (fast)", `system 2fast "x" { }`, "C4V-SYN-001"],
  ])("%s: the syntax error is the only finding", async (_, broken, code) => {
    const result = await compile(
      fileSet({
        ...CATALOG,
        "catalog/broken.c4v": broken,
        "departments/it/it.c4v": `department it "IT" { uses crm, erp }`,
      }),
    );
    expect(Object.keys(result.model.elements).sort()).toEqual([
      "data:auftrag",
      "element:crm",
      "element:erp",
      "org:it",
      "org:muster",
    ]);
    const inFile = result.diagnostics.filter(({ source }) => source?.file === "catalog/broken.c4v");
    expect(inFile.length).toBeGreaterThan(0);
    expect(inFile.every((diagnostic) => diagnostic.code.startsWith("C4V-SYN-"))).toBe(true);
    expect(inFile[0]?.code).toBe(code);
  });

  test("a lone keyword does not turn the next declaration into its own kind", async () => {
    const result = await compile(
      fileSet({
        ...CATALOG,
        "catalog/half.c4v": [`system`, `masterData material "Material" {`, `}`].join("\n"),
        "departments/it/it.c4v": `department it "IT" { uses crm, erp }`,
      }),
    );
    // Not a system `material` with C4V-SYS-001 and C4V-SYS-002 of its own.
    expect(result.model.elements["element:material"]).toBeUndefined();
    // Since the ids are an `Id` rule (spec §2) the parser starts again at the keyword: the
    // master data keeps its kind and its own finding (no leading system).
    expect(result.model.elements["data:material"]?.kind).toBe("masterData");
    // The keyword starts a new line, so the finding is the missing id, not a keyword as an id.
    expect(result.diagnostics.map(({ code }) => code)).toEqual(["C4V-SYN-001", "C4V-MD-001"]);
    expect(result.diagnostics[0]?.params).toEqual({ found: "masterData", expected: "ID" });
  });
});

describe("C4V-SYN-004: a keyword as an id", () => {
  test("is reported once for the declaration, which is left out", async () => {
    const result = await compile(
      fileSet({
        ...CATALOG,
        "catalog/vendor.c4v": `masterData vendor "Vendor master" {\n  leading erp\n}`,
        "departments/it/it.c4v": `department it "IT" { uses crm, erp }`,
      }),
    );
    expect(summary(result.diagnostics.slice(0, 1))).toEqual([
      "error C4V-SYN-004 - @catalog/vendor.c4v:0:11-0:17",
    ]);
    expect(result.model.elements["data:vendor"]).toBeUndefined();
  });
});
