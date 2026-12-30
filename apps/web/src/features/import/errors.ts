import {
  CompileErrorsDetails,
  IMPORT_LIMITS,
  ImportChangedDetails,
  ImportOperationLimitDetails,
  type ImportPreview,
  InvalidChangesDetails,
  InvalidImportDetails,
  type InvalidImportReason,
  PayloadTooLargeDetails,
} from "@c4visual/api-contract";
import type { ResourceKey } from "@c4visual/i18n";
import { ApiRequestError } from "../../lib/api";

/** Why an import call failed, as the dialog shows it: an i18n key with its params. */
export interface ImportProblem {
  readonly key: ResourceKey<"ui">;
  readonly params: Readonly<Record<string, string | number>>;
  /**
   * Previewing the same file again can help: the ref moved (and the answer brought no new
   * preview), or the previewed base left the target's history.
   */
  readonly replan: boolean;
}

/**
 * `details.reason` of `invalid_import` (`InvalidImportReason`, ADR-0032) → message, one per
 * reason (invariant 9; the plan row "Import limits").
 */
const INVALID_IMPORT = {
  unsupported_format: "import.errors.unsupported_format",
  encrypted: "import.errors.encrypted",
  empty: "import.errors.empty",
  too_many_rows: "import.errors.too_many_rows",
  no_known_headers: "import.errors.no_known_headers",
} as const satisfies Readonly<Record<InvalidImportReason, ResourceKey<"ui">>>;

const MIB = 1024 * 1024;

function problem(
  key: ResourceKey<"ui">,
  params: Readonly<Record<string, string | number>> = {},
  replan = false,
): ImportProblem {
  return { key, params, replan };
}

/** A file the server cannot use (`invalid_import`, 422): the reason's own text. */
function invalidImportProblem(details: unknown): ImportProblem {
  const parsed = InvalidImportDetails.safeParse(details);
  if (!parsed.success) return problem("import.errors.unsupported_format");
  const { reason, sheet, maxRows } = parsed.data;
  switch (reason) {
    case "too_many_rows":
      return problem(INVALID_IMPORT.too_many_rows, {
        sheet: sheet ?? "",
        maxRows: maxRows ?? IMPORT_LIMITS.maxRows,
      });
    // A CSV file read as the chosen content names that sheet: its header row names none of the
    // kind's columns.
    case "no_known_headers":
      return sheet === undefined
        ? problem(INVALID_IMPORT.no_known_headers)
        : problem("import.errors.no_known_headers_sheet", { sheet });
    default:
      return problem(INVALID_IMPORT[reason]);
  }
}

/**
 * 413 `payload_too_large`: the file is larger than `C4V_UPLOAD_MAX_MB` (`PayloadTooLargeDetails`),
 * or the planned rows hold more than `IMPORT_LIMITS.maxOperations` operations
 * (`ImportOperationLimitDetails`, from a submit).
 */
function tooLargeProblem(details: unknown): ImportProblem {
  const operations = ImportOperationLimitDetails.safeParse(details);
  if (operations.success) {
    return problem("import.errors.tooManyOperations", {
      count: operations.data.operations,
      max: operations.data.maxOperations,
    });
  }
  const bytes = PayloadTooLargeDetails.safeParse(details);
  if (bytes.success && bytes.data.limit === "maxBytes") {
    return problem("import.errors.tooLargeBytes", {
      max: Math.max(1, Math.floor(bytes.data.maxBytes / MIB)),
    });
  }
  return problem("import.errors.tooLarge");
}

/**
 * The message for a failed `previewImport`, `commitImport` or `proposeImport` at `ref`. A
 * `ref_changed` that brings the new preview is the "ref moved" dialog's (`changedPreview`), not a
 * message; anything unexpected is `failed`. With `department` (its name), the call was a
 * department's import of local tools: a refusal names the department scope, and the ref
 * may lack the department (`element_not_found`).
 */
export function importProblem(error: unknown, ref: string, department?: string): ImportProblem {
  if (!(error instanceof ApiRequestError)) return problem("import.errors.readFailed");
  if (department !== undefined) {
    if (error.code === "forbidden") return problem("import.errors.forbiddenLocal");
    if (error.code === "element_not_found") {
      return problem("import.errors.departmentNotFound", { ref, department });
    }
  }
  switch (error.code) {
    case "invalid_import":
      return invalidImportProblem(error.details);
    case "payload_too_large":
      return tooLargeProblem(error.details);
    case "forbidden":
      return problem("import.errors.forbidden", { ref });
    case "ref_not_found":
      return problem("import.errors.refNotFound", { ref });
    case "ref_changed":
      return problem("import.errors.refChanged", { ref }, true);
    case "compile_errors": {
      const details = CompileErrorsDetails.safeParse(error.details);
      // Without them the ref moved: the preview offers no save that brings errors.
      return details.success
        ? problem("import.errors.compileErrors", { count: details.data.introduced.length })
        : problem("import.errors.refChanged", { ref }, true);
    }
    case "invalid_changes": {
      const details = InvalidChangesDetails.safeParse(error.details);
      const reason = details.success ? details.data.reason : undefined;
      if (reason === "base-not-on-target") {
        return problem("import.errors.refChanged", { ref }, true);
      }
      if (reason === "unsafe-path") {
        const { path, twin } = details.data ?? {};
        return path === undefined
          ? problem("import.errors.failed")
          : twin === undefined
            ? problem("import.errors.unsafePath", { path })
            : problem("import.errors.caseTwin", { path, twin });
      }
      return reason === "no-changes" || reason === "up-to-date"
        ? problem("import.errors.noChanges", { ref })
        : problem("import.errors.failed");
    }
    default:
      return problem("import.errors.failed");
  }
}

/**
 * The message when nobody could say whether a save came in (`outcome_unknown`): for "Übernehmen" the plan tells, for a
 * proposal the list in the "Prüfung". `undefined` for any other failure.
 */
export function unknownOutcome(
  error: unknown,
  ref: string,
  save: "commit" | "propose",
): ImportProblem | undefined {
  if (!(error instanceof ApiRequestError) || error.code !== "outcome_unknown") return undefined;
  return save === "commit"
    ? problem("import.errors.commitUnknown", { ref }, true)
    : problem("import.errors.proposalUnknown");
}

/**
 * The new preview of a refused `commitImport` (409 `ref_changed`, `ImportChangedDetails`): the ref
 * moved and the rows plan differently on its new head. `undefined` for any other failure.
 */
export function changedPreview(error: unknown): ImportPreview | undefined {
  if (!(error instanceof ApiRequestError) || error.code !== "ref_changed") return undefined;
  const details = ImportChangedDetails.safeParse(error.details);
  return details.success ? details.data.preview : undefined;
}
