/**
 * Why a preview or a submit of edit operations failed, as the form shows it (docs/design/README.md
 * "Editing in Mein Bereich", Errors), pure: `editProblem` maps the API error of `previewEdits`,
 * `createProposal` (operations), `commitEdits` and `commitToProposal` (operations) to an
 * `edit.errors.*` text with its params, the
 * fields to mark, the errors the gate found and, for `ref_changed`, the new preview;
 * `editProblemText` renders it for the audience.
 */
import {
  CompileErrorsDetails,
  type EditPreview,
  EditsChangedDetails,
  InvalidChangesDetails,
  InvalidEditDetails,
  refKind,
  type TokenScope,
  type UserRole,
  ValidationIssue,
} from "@c4visual/api-contract";
import type { ResourceKey } from "@c4visual/i18n";
import type { Diagnostic, EditOperation, EditParams, OrgKey } from "@c4visual/model";
import { z } from "zod";
import { ApiRequestError } from "../../lib/api";
import { type Refusal, refusalOf } from "../../lib/refusal";
import type { PreviewNames } from "../diagnostics/render";
import { HEAD_MISSING_KEY } from "../proposals/proposal-text";
import { type EditTextOptions, interpolate, NO_NAMES, plannedLabels } from "./labels";
import { type EditFieldIssue, failedField, fieldsOfBadRequest } from "./operations";

/**
 * An `edit.errors.*` text key, or the proposals' `HEAD_MISSING_KEY`: a proposal whose head commit
 * is gone reads the same in a form as on the review page.
 */
export type EditProblemKey =
  Extract<ResourceKey<"ui">, `edit.errors.${string}`> | typeof HEAD_MISSING_KEY;

/** A refused preview or submit, as the form shows it. */
export interface EditProblem {
  readonly key: EditProblemKey;
  /** The text's params, element keys still keys (`editProblemText` names them). */
  readonly params: EditParams;
  /**
   * Fields to mark (1px `error-line` and the text under the field): a 400 `bad_request`'s
   * operation fields, or the field an `invalid_edit` names.
   */
  readonly fields: readonly EditFieldIssue[];
  /** `invalid_edit`: the refused operation and the planner's reason. */
  readonly invalid?: InvalidEditDetails;
  /** `compile_errors`: the errors the change would introduce (the error note names them). */
  readonly introduced?: readonly Diagnostic[];
  /**
   * `ref_changed` from `commitEdits`: the ref moved and the operations now plan differently. The
   * new preview to confirm; absent when the server sent none (then preview again).
   */
  readonly preview?: EditPreview;
  /** The ref moved or the base is gone: the preview must be computed again before a submit. */
  readonly stale?: boolean;
  /** A network or server failure: "Erneut versuchen" may help; the input is kept. */
  readonly retry?: boolean;
}

/** What the mapping needs to know about the request. */
export interface EditProblemContext {
  /** The ref the preview was planned on, or the proposal's target. */
  readonly ref: string;
  /** The operations sent, in request order (for the field of an `invalid_edit`). */
  readonly operations: readonly EditOperation[];
  /** The signed-in role, for the "Ihre Rolle: …" of a refusal. */
  readonly role?: UserRole | null;
  /** The department the form edits, for "Sie dürfen für Vertrieb keine Vorschläge senden". */
  readonly department?: OrgKey;
  /** Expert mode: file paths and ids instead of the department's name. */
  readonly technical: boolean;
}

const BadRequestDetails = z.object({ issues: z.array(ValidationIssue) });

function problem(
  key: EditProblemKey,
  params: EditParams = {},
  extra: Omit<EditProblem, "key" | "params" | "fields"> & {
    readonly fields?: readonly EditFieldIssue[];
  } = {},
): EditProblem {
  return { key, params, fields: [], ...extra };
}

/**
 * A batch with more operations than one request takes (`checkOperations`' `tooMany`): "Höchstens
 * 50 Änderungen auf einmal …", as a note, since no field is wrong.
 */
export function tooManyProblem(max: number): EditProblem {
  return problem("edit.errors.tooMany", { max });
}

