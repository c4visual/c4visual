/**
 * Where a guided form's change goes (ADR-0021, ADR-0022, ADR-0023), pure: the submit modes for a
 * role at a ref and the request bodies. Key-Users send an operation proposal
 * (`createProposal` with `source: "operations"`), or on their own proposal's ref add the
 * operations to it (`commitToProposal` with `source: "operations"`); Experts and admins
 * commit the previewed plan (`commitEdits` with its `planHash`) or save it as a proposal instead.
 * The server decides (invariant 8); these only choose the buttons.
 */
import {
  type ApiError,
  type CommitEditsRequest,
  type CommitEditsResponse,
  type CommitOperationsToProposalRequest,
  type CreateAndMergeProposalResponse,
  type CreateOperationsProposalRequest,
  type EditPreview,
  type FileChanges,
  type ProposalSummary,
  ROUTES,
  refKind,
  roleAllows,
  type UserRole,
  type WritableRef,
} from "@c4visual/api-contract";
import type { ResourceKey } from "@c4visual/i18n";
import type { EditOperation } from "@c4visual/model";
import type { TFunction } from "i18next";
import { shortCommit } from "../../lib/refs";
import { proposalTitle } from "../editor/save";

/**
 * `propose`: an operation proposal; `commit`: `commitEdits` onto the ref; `append`: the
 * operations as one more commit of the proposal at the ref (`commitToProposal`); `approve`: a proposal and its merge in
 * one request, for a KeyUser's own documents (`createAndMergeProposal`, ADR-0051; only `document-editor` offers it).
 */
export type EditSubmitKind = "propose" | "commit" | "append" | "approve";

/** The buttons of a form's footer. */
export interface EditSubmitModes {
  /**
   * "Vorschlag senden" (Key-Users), "Speichern" (Experts, admins) or, for Key-Users on a proposal
   * ref, "Zum Vorschlag hinzufügen".
   */
  readonly primary: EditSubmitKind;
  /** Experts and admins on `main` or a scenario: "Als Vorschlag speichern" as well. */
  readonly alternative?: "propose";
}

/**
 * The submit modes for `role` at `ref`, or `undefined` where a form submits nothing (viewers,
 * snapshots, commit ids):
 *
 * - `main` and `scenario/*`: Key-Users propose; Experts and admins commit, or propose instead;
 * - a proposal ref: Experts and admins commit (`commitEdits` appends to the proposal); Key-Users
 *   append (`commitToProposal`; only the author may, `editPanelAccess` asks).
 */
export function editSubmitModes(
  role: UserRole | null | undefined,
  ref: string,
): EditSubmitModes | undefined {
  if (!roleAllows(ROUTES.createProposal.role, role)) return undefined;
  const expert = roleAllows(ROUTES.commitEdits.role, role);
  const kind = refKind(ref);
  if (kind === "main" || kind === "scenario") {
    return expert ? { primary: "commit", alternative: "propose" } : { primary: "propose" };
  }
  if (kind === "proposal") return expert ? { primary: "commit" } : { primary: "append" };
  return undefined;
}

/** The label of each submit button, and while it runs. */
export const SUBMIT_LABELS = {
  propose: { idle: "edit.submit.propose", running: "edit.submit.proposing" },
  proposeAsExpert: { idle: "edit.submit.proposeAsExpert", running: "edit.submit.proposing" },
  commit: { idle: "edit.submit.commit", running: "edit.submit.committing" },
  append: { idle: "edit.submit.append", running: "edit.submit.appending" },
  approve: { idle: "edit.submit.approve", running: "edit.submit.approving" },
} as const satisfies Record<
  string,
  { readonly idle: ResourceKey<"ui">; readonly running: ResourceKey<"ui"> }
>;

/**
 * Why a submit button is disabled, if it is (the 12px reason next to it): "Erst nach der
 * Vorschau" while there is no preview of the current input, "Erst den Fehler beheben" when the
 * plan introduces an error (the "no new errors" gate, ADR-0021) or changes nothing.
 */
export function submitBlocker(
  preview: EditPreview | undefined,
): Extract<ResourceKey<"ui">, "edit.submit.waitForPreview" | "edit.submit.fixError"> | undefined {
  if (preview === undefined) return "edit.submit.waitForPreview";
  return preview.canSubmit ? undefined : "edit.submit.fixError";
}

/**
 * `commitEdits` of an Expert's "Speichern": the previewed operations with the preview's
 * `baseCommit` and `planHash`, so the server commits only the plan the user saw, and the files
 * previewed with them (`extraChanges`, the template of "Neuer Prozess": the `planHash`
 * covers them). Without a message the server writes one from the summaries.
 */
