import { readFileSync } from "node:fs";
import type { ProcessKey } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  type Diagnostic,
  isRenameFailure,
  type LinkedWorkspace,
  renameDeclaration,
} from "../src/index.js";
import type { DeclarationInfo } from "../src/lsp/index.js";
import { build, buildClean, elementOf } from "./build-helpers.js";
import { roundTrip } from "./edit-helpers.js";
import { link, linkClean, only, targets } from "./link-helpers.js";
import { type LspWorkspace, lspWorkspace } from "./lsp-helpers.js";

// A step calls a process (spec 1.5): parsing, linking, the AST → model builder, the language
// server at the new position and the F2 rename. The rules (C4V-PR-010, C4V-PR-011) are the
// model's (#487); here only the linking findings of spec §4 and §15.

const SYSTEMS = "catalog/systems.c4v";
const LOGISTIK = "departments/logistik/logistik.c4v";
const QUALITAET = "departments/qualitaet/qualitaet.c4v";

const FILES: Readonly<Record<string, string>> = {
  [SYSTEMS]: 'system wms "WMS" { external }\n',
  [LOGISTIK]: [
    'department logistik "Logistik" {',
    '  process wareneingang "Wareneingang" {',
    '    bpmn "wareneingang.bpmn"',
    "    step Task_Pruefen {",
    "      system wms",
    "      calls pruefung   // in der Qualität",
    "    }",
    '    step "sid-4F2A" { calls einlagern }',
    "  }",
    '  process einlagern "Einlagern" {',
    '    step pruefen "Prüfen" { calls pruefung }',
    '    step ablegen "Ablegen" { system wms }',
    "  }",
    "}",
    "",
  ].join("\n"),
  [QUALITAET]: 'department qualitaet "Qualität" {\n  process pruefung "Prüfung" {}\n}\n',
};

/** The workspace with one process whose step `a` holds `body`. */
const withStep = (body: string): Readonly<Record<string, string>> => ({
  ...FILES,
  [LOGISTIK]: `department logistik "L" {\n  process p "P" {\n    step a "A" {\n      ${body}\n    }\n  }\n}\n`,
});

const codes = (diagnostics: readonly Diagnostic[]) => diagnostics.map(({ code }) => code);

describe("linking (spec §4)", () => {
  let linked: LinkedWorkspace;
  beforeAll(async () => {
    linked = await linkClean(FILES);
  });

  test("resolves a process of the own and of another department by its global id", () => {
    expect(targets(linked, LOGISTIK, "einlagern")).toEqual(["process:einlagern"]);
    expect(targets(linked, LOGISTIK, "pruefung")).toEqual(["process:pruefung", "process:pruefung"]);
  });
});

describe("unresolved and wrong-kind targets (C4V-REF-001, C4V-REF-002)", () => {
  test("an unknown process, with the closest one as suggestion", async () => {
    expect(only(await link(withStep("calls pruefug")), "C4V-REF-001")).toEqual([
      {
        code: "C4V-REF-001",
        params: { reference: "pruefug", suggestion: "pruefung" },
        at: `${LOGISTIK}:3:12`,
        target: "process:p",
      },
    ]);
    // Process ids are global: a department's path names none.
    expect(only(await link(withStep("calls qualitaet.pruefung")), "C4V-REF-001")).toHaveLength(1);
    // A step is no process.
    expect(only(await link(withStep("calls a")), "C4V-REF-001")).toHaveLength(1);
  });

  test("a system or a department is a wrong kind", async () => {
    for (const [reference, kind, named] of [
      ["wms", "system", "element:wms"],
      ["qualitaet", "department", "org:qualitaet"],
    ]) {
      expect(only(await link(withStep(`calls ${reference}`)), "C4V-REF-002")).toMatchObject([
        { params: { reference, kind, keyword: "calls", expected: ["process"], named } },
      ]);
    }
  });
});

describe("one target per step", () => {
  test("a second `calls` is C4V-SYN-002 and the first counts", async () => {
    const files = withStep("calls pruefung\n      calls p");
    const linked = await link(files);
    expect(only(linked, "C4V-SYN-002")).toEqual([
      {
        code: "C4V-SYN-002",
        params: { keyword: "calls" },
        at: `${LOGISTIK}:4:6`,
        target: "process:p",
      },
    ]);
    expect(codes(linked.diagnostics)).toEqual(["C4V-SYN-002"]);
    const process = elementOf(await build(files), "process:p", "process");
    expect(process.steps[0]?.calls).toBe("process:pruefung");
  });

  test("no list, and a step's statement only", async () => {
    expect(codes((await link(withStep("calls pruefung, p"))).diagnostics)).toContain("C4V-SYN-001");
    for (const body of ["calls pruefung", "lane L { calls pruefung }"]) {
      const linked = await link({
        ...FILES,
        [LOGISTIK]: `department logistik "L" {\n  process p "P" {\n    ${body}\n  }\n}\n`,
      });
      expect(codes(linked.diagnostics), body).toContain("C4V-SYN-001");
    }
  });
});

