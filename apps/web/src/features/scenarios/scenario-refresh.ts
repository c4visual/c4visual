/**
 * "Aus main aktualisieren" without React (ADR-0023 update 2026-11-12): who
 * sees the fork notice's button or its KeyUser line, what a scenario refresh sends, and how a
 * refusal reads; the same for a refresh from another scenario (ADR-0023 update
 * 2026-11-14), whose source the ref switcher's "Aktualisieren aus …" picks. `fork-notice.tsx`,
 * `refresh-scenario-dialog.tsx` and the tests share them. This only shapes the UI; the server
 * decides (invariant 8).
 */
import {
  type Audience,
  InvalidChangesDetails,
  MergeConflictDetails,
  type RefInfo,
  type RefreshScenarioRequest,
  ROUTES,
  roleAllows,
  type ScenarioRefreshSource,
  type UserRole,
} from "@c4visual/api-contract";
import { ApiRequestError } from "../../lib/api";
import {
  type RefreshProblem,
  type RefreshSend,
  refreshProblem,
} from "../proposals/proposal-refresh";

/**
 * The fork notice refreshes a scenario from `main` (ADR-0023 update 2026-11-12), the default source;
 * "Aktualisieren aus …" picks `main` or another scenario.
 */
export const SCENARIO_REFRESH_SOURCE = "main";

/**
 * What "Aktualisieren aus …" offers as the source of `scenario`'s refresh: `main`, then
 * the other scenarios in the ref list's order; never the scenario itself, a snapshot, a proposal
 * or a demo ref (`ScenarioRefreshSource`).
 */
export function scenarioRefreshSources(
  scenario: string,
  refs: readonly RefInfo[],
): readonly ScenarioRefreshSource[] {
  return [
    SCENARIO_REFRESH_SOURCE,
    ...refs
      .filter((info) => info.kind === "scenario" && info.name !== scenario)
      .map((info) => info.name),
  ];
}

/**
 * What the fork notice offers at its end: `refresh`, the secondary 36px "Aus main aktualisieren"
 * (Experts and admins in Expert mode); `note`, "Ein Experte muss das Szenario aktualisieren."
 * (Key-User mode, and viewers and Key-Users in Expert mode: they may not refresh); `none` in
 * Management mode, which keeps the notice as it is (design reference).
 */
export type ScenarioRefreshAction = "refresh" | "note" | "none";

export function scenarioRefreshAction(
  role: UserRole | null | undefined,
  audience: Audience,
): ScenarioRefreshAction {
  if (audience === "management") return "none";
  if (audience === "expert" && roleAllows(ROUTES.refreshScenario.role, role)) return "refresh";
  return "note";
}

/**
 * The body of `refreshScenario` and its preview: the source (`from`, only when it is not `main`),
 * the scenario head (`expectedHead`) and the source's (`expectedMainHead`), compare-and-swap on
 * both, and the resolutions of a conflicted merge (`take: "proposal"` keeps the scenario's side,
 * `take: "target"` takes the source's).
 */
export function scenarioRefreshRequest(
  send: RefreshSend,
  from: ScenarioRefreshSource = SCENARIO_REFRESH_SOURCE,
): RefreshScenarioRequest {
  const resolutions = send.resolutions ?? [];
  return {
    ...(from === SCENARIO_REFRESH_SOURCE ? {} : { from }),
    expectedHead: send.heads.head,
    expectedMainHead: send.heads.targetHead,
    ...(resolutions.length === 0 ? {} : { resolutions: [...resolutions] }),
  };
}

function scenarioProblem(
  key: "moved" | "conflict" | "unrelatedHistories" | "upToDate" | "notFound",
  target: string,
): RefreshProblem {
  return { key: `scenarios.refresh.problem.${key}`, params: { target }, reload: true };
}

/**
 * How a refused scenario refresh (or its preview, or its conflicts) from `from` reads. The
 * refusals that name the subject are the scenario's own and reload the notice's data (a moved
 * head, the source bringing nothing in, a conflict that came up meanwhile, a scenario or source
 * that is gone, no shared history); the others read as for a proposal and stay where they
 * happened (refused resolutions, no rights, no connection), and so do new errors, whose text is
 * the scenario's own and which carry the errors the note lists (`RefreshProblem.errors`).
 */
export function scenarioRefreshProblem(
  error: unknown,
  from: ScenarioRefreshSource = SCENARIO_REFRESH_SOURCE,
): RefreshProblem {
  if (error instanceof ApiRequestError) {
    switch (error.code) {
      case "ref_changed":
        return scenarioProblem("moved", from);
      case "merge_conflict": {
        const details = MergeConflictDetails.safeParse(error.details);
        return scenarioProblem(
          details.success && details.data.reason === "unrelated-histories"
            ? "unrelatedHistories"
            : "conflict",
          from,
        );
      }
      case "invalid_changes": {
        const parsed = InvalidChangesDetails.safeParse(error.details);
        if (parsed.success && parsed.data.reason === "unsafe-path")
          return refreshProblem(error, from);
        return scenarioProblem("upToDate", from);
      }
      case "ref_not_found":
        return scenarioProblem("notFound", from);
      // The notice stays, and with it the decisions of a conflict.
      case "outcome_unknown":
        return {
          key: "scenarios.refresh.problem.unknown",
          params: { target: from },
          reload: false,
        };
    }
  }
  const problem = refreshProblem(error, from);
  // New errors: the scenario's own text, which says to fix them in the scenario.
  return problem.key === "proposals.refresh.problem.compileErrors"
    ? { ...problem, key: "scenarios.refresh.problem.compileErrors" }
    : problem;
}

/**
 * Whether a refusal of the button's refresh (sent without resolutions) means the merge now
 * conflicts: the conflict dialog opens instead of a note.
 */
export function opensConflictDialog(problem: RefreshProblem): boolean {
  return problem.key === "scenarios.refresh.problem.conflict";
}
