/**
 * "Vorschlag nachziehen" without React (ADR-0023 update 2026-11-12, "A copy at that
 * moment"): who sees the scenario note's button, what it sends, and how a refusal reads. The
 * server decides (invariant 8); this only shapes the UI.
 */
import {
  type Audience,
  type FollowScenarioProposalRequest,
  ROUTES,
  roleAllows,
  type ScenarioProposalFollow,
  type UserRole,
} from "@c4visual/api-contract";
import { ApiRequestError } from "../../lib/api";

/**
 * Whether the scenario note offers "Vorschlag nachziehen": Experts and admins in Expert mode, as
 * "Aus main aktualisieren" on the fork notice beside it (following that button's rule).
 */
export function canFollow(role: UserRole | null | undefined, audience: Audience): boolean {
  return audience === "expert" && roleAllows(ROUTES.followScenarioProposal.role, role);
}

/** The body of `followScenarioProposal`: both heads the note judged, compare-and-swap on each. */
export function followRequest(follow: ScenarioProposalFollow): FollowScenarioProposalRequest {
  return { expectedHead: follow.scenarioHead, expectedProposalHead: follow.head };
}

/**
 * Why "Vorschlag nachziehen" was refused, as the line under the note says it
 * (`scenarios.proposalNote.followProblem.*`); `reload` when the note's data is stale, so the
 * scenario's proposal is fetched again.
 */
export interface FollowProblem {
  readonly key: "moved" | "diverged" | "upToDate" | "notFound" | "forbidden" | "unknown" | "failed";
  readonly reload: boolean;
}

export function followProblem(error: unknown): FollowProblem {
  if (!(error instanceof ApiRequestError)) return { key: "failed", reload: false };
  switch (error.code) {
    case "ref_changed":
    case "proposal_changed":
      return { key: "moved", reload: true };
    case "proposal_diverged":
      return { key: "diverged", reload: true };
    case "invalid_changes":
      return { key: "upToDate", reload: true };
    case "ref_not_found":
    case "proposal_not_found":
    case "proposal_not_open":
      return { key: "notFound", reload: true };
    case "forbidden":
      return { key: "forbidden", reload: false };
    case "outcome_unknown":
      return { key: "unknown", reload: true };
    default:
      return { key: "failed", reload: false };
  }
}