export function commitEditsRequest(input: {
  readonly operations: readonly EditOperation[];
  readonly preview: EditPreview;
  readonly message?: string;
  readonly extraChanges?: FileChanges;
}): CommitEditsRequest {
  const message = input.message?.trim() ?? "";
  return {
    operations: [...input.operations],
    ...(input.extraChanges === undefined ? {} : { extraChanges: input.extraChanges }),
    expectedHead: input.preview.baseCommit,
    planHash: input.preview.planHash,
    ...(message === "" ? {} : { message }),
  };
}

/**
 * `createProposal` from operations ("Vorschlag senden", "Als Vorschlag speichern"): the target,
 * the preview's `baseCommit` as `base`, the title on one line (`suggested` when none was typed,
 * cut to 120 characters), the "Nachricht an die IT" as `note` when there is one, and the files
 * that come with the operations (`extraChanges`: the template of "Neuer Prozess" with "Diagramm
 * zeichnen"). The server re-plans on the target's head and sets the origin (`form`, `review`).
 */
export function operationsProposalRequest(input: {
  readonly requestId?: string;
  readonly target: WritableRef;
  readonly operations: readonly EditOperation[];
  readonly preview: EditPreview;
  readonly title: string;
  readonly suggested: string;
  readonly note?: string;
  readonly extraChanges?: FileChanges;
}): CreateOperationsProposalRequest {
  const note = input.note?.trim() ?? "";
  return {
    source: "operations",
    ...(input.requestId === undefined ? {} : { requestId: input.requestId }),
    title: proposalTitle(input.title, input.suggested),
    target: input.target,
    base: input.preview.baseCommit,
    operations: [...input.operations],
    ...(input.extraChanges === undefined ? {} : { extraChanges: input.extraChanges }),
    ...(note === "" ? {} : { note }),
  };
}

/**
 * `commitToProposal` of a Key-User's "Zum Vorschlag hinzufügen": the previewed operations on the
 * preview's `baseCommit`, the proposal head they were planned on (compare-and-swap:
 * `proposal_changed`), and the files that come with them (`extraChanges`, the template of "Neuer
 * Prozess"). The server plans them there again, sets the origin and, without a
 * message, writes one from the summaries.
 */
export function appendOperationsRequest(input: {
  readonly operations: readonly EditOperation[];
  readonly preview: EditPreview;
  readonly extraChanges?: FileChanges;
}): CommitOperationsToProposalRequest {
  return {
    source: "operations",
    expectedHead: input.preview.baseCommit,
    operations: [...input.operations],
    ...(input.extraChanges === undefined ? {} : { extraChanges: input.extraChanges }),
  };
}

/** What `createAndMergeProposal` did, as a submit's outcome. */
export function approvedOutcome(answer: CreateAndMergeProposalResponse): EditSubmitted {
  const { proposal } = answer;
  if (!answer.merged) return { kind: "proposal", proposal, refused: answer.refused };
  const { commit } = answer;
  return { kind: "approved", proposal, commit: { ref: proposal.target, commit, parent: commit } };
}

/** What a submit wrote: a new proposal, a commit on the ref, or one more commit of the proposal. */
export type EditSubmitted =
  | {
      readonly kind: "proposal";
      readonly proposal: ProposalSummary;
      /** „Speichern und freigeben“ made the proposal, but did not get it in: why. */
      readonly refused?: ApiError;
    }
  /** „Speichern und freigeben“: the proposal is in, by the merge commit `commit`. */
  | {
      readonly kind: "approved";
      readonly proposal: ProposalSummary;
      readonly commit: CommitEditsResponse;
    }
  | { readonly kind: "commit"; readonly commit: CommitEditsResponse }
  | { readonly kind: "appended"; readonly proposal: ProposalSummary };

/**
 * The sent state's chip and line: "Vorschlag gesendet" (the panel adds its own description and
 * links), "Zum Vorschlag hinzugefügt" and "Die Änderung ist jetzt ein weiterer Stand von #12 …",
 * or "Gespeichert" and "main steht jetzt auf e4f5a6b.".
 */
export function submittedText(
  submitted: EditSubmitted,
  t: TFunction,
): { readonly chip: string; readonly description?: string } {
  if (submitted.kind === "proposal") return { chip: t("edit.sent.proposal") };
  if (submitted.kind === "approved") {
    const { proposal } = submitted;
    return {
      chip: t("documents.write.save.approved"),
      description: t("documents.write.save.approvedText", {
        ref: proposal.target,
        number: proposal.number,
      }),
    };
  }
  if (submitted.kind === "appended") {
    return {
      chip: t("edit.sent.appended"),
      description: t("edit.sent.appendedDescription", {
        number: submitted.proposal.number,
        title: submitted.proposal.title,
      }),
    };
  }
  return {
    chip: t("edit.sent.committed"),
    description: t("edit.sent.committedDescription", {
      ref: submitted.commit.ref,
      commit: shortCommit(submitted.commit.commit),
    }),
  };
}
