/**
 * Form state → edit operations (ADR-0022), pure. A guided form builds `EditOperation`s from its
 * fields; `checkOperations` validates them with the contract's `EditOperationSchema` before
 * anything is sent, so a field the schema refuses (an empty name, a key of the wrong kind) is
 * marked at once. `fieldOfIssue` and `failedField` say which field of which operation a refusal is
 * about: a schema issue (the client's, or the server's 400 `bad_request`) or a planner's
 * `invalid_edit` (`InvalidEditDetails`).
 */
import { EDIT_LIMITS, PreviewEditsRequest, type ValidationIssue } from "@c4visual/api-contract";
import type { EditFailure, EditOperation, EditParam } from "@c4visual/model";

/** A field of one operation in the batch that is refused: the form marks it. */
export interface EditFieldIssue {
  /** Index of the operation in the batch. */
  readonly index: number;
  /** The operation's field (`name`, `usedBy`, `steps`); absent when the whole operation is meant. */
  readonly field?: string;
}

export type CheckedOperations =
  | { readonly ok: true; readonly operations: readonly EditOperation[] }
  | {
      readonly ok: false;
      readonly issues: readonly EditFieldIssue[];
      /**
       * The batch holds more operations than one request takes: the most it takes
       * (`EDIT_LIMITS.operations`). No field is wrong, so the form says so in a note.
       */
      readonly tooMany?: number;
    };

/**
 * The batch as `previewEdits` and the submit routes take it: 1 to 50 operations that pass
 * `EditOperationSchema` (parsed, so frozen). Otherwise the fields to mark, one entry per refused
 * field in the schema's order, and `tooMany` for a batch over the limit; an empty batch has no
 * issue (there is nothing to send yet).
 */
export function checkOperations(operations: readonly EditOperation[]): CheckedOperations {
  if (operations.length === 0) return { ok: false, issues: [] };
  const parsed = PreviewEditsRequest.safeParse({ operations });
  if (parsed.success) return { ok: true, operations: parsed.data.operations };
  const issues = uniqueIssues(parsed.error.issues.map((issue) => issue.path));
  const tooMany = parsed.error.issues.some(
    (issue) =>
      issue.code === "too_big" && issue.path.length === 1 && issue.path[0] === "operations",
  );
  return tooMany ? { ok: false, issues, tooMany: EDIT_LIMITS.operations } : { ok: false, issues };
}

/**
 * The field of a schema issue path inside a request body (`["operations", 0, "name"]` → operation
 * 0, `name`); `undefined` for a path outside the operations (the title, the note).
 */
export function fieldOfIssue(path: readonly PropertyKey[]): EditFieldIssue | undefined {
  const [list, index, field] = path;
  if (list !== "operations" || typeof index !== "number") return undefined;
  return typeof field === "string" ? { index, field } : { index };
}

/** The fields a 400 `bad_request` refuses (`details.issues` of the body part). */
export function fieldsOfBadRequest(issues: readonly ValidationIssue[]): EditFieldIssue[] {
  return uniqueIssues(issues.filter((issue) => issue.part === "body").map((issue) => issue.path));
}

function uniqueIssues(paths: readonly (readonly PropertyKey[])[]): EditFieldIssue[] {
  const seen = new Set<string>();
  const issues: EditFieldIssue[] = [];
  for (const path of paths) {
    const issue = fieldOfIssue(path);
    if (issue === undefined) continue;
    const id = `${issue.index} ${issue.field ?? ""}`;
    if (seen.has(id)) continue;
    seen.add(id);
    issues.push(issue);
  }
  return issues;
}

/**
 * The params a planner names the refused value with, most specific first: a missing step, lane or
 * usage target before the process or user it belongs to.
 */
const PARAM_PRIORITY = [
  "step",
  "lane",
  "target",
  "part",
  "file",
  "local",
  "element",
  "group",
  "process",
  "department",
] as const;

/** The value sets a planner checks by field (`wrong_kind` with `{ [field]: value }`). */
const VALUE_FIELDS = ["category", "protocol", "format"] as const;

function matches(value: unknown, wanted: EditParam): boolean {
  if (typeof wanted !== "string") return false;
  if (value === wanted) return true;
  if (!Array.isArray(value)) return false;
  return value.some(
    (item: unknown) =>
      item === wanted ||
      (typeof item === "object" &&
        item !== null &&
        (item as { target?: unknown }).target === wanted),
  );
}

/**
 * The field of `operation` a planner's refusal is about, so the form marks it (1px `error-line`
 * and the 12px line under the field): the field holding the value the failure names (`not_found`
 * `{ element: "element:crm" }` → the field set to `element:crm`), `id` or else `name` for
 * `id_taken` / `invalid_id` (a form without an id field derives it from the name), the
 * value-set field of `wrong_kind`, and `steps` for a new process's step without a name. `undefined` when the failure
 * names nothing of the operation (`file_has_errors`, `unsupported_operation`).
 */
export function failedField(operation: EditOperation, failure: EditFailure): string | undefined {
  const { params } = failure;
  const fields = Object.entries(operation).filter(([field]) => field !== "op");
  if (failure.reason === "id_taken" || failure.reason === "invalid_id") {
    if (fields.some(([field, value]) => field === "id" && value !== undefined)) return "id";
    return fields.some(([field]) => field === "name") ? "name" : undefined;
  }
  if (failure.reason === "wrong_kind") {
    const field = VALUE_FIELDS.find((name) => Object.hasOwn(params, name));
    if (field !== undefined) return field;
  }
  if (failure.reason === "name_required") return typeof params.step === "number" ? "steps" : "name";
  if (failure.reason === "not_found" && typeof params.step === "number") return "steps";
  if (failure.reason === "file_has_errors" || failure.reason === "unsupported_operation") {
    return undefined;
  }
  for (const name of PARAM_PRIORITY) {
    const wanted = params[name];
    if (wanted === undefined) continue;
    const found = fields.find(([, value]) => matches(value, wanted));
    if (found !== undefined) return found[0];
  }
  return undefined;
}