/** The department of a workspace path (`departments/vertrieb/…` → `org:vertrieb`). */
function departmentOf(path: string): OrgKey | undefined {
  const id = /^departments\/([^/]+)\//.exec(path)?.[1];
  return id === undefined ? undefined : (`org:${id}` as OrgKey);
}

/**
 * The text of a planner's refusal, with its variant (`edit.errors.invalid.<reason>[_variant]`);
 * also the reason of an import row's `planner_failed` issue.
 */
export function invalidProblem(
  details: InvalidEditDetails,
  context: EditProblemContext,
): Pick<EditProblem, "key" | "params"> {
  const { params } = details;
  const ref = context.ref;
  switch (details.reason) {
    case "not_found": {
      if (typeof params.step === "number") {
        return {
          key: "edit.errors.invalid.not_found_stepName",
          params: { number: params.step + 1 },
        };
      }
      if (typeof params.step === "string") {
        return { key: "edit.errors.invalid.not_found_step", params };
      }
      if (params.target !== undefined && params.element !== undefined) {
        return { key: "edit.errors.invalid.not_found_usage", params };
      }
      if (typeof params.file === "string" && params.element === undefined) {
        return context.technical
          ? { key: "edit.errors.invalid.not_found_path", params: { file: params.file, ref } }
          : { key: "edit.errors.invalid.not_found_file", params: { ref } };
      }
      return { key: "edit.errors.invalid.not_found", params: { ...params, ref } };
    }
    case "wrong_kind": {
      if (params.element !== undefined) return { key: "edit.errors.invalid.wrong_kind", params };
      const value = Object.values(params).find((item) => typeof item === "string") ?? "";
      return { key: "edit.errors.invalid.wrong_kind_value", params: { value } };
    }
    case "id_taken": {
      const operation = context.operations[details.index];
      const ownId = operation !== undefined && "id" in operation && operation.id !== undefined;
      if (!ownId && !context.technical)
        return { key: "edit.errors.invalid.id_taken_name", params: {} };
      return typeof params.suggestion === "string"
        ? { key: "edit.errors.invalid.id_taken_suggestion", params }
        : { key: "edit.errors.invalid.id_taken", params };
    }
    case "invalid_text":
      return context.technical
        ? { key: "edit.errors.invalid.invalid_text", params }
        : { key: "edit.errors.invalid.invalid_text_plain", params: {} };
    case "file_exists":
      return context.technical
        ? { key: "edit.errors.invalid.file_exists", params }
        : { key: "edit.errors.invalid.file_exists_plain", params: {} };
    case "invalid_id":
      return {
        key:
          typeof params.suggestion === "string"
            ? "edit.errors.invalid.invalid_id_suggestion"
            : "edit.errors.invalid.invalid_id",
        params,
      };
    case "name_required":
      return typeof params.step === "number"
        ? { key: "edit.errors.invalid.name_required_step", params: { number: params.step + 1 } }
        : { key: "edit.errors.invalid.name_required", params: {} };
    case "file_has_errors": {
      const file = typeof params.file === "string" ? params.file : "";
      if (context.technical)
        return { key: "edit.errors.invalid.file_has_errors_path", params: { file } };
      const owner = departmentOf(file);
      return owner === undefined
        ? { key: "edit.errors.invalid.file_has_errors_catalog", params: {} }
        : { key: "edit.errors.invalid.file_has_errors", params: { owner } };
    }
    case "not_department_owned":
      return { key: "edit.errors.invalid.not_department_owned", params };
    case "depends_on_local":
      return { key: "edit.errors.invalid.depends_on_local", params };
    case "part_references":
      return { key: "edit.errors.invalid.part_references", params };
    case "duplicate_declaration":
      return { key: "edit.errors.invalid.duplicate_declaration", params };
    case "shadowed_reference":
      return { key: "edit.errors.invalid.shadowed_reference", params };
    case "archived_process":
      return { key: "edit.errors.invalid.archived_process", params };
    case "own_review_scale":
      return { key: "edit.errors.invalid.own_review_scale", params: {} };
    case "documents_unanswered":
      return { key: "edit.errors.invalid.documents_unanswered", params };
    case "unsupported_operation":
      return { key: "edit.errors.invalid.unsupported_operation", params: {} };
  }
}

