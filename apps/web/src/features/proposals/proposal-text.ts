import type {
  Origin,
  ProposalStatus,
  ProposalSummary,
  SessionUser,
  TokenScope,
} from "@c4visual/api-contract";
import type { ChipTone } from "../views/ui/panel";

/** The label of each origin (ADR-0021's `ORIGINS`), one set for list, review page and audit. */
export const ORIGIN_LABELS = {
  upload: "proposals.origin.upload",
  editor: "proposals.origin.editor",
  form: "proposals.origin.form",
  bpmn: "proposals.origin.bpmn",
  review: "proposals.origin.review",
  merge: "proposals.origin.merge",
  mcp: "proposals.origin.mcp",
  git: "proposals.origin.git",
  interview: "proposals.origin.interview",
  ref: "proposals.origin.ref",
  scenario: "proposals.origin.scenario",
  import: "proposals.origin.import",
  ai: "proposals.origin.ai",
} as const satisfies Record<Origin, string>;

/** Where a proposal came from; an import says of which files. */
export function originLabel({
  origin,
  import: wordImport,
}: Pick<ProposalSummary, "origin" | "import">) {
  if (origin !== "import") return ORIGIN_LABELS[origin];
  return wordImport === undefined
    ? "proposals.origin.spreadsheetImport"
    : "proposals.import.origin";
}

/**
 * The text of a proposal whose head commit is gone after a partial restore
 * (`proposal_head_missing`): the review page's sentence (`proposals.review.headMissing`) and that
 * an admin must restore the backup. Every path that meets the code shows it: the review page, the
 * refresh, its conflicts and an anchored comment, the merge, the edit forms' append, the upload's
 * stage and propose and the DSL editor's and the process editor's save (`saveProblem`).
 */
export const HEAD_MISSING_KEY = "proposals.review.headMissingRestore";

/**
 * The values of a refusal note (`ActionProblem`, `RefreshProblem`): its params with a missing
 * token scope named by its label (`scope.<name>`).
 */
export function problemValues<P extends { readonly scope?: TokenScope }>(
  params: P,
  t: (key: `scope.${TokenScope}`) => string,
): Omit<P, "scope"> & { readonly scope?: string } {
  return params.scope === undefined ? params : { ...params, scope: t(`scope.${params.scope}`) };
}

const STATUS_LABELS = {
  open: "proposals.status.open",
  merged: "proposals.status.merged",
  declined: "proposals.status.declined",
  withdrawn: "proposals.status.withdrawn",
} as const satisfies Record<ProposalStatus, string>;

export type StatusChipLabel =
  (typeof STATUS_LABELS)[ProposalStatus] | "proposals.status.changesRequested";

/** A status chip: its text, tone and weight (docs/design/README.md, "Prüfung", status chips). */
export interface StatusChip {
  readonly label: StatusChipLabel;
  readonly tone: ChipTone;
  readonly strong: boolean;
}

/**
 * The status chip of a proposal: "in Prüfung" (accent), "Rückfrage" (the same chip in 600) while
 * an Expert's Rückfrage is open, "übernommen" (OK), "abgelehnt" and "zurückgezogen" (neutral).
 */
export function statusChip(proposal: Pick<ProposalSummary, "status" | "reviewState">): StatusChip {
  switch (proposal.status) {
    case "open":
      return proposal.reviewState === "changes_requested"
        ? { label: "proposals.status.changesRequested", tone: "accent", strong: true }
        : { label: STATUS_LABELS.open, tone: "accent", strong: false };
    case "merged":
      return { label: STATUS_LABELS.merged, tone: "ok", strong: false };
    case "declined":
    case "withdrawn":
      return { label: STATUS_LABELS[proposal.status], tone: "neutral", strong: false };
  }
}

/** A user's name as the app shows it: the display name, else the id. */
export function userName(user: SessionUser): string {
  return user.displayName ?? user.id;
}
