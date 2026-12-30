import {
  CompileErrorsDetails,
  InvalidChangesDetails,
  PayloadTooLargeDetails,
  type RefusalReason,
  refKind,
  type TokenScope,
  UploadPreview,
} from "@c4visual/api-contract";
import type { ResourceKey } from "@c4visual/i18n";
import type { Diagnostic } from "@c4visual/model";
import { z } from "zod";
import { ApiRequestError } from "../../lib/api";
import { refusalOf } from "../../lib/refusal";
import { HEAD_MISSING_KEY } from "../proposals/proposal-text";
import { NotUtf8Error } from "./files";

/** The texts of documents an upload leaves out, as the preview and a refusal name them. */
export type SkippedDocuments = NonNullable<UploadPreview["skippedDocuments"]>;

/** Why an upload failed, as the dialog shows it: an i18n key with its params. */
export interface UploadProblem {
  readonly key: ResourceKey<"ui">;
  readonly params: Readonly<Record<string, string | number>>;
  /** Staging the same files again can help: the ref moved, or the staged upload expired. */
  readonly restage: boolean;
  /** `compile_errors`: the upload's new errors (`details.introduced`), named in the note. */
  readonly introduced?: readonly Diagnostic[];
  /** `no-workspace-files`: the texts the server cannot store, each with its reason, for the note. */
  readonly skipped?: SkippedDocuments;
  /** `forbidden` for a token without a scope: the scope, named in the note (`scope.<name>`). */
  readonly scope?: TokenScope;
}

/** `details.reason` of `invalid_upload` (the server's `InvalidUploadReason`) → message. */
const INVALID_UPLOAD = {
  "no-changes": "review.upload.errors.noChanges",
  "invalid-zip": "review.upload.errors.invalidZip",
  "unsafe-path": "review.upload.errors.unsafePath",
  "duplicate-path": "review.upload.errors.duplicatePath",
  "not-utf8": "review.upload.errors.notUtf8",
  "no-workspace-files": "review.upload.errors.noWorkspaceFiles",
} as const satisfies Readonly<Record<string, ResourceKey<"ui">>>;

const InvalidUploadDetails = z.object({
  reason: z.string(),
  path: z.string().optional(),
  /** `no-workspace-files` of an upload whose texts cannot be stored; absent on older servers. */
  skippedDocuments: UploadPreview.shape.skippedDocuments.catch(undefined),
});

const MIB = 1024 * 1024;

function problem(
  key: ResourceKey<"ui">,
  params: Readonly<Record<string, string | number>> = {},
  restage = false,
): UploadProblem {
  return { key, params, restage };
}

/**
 * `details.reason` of a 403 `forbidden` (`authorizeChange`, ADR-0021) → message. `role` onto a
 * proposal ref is the proposal's rule (its author or a reviewer adds commits),
 * `forbiddenProposalRole`; onto an interview proposal only a reviewer does (ADR-0017),
 * `forbiddenInterviewProposal`.
 */
const FORBIDDEN = {
  role: "review.upload.errors.forbiddenRole",
  department: "review.upload.errors.outsideScope",
  "token-scope": "review.upload.errors.forbiddenTokenScope",
  ref: "review.upload.errors.forbiddenRef",
  path: "review.upload.errors.forbiddenPath",
  transport: "review.upload.errors.forbiddenTransport",
} as const satisfies Readonly<Record<RefusalReason, ResourceKey<"ui">>>;

/**
 * A 403 `forbidden` at `ref`: the reason's own text; a token scope without a reason (the access
 * hook) counts as `token-scope`; no reason at all (the route's role) is the general refusal.
 */
function forbiddenProblem(details: unknown, ref: string, target: UploadTarget): UploadProblem {
  const { reason: effective, scope } = refusalOf(details);
  if (effective === undefined) return problem("review.upload.errors.forbidden", { ref });
  if (effective === "role" && refKind(ref) === "proposal") {
    return target.interviewProposal === true
      ? problem("review.upload.errors.forbiddenInterviewProposal")
      : problem("review.upload.errors.forbiddenProposalRole", { ref });
  }
  const found = problem(FORBIDDEN[effective], { ref });
  return scope === undefined ? found : { ...found, scope };
}

