import {
  type ApiError,
  InvalidChangesDetails,
  InvalidWordFileDetails,
  PayloadTooLargeDetails,
  ProposalBehindDetails,
  WordImportFullDetails,
} from "@c4visual/api-contract";
import type { ParseKeys } from "i18next";
import { ApiRequestError, isOutcomeUnknown } from "../../lib/api";

/** Why a file was not read or its proposal was not made, as the table says it. */
export interface WordImportProblem {
  readonly key: Extract<ParseKeys, `wordImport.${"errors" | "save"}.${string}`>;
  readonly max?: number;
  /** The proposal the text names. */
  readonly number?: number;
}

type Refused = Pick<ApiError, "code" | "details">;

const MIB = 1024 * 1024;

/** The import is gone, and with it everything the server had read; or it lacks a file. */
export function isImportGone(error: unknown): boolean {
  return error instanceof ApiRequestError && error.code === "word_import_not_found";
}

export function isSessionEnded(error: unknown): boolean {
  return error instanceof ApiRequestError && error.code === "unauthenticated";
}

/** Without an answer, or with a broken one, nobody knows what the server did. */
export function isAnswerLost(error: unknown): boolean {
  return (
    error instanceof ApiRequestError &&
    (error.status === 0 || error.status >= 500 || error.code === "invalid_response")
  );
}

/** A Word file larger than an upload may be. */
export function tooLarge(maxBytes: number): WordImportProblem {
  return { key: "wordImport.errors.tooLarge", max: Math.floor(maxBytes / MIB) };
}

/** `addWordImportFile` was refused. */
export function readProblem(error: unknown): WordImportProblem {
  if (!(error instanceof ApiRequestError)) return { key: "wordImport.save.failed" };
  switch (error.code) {
    case "word_import_full": {
      const details = WordImportFullDetails.safeParse(error.details);
      if (!details.success) return { key: "wordImport.save.failed" };
      const { limit, max } = details.data;
      return {
        key: `wordImport.errors.full_${limit}`,
        max: limit === "files" ? max : Math.floor(max / MIB),
      };
    }
    case "payload_too_large": {
      const details = PayloadTooLargeDetails.safeParse(error.details);
      return details.success
        ? tooLarge(details.data.maxBytes)
        : { key: "wordImport.errors.unpacked_too_large" };
    }
    case "service_unavailable":
      return { key: "wordImport.errors.unavailable" };
    case "word_import_not_found":
      return { key: "wordImport.errors.word_import_not_found" };
    default:
      // A proxy that answers in the server's place says as little as a connection that broke.
      return isOutcomeUnknown(error) ? { key: "wordImport.save.network" } : general(error);
  }
}

/** A proposal was refused, or the whole request. */
export function saveProblem(error: Refused | unknown): WordImportProblem {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return { key: "wordImport.save.failed" };
  }
  const { code, details } = error as Refused;
  if (code === "merge_conflict" || code === "compile_errors") {
    const behind = ProposalBehindDetails.safeParse(details);
    if (behind.success) {
      return { key: "wordImport.save.proposalBehind", number: behind.data.proposal };
    }
  }
  return general(error as Refused);
}

function general({ code, details }: Refused | ApiRequestError): WordImportProblem {
  switch (code) {
    // Also when it is saved: nothing is left of a file whose only picture an admin removed meanwhile.
    case "invalid_word_file": {
      const parsed = InvalidWordFileDetails.safeParse(details);
      return { key: `wordImport.errors.${parsed.success ? parsed.data.reason : "damaged"}` };
    }
    case "forbidden":
      return { key: "wordImport.save.forbidden" };
    case "invalid_edit":
    case "element_not_found":
      return { key: "wordImport.save.gone" };
    case "compile_errors":
      return { key: "wordImport.save.errors" };
    case "payload_too_large":
      return { key: "wordImport.save.tooLarge" };
    case "picture_store_full":
      return { key: "wordImport.save.picturesFull" };
    case "ref_not_found":
      return { key: "wordImport.save.refGone" };
    case "invalid_changes": {
      const parsed = InvalidChangesDetails.safeParse(details);
      return parsed.success && parsed.data.reason === "base-not-on-target"
        ? { key: "wordImport.save.refChanged" }
        : { key: "wordImport.save.failed" };
    }
    case "conflict":
      return { key: "wordImport.errors.conflict" };
    case "word_import_not_found":
      return { key: "wordImport.errors.word_import_not_found" };
    case "network_error":
    case "outcome_unknown":
      return { key: "wordImport.save.network" };
    case "unauthenticated":
      return { key: "wordImport.save.sessionEnded" };
    default:
      return { key: "wordImport.save.failed" };
  }
}
