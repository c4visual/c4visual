import { readdirSync, readFileSync } from "node:fs";
import type { EditOperation, ProcessKey } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  applyWorkspaceEdit,
  isEditFailure,
  type LinkedWorkspace,
  linkWorkspace,
  type PlanHints,
  planOperation,
  type WorkspaceEdit,
} from "../src/index.js";
import { roundTrip } from "./edit-helpers.js";
import { link } from "./link-helpers.js";

// `removeProcess` (ADR-0022 update 2026-12-06): the declaration with its steps, lanes and
// comments, its BPMN file, and on request the own department's `triggers` and `notTriggers`.

const SYSTEMS = "catalog/systems.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const VERTRIEB_MORE = "departments/vertrieb/weitere.c4v";
const LOGISTIK = "departments/logistik/logistik.c4v";
const TEST_BPMN = "departments/vertrieb/processes/test.bpmn";
const SHARED_BPMN = "departments/vertrieb/processes/shared.bpmn";

const FILES: Readonly<Record<string, string>> = {
  [SYSTEMS]: 'system erp "ERP" {}\n',
  [VERTRIEB]: [
    'department vertrieb "Vertrieb" {',
    '  process angebot "Angebot" {',
    "    triggers testprozess, auftrag",
    '    step bauen "Bauen"',
    "  }",
    "",
    "  // Ein Testprozess.",
    '  process testprozess "Testprozess" { // trailing',
    '    bpmn "processes/test.bpmn"',
    "    triggers auftrag",
    "    lane l1 { department vertrieb }",
    "    step task_1 { system erp }",
    "  }",
    "",
    '  process auftrag "Auftrag" {',
    "    notTriggers testprozess",
    '    bpmn "processes/shared.bpmn"',
    "  }",
    "}",
    "",
  ].join("\n"),
  [VERTRIEB_MORE]: [
    "department vertrieb {",
    '  process nachfass "Nachfassen" {',
    "    triggers testprozess",
    '    bpmn "processes/shared.bpmn"',
    "  }",
    "}",
    "",
  ].join("\n"),
  [LOGISTIK]: [
    'department logistik "Logistik" {',
    '  process lieferung "Lieferung" {',
    "    triggers auftrag",
    "  }",
    "}",
    "",
  ].join("\n"),
};

const PATHS: ReadonlySet<string> = new Set([...Object.keys(FILES), TEST_BPMN, SHARED_BPMN]);
const HINTS: PlanHints = { workspacePaths: PATHS };

/** The `.c4v` files after `edit`, applied with the two `.bpmn` files beside them. */
function applied(edit: WorkspaceEdit): Record<string, string> {
  const all = { ...FILES, [TEST_BPMN]: "<bpmn/>", [SHARED_BPMN]: "<bpmn/>" };
  return Object.fromEntries(
    [...applyWorkspaceEdit(Object.entries(all), edit)].filter(([path]) => path.endsWith(".c4v")),
  );
}

function planned(
  linked: LinkedWorkspace,
  operation: EditOperation,
  hints: PlanHints = HINTS,
): WorkspaceEdit {
  const result = planOperation(linked, operation, hints);
  if (isEditFailure(result)) {
    throw new Error(`${operation.op}: ${result.reason} ${JSON.stringify(result.params)}`);
  }
  return result;
}

const remove = (process: string, removeReferences?: boolean): EditOperation => ({
  op: "removeProcess",
  process: `process:${process}` as ProcessKey,
  ...(removeReferences === undefined ? {} : { removeReferences }),
});

