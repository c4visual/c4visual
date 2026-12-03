import {
  type RefreshVerdict as GateVerdict,
  type ProposalDetail,
  type ProposalReview,
  type RefreshConflicts,
  type RefreshProposalRequest,
  ROUTES,
  roleAllows,
} from "@c4visual/api-contract";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { callApi, useSession } from "../../lib/api";
import { useAudience } from "../../preferences/audience-provider";
import { changesAsAuthor } from "./author-rights";
import { useActionNotice } from "./proposal-action-buttons";
import {
  editsInDialog,
  headsMoved,
  type RefreshMode,
  type RefreshProblem,
  type RefreshSend,
  refreshMode,
  refreshProblem,
  refreshRequest,
  showsStaleNotice,
} from "./proposal-refresh";
import { RefreshDialog, type RefreshSubject, subjectQuery } from "./proposal-refresh-dialog";
import type { ProposalReviewContext } from "./proposal-review-page";
import {
  invalidateRefreshedProposal,
  proposalConflictsQuery,
  refreshPreviewQuery,
  reloadProposal,
} from "./queries";

/**
 * A proposal as the refresh dialog's subject: "Vorschlag #n aktualisieren", its target
 * merged into `proposal/<n>`, the conflicts of `GET …/conflicts` and the verdict of
 * `previewRefresh`; until the conflicts load, the review's merge base and target head.
 */
export function proposalRefreshSubject(
  proposal: Pick<ProposalDetail, "number" | "ref" | "target">,
  review: Pick<ProposalReview, "mergeBase" | "targetHead">,
  title: string,
): RefreshSubject {
  return {
    kind: "proposal",
    title,
    ref: proposal.ref,
    target: proposal.target,
    known: { mergeBase: review.mergeBase, targetHead: review.targetHead },
    conflicts: subjectQuery<RefreshConflicts>()(proposalConflictsQuery(proposal.number)),
    preview: (send) =>
      subjectQuery<GateVerdict>()(
        refreshPreviewQuery(
          proposal.number,
          send === undefined ? undefined : refreshRequest(send.heads, send.resolutions),
        ),
      ),
    problem: (error) => refreshProblem(error, proposal.target),
  };
}

/**
 * The refresh of one proposal (`refreshProposal`, ADR-0023: a merge commit of the target into the
 * proposal, compare-and-swap on both heads): what the viewer may do, and `run`, which sends a
 * body and, on success, reloads the proposal's queries. A refusal that reloads goes under the
 * header (`ProposalActionNotice`) and reloads the page's data; the others are returned to the
 * caller (the dialog keeps them; a direct refresh puts them under the header too). `keepMoved`
 * (the conflict dialog) also returns a moved head: the dialog keeps its work and decides.
 */
function useRefresh(context: ProposalReviewContext) {
  const { audience } = useAudience();
  const session = useSession().data;
  const queryClient = useQueryClient();
  const { setNotice } = useActionNotice();
  const { proposal, review } = context;
  const mutation = useMutation({
    mutationFn: (body: RefreshProposalRequest) =>
      callApi(ROUTES.refreshProposal, { params: { number: proposal.number }, body }),
    onSuccess: () => invalidateRefreshedProposal(queryClient, proposal),
  });
  const mode: RefreshMode =
    review === undefined
      ? "none"
      : refreshMode(proposal, review, { role: session?.role, userId: session?.user.id, audience });
  // The creator of an interview proposal is no author who refreshes it (ADR-0017).
  const author = changesAsAuthor(proposal, session?.user.id);
  /** A refusal that reloads: its note under the header, then the proposal's data again. */
  const reload = async (problem: RefreshProblem) => {
    setNotice(problem);
    await reloadProposal(queryClient, proposal);
  };
  const run = async (
    body: RefreshProposalRequest,
    keepMoved = false,
  ): Promise<RefreshProblem | undefined> => {
    setNotice(null);
    try {
      await mutation.mutateAsync(body);
      mutation.reset();
      return undefined;
    } catch (error) {
      mutation.reset();
      const problem = refreshProblem(error, proposal.target);
      if (!problem.reload || (keepMoved && headsMoved(problem))) return problem;
      await reload(problem);
      return undefined;
    }
  };
  /**
   * A refresh without resolutions, of the heads the review shows. A refusal for new errors that
   * an Expert in Expert mode may fix offers `onEdit` in the note: the refresh dialog.
   */
  const runDirect = async (onEdit?: () => void) => {
    if (review === undefined || review.targetHead === null) return;
    const problem = await run(refreshRequest({ head: review.head, targetHead: review.targetHead }));
    if (problem === undefined) return;
    const viewer = { role: session?.role, audience };
    setNotice(problem, onEdit !== undefined && editsInDialog(problem, viewer) ? onEdit : undefined);
  };
  /** Whether the viewer fixes new errors in the dialog (Experts and admins in Expert mode). */
  const editsErrors = audience === "expert" && roleAllows("expert", session?.role);
  return {
    mode,
    audience,
    author,
    run,
    runDirect,
    reload,
    editsErrors,
    pending: mutation.isPending,
  };
}

