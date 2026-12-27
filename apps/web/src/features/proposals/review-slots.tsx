import { AnsweredReports } from "../reader-reports/report-answer";
import { CounterChangeLine } from "./counter-change-dialog";
import { DocumentChanges } from "./document-changes";
import { ProcessChangesSlot } from "./process-changes-panel";
import { ProposalActionNotice, ProposalActions } from "./proposal-action-buttons";
import { conversationSlots } from "./proposal-conversation-panel";
import { RedactLine } from "./proposal-redact-panel";
import { RefreshMergeAction, RefreshStaleNotice } from "./proposal-refresh-buttons";
import type { ProposalReviewSlots } from "./proposal-review-page";

/**
 * The slots of the review page the landed stories fill (`ProposalReviewSlots`); the route renders
 * the page with them inside a `ProposalConversationProvider` and a `ProposalActionsProvider`.
 * web-proposal-comments: the author's Rückfrage notice, the diff rows' comment buttons and the
 * Gespräch. web-proposal-actions: the header actions and the note of a refused action.
 * web-proposal-conflicts: "Aktualisieren" in the Übernahme panel and the Key-User author's note
 * "main hat sich geändert" (after the actions' note, before the Rückfrage note).
 * The admins' "Schwärzen" line in the closing note, after the line naming a merged
 * proposal's counter-changes. After a merge the reports of readers it was made from (ADR-0052), to close them.
 * „Geänderte Dokumente“ (#570) above everything else in the main column.
 * web-proposal-review-bpmn: "Änderungen im Ablauf" above Änderungen am Modell. A feature
 * that fills a slot adds it here; one that also fills `notices` renders both notices.
 */
export const PROPOSAL_REVIEW_SLOTS: ProposalReviewSlots = {
  ...conversationSlots,
  actions: (context) => <ProposalActions context={context} />,
  mergeActions: (context) => <RefreshMergeAction context={context} />,
  documentChanges: (context, names, elementActions) => (
    <DocumentChanges context={context} names={names} elementActions={elementActions} />
  ),
  processChanges: (context) => <ProcessChangesSlot context={context} />,
  closedActions: (context) => (
    <>
      <CounterChangeLine context={context} />
      <RedactLine context={context} />
    </>
  ),
  notices: (context) => (
    <>
      <ProposalActionNotice context={context} />
      <RefreshStaleNotice context={context} />
      <AnsweredReports
        proposal={context.proposal.number}
        merged={context.proposal.status === "merged"}
      />
      {conversationSlots.notices(context)}
    </>
  ),
};
