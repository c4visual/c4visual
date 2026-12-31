/**
 * The actions of a proposal's review page without React (docs/design/README.md "Prüfung",
 * ADR-0023 "Permissions"): who sees "Übernehmen", "Ablehnen", "Rückfrage", "Zurückziehen" and
 * "Titel bearbeiten", what a merge and an edit of the texts send, and how a refusal reads. The
 * buttons (`proposal-action-buttons.tsx`) and the tests share them. This only shapes the UI; the
 * server decides (invariant 8).
 */
import {
  type Audience,
  CompileErrorsDetails,
  type EditProposalRequest,
  ForbiddenDetails,
  hasRole,
  InvalidChangesDetails,
  MergeConflictDetails,
  type MergeProposalRequest,
  ProposalArchiveConflictDetails,
  type ProposalDetail,
  type ProposalReview,
  type ProposalSummary,
  ProposalTitle,
  type RefusalReason,
  ROUTES,
  roleAllows,
  type TokenScope,
  type UserRole,
} from "@c4visual/api-contract";
import type { OrgKey } from "@c4visual/model";
import { ApiRequestError, isOutcomeUnknown } from "../../lib/api";
import { refusalOf } from "../../lib/refusal";
import { showsEditEntries } from "../../preferences/audience";
import { changesAsAuthor } from "./author-rights";
import { approvesAsKeyUser } from "./document-review";
import { HEAD_MISSING_KEY } from "./proposal-text";

/** Who looks at the proposal: the session's role and user, and the audience mode. */
export interface ActionViewer {
  readonly role: UserRole | null | undefined;
  readonly userId: string | undefined;
  readonly audience: Audience;
  /** The departments the person is a KeyUser of. */
  readonly departments?: readonly OrgKey[];
}

/** Which actions the header offers. */
export interface ProposalActionSet {
  /**
   * "Übernehmen": Experts and admins in Expert mode (disabled with a reason while it cannot merge). Also a KeyUser who may
   * approve it, in Key-User mode (`approvesAsKeyUser`); how it reads says `mergeWord`.
   */
  readonly merge: boolean;
  /** "Ablehnen" with a reason: whoever sees `merge`. */
  readonly decline: boolean;
  /** "Rückfrage": whoever sees `merge`, not on their own proposal (ADR-0023). */
  readonly requestChanges: boolean;
  /**
   * "Zurückziehen": the author (a keyuser or above), not in Management mode; never on an interview
   * proposal, which only reviewers close (ADR-0023 "Permissions").
   */
  readonly withdraw: boolean;
  /**
   * "Titel bearbeiten" (title and description): the author (a keyuser or above), not in
   * Management mode, and Experts and admins in Expert mode; an interview proposal's texts a
   * reviewer only (ADR-0017).
   */
  readonly editTexts: boolean;
}

/**
 * Whether the role reviews every proposal: Experts and admins. The routes let a KeyUser in as well, whose right depends on the
 * proposal (`approval`, ADR-0051; `approvesAsKeyUser`).
 */
function reviews(role: ActionViewer["role"]): boolean {
  return role != null && hasRole(role, "expert");
}

const NONE: ProposalActionSet = {
  merge: false,
  decline: false,
  requestChanges: false,
  withdraw: false,
  editTexts: false,
};

/**
 * The actions of an open proposal for the viewer, from the role ({@link reviews}, `withdrawProposal`,
 * `editProposal`) and the author. Closed proposals take
 * none. Management mode carries no actions; Key-User mode keeps only the author's "Zurückziehen"
 * and "Titel bearbeiten", and the reviewer's actions for a KeyUser who may approve the proposal (ADR-0051); Expert mode shows the reviewer's actions to Experts and admins, an Expert author keeping them too (an author never
 * asks themself a Rückfrage: the server refuses it). An interview proposal (`origin: interview`)
 * has no "Zurückziehen", also for its author: after the submit its participant reads and comments
 * only (ADR-0017), so a reviewer closes it with "Ablehnen"; `changesAsAuthor` holds that
 * rule. The plain author check stays for "Rückfrage". "Titel bearbeiten" follows the
 * server's rule for added commits (`isAuthorOrReviewer`): the author in Key-User and Expert
 * mode, a reviewer where the reviewer's actions show, so an interview proposal's author has none.
 */