describe("removeProcess", () => {
  let before: LinkedWorkspace;
  beforeAll(async () => {
    before = await link(FILES);
  });

  test("removes the declaration with its doc comment, one blank line and the drawn BPMN file", () => {
    const edit = planned(before, remove("testprozess"));
    expect(edit.deletes).toEqual([TEST_BPMN]);
    const after = applied(edit);
    expect(after[VERTRIEB]).toBe(
      [
        'department vertrieb "Vertrieb" {',
        '  process angebot "Angebot" {',
        "    triggers testprozess, auftrag",
        '    step bauen "Bauen"',
        "  }",
        "",
        '  process auftrag "Auftrag" {',
        "    notTriggers testprozess",
        '    bpmn "processes/shared.bpmn"',
        "  }",
        "}",
        "",
      ].join("\n"),
    );
    // Another department's file is never touched.
    expect(edit.files.map(({ file }) => file)).toEqual([VERTRIEB]);
  });

  test("without removeReferences the references stay and break (the gate's C4V-REF-001)", async () => {
    const edit = planned(before, remove("testprozess"));
    const after = await link(applied(edit));
    const broken = after.diagnostics
      .filter((diagnostic) => diagnostic.code === "C4V-REF-001")
      .map((diagnostic) => `${diagnostic.source.file}:${diagnostic.params.reference}`);
    expect(broken.sort()).toEqual([
      `${VERTRIEB}:testprozess`,
      `${VERTRIEB}:testprozess`,
      `${VERTRIEB_MORE}:testprozess`,
    ]);
  });

  test("removeReferences takes the department's own triggers and notTriggers along", async () => {
    // The BPMN file's delete is the first test's; here the text edits round-trip.
    const plan = (linked: LinkedWorkspace) => planned(linked, remove("testprozess", true), {});
    const result = await roundTrip(FILES, plan, {
      idempotent: false,
      linked: before,
    });
    expect(result.files[VERTRIEB]).toBe(
      [
        'department vertrieb "Vertrieb" {',
        '  process angebot "Angebot" {',
        "    triggers auftrag",
        '    step bauen "Bauen"',
        "  }",
        "",
        '  process auftrag "Auftrag" {',
        '    bpmn "processes/shared.bpmn"',
        "  }",
        "}",
        "",
      ].join("\n"),
    );
    expect(result.files[VERTRIEB_MORE]).toBe(
      [
        "department vertrieb {",
        '  process nachfass "Nachfassen" {',
        '    bpmn "processes/shared.bpmn"',
        "  }",
        "}",
        "",
      ].join("\n"),
    );
    expect(result.files[LOGISTIK]).toBe(FILES[LOGISTIK]);
  });

  test("another department's references stay, also with removeReferences", async () => {
    const edit = planned(before, remove("auftrag", true));
    expect(edit.files.map(({ file }) => file)).toEqual([VERTRIEB]);
    const after = await link(applied(edit));
    const broken = after.diagnostics
      .filter((diagnostic) => diagnostic.code === "C4V-REF-001")
      .map((diagnostic) => diagnostic.source.file);
    expect(broken).toEqual([LOGISTIK]);
  });

  test("a BPMN file another process still links stays", () => {
    expect(planned(before, remove("auftrag", true)).deletes).toEqual([]);
  });

  test("without workspacePaths, or for a file the workspace lacks, no file is deleted", () => {
    expect(planned(before, remove("testprozess"), {}).deletes).toEqual([]);
    expect(
      planned(before, remove("testprozess"), { workspacePaths: new Set([VERTRIEB]) }).deletes,
    ).toEqual([]);
  });

  test("a BPMN path outside the workspace or to another kind of file is never deleted", async () => {
    const files = {
      [VERTRIEB]: [
        'department vertrieb "Vertrieb" {',
        '  process a "A" { bpmn "../../../outside.bpmn" }',
        '  process b "B" { bpmn "../../catalog/systems.c4v" }',
        "}",
        "",
      ].join("\n"),
      [SYSTEMS]: FILES[SYSTEMS] as string,
    };
    const linked = await link(files);
    const hints = { workspacePaths: new Set([...Object.keys(files), "outside.bpmn"]) };
    expect(planned(linked, remove("a"), hints).deletes).toEqual([]);
    expect(planned(linked, remove("b"), hints).deletes).toEqual([]);
  });

  test("refusals: not_found, not_department_owned", async () => {
    expect(planOperation(before, remove("fehlt"), HINTS)).toEqual({
      reason: "not_found",
      params: { element: "process:fehlt" },
    });
    const outside = await link({
      "catalog/irrtum.c4v": 'department vertrieb "Vertrieb" { process x "X" {} }\n',
    });
    expect(planOperation(outside, remove("x"), {})).toMatchObject({
      reason: "not_department_owned",
    });
  });

  test("a second copy in another department's folder refuses the delete, whatever the order", async () => {
    // One id declared twice (C4V-ID-001), once outside the department's own folder.
    const copy = 'department einkauf "Einkauf" {\n  process x "X" {}\n}\n';
    const own = "departments/einkauf/a.c4v";
    for (const other of ["departments/lager/b.c4v", "departments/a_lager/b.c4v"]) {
      const linked = await link({ [own]: copy, [other]: copy });
      expect(planOperation(linked, remove("x"), {}), other).toEqual({
        reason: "not_department_owned",
        params: { element: "process:x" },
      });
    }
    // Both copies in the department's own folder go together.
    const both = { [own]: copy, "departments/einkauf/b.c4v": copy };
    const edit = planned(await link(both), remove("x"));
    const rest = 'department einkauf "Einkauf" {\n}\n';
    expect([...applyWorkspaceEdit(Object.entries(both), edit)]).toEqual([
      [own, rest],
      ["departments/einkauf/b.c4v", rest],
    ]);
  });

  test("a second plan on the result is not_found (not idempotent)", async () => {
    const after = await link(applied(planned(before, remove("testprozess", true))));
    expect(planOperation(after, remove("testprozess", true), HINTS)).toMatchObject({
      reason: "not_found",
    });
  });

  test("one-line and brace-less neighbours, CRLF and tabs", async () => {
    const files = {
      [VERTRIEB]: [
        'department vertrieb "Vertrieb" {',
        '\tprocess a "A" { triggers t }',
        '\tprocess t "T" {}',
        '\tprocess b "B" { notTriggers a, t }',
        "}",
        "",
      ].join("\r\n"),
    };
    const result = await roundTrip(files, (linked) => planned(linked, remove("t", true)), {
      idempotent: false,
    });
    expect(result.files[VERTRIEB]).toBe(
      [
        'department vertrieb "Vertrieb" {',
        '\tprocess a "A" { }',
        '\tprocess b "B" { notTriggers a }',
        "}",
        "",
      ].join("\r\n"),
    );
  });
});

