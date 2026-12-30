/**
 * The rules of "Als Vorschlag für main" (docs/design/README.md "Szenario-Abgleich
 *"), without React: the prefilled title, when there is nothing to propose, what a refused
 * create says, and what the scenario note under the fork notice shows.
 */
import type { CompareResponse, ScenarioProposalResponse } from "@c4visual/api-contract";
import { ApiRequestError } from "../../lib/api";

/** At most this many characters of a proposal title (`ProposalTitle`): the one constant. */
export { PROPOSAL_TITLE_MAX } from "../editor/save";

/** At most this many characters of a proposal description (`ProposalDescription`). */
export const PROPOSAL_DESCRIPTION_MAX = 4000;

/**
 * Nothing to propose for sure: the scenario head is its merge base with `main` (a scenario just
 * created from `main`, or right after its proposal was merged), so `changedPaths` is empty and
 * the server would answer 422 `no-changes`. Any other case is the server's to decide.
 */
export function nothingToPropose(compare: Pick<CompareResponse, "mergeBase" | "head">): boolean {
  return compare.mergeBase === compare.head.commit;
}

/**
 * Why a create was refused, as the dialog says it: a proposal from this scenario is open
 * (its number: the neutral note with "Vorschlag öffnen" and the disabled button), nothing to
 * propose (the disabled button's reason), or the key of a neutral note above the footer
 * (`scenarios.propose.errors.*`).
 */
export type ProposeProblem =
  | { readonly kind: "open"; readonly proposal: number }
  | { readonly kind: "noChanges" }
  | {
      readonly kind: "note";
      readonly key: "moved" | "notFound" | "unrelated" | "forbidden" | "unknown" | "failed";
    };

export function proposeProblem(error: unknown): ProposeProblem {
  if (!(error instanceof ApiRequestError)) return { kind: "note", key: "failed" };
  switch (error.code) {
    case "proposal_open": {
      const details = error.details as { readonly proposal?: unknown } | undefined;
      return typeof details?.proposal === "number"
        ? { kind: "open", proposal: details.proposal }
        : { kind: "note", key: "failed" };
    }
    case "invalid_changes": {
      const details = error.details as { readonly reason?: unknown } | undefined;
      return details?.reason === "no-changes"
        ? { kind: "noChanges" }
        : { kind: "note", key: "failed" };
    }
    case "ref_changed":
      return { kind: "note", key: "moved" };
    case "ref_not_found":
      return { kind: "note", key: "notFound" };
    case "unrelated_histories":
      return { kind: "note", key: "unrelated" };
    case "forbidden":
      return { kind: "note", key: "forbidden" };
    case "outcome_unknown":
      return { kind: "note", key: "unknown" };
    default:
      return { kind: "note", key: "failed" };
  }
}

/** What the scenario note says: "Vorschlag #n für main ist offen." or "… übernommen.". */
export interface ScenarioNote {
  readonly state: "open" | "merged";
  readonly number: number;
}

/**
 * The scenario note of `GET /api/v1/scenarios/:slug/proposal`: the newest proposal of the current
 * scenario while it is open or merged; nothing after a decline or a withdraw, nor without one.
 */
export function scenarioNoteOf(
  answer: ScenarioProposalResponse | undefined,
): ScenarioNote | undefined {
  const proposal = answer?.proposal ?? null;
  if (proposal === null) return undefined;
  if (proposal.status !== "open" && proposal.status !== "merged") return undefined;
  return { state: proposal.status, number: proposal.number };
}