export function proposalActions(
  proposal: Pick<ProposalSummary, "status" | "createdBy" | "origin"> &
    Pick<ProposalDetail, "approval">,
  viewer: ActionViewer,
): ProposalActionSet {
  if (proposal.status !== "open" || !showsEditEntries(viewer.audience)) return NONE;
  const author = viewer.userId !== undefined && proposal.createdBy.id === viewer.userId;
  const expertMode = viewer.audience === "expert";
  const reviewer = expertMode && reviews(viewer.role);
  const { departments = [] } = viewer;
  const merge = reviewer || approvesAsKeyUser(proposal.approval, { ...viewer, departments });
  const decline = merge;
  return {
    merge,
    decline,
    requestChanges: merge && !author && roleAllows(ROUTES.createComment.role, viewer.role),
    withdraw:
      changesAsAuthor(proposal, viewer.userId) &&
      roleAllows(ROUTES.withdrawProposal.role, viewer.role),
    editTexts:
      (reviewer || changesAsAuthor(proposal, viewer.userId)) &&
      roleAllows(ROUTES.editProposal.role, viewer.role),
  };
}

/**
 * Whether the review page says "Zum Übernehmen oder Ablehnen wechseln Sie oben in den Modus
 * Expert." (one neutral line and no button, as the empty landscape's upload hint):
 * an open proposal, a viewer whose role reviews (Experts and admins), and a mode
 * that shows them neither "Übernehmen" nor "Ablehnen" (Management, an admin's start mode, and
 * Key-User). The actions stay Expert mode's (docs/design/README.md "Prüfung", Audience modes), except for somebody who may
 * approve the proposal as a KeyUser: they see them already.
 */
export function showsSwitchModeHint(
  proposal: Pick<ProposalSummary, "status"> & Pick<ProposalDetail, "approval">,
  viewer: Pick<ActionViewer, "role" | "audience" | "departments">,
): boolean {
  const { departments = [] } = viewer;
  return (
    proposal.status === "open" &&
    viewer.audience !== "expert" &&
    reviews(viewer.role) &&
    !approvesAsKeyUser(proposal.approval, { ...viewer, departments })
  );
}

/**
 * What "Übernehmen" sends: exactly the two heads the Expert reviewed (ADR-0023 "Merge":
 * compare-and-swap on both). `undefined` without a target head (the target is gone).
 */
export function mergeRequest(
  review: Pick<ProposalReview, "head" | "targetHead">,
): MergeProposalRequest | undefined {
  if (review.targetHead === null) return undefined;
  return { expectedHead: review.head, expectedTargetHead: review.targetHead };
}

/** The writes of the header. */
export type ProposalAction = "merge" | "decline" | "withdraw" | "edit";

/** Longest proposal title (`ProposalTitle`, UTF-16 code units). */
export const MAX_TITLE = 120;

/** Longest proposal description (`ProposalDescription`). */
export const MAX_DESCRIPTION = 4000;

/** A title the server takes (`ProposalTitle`): 1-120 characters after trimming, one line. */
export function validTitle(title: string): boolean {
  return ProposalTitle.safeParse(title).success;
}

/**
 * What "Speichern" of "Titel bearbeiten" sends: the texts that differ from the proposal's,
 * the title trimmed, the description as written (only whitespace: none). `undefined` when neither
 * differs (nothing to send, the dialog just closes) or the title is no `ProposalTitle`.
 */
export function editRequest(
  proposal: Pick<ProposalDetail, "title" | "description">,
  texts: { readonly title: string; readonly description: string },
): EditProposalRequest | undefined {
  const parsed = ProposalTitle.safeParse(texts.title);
  if (!parsed.success || texts.description.length > MAX_DESCRIPTION) return undefined;
  const description = texts.description.trim() === "" ? "" : texts.description;
  const body = {
    ...(parsed.data === proposal.title ? {} : { title: parsed.data }),
    ...(description === proposal.description ? {} : { description }),
  };
  return Object.keys(body).length === 0 ? undefined : body;
}