/**
 * "Aktualisieren" in the Übernahme panel (Expert mode; the `mergeActions` slot): with a conflict
 * the primary button opens the conflict dialog (Experts and admins), without one it refreshes at
 * once (secondary, beside the header's "Übernehmen"; the author or an Expert). Nothing for a
 * proposal that is up to date or for a viewer who may not refresh it. A refresh at once refused
 * for new errors gives an Expert's note "Dateien im Vergleich bearbeiten", which opens the same
 * dialog with the files the errors point to.
 */
export function RefreshMergeAction(props: { readonly context: ProposalReviewContext }) {
  const { t } = useTranslation();
  const refresh = useRefresh(props.context);
  const [dialog, setDialog] = useState(false);
  const { proposal, review } = props.context;
  if (refresh.mode === "none" || review === undefined) return null;
  const resolve = refresh.mode === "resolve";
  // The dialog also edits the files new errors point to after a refresh at once.
  const withDialog = resolve || refresh.editsErrors;
  const label =
    refresh.pending && !dialog ? t("proposals.refresh.pending") : t("proposals.refresh.button");
  return (
    <div>
      <Button
        variant={resolve ? "primary" : "secondary"}
        disabled={refresh.pending}
        onClick={() => (resolve ? setDialog(true) : void refresh.runDirect(() => setDialog(true)))}
      >
        {label}
      </Button>
      {withDialog && (
        <RefreshDialog
          subject={proposalRefreshSubject(
            proposal,
            review,
            t("proposals.refresh.dialog.title", { number: proposal.number }),
          )}
          open={dialog}
          pending={refresh.pending}
          onClose={() => setDialog(false)}
          onLoadProblem={(problem) => {
            setDialog(false);
            void refresh.reload(problem);
          }}
          onRefresh={async (send: RefreshSend) => {
            const problem = await refresh.run(refreshRequest(send.heads, send.resolutions), true);
            // Done, or refused in a way that reloads the page: the dialog closes either way. A
            // moved head goes back to the dialog, which keeps its work (or closes and reloads).
            if (problem === undefined) setDialog(false);
            return problem;
          }}
        />
      )}
    </div>
  );
}

/**
 * The Key-User author's note under the header (`notices` slot): "**main hat sich geändert.** Ihr
 * Vorschlag ändert andere Stellen als main. …" with a secondary "Aktualisieren", which refreshes at
 * once (one merge commit, no dialog; the check then runs again). Only for a stale proposal
 * without a conflict that the viewer may refresh, in Key-User mode.
 */
export function RefreshStaleNotice(props: { readonly context: ProposalReviewContext }) {
  const { t } = useTranslation();
  const refresh = useRefresh(props.context);
  if (!showsStaleNotice(refresh.mode, refresh.audience, refresh.author)) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface-subtle px-3 py-2.5"
    >
      <p className="min-w-0 flex-[1_1_320px] text-[13px] text-text-2 leading-[19px]">
        <Trans
          i18nKey="proposals.refresh.staleNotice"
          values={{ target: props.context.proposal.target }}
          components={{ b: <b className="font-semibold text-text" /> }}
        />
      </p>
      <Button disabled={refresh.pending} onClick={() => void refresh.runDirect()}>
        {refresh.pending ? t("proposals.refresh.pending") : t("proposals.refresh.button")}
      </Button>
    </div>
  );
}
