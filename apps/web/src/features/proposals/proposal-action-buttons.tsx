import type { MergeProposalRequest } from "@c4visual/api-contract";
import type { Diagnostic } from "@c4visual/model";
import { useNavigate } from "@tanstack/react-router";
import { createContext, type ReactNode, useContext, useId, useMemo, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useSession } from "../../lib/api";
import { useAudience } from "../../preferences/audience-provider";
import { diagnosticLabels } from "../diagnostics/render";
import { useCompiled } from "../views/compiled";
import { offersCounterChange } from "./counter-change";
import { CounterChangeDialog } from "./counter-change-dialog";
import { mergeWord, takenOverFrom } from "./document-review";
import {
  DeclineDialog,
  EditTextsDialog,
  MergeDialog,
  WithdrawDialog,
} from "./proposal-action-dialogs";
import { type ActionProblem, mergeRequest, proposalActions } from "./proposal-actions";
import { useProposalConversation } from "./proposal-conversation-panel";
import type { RefreshProblem } from "./proposal-refresh";
import { mergeCheck, mergeReason } from "./proposal-review";
import type { ProposalReviewContext } from "./proposal-review-page";
import { problemValues } from "./proposal-text";
import { EditErrorsButton, NewErrorList } from "./refresh-errors";

/** The note under the header: a refused header action or a refused refresh. */
export type ActionNotice = ActionProblem | RefreshProblem;

interface ActionNoticeState {
  readonly notice: ActionNotice | null;
  /**
   * What the note's "Dateien im Vergleich bearbeiten" does: opens the refresh dialog
   * after a refresh refused for new errors; `null` without that button.
   */
  readonly onEdit: (() => void) | null;
  /** Shows a note (`null` hides it), with `onEdit` for a refusal an Expert fixes in the dialog. */
  readonly setNotice: (notice: ActionNotice | null, onEdit?: () => void) => void;
}

const ActionNoticeContext = createContext<ActionNoticeState | null>(null);

/**
 * Holds the note of a refused action for one proposal's page, so the header's buttons (`actions`
 * slot), "Aktualisieren" (`mergeActions` slot, the stale note) and the note under the header
 * (`notices` slot) share it. Key it by the proposal number.
 */
export function ProposalActionsProvider(props: { readonly children: ReactNode }) {
  const [state, setState] = useState<{
    readonly notice: ActionNotice | null;
    readonly onEdit: (() => void) | null;
  }>({ notice: null, onEdit: null });
  const value = useMemo(
    () => ({
      ...state,
      setNotice: (notice: ActionNotice | null, onEdit?: () => void) =>
        setState({ notice, onEdit: notice === null ? null : (onEdit ?? null) }),
    }),
    [state],
  );
  return (
    <ActionNoticeContext.Provider value={value}>{props.children}</ActionNoticeContext.Provider>
  );
}

export function useActionNotice(): ActionNoticeState {
  const state = useContext(ActionNoticeContext);
  if (state === null) throw new Error("ProposalActions needs a ProposalActionsProvider");
  return state;
}

/**
 * The note of the last refused action, under the page header: a bordered neutral note (a refusal
 * is not a finding), e.g. "**main hat sich geändert.** …" after a 409, which also reloaded the
 * proposal. A refresh refused for new errors lists them under its text (`RefreshProblem.errors`),
 * named as the page names elements (`context`: the review's names, then the ref's model), and for
 * Experts in Expert mode ends with "Dateien im Vergleich bearbeiten" (`onEdit`).
 */
export function ProposalActionNotice(props: { readonly context?: ProposalReviewContext }) {
  const { t } = useTranslation();
  const { notice, onEdit } = useActionNotice();
  if (notice === null) return null;
  const errors = "errors" in notice ? notice.errors : undefined;
  return (
    <div
      role="alert"
      data-action-notice={notice.key.slice(notice.key.lastIndexOf(".") + 1)}
      className="rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
    >
      <p>
        <Trans
          i18nKey={notice.key}
          values={problemValues(notice.params, t)}
          components={{ b: <b className="font-semibold" /> }}
        />
      </p>
      {errors !== undefined &&
        (props.context === undefined ? (
          <NewErrorList errors={errors} />
        ) : (
          <NoticeErrors errors={errors} context={props.context} />
        ))}
      {onEdit !== null && <EditErrorsButton onClick={onEdit} />}
    </div>
  );
}

/** The new errors of a refused refresh, with the names the review page uses. */
function NoticeErrors(props: {
  readonly errors: readonly Diagnostic[];
  readonly context: ProposalReviewContext;
}) {
  const { audience } = useAudience();
  const { proposal, review } = props.context;
  const model = useCompiled(proposal.head).data?.model;
  return <NewErrorList errors={props.errors} labels={diagnosticLabels(model, audience, review)} />;
}

