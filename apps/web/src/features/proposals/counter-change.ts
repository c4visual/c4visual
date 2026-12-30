/**
 * The rules of "Gegenänderung vorschlagen" (ADR-0023 update 2026-11-15), without React:
 * who sees the action, the prefilled title, and what a refused create says. The dialog is
 * `counter-change-dialog.tsx`.
 */
import { type ProposalSummary, ROUTES, roleAllows } from "@c4visual/api-contract";
import type { Diagnostic } from "@c4visual/model";
import type { TFunction } from "i18next";
import { ApiRequestError } from "../../lib/api";
import { proposalTitle } from "../editor/save";
import type { ActionViewer } from "./proposal-actions";
import { isRedacted } from "./proposal-redact";
import { introducedErrorsOf } from "./proposal-refresh";

/**
 * "Gegenänderung vorschlagen" in the header of a merged proposal: Experts and admins
 * (`createCounterChange`) in Expert mode only, as "Übernehmen" (a presentation preset: the
 * server checks the role).
 */
export function offersCounterChange(
  proposal: Pick<ProposalSummary, "status">,
  viewer: Pick<ActionViewer, "role" | "audience">,
): boolean {
  return (
    proposal.status === "merged" &&
    viewer.audience === "expert" &&
    roleAllows(ROUTES.createCounterChange.role, viewer.role)
  );
}

/**
 * The prefilled title, "Gegenänderung zu #12: <title>", cut to the title's 120 characters as every
 * proposal title is (`proposalTitle`); only the number while the original's title is redacted.
 */
export function counterChangeTitle(
  proposal: Pick<ProposalSummary, "number" | "title" | "redacted">,
  t: TFunction,
): string {
  const title = isRedacted(proposal, "title")
    ? t("proposals.counterChange.prefillRedacted", { number: proposal.number })
    : t("proposals.counterChange.prefill", { number: proposal.number, title: proposal.title });
  return proposalTitle(title, "");
}

/**
 * Why a create was refused, as the dialog says it: a counter-change is open (its number: the
 * note with "Vorschlag öffnen"), later changes conflict or nothing is left to take back (the
 * preview is read again and shows it), taking it back brings new errors (listed), or the key of
 * a neutral note (`proposals.counterChange.errors.*`). A refused preview says the same
 * (`counterChangePreviewProblem`).
 */
export type CounterChangeProblem =
  | { readonly kind: "open"; readonly proposal: number }
  | { readonly kind: "reload"; readonly key: "moved" | "conflict" | "nothing" }
  | { readonly kind: "errors"; readonly errors: readonly Diagnostic[] }
  | {
      readonly kind: "note";
      readonly key:
        | "notFound"
        | "headMissing"
        | "notOnTarget"
        | "forbidden"
        | "tooLarge"
        | "unknown"
        | "failed";
    };

export function counterChangeProblem(error: unknown): CounterChangeProblem {
  if (!(error instanceof ApiRequestError)) return { kind: "note", key: "failed" };
  switch (error.code) {
    case "proposal_open": {
      const details = error.details as { readonly proposal?: unknown } | undefined;
      return typeof details?.proposal === "number"
        ? { kind: "open", proposal: details.proposal }
        : { kind: "note", key: "failed" };
    }
    case "ref_changed":
      return { kind: "reload", key: "moved" };
    case "merge_conflict":
      return { kind: "reload", key: "conflict" };
    case "invalid_changes": {
      const details = error.details as { readonly reason?: unknown } | undefined;
      return details?.reason === "no-changes"
        ? { kind: "reload", key: "nothing" }
        : details?.reason === "base-not-on-target"
          ? { kind: "note", key: "notOnTarget" }
          : { kind: "note", key: "failed" };
    }
    case "compile_errors":
      return { kind: "errors", errors: introducedErrorsOf(error.details) };
    case "ref_not_found":
      return { kind: "note", key: "notFound" };
    case "proposal_head_missing":
      return { kind: "note", key: "headMissing" };
    case "forbidden":
      return { kind: "note", key: "forbidden" };
    case "payload_too_large":
      return { kind: "note", key: "tooLarge" };
    case "outcome_unknown":
      return { kind: "note", key: "unknown" };
    default:
      return { kind: "note", key: "failed" };
  }
}

/**
 * Why the dialog's preview was refused, when a retry would not help: the target is gone (an
 * archived scenario, `ref_not_found`), the merge commit is gone (`proposal_head_missing`) or not
 * on the target's history (`base-not-on-target`), or nothing is left to take back (a declined or
 * withdrawn proposal). `undefined` for every other failure (a transport failure, an unknown
 * refusal): the dialog then says "Bitte erneut versuchen".
 */
export function counterChangePreviewProblem(
  error: unknown,
): Extract<CounterChangeProblem, { kind: "note" | "reload" }> | undefined {
  const problem = counterChangeProblem(error);
  if (problem.kind === "reload" && problem.key === "nothing") return problem;
  if (problem.kind === "note" && problem.key !== "failed") return problem;
  return undefined;
}