/** What the dialog knows of the ref it uploads to, beyond its name. */
export interface UploadTarget {
  /** The ref is an open interview proposal (origin `interview`, `useProposalAuthor`). */
  readonly interviewProposal?: boolean;
  /** What the button makes of the files: a commit of the ref (default), or a new proposal. */
  readonly save?: "commit" | "propose";
}

/**
 * The message for a failed stage, commit or propose call at `ref`. Anything unexpected is
 * `failed`.
 */
export function uploadProblem(
  error: unknown,
  ref: string,
  target: UploadTarget = {},
): UploadProblem {
  // A picked file that is not UTF-8 text, refused before anything is sent (as the server
  // refuses one in a zip).
  if (error instanceof NotUtf8Error) {
    return problem("review.upload.errors.notUtf8", { ref, path: error.path });
  }
  if (!(error instanceof ApiRequestError)) return problem("review.upload.errors.readFailed");
  switch (error.code) {
    case "outcome_unknown":
      return target.save === "propose"
        ? problem("shell.unknown.proposal")
        : problem("review.upload.errors.unknown", { ref });
    case "forbidden":
      return forbiddenProblem(error.details, ref, target);
    case "ref_not_found":
      return problem("review.upload.errors.refNotFound", { ref });
    case "ref_changed":
      return problem("review.upload.errors.refChanged", { ref }, true);
    case "upload_not_found":
      return problem("review.upload.errors.uploadExpired", {}, true);
    case "compile_errors": {
      const details = CompileErrorsDetails.safeParse(error.details);
      const introduced = details.success ? details.data.introduced : [];
      return { ...problem("review.upload.errors.compileErrors"), introduced };
    }
    case "proposal_not_found":
      return problem("review.upload.errors.proposalNotFound", { ref });
    case "proposal_not_open":
      return problem("review.upload.errors.proposalNotOpen", { ref });
    // The proposal's head commit is gone after a partial restore: staging again cannot help, an
    // admin must restore the backup; the review page says the same.
    case "proposal_head_missing":
      return problem(HEAD_MISSING_KEY);
    // The proposal got a commit since staging: the staged upload is used up, stage it again.
    case "proposal_changed":
      return problem("review.upload.errors.proposalChanged", { ref }, true);
    case "invalid_changes": {
      const details = InvalidChangesDetails.safeParse(error.details);
      const reason = details.success ? details.data.reason : undefined;
      // The staged base left the branch's history (the branch was created again).
      if (reason === "base-not-on-target") {
        return problem("review.upload.errors.refChanged", { ref }, true);
      }
      // Staging refuses such text first (`invalid_upload` not-utf8); the same text if it slips by.
      if (reason === "not-unicode") {
        return problem("review.upload.errors.notUtf8", { ref, path: details.data?.path ?? "" });
      }
      // A file whose name differs from another only in letter case: the check refuses it
      // as `invalid_upload`; the same text if a commit of the staged files meets one.
      if (reason === "unsafe-path" && details.data?.path !== undefined) {
        return problem("review.upload.errors.unsafePath", { ref, path: details.data.path });
      }
      return reason === "no-changes" || reason === "up-to-date"
        ? problem("review.upload.errors.noChanges", { ref })
        : problem("review.upload.errors.failed");
    }
    case "payload_too_large": {
      const details = PayloadTooLargeDetails.safeParse(error.details);
      if (!details.success) return problem("review.upload.errors.tooLarge");
      return details.data.limit === "maxBytes"
        ? problem("review.upload.errors.tooLargeBytes", {
            max: Math.max(1, Math.floor(details.data.maxBytes / MIB)),
          })
        : problem("review.upload.errors.tooManyFiles", { max: details.data.maxFiles });
    }
    case "invalid_upload": {
      const details = InvalidUploadDetails.safeParse(error.details);
      const reason = details.success ? details.data.reason : undefined;
      if (reason === undefined || !Object.hasOwn(INVALID_UPLOAD, reason)) {
        return problem("review.upload.errors.failed");
      }
      const skipped = details.data?.skippedDocuments ?? [];
      if (reason === "no-workspace-files" && skipped.length > 0) {
        return { ...problem("review.upload.errors.noneStorable"), skipped };
      }
      return problem(INVALID_UPLOAD[reason as keyof typeof INVALID_UPLOAD], {
        ref,
        path: details.success ? (details.data.path ?? "") : "",
      });
    }
    default:
      return problem("review.upload.errors.failed");
  }
}