/**
 * What somebody else has written since `opened` into a text that `body` replaces, in another way (#1046): it is shown before it is replaced.
 */
export function overtakenTexts(
  body: EditProposalRequest,
  opened: Pick<ProposalDetail, "title" | "description">,
  now: Pick<ProposalDetail, "title" | "description">,
): { readonly title?: string; readonly description?: string } {
  const isOther = (field: "title" | "description") =>
    body[field] !== undefined && now[field] !== opened[field] && now[field] !== body[field];
  return {
    ...(isOther("title") ? { title: now.title } : {}),
    ...(isOther("description") ? { description: now.description } : {}),
  };
}

/** The i18n keys of `proposals.actions.problem`. */
export type ActionProblemKey =
  | "archiveTaken"
  | "proposalChanged"
  | "targetChanged"
  | "mergeConflict"
  | "unrelatedHistories"
  | "compileErrors"
  | "notOpen"
  | "notFound"
  | "targetGone"
  | "unsafePath"
  | "caseTwin"
  | "nothingToMerge"
  | "expertsOnly"
  | ForbiddenProblemKey
  | "invalidReason"
  | "invalidTexts"
  | "network"
  | "unknown"
  | "unknownTexts"
  | "failed";

/**
 * The texts of a 403 `forbidden`: `forbidden` when the server named no reason (the route's role),
 * else the reason's own (`FORBIDDEN`).
 */
export type ForbiddenProblemKey =
  | "forbidden"
  | "forbiddenRole"
  | "outsideScope"
  | "forbiddenTokenScope"
  | "forbiddenRef"
  | "forbiddenPath"
  | "forbiddenTransport";

/**
 * `details.reason` of a 403 `forbidden` (`authorizeChange`, ADR-0021, or a proposal's own rule:
 * `role`) → text, in the upload dialog's words. Subject-neutral: a
 * scenario's refresh reads them too.
 */
const FORBIDDEN = {
  role: "forbiddenRole",
  department: "outsideScope",
  "token-scope": "forbiddenTokenScope",
  ref: "forbiddenRef",
  path: "forbiddenPath",
  transport: "forbiddenTransport",
} as const satisfies Readonly<Record<RefusalReason, ForbiddenProblemKey>>;

/**
 * A 403 `forbidden`'s text (`proposals.actions.problem.<key>`) and the missing token scope, which
 * the note names by its label (`problemValues`).
 */
export function forbiddenProblem(details: unknown): {
  readonly key: ForbiddenProblemKey;
  readonly scope?: TokenScope;
} {
  const { reason, scope } = refusalOf(details);
  if (reason === undefined) return { key: "forbidden" };
  return scope === undefined ? { key: FORBIDDEN[reason] } : { key: FORBIDDEN[reason], scope };
}

/**
 * A refused action as the page shows it: the text (`proposals.actions.problem.<key>`) and whether
 * the proposal reloads. Every 409 reloads (the heads moved, the merge now conflicts, someone else
 * closed it) but a close refused for its archive ref (`conflict`, `archiveTaken`: reloading
 * changes nothing, an admin must look at both commits), and so do a gone proposal or target and
 * new errors: what the page shows is no longer what the server sees. The reloading ones show as a note under the header; the others stay in the
 * open dialog (merge, decline, withdraw, edit). So does a head commit that is
 * gone after a partial restore (`proposal_head_missing`, `HEAD_MISSING_KEY`): reloading cannot
 * bring it back, only an admin's restore can.
 */
export interface ActionProblem {
  readonly key: `proposals.actions.problem.${ActionProblemKey}` | typeof HEAD_MISSING_KEY;
  readonly params: {
    readonly target: string;
    readonly count?: number;
    readonly path?: string;
    readonly twin?: string;
    /** `forbiddenTokenScope`: the missing scope, named by its label (`problemValues`). */
    readonly scope?: TokenScope;
    /** `archiveTaken`: the archive ref, the commit it holds and the proposal head. */
    readonly ref?: string;
    readonly archived?: string;
    readonly head?: string;
  };
  readonly reload: boolean;
}