/**
 * The header actions of the review page after "In den Ansichten öffnen" (Proposal and
 * ProposalKeyUser designs): "Titel bearbeiten" (title and description) for the author and
 * for reviewers, "Zurückziehen" for the author, then for Experts and admins in Expert
 * mode "Ablehnen", "Rückfrage" (`useProposalConversation().compose`: the Gespräch's box with "Als
 * Rückfrage markieren" checked; only inside `ProposalConversationProvider`) and the primary "Übernehmen", disabled with its 12px reason
 * while the review says it cannot merge. "Übernehmen" opens the confirmation (`MergeDialog`,
 * One dialog, and none while the button is disabled), which sends both heads the page
 * showed when the button was pressed. A KeyUser who may approve the proposal gets these three in Key-User mode too, and where the
 * merge approves the texts the primary reads "Freigeben" (`mergeWord`, ADR-0051); a refusal that reloads the proposal (every 409) shows its
 * note under the header, any other stays in the dialog. A merged proposal offers Experts and
 * admins in Expert mode "Gegenänderung vorschlagen" (`CounterChangeDialog`), which opens
 * the new proposal's review page once it is created.
 */
export function ProposalActions(props: { readonly context: ProposalReviewContext }) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const session = useSession().data;
  const { setNotice } = useActionNotice();
  const reasonId = useId();
  const [dialog, setDialog] = useState<
    "decline" | "withdraw" | "edit" | "merge" | "counter" | null
  >(null);
  const navigate = useNavigate();
  // What the merge dialog sends: the heads reviewed when "Übernehmen" was pressed, not those of
  // a review that reloaded behind the open dialog.
  const [merging, setMerging] = useState<MergeProposalRequest | undefined>(undefined);
  const conversation = useProposalConversation();
  const { proposal, review } = props.context;
  const viewer = {
    role: session?.role,
    userId: session?.user.id,
    audience,
    departments: session?.departments ?? [],
  };
  const actions = proposalActions(proposal, viewer);
  const word = mergeWord(proposal, review, viewer);
  const model = useCompiled(proposal.head).data?.model;
  const names = diagnosticLabels(model, "keyuser", review);

  const reason =
    review === undefined
      ? ({ key: "proposals.actions.mergeReason.noReview", params: {} } as const)
      : mergeReason(mergeCheck(review), proposal.target);
  const counterChange = offersCounterChange(proposal, { role: session?.role, audience });
  const open = (next: "decline" | "withdraw" | "edit" | "counter") => {
    setNotice(null);
    setDialog(next);
  };
  const openMerge = () => {
    const body = review === undefined ? undefined : mergeRequest(review);
    if (body === undefined) return;
    setNotice(null);
    setMerging(body);
    setDialog("merge");
  };
  const closeDialog = () => setDialog(null);

  return (
    <>
      {counterChange && (
        <Button aria-haspopup="dialog" onClick={() => open("counter")}>
          {t("proposals.counterChange.button")}
        </Button>
      )}
      {actions.editTexts && (
        <Button onClick={() => open("edit")}>{t("proposals.actions.edit.button")}</Button>
      )}
      {actions.withdraw && (
        <Button onClick={() => open("withdraw")}>{t("proposals.actions.withdraw.button")}</Button>
      )}
      {actions.decline && (
        <Button onClick={() => open("decline")}>{t("proposals.actions.decline.button")}</Button>
      )}
      {actions.requestChanges && conversation !== undefined && (
        <Button onClick={() => conversation.compose({ requestsChanges: true })}>
          {t("proposals.actions.requestChanges")}
        </Button>
      )}
      {actions.merge && (
        <span className="inline-flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            disabled={reason !== undefined}
            aria-describedby={reason === undefined ? undefined : reasonId}
            aria-haspopup="dialog"
            onClick={openMerge}
          >
            {t(
              word === "approve"
                ? "proposals.documents.approve.button"
                : "proposals.actions.merge.button",
            )}
          </Button>
          {reason !== undefined && (
            <span id={reasonId} className="text-text-muted text-xs">
              {t(reason.key, reason.params)}
            </span>
          )}
        </span>
      )}
      <MergeDialog
        proposal={proposal}
        request={merging}
        word={word}
        takenOver={takenOverFrom(proposal, review, viewer).map((key) => names.element(key))}
        open={dialog === "merge"}
        onClose={closeDialog}
        onReloadProblem={setNotice}
      />
      <DeclineDialog
        proposal={proposal}
        open={dialog === "decline"}
        onClose={closeDialog}
        onReloadProblem={setNotice}
      />
      <WithdrawDialog
        proposal={proposal}
        open={dialog === "withdraw"}
        onClose={closeDialog}
        onReloadProblem={setNotice}
      />
      {counterChange && (
        <CounterChangeDialog
          proposal={proposal}
          currentRef={props.context.currentRef}
          open={dialog === "counter"}
          onClose={closeDialog}
          onCreated={(created) => {
            closeDialog();
            // The new proposal opens its review page, as "Als Vorschlag für main" does.
            void navigate({
              to: "/r/$ref/review/proposals/$number",
              params: { ref: created.target, number: String(created.number) },
              search: { compare: undefined },
            });
          }}
        />
      )}
      <EditTextsDialog
        proposal={proposal}
        open={dialog === "edit"}
        onClose={closeDialog}
        onReloadProblem={setNotice}
      />
    </>
  );
}
