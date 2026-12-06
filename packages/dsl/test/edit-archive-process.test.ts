import type { EditOperation, ProcessKey } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  isEditFailure,
  type LinkedWorkspace,
  linkWorkspace,
  planOperation,
  type WorkspaceEdit,
} from "../src/index.js";
import { roundTrip } from "./edit-helpers.js";

// `archiveProcess` and `restoreProcess` (ADR-0022 update 2026-12-06, #272): a process's
// `lifecycle` property, `end_of_life` archived (ADR-0009 update 2026-12-06).

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";

function planned(linked: LinkedWorkspace, operation: EditOperation): WorkspaceEdit {
  const result = planOperation(linked, operation);
  if (isEditFailure(result)) {
    throw new Error(`${operation.op}: ${result.reason} ${JSON.stringify(result.params)}`);
  }
  return result;
}

const op = (kind: "archiveProcess" | "restoreProcess", process: string): EditOperation => ({
  op: kind,
  process: `process:${process}` as ProcessKey,
});

async function after(
  text: string,
  kind: "archiveProcess" | "restoreProcess",
  process: string,
): Promise<string> {
  const result = await roundTrip({ [VERTRIEB]: text }, (linked) =>
    planned(linked, op(kind, process)),
  );
  return result.files[VERTRIEB] ?? "";
}

describe("archiveProcess", () => {
  test("adds a properties block after the statements, before lanes and steps", async () => {
    const text = [
      'department vertrieb "Vertrieb" {',
      '  process fax "Fax" {',
      "    category core",
      "    // Abgelöst durch den Webshop.",
      '    step abtippen "Abtippen" { manual }',
      "  }",
      "}",
      "",
    ].join("\n");
    expect(await after(text, "archiveProcess", "fax")).toBe(
      [
        'department vertrieb "Vertrieb" {',
        '  process fax "Fax" {',
        "    category core",
        "    properties {",
        '      lifecycle "end_of_life"',
        "    }",
        "    // Abgelöst durch den Webshop.",
        '    step abtippen "Abtippen" { manual }',
        "  }",
        "}",
        "",
      ].join("\n"),
    );
  });

  test("replaces the first lifecycle, keeps lifecycle_until; a one-line block stays one line", async () => {
    const text = [
      'department vertrieb "Vertrieb" {',
      '  process fax "Fax" {',
      '    properties { lifecycle "phase_out" lifecycle_until "2026-06-30" }',
      "  }",
      '  process neu "Neu" {}',
      "}",
      "",
    ].join("\n");
    expect(await after(text, "archiveProcess", "fax")).toContain(
      '    properties { lifecycle "end_of_life" lifecycle_until "2026-06-30" }',
    );
    expect(await after(text, "archiveProcess", "neu")).toContain(
      '  process neu "Neu" { properties { lifecycle "end_of_life" } }',
    );
  });

  test("an archived process is no edit", async () => {
    const text = [
      'department vertrieb "Vertrieb" {',
      '  process fax "Fax" { properties { lifecycle "end_of_life" } }',
      "}",
      "",
    ].join("\n");
    const linked = await linkWorkspace([[VERTRIEB, text]]);
    expect(planned(linked, op("archiveProcess", "fax")).files).toEqual([]);
  });
});

describe("restoreProcess", () => {
  test("removes every lifecycle entry and a block left empty; lifecycle_until stays", async () => {
    const text = [
      'department vertrieb "Vertrieb" {',
      '  process fax "Fax" {',
      "    properties {",
      '      lifecycle "end_of_life"',
      '      lifecycle_until "2025-12-31"',
      "    }",
      "  }",
      '  process alt "Alt" {',
      "    category core",
      "    properties {",
      '      lifecycle "end_of_life"',
      "    }",
      '    step a "A"',
      "  }",
      "}",
      "",
    ].join("\n");
    const fax = await after(text, "restoreProcess", "fax");
    expect(fax).toContain('    properties {\n      lifecycle_until "2025-12-31"\n    }');
    expect(fax).not.toContain('lifecycle "end_of_life"\n      lifecycle_until');
    const alt = await after(text, "restoreProcess", "alt");
    expect(alt).toContain('  process alt "Alt" {\n    category core\n    step a "A"\n  }');
  });

  test("a process that is not archived is left as it is", async () => {
    const text = [
      'department vertrieb "Vertrieb" {',
      '  process p "P" { properties { lifecycle "phase_out" lifecycle "end_of_life" } }',
      '  process q "Q" {}',
      "}",
      "",
    ].join("\n");
    const linked = await linkWorkspace([[VERTRIEB, text]]);
    for (const process of ["p", "q"]) {
      expect(planned(linked, op("restoreProcess", process)).files).toEqual([]);
    }
  });
});

describe("failures", () => {
  test("an unknown process is not_found", async () => {
    const linked = await linkWorkspace([
      [VERTRIEB, 'department vertrieb "Vertrieb" {\n  process p "P" {}\n}\n'],
    ]);
    for (const kind of ["archiveProcess", "restoreProcess"] as const) {
      const result = planOperation(linked, op(kind, "fehlt"));
      expect(isEditFailure(result) ? result.reason : "planned").toBe("not_found");
    }
  });
});
