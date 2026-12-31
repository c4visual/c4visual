import {
  PROPOSAL_REDACTABLE_FIELDS,
  type ProposalDetail,
  type ProposalRedactableField,
  type ProposalSummary,
} from "@c4visual/api-contract";
import { ApiRequestError, orUnknown } from "../../lib/api";
import type { ConversationViewer } from "./proposal-conversation";

// Redacting a closed proposal's own texts for a data-protection request: the rules behind
// the review page's "Schwärzen" line and how a redacted text reads, apart from the rendering. The
// server decides (admins only, closed proposals only, invariant 8); these only hide what it would
// refuse.

/** True when the admin redacted `field`: the text reads `PROPOSAL_REDACTED_TEXT`. */
export function isRedacted(
  proposal: Pick<ProposalSummary, "redacted">,
  field: ProposalRedactableField,
): boolean {
  return proposal.redacted?.includes(field) ?? false;
}

/** The words a redacted text reads in the app instead of the fixed text. */
export const REDACTED_TEXT_KEYS = {
  title: "proposals.redact.redacted.title",
  description: "proposals.redact.redacted.description",
  reason: "proposals.redact.redacted.reason",
} as const satisfies Record<ProposalRedactableField, string>;

/** "Schwärzen": admins, on a merged, declined or withdrawn proposal (`proposal_open` otherwise). */
export function canRedact(
  viewer: ConversationViewer | undefined,
  proposal: Pick<ProposalSummary, "status">,
): boolean {
  return viewer?.role === "admin" && proposal.status !== "open";
}

/**
 * The texts the line offers, in `PROPOSAL_REDACTABLE_FIELDS` order: those with text that are not
 * redacted yet. The title always has text; the description when it is not empty; the reason when
 * a `declined` event carries one.
 */
export function redactableFields(
  proposal: Pick<ProposalDetail, "description" | "events" | "redacted">,
): ProposalRedactableField[] {
  const hasText: Readonly<Record<ProposalRedactableField, boolean>> = {
    title: true,
    description: proposal.description !== "",
    reason: proposal.events.some((event) => event.type === "declined" && event.reason !== ""),
  };
  return PROPOSAL_REDACTABLE_FIELDS.filter(
    (field) => hasText[field] && !isRedacted(proposal, field),
  );
}

/** The sentence for a failed redaction, by the API's error code. */
export type RedactErrorKey =
  | "proposals.redact.error.forbidden"
  | "proposals.redact.error.open"
  | "proposals.redact.error.gone"
  | "proposals.redact.error.generic"
  | "shell.unknown.again";

export function redactErrorKey(error: unknown): RedactErrorKey {
  const code = error instanceof ApiRequestError ? error.code : undefined;
  switch (code) {
    case "forbidden":
    case "session_required":
      return "proposals.redact.error.forbidden";
    case "proposal_open":
      return "proposals.redact.error.open";
    case "proposal_not_found":
      return "proposals.redact.error.gone";
    default:
      return orUnknown(error, "proposals.redact.error.generic");
  }
}