describe("the AST → model builder", () => {
  test("the called process of a step, with and without BPMN; absent without `calls`", async () => {
    const built = await buildClean(FILES);
    const steps = (key: ProcessKey) =>
      elementOf(built, key, "process").steps.map((step) => [step.id, step.calls]);
    expect(steps("process:wareneingang")).toEqual([
      ["Task_Pruefen", "process:pruefung"],
      ["sid-4F2A", "process:einlagern"],
    ]);
    expect(steps("process:einlagern")).toEqual([
      ["pruefen", "process:pruefung"],
      ["ablegen", undefined],
    ]);
    const [, ablegen] = elementOf(built, "process:einlagern", "process").steps;
    expect(ablegen).not.toHaveProperty("calls");
  });

  test("an unresolved target stays as a dangling key (spec §14, step 3)", async () => {
    const process = elementOf(await build(withStep("calls fehlt")), "process:p", "process");
    expect(process.steps[0]?.calls).toBe("process:fehlt");
  });
});

describe("the soft keyword stays an identifier (spec §2, spec 1.5)", () => {
  test("as ids, a reference, a value, a properties key and a step id, without findings", async () => {
    const built = await buildClean({
      [SYSTEMS]: [
        'system calls "Rufe" { external  category calls  properties { calls "ja" } }',
        'actor anrufer "Anrufer" { uses calls }',
        "",
      ].join("\n"),
      [LOGISTIK]: [
        'department logistik "Logistik" {',
        '  process calls "Anrufe" {',
        '    step calls "Anruf" { system calls calls calls }',
        "  }",
        "}",
        "",
      ].join("\n"),
    });
    expect(elementOf(built, "process:calls", "process").steps[0]).toMatchObject({
      id: "calls",
      system: "element:calls",
      calls: "process:calls",
    });
  });

  test("an unfinished statement that takes it from the next line is C4V-SYN-001", async () => {
    const linked = await link(withStep("system\n      calls pruefung"));
    expect(only(linked, "C4V-SYN-001")[0]).toMatchObject({
      params: { found: "calls", expected: "ID" },
      at: `${LOGISTIK}:4:6`,
    });
    expect(only(linked, "C4V-REF-001")).toEqual([]);
  });
});

describe("the language server", () => {
  let workspace: LspWorkspace;
  beforeAll(async () => {
    workspace = await lspWorkspace(
      {
        ...withStep("calls pru<|>efung"),
        [QUALITAET]: 'department qualitaet "Qualität" {\n  process pru<|>efung "Prüfung" {}\n}\n',
      },
      { formatHover: (info) => JSON.stringify(info) },
    );
  });

  test("go to definition, find references and hover", async () => {
    expect(await workspace.definition(LOGISTIK, 0)).toEqual([`${QUALITAET}:2 pruefung`]);
    expect(await workspace.references(QUALITAET, 0)).toEqual([`${LOGISTIK}:4 pruefung`]);
    const info = JSON.parse((await workspace.hover(LOGISTIK, 0)) ?? "{}") as DeclarationInfo;
    expect(info).toMatchObject({
      name: "Prüfung",
      kind: "process",
      key: "process:pruefung",
      file: QUALITAET,
    });
  });

  test("completion: the keyword in a step, only processes after it", async () => {
    const labelsAt = async (body: string) => {
      await workspace.write(LOGISTIK, withStep(body)[LOGISTIK] ?? "");
      return (await workspace.completion(LOGISTIK, 0)).map((item) => item.label);
    };
    expect(await labelsAt("<|>")).toContain("calls");
    expect(await labelsAt("calls <|>")).toEqual(["p", "pruefung"]);
  });
});

describe("F2 rename (invariant 3)", () => {
  test("a process rewrites every `calls` naming it, in every department", async () => {
    const { files, edit } = await roundTrip(
      FILES,
      async (linked) => {
        const result = await renameDeclaration(linked, "process:pruefung", "wareneingangspruefung");
        if (isRenameFailure(result)) throw new Error(JSON.stringify(result));
        return result;
      },
      { idempotent: false },
    );
    expect(files[LOGISTIK]).toBe(
      FILES[LOGISTIK]?.replaceAll("calls pruefung", "calls wareneingangspruefung"),
    );
    expect(files[QUALITAET]).toContain('process wareneingangspruefung "Prüfung" {}');
    expect(edit.renamedKeys).toEqual({ "process:pruefung": "process:wareneingangspruefung" });
  });
});

describe("spec §16 (the grammar summary) matches the grammar", () => {
  // The spec is a test input of this package (packages/dsl/turbo.json).
  const spec = readFileSync(
    new URL("../../../docs/reference/language-specification.md", import.meta.url),
    "utf8",
  ).replaceAll("\r\n", "\n");
  const summary = spec.split(/^## 16\. /m)[1]?.split(/^## /m)[0] ?? "";
  const grammar = readFileSync(new URL("../src/c4visual.langium", import.meta.url), "utf8");

  test("the step's statements of spec 1.5", () => {
    expect(summary).toMatch(
      /Step\s+= "step" BpmnId \[ STRING \] \[ Block<"system" Ref \| "reads" RefList\s*\| "writes" RefList \| "via" RefList \| "role" Ref \| "manual" \| "calls" Ref\s*\| Common> \] ;/,
    );
    expect(summary).toContain("| step `calls` | process (spec 1.5) |");
    expect(grammar).toMatch(
      /statements\+=\( SystemStatement \| ReadsStatement \| WritesStatement \| ViaStatement\s*\| RoleStatement \| ManualStatement \| CallsStatement \| CommonStatement \)\*/,
    );
    expect(grammar).toMatch(/CallsStatement:\s*'calls' target=\[Process:QualifiedName\];/);
  });
});