describe("removeProcess: steps that call the process (spec 1.5, #488)", () => {
  const files: Readonly<Record<string, string>> = {
    [VERTRIEB]: [
      'department vertrieb "Vertrieb" {',
      '  process angebot "Angebot" {',
      "    triggers ziel",
      '    step a "A" {',
      '      description "Bleibt"',
      "      // Eigener Prozess.",
      "      calls ziel",
      "    }",
      '    step b "B" {',
      "      calls ziel",
      "    }",
      '    step c "C" { calls ziel }',
      '    step d "D" { manual calls ziel }',
      '    step e "E" {',
      "      calls ziel",
      "      calls anderer",
      "    }",
      '    step f "F" { calls anderer }',
      "  }",
      '  process ziel "Ziel" {',
      '    step selbst "Selbst" { calls ziel }',
      "  }",
      '  process anderer "Anderer" {}',
      "}",
      "",
    ].join("\n"),
    [VERTRIEB_MORE]: [
      "department vertrieb {",
      '  process nachfass "Nachfassen" {',
      '    step n "N" { calls ziel }',
      "  }",
      "}",
      "",
    ].join("\n"),
    [LOGISTIK]: [
      'department logistik "Logistik" {',
      '  process lieferung "Lieferung" {',
      '    step l "L" { calls ziel }',
      "  }",
      "}",
      "",
    ].join("\n"),
  };
  const brokenOf = (linked: LinkedWorkspace) =>
    linked.diagnostics
      .filter((diagnostic) => diagnostic.code === "C4V-REF-001")
      .map((diagnostic) => diagnostic.source.file)
      .sort();
  const after = (edit: WorkspaceEdit) =>
    link(Object.fromEntries(applyWorkspaceEdit(Object.entries(files), edit)));

  test("removeReferences takes the own department's `calls` along and keeps the steps", async () => {
    const { [LOGISTIK]: _other, ...own } = files;
    const result = await roundTrip(own, (linked) => planned(linked, remove("ziel", true), {}), {
      idempotent: false,
    });
    expect(result.files[VERTRIEB]).toBe(
      [
        'department vertrieb "Vertrieb" {',
        '  process angebot "Angebot" {',
        '    step a "A" {',
        '      description "Bleibt"',
        "      // Eigener Prozess.",
        "    }",
        '    step b "B" {',
        "    }",
        '    step c "C" { }',
        '    step d "D" { manual }',
        '    step e "E" {',
        "      calls anderer",
        "    }",
        '    step f "F" { calls anderer }',
        "  }",
        '  process anderer "Anderer" {}',
        "}",
        "",
      ].join("\n"),
    );
    expect(result.files[VERTRIEB_MORE]).toContain('    step n "N" { }\n');
  });

  test("another department's `calls` stays and breaks, also with removeReferences", async () => {
    const edit = planned(await link(files), remove("ziel", true), {});
    expect(edit.files.map(({ file }) => file)).toEqual([VERTRIEB, VERTRIEB_MORE]);
    expect(brokenOf(await after(edit))).toEqual([LOGISTIK]);
  });

  test("an unfinished `calls` in another own file does not stop the delete", async () => {
    const linked = await link({
      [VERTRIEB]: files[VERTRIEB] as string,
      [VERTRIEB_MORE]:
        'department vertrieb {\n  process nachfass "Nachfassen" {\n    step n "N" { calls }\n  }\n}\n',
    });
    const edit = planned(linked, remove("ziel", true), {});
    expect(edit.files.map(({ file }) => file)).toEqual([VERTRIEB]);
  });

  test("without removeReferences every `calls` stays and breaks", async () => {
    const edit = planned(await link(files), remove("ziel"), {});
    expect(edit.files.map(({ file }) => file)).toEqual([VERTRIEB]);
    // `triggers` and five steps of angebot, one step in the other file, one of Logistik.
    expect(brokenOf(await after(edit))).toEqual([
      LOGISTIK,
      ...Array<string>(6).fill(VERTRIEB),
      VERTRIEB_MORE,
    ]);
  });
});