function problem(
  key: ActionProblemKey,
  target: string,
  reload: boolean,
  count?: number,
): ActionProblem {
  return {
    key: `proposals.actions.problem.${key}`,
    params: count === undefined ? { target } : { target, count },
    reload,
  };
}

/**
 * How a refused merge, decline, withdraw or edit of the texts reads, for a proposal into
 * `target`. A 400 names the text the `action` sent: a decline's reason, an edit's title and
 * description.
 */
export function actionProblem(
  error: unknown,
  target: string,
  action?: ProposalAction,
): ActionProblem {
  if (!(error instanceof ApiRequestError)) return problem("failed", target, false);
  // The dialog stays with what was typed in it.
  if (isOutcomeUnknown(error))
    return problem(action === "edit" ? "unknownTexts" : "unknown", target, false);
  switch (error.code) {
    case "proposal_changed":
      return problem("proposalChanged", target, true);
    case "ref_changed":
      return problem("targetChanged", target, true);
    case "merge_conflict": {
      const details = MergeConflictDetails.safeParse(error.details);
      if (details.success && details.data.reason === "unrelated-histories") {
        return problem("unrelatedHistories", target, true);
      }
      return problem(
        "mergeConflict",
        target,
        true,
        details.success ? details.data.conflicts.length : 0,
      );
    }
    case "compile_errors": {
      const details = CompileErrorsDetails.safeParse(error.details);
      const count = details.success
        ? details.data.introduced.filter((diagnostic) => diagnostic.severity === "error").length
        : 0;
      return problem("compileErrors", target, true, count);
    }
    case "proposal_not_open":
      return problem("notOpen", target, true);
    case "proposal_not_found":
      return problem("notFound", target, true);
    case "ref_not_found":
      return problem("targetGone", target, true);
    case "proposal_head_missing":
      return { key: HEAD_MISSING_KEY, params: { target }, reload: false };
    case "conflict": {
      // A close refused before anything was written: the archive ref holds another commit.
      // Reloading changes nothing; the dialog names both commits for an admin.
      const details = ProposalArchiveConflictDetails.safeParse(error.details);
      if (!details.success) return problem("failed", target, false);
      const { ref, archived, head } = details.data;
      return { ...problem("archiveTaken", target, false), params: { target, ref, archived, head } };
    }
    case "invalid_changes": {
      const parsed = InvalidChangesDetails.safeParse(error.details);
      if (parsed.success && parsed.data.reason === "unsafe-path") {
        const { path, twin } = parsed.data;
        if (path === undefined) return problem("failed", target, false);
        return {
          ...problem(twin === undefined ? "unsafePath" : "caseTwin", target, false),
          params: { target, path, ...(twin === undefined ? {} : { twin }) },
        };
      }
      return problem("nothingToMerge", target, true);
    }
    case "forbidden": {
      // Somebody changed more than documents since the page was loaded (ADR-0051).
      const details = ForbiddenDetails.safeParse(error.details);
      if (details.success && details.data.expertsOnly !== undefined) {
        return problem("expertsOnly", target, true);
      }
      const { key, scope } = forbiddenProblem(error.details);
      const refused = problem(key, target, false);
      return scope === undefined ? refused : { ...refused, params: { target, scope } };
    }
    case "bad_request":
      return problem(action === "edit" ? "invalidTexts" : "invalidReason", target, false);
    case "network_error":
      return problem("network", target, false);
    default:
      return problem("failed", target, false);
  }
}

/** Longest decline reason (`DeclineProposalRequest`). */
export const MAX_REASON = 4000;

/** A decline reason the server takes: 1-4000 characters after trimming. */
export function validReason(reason: string): boolean {
  const trimmed = reason.trim();
  return trimmed !== "" && trimmed.length <= MAX_REASON;
}