/**
 * `details.reason` of a 403 `forbidden` (`authorizeChange`, ADR-0021) → message, in the upload
 * dialog's words: the role refusal is the form's "Sie dürfen für Vertrieb
 * keine Vorschläge senden. Ihre Rolle: …" (the department of the form, else the ref), onto a
 * proposal ref the proposal's author-or-reviewer rule; the department scope says so when the
 * refused paths reach beyond the form's department (the catalog, another department), and has its
 * own sentence across departments (a Key-User proposal changes one department); the token's
 * missing permission (`scope`), the ref, the path and the transport each have their own; no reason
 * is the role's sentence.
 */
function forbiddenProblem(refusal: Refusal, context: EditProblemContext): EditProblem {
  const { ref } = context;
  const role = context.role ?? "viewer";
  const roleProblem = () =>
    context.department === undefined
      ? problem("edit.errors.forbiddenRef", { ref, role })
      : problem("edit.errors.forbidden", { department: context.department, role });
  switch (refusal.reason) {
    case undefined:
      return roleProblem();
    case "role":
      return refKind(ref) === "proposal"
        ? problem("edit.errors.forbiddenProposalRole", { ref })
        : roleProblem();
    case "department": {
      // Only department paths count, as the server's scopeOf counts them: a catalog path
      // beside one other department is a scope refusal, not one across departments.
      const owners = refusal.paths.map(departmentOf);
      const departments = new Set(owners.filter((key) => key !== undefined));
      if (departments.size > 1) return problem("edit.errors.forbiddenDepartments");
      const ownOnly =
        context.department !== undefined && owners.every((owner) => owner === context.department);
      return ownOnly ? roleProblem() : problem("edit.errors.outsideScope");
    }
    case "token-scope":
      return problem("edit.errors.forbiddenTokenScope", {
        ...(refusal.scope === undefined ? {} : { scope: refusal.scope }),
      });
    case "ref":
      return problem("edit.errors.forbiddenTarget", { ref });
    case "path":
      return problem("edit.errors.forbiddenPath");
    case "transport":
      return problem("edit.errors.forbiddenTransport");
  }
}

/**
 * The problem of a failed `previewEdits`, `createProposal` (operations), `commitEdits` or
 * `commitToProposal` (operations):
 *
 * - 403 `forbidden`: the reason's own text (`forbiddenProblem`): "Sie dürfen für Vertrieb keine
 *   Vorschläge senden. Ihre Rolle: …" for the role (the department of the form, else the ref); a
 *   Key-User proposal across departments (`reason: department` with paths of more than one
 *   department) has its own sentence;
 * - 422 `invalid_edit`: the planner's reason (every one of `EDIT_FAILURE_REASONS`, with the variant
 *   its params ask for) and the refused operation's field;
 * - 422 `compile_errors`: the errors the change introduces;
 * - 409 `ref_changed`: the new preview from `EditsChangedDetails`; `invalid_changes`
 *   `base-not-on-target` (the target was reset under the preview) and `proposal_changed` (the
 *   proposal moved) ask for a new preview too; a closed or unknown proposal takes no change;
 * - 404 `proposal_head_missing`: the proposal's head commit is gone after a partial restore; no new
 *   preview or retry helps, an admin must restore the backup (`HEAD_MISSING_KEY`);
 * - 400 `bad_request`: the operation fields the schema refuses;
 * - network and server failures: "Das hat nicht geklappt", with retry.
 */