describe("examples/muster-fertigung: removeProcess", () => {
  const workspace = new URL("../../../examples/muster-fertigung/", import.meta.url);
  const names = readdirSync(workspace, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .sort();
  const sources: Record<string, string> = Object.fromEntries(
    names
      .filter((name) => name.endsWith(".c4v"))
      .map((name) => [name, readFileSync(new URL(name, workspace), "utf8")]),
  );
  let example: LinkedWorkspace;
  beforeAll(async () => {
    example = await linkWorkspace(Object.entries(sources));
  });

  test("o2c goes with its BPMN file; the own department has no reference to it", async () => {
    const hints = { workspacePaths: new Set(names) };
    expect(planned(example, remove("o2c", true), hints).deletes).toEqual([
      "departments/vertrieb/processes/order-to-cash.bpmn",
    ]);
    const plan = (linked: LinkedWorkspace) => planned(linked, remove("o2c", true), {});
    const result = await roundTrip(sources, plan, { idempotent: false, linked: example });
    expect(result.files["departments/vertrieb/vertrieb.c4v"]).not.toContain("process o2c");
  });

  test("plan_to_produce: another department's triggers stay without the flag", () => {
    const edit = planned(example, remove("plan_to_produce", true), {});
    expect(edit.files.map(({ file }) => file)).toEqual(["departments/produktion/produktion.c4v"]);
  });
});
