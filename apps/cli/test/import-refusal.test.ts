import { describe, expect, test } from "vitest";
import { refusalMessage, refusalText } from "../src/commands/import";
import { messagesFor } from "../src/messages";

// A `planner_failed` row's reason: the key and params the web app's import dialog picks
// (apps/web `issueParams` → `invalidProblem` in Expert mode, without operations), so the CLI's
// preview reads like the dialog.

const REF = "/work/muster";

describe("refusalMessage", () => {
  test.each([
    [
      "id_taken with a suggestion",
      { reason: "id_taken", op: "addSystem", id: "erp", suggestion: "erp_2" },
      "edit.errors.invalid.id_taken_suggestion",
      { id: "erp", suggestion: "erp_2" },
    ],
    [
      "id_taken without a suggestion",
      { reason: "id_taken", id: "erp" },
      "edit.errors.invalid.id_taken",
      { id: "erp" },
    ],
    [
      "not_found of a file",
      { reason: "not_found", file: "catalog/systems.c4v" },
      "edit.errors.invalid.not_found_path",
      { file: "catalog/systems.c4v", ref: REF },
    ],
    [
      "not_found of an element",
      { reason: "not_found", element: "element:erp" },
      "edit.errors.invalid.not_found",
      { element: "element:erp", ref: REF },
    ],
    [
      "file_has_errors with a file",
      { reason: "file_has_errors", file: "departments/vertrieb/vertrieb.c4v" },
      "edit.errors.invalid.file_has_errors_path",
      { file: "departments/vertrieb/vertrieb.c4v" },
    ],
    [
      "file_has_errors without a file",
      { reason: "file_has_errors" },
      "edit.errors.invalid.file_has_errors_path",
      { file: "" },
    ],
    [
      "invalid_text without a file",
      { reason: "invalid_text" },
      "edit.errors.invalid.invalid_text",
      {},
    ],
    [
      "file_exists without a file",
      { reason: "file_exists" },
      "edit.errors.invalid.file_exists",
      {},
    ],
    [
      "name_required of a numbered step",
      { reason: "name_required", step: 2 },
      "edit.errors.invalid.name_required_step",
      { number: 3 },
    ],
    [
      "name_required of a named step",
      { reason: "name_required", step: "task_check" },
      "edit.errors.invalid.name_required",
      {},
    ],
    [
      "an unknown reason",
      { reason: "something_new", id: "erp" },
      "edit.errors.invalid.unsupported_operation",
      {},
    ],
  ])("%s", (_name, params, key, expected) => {
    expect(refusalMessage(params, REF)).toEqual({ key, params: expected });
  });
});

describe("refusalText", () => {
  test("names element keys by their DSL path and fills every param", () => {
    const messages = messagesFor("en");
    expect(refusalText({ reason: "not_found", element: "element:erp" }, REF, messages)).toBe(
      `erp does not exist in ${REF} (any more).`,
    );
    expect(refusalText({ reason: "id_taken", id: "erp", suggestion: "erp_2" }, REF, messages)).toBe(
      "The id erp is taken already. erp_2 is free.",
    );
    expect(refusalText({ reason: "file_has_errors" }, REF, messages)).not.toContain("{{");
  });
});