export function editProblem(error: unknown, context: EditProblemContext): EditProblem {
  if (!(error instanceof ApiRequestError))
    return problem("edit.errors.failed", {}, { retry: true });
  const ref = context.ref;
  switch (error.code) {
    case "forbidden":
      return forbiddenProblem(refusalOf(error.details), context);
    case "invalid_edit": {
      const details = InvalidEditDetails.safeParse(error.details);
      if (!details.success) return problem("edit.errors.failed");
      const { key, params } = invalidProblem(details.data, context);
      const operation = context.operations[details.data.index];
      const field =
        operation === undefined
          ? undefined
          : failedField(operation, { reason: details.data.reason, params: details.data.params });
      return problem(key, params, {
        invalid: details.data,
        fields: [
          field === undefined
            ? { index: details.data.index }
            : { index: details.data.index, field },
        ],
      });
    }
    case "compile_errors": {
      const details = CompileErrorsDetails.safeParse(error.details);
      return problem(
        "edit.errors.compileErrors",
        {},
        {
          introduced: details.success ? details.data.introduced : [],
        },
      );
    }
    case "ref_changed": {
      const details = EditsChangedDetails.safeParse(error.details);
      return problem(
        "edit.errors.refChanged",
        { ref },
        {
          stale: true,
          ...(details.success ? { preview: details.data.preview } : {}),
        },
      );
    }
    case "proposal_changed":
      return problem("edit.errors.proposalChanged", { ref }, { stale: true });
    case "proposal_not_open":
    case "proposal_not_found":
      return problem("edit.errors.proposalNotOpen", { ref });
    case "ref_not_found":
      return problem("edit.errors.refNotFound", { ref });
    case "proposal_head_missing":
      return problem(HEAD_MISSING_KEY);
    case "invalid_changes": {
      const details = InvalidChangesDetails.safeParse(error.details);
      const reason = details.success ? details.data.reason : undefined;
      if (reason === "no-changes" || reason === "up-to-date") {
        return problem("edit.errors.noChanges", { ref });
      }
      if (reason === "base-not-on-target") {
        return problem("edit.errors.refChanged", { ref }, { stale: true });
      }
      if (reason === "unsafe-path") {
        const { path, twin } = details.data ?? {};
        return path === undefined
          ? problem("edit.errors.failed")
          : twin === undefined
            ? problem("edit.errors.unsafePath", { path })
            : problem("edit.errors.caseTwin", { path, twin });
      }
      // A file the change would write is no valid Unicode text, as the editor's save says.
      if (reason === "not-unicode") {
        return context.technical
          ? problem("edit.errors.notUnicode", { file: details.data?.path ?? "" })
          : problem("edit.errors.notUnicodePlain");
      }
      return problem("edit.errors.failed");
    }
    case "payload_too_large":
      return problem("edit.errors.tooLarge");
    case "bad_request": {
      const details = BadRequestDetails.safeParse(error.details);
      return problem(
        "edit.errors.badRequest",
        {},
        {
          fields: details.success ? fieldsOfBadRequest(details.data.issues) : [],
        },
      );
    }
    case "network_error":
      return problem("edit.errors.network", {}, { retry: true });
    // Safe to send again: a proposal carries its own id (`useRequestIds`), and a commit is planned again.
    case "outcome_unknown":
      return problem("edit.errors.unknown", {}, { retry: true });
    default:
      return problem("edit.errors.failed", {}, { retry: true });
  }
}

/**
 * A refusal of the plan the server made at submit (it plans again on the target's head, which may
 * have moved since the preview): the new errors (`compile_errors`), a planner's refusal
 * (`invalid_edit`) or nothing left to change. The preview is planned again, so it shows what the
 * server refused rather than the older plan beside a note that contradicts it, and the submit
 * button follows that plan: a new plan without the refusal can be sent again.
 */
export function replansPreview(problem: EditProblem): boolean {
  return (
    problem.key === "edit.errors.compileErrors" ||
    problem.invalid !== undefined ||
    problem.key === "edit.errors.noChanges"
  );
}

/**
 * The note's text of a problem for the audience: element keys named (`plannedLabels`, with the
 * last preview's names when there is one), the role by its label ("Key-User").
 */
export function editProblemText(
  editProblem: EditProblem,
  options: EditTextOptions,
  names: PreviewNames = NO_NAMES,
): string {
  const labels = plannedLabels(options, names);
  const { role, scope, ...params } = editProblem.params;
  const values: Record<string, string | number> = { ...interpolate(params, labels, options) };
  if (typeof role === "string") values.role = options.t(`role.${role as UserRole}`);
  if (typeof scope === "string") values.scope = options.t(`scope.${scope as TokenScope}`);
  return options.t(editProblem.key, values);
}
