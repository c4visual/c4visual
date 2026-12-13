import type { EditOperation, ProcessKey, ReviewStatus } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  isEditFailure,
  type LinkedWorkspace,
  linkWorkspace,
  planOperation,
  type WorkspaceEdit,
} from "../src/index.js";
import { roundTrip } from "./edit-helpers.js";

// `setProcessReviewStatus` (ADR-0022 update 2026-12-12, #402): a process's `review_status`
// property, set or removed with one targeted edit; refused on an archived process.

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";

function planned(linked: LinkedWorkspace, operation: EditOperation): WorkspaceEdit {
  const result = planOperation(linked, operation);
  if (isEditFailure(result)) {
    throw new Error(`${operation.op}: ${result.reason} ${JSON.stringify(result.params)}`);
  }
  return result;
}

const op = (process: string, status: ReviewStatus | null): EditOperation => ({
  op: "setProcessReviewStatus",
  process: `process:${process}` as ProcessKey,
  status,
});

async function after(text: string, operation: EditOperation): Promise<string> {
  const result = await roundTrip({ [VERTRIEB]: text }, (linked) => planned(linked, operation), {
    idempotent: operation.op !== "addProcess",
  });
  return result.files[VERTRIEB] ?? "";
}

describe("setProcessReviewStatus", () => {
  test("removing the only entry keeps a commented properties block and its comment (#424)", async () => {
    const text = [
      'department vertrieb "Vertrieb" {',
      '  process angebot "Angebot erstellen" {',
      "    properties {",
      "      // TODO: lifecycle_until nach Go-live eintragen",
      '      review_status "approved"',
      "    }",
      "  }",
      "}",
      "",
    ].join("\n");
    expect(await after(text, op("angebot", null))).toBe(
      [
        'department vertrieb "Vertrieb" {',
        '  process angebot "Angebot erstellen" {',
        "    properties {",
        "      // TODO: lifecycle_until nach Go-live eintragen",
        "    }",
        "  }",
        "}",
        "",
      ].join("\n"),
    );
  });

  test("adds a properties block after the statements, before the steps", async () => {
    const text = [
      'department vertrieb "Vertrieb" {',
      '  process angebot "Angebot erstellen" {',
      "    category core",
      '    step pruefen "Prüfen" { manual }',
      "  }",
      "}",
      "",
    ].join("\n");
    expect(await after(text, op("angebot", "draft"))).toBe(
      [
        'department vertrieb "Vertrieb" {',
        '  process angebot "Angebot erstellen" {',
        "    category core",
        "    properties {",
        '      review_status "draft"',
        "    }",
        '    step pruefen "Prüfen" { manual }',
        "  }",
        "}",
        "",
      ].join("\n"),
    );
  });

  test("replaces the value in place and keeps the other entries and comments", async () => {
    const text = [
      'department vertrieb "Vertrieb" {',
      '  process angebot "Angebot erstellen" {',
      "    properties {",
      '      lifecycle "active" // läuft',
      '      review_status "draft"',
      "    }",
      "  }",
      "}",
      "",
    ].join("\n");
    expect(await after(text, op("angebot", "approved"))).toBe(
      text.replace('review_status "draft"', 'review_status "approved"'),
    );
  });

  test("appends an entry to an existing properties block", async () => {
    const text = [
      'department vertrieb "Vertrieb" {',
      '  process angebot "Angebot erstellen" {',
      "    properties {",
      '      lifecycle "active"',
      "    }",
      "  }",
      "}",
      "",
    ].join("\n");
    expect(await after(text, op("angebot", "in_review"))).toBe(
      text.replace('lifecycle "active"', 'lifecycle "active"\n      review_status "in_review"'),
    );
  });

  test("null removes the entry, and a block left empty with it", async () => {
    const own = [
      'department vertrieb "Vertrieb" {',
      '  process angebot "Angebot erstellen" {',
      "    category core",
      "    properties {",
      '      review_status "rework"',
      "    }",
      "  }",
      "}",
      "",
    ].join("\n");
    expect(await after(own, op("angebot", null))).toBe(
      [
        'department vertrieb "Vertrieb" {',
        '  process angebot "Angebot erstellen" {',
        "    category core",
        "  }",
        "}",
        "",
      ].join("\n"),
    );
    const shared = own.replace(
      'review_status "rework"',
      'lifecycle "active"\n      review_status "rework"',
    );
    expect(await after(shared, op("angebot", null))).toBe(
      own.replace('review_status "rework"', 'lifecycle "active"'),
    );
  });

  test("the same status plans no edit (idempotent)", async () => {
    const text = [
      'department vertrieb "Vertrieb" {',
      '  process angebot "Angebot" { properties { review_status "approved" } }',
      "}",
      "",
    ].join("\n");
    const linked = await linkWorkspace([[VERTRIEB, text]]);
    const result = planned(linked, op("angebot", "approved"));
    expect(result.files.flatMap((file) => file.edits)).toEqual([]);
  });

  test("refuses an archived process and an unknown process", async () => {
    const text = [
      'department vertrieb "Vertrieb" {',
      '  process fax "Fax" { properties { lifecycle "end_of_life" } }',
      "}",
      "",
    ].join("\n");
    const linked = await linkWorkspace([[VERTRIEB, text]]);
    expect(planOperation(linked, op("fax", "approved"))).toEqual({
      reason: "archived_process",
      params: { process: "process:fax" },
    });
    expect(planOperation(linked, op("unbekannt", "draft"))).toMatchObject({
      reason: "not_found",
    });
  });
});

describe("addProcess with a review status", () => {
  test("writes the status into the new process before its steps", async () => {
    const text = 'department vertrieb "Vertrieb" {\n}\n';
    const result = await after(text, {
      op: "addProcess",
      department: "org:vertrieb",
      name: "Reklamation",
      reviewStatus: "draft",
      steps: [{ name: "Erfassen" }],
    });
    expect(result).toContain('properties { review_status "draft" }');
    expect(result.indexOf("review_status")).toBeLessThan(result.indexOf("step "));
  });
});
