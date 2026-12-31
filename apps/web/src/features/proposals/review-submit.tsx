/**
 * What the dialogs that preview operations and send them share around their submit: the promote and
 * the map dialog (LocalElements design), „Attribute in Felder umwandeln“ and the process page's
 * dialogs (`operation-dialog.tsx`). The footer's buttons follow the submit modes
 * (`editSubmitModes`): on `main` and scenarios an Expert commits ("Übernehmen", "Zuordnen",
 * "Speichern") or sends a new proposal instead, a Key-User proposes; on a proposal ref the submit is
 * one more commit of that proposal. A proposal is `createProposal` from the previewed operations
 * (`source: "operations"`); the server re-plans them on the target's head and sets the origin
 * (`editOrigin`).
 */

import {
  type ApiError,
  type EditPreview,
  ForbiddenDetails,
  type ProposalSummary,
  ProposalTitle,
  type UserRole,
} from "@c4visual/api-contract";
import type { ResourceKey } from "@c4visual/i18n";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote, DialogSection } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import type { EditTextOptions } from "../edit/labels";
import { editPreviewText } from "../edit/preview-text";
import {
  type EditSubmitKind,
  type EditSubmitModes,
  type EditSubmitted,
  editSubmitModes,
  SUBMIT_LABELS,
  submitBlocker,
  submittedText,
} from "../edit/submit";
import type { EditPreviewState, EditSubmitRequest } from "../edit/use-edit";
import { PROPOSAL_TITLE_MAX } from "../editor/save";
import { Chip } from "../views/ui/panel";
import { useApprovingDepartment } from "./approving-department";

const FIELD =
  "box-border min-h-10 rounded-lg border border-border-input bg-surface px-2.5 text-sm text-text";

/** The 12px reason next to the footer's buttons, and the buttons it disables. */
export interface ReviewBlockers {
  /** Why the commit (and with it the proposal) is disabled: no preview yet, or the gate. */
  readonly commit?: Extract<
    ResourceKey<"ui">,
    | "edit.submit.waitForPreview"
    | "edit.submit.fixError"
    | "edit.submit.answerDocuments"
    | "edit.submit.changeFirst"
    | "edit.submit.fillFields"
  >;
  /** Why "Als Vorschlag senden" is disabled: the commit's reason, or the missing title. */
  readonly propose?: Extract<
    ResourceKey<"ui">,
    | "edit.submit.waitForPreview"
    | "edit.submit.fixError"
    | "edit.submit.answerDocuments"
    | "edit.submit.changeFirst"
    | "edit.submit.fillFields"
    | "proposals.local.proposal.titleMissing"
  >;
}

/**
 * The blockers of a review dialog's footer: both buttons wait for the preview and the "no new
 * errors" gate (`submitBlocker`); "Als Vorschlag senden" also needs a title `createProposal`
 * takes (`ProposalTitle`: 1-120 characters after trimming, one line). `question`: the dialog still asks something.
 */
export function reviewBlockers(
  state: EditPreviewState,
  title: string,
  question?: ReviewBlockers["commit"],
): ReviewBlockers {
  const commit = question ?? submitBlocker(state.status === "ready" ? state.preview : undefined);
  if (commit !== undefined) return { commit, propose: commit };
  if (!ProposalTitle.safeParse(title).success) {
    return { propose: "proposals.local.proposal.titleMissing" };
  }
  return {};
}

/**
 * The suggested title of the proposal: the preview's first summary in names, not ids
 * ("Ablage in den Katalog übernehmen", not "einkauf.ablage …"), since every role reads the
 * proposal list; empty without a preview.
 */
export function reviewProposalTitle(
  preview: EditPreview | undefined,
  ref: string,
  options: EditTextOptions,
): string {
  if (preview === undefined) return "";
  return editPreviewText(preview, ref, { ...options, audience: "keyuser" }).title;
}

/**
 * VORSCHLAG: "Titel des Vorschlags", suggested from the preview's summaries ("Ablage in den
 * Katalog übernehmen") and editable, at most 120 characters; only what "Als Vorschlag senden"
 * sends.
 */
export function ReviewProposalSection(props: {
  readonly title: string;
  readonly onTitle: (title: string) => void;
  readonly disabled: boolean;
  /** Under the field, where the dialog has other buttons than „Als Vorschlag senden“. */
  readonly hint?: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <DialogSection title={t("proposals.local.proposal.section")}>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-title`} className="font-medium text-[13px] leading-[19px]">
          {t("proposals.local.proposal.title")}
        </label>
        <input
          id={`${id}-title`}
          type="text"
          value={props.title}
          maxLength={PROPOSAL_TITLE_MAX}
          aria-describedby={`${id}-title-hint`}
          disabled={props.disabled}
          onChange={(event) => props.onTitle(event.currentTarget.value)}
          className={FIELD}
        />
        <span id={`${id}-title-hint`} className="text-text-muted text-xs">
          {props.hint ?? t("proposals.local.proposal.titleHint", { max: PROPOSAL_TITLE_MAX })}
        </span>
      </div>
    </DialogSection>
  );
}

/**
 * The submit modes of a dialog only Experts and admins open: it commits, and where `role` may at
 * `ref` it offers a proposal instead (`editSubmitModes`' alternative).
 */
export function expertSubmitModes(role: UserRole | null | undefined, ref: string): EditSubmitModes {
  return editSubmitModes(role, ref)?.alternative === "propose"
    ? { primary: "commit", alternative: "propose" }
    : { primary: "commit" };
}

/** True where a dialog may send a new proposal: it needs a title (`ReviewProposalSection`). */
export function sendsProposal(modes: EditSubmitModes): boolean {
  return modes.primary === "propose" || modes.alternative === "propose";
}

/** What a button of the footer sends: the previewed plan, a proposal with its title. */
export function reviewSubmitRequest(
  kind: EditSubmitKind,
  ready: Extract<EditPreviewState, { readonly status: "ready" }>,
  title: string,
  suggested: string,
): EditSubmitRequest {
  const { operations, preview } = ready;
  return kind === "propose" || kind === "approve"
    ? { kind, operations, preview, title, suggested }
    : { kind, operations, preview };
}

/**
 * A refused preview or a failed submit: a neutral note with "Erneut versuchen" where trying again
 * can help (`retry`; what it repeats is the dialog's).
 */
export function ReviewProblem(props: {
  readonly children: ReactNode;
  readonly retry?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  return (
    <DialogNote role="alert">
      {props.children}
      {props.retry !== undefined && (
        <>
          {" "}
          <button
            type="button"
            onClick={props.retry}
            className="cursor-pointer font-semibold text-accent hover:text-accent-hover"
          >
            {t("proposals.local.promote.retry")}
          </button>
        </>
      )}
    </DialogNote>
  );
}

/** A submit button's text, and while its submit runs. */
interface SubmitLabel {
  readonly idle: ResourceKey<"ui">;
  readonly running: ResourceKey<"ui">;
}

/** "Als Vorschlag senden": the alternative of the dialogs that name their commit themselves. */
export const SEND_AS_PROPOSAL = {
  idle: "proposals.local.proposal.propose",
  running: "proposals.local.proposal.proposing",
} as const satisfies SubmitLabel;

/**
 * "Abbrechen", the alternative (secondary: a proposal instead of the commit) and the primary submit
 * of `modes`, with the 12px reason of a disabled button next to them, which names it
 * (`aria-describedby`). While a submit runs every button is off and its own says so.
 */
export function ReviewFooter(props: {
  readonly blockers: ReviewBlockers;
  readonly modes: EditSubmitModes;
  readonly submitting: EditSubmitKind | undefined;
  /** What somebody else has changed was said a moment ago (`usePause`). */
  readonly isPaused?: boolean;
  /** The dialog's own texts ("Übernehmen"); the guided forms' (`SUBMIT_LABELS`) for the rest. */
  readonly labels?: Partial<Record<EditSubmitKind, SubmitLabel>>;
  readonly onCancel: () => void;
  readonly onSubmit: (kind: EditSubmitKind) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { blockers, modes, submitting } = props;
  const busy = submitting !== undefined;
  // One reason line: the commit's (every button waits for it), else the proposal's own.
  const reason = blockers.commit ?? (sendsProposal(modes) ? blockers.propose : undefined);
  const reasonId = `${id}-reason`;
  const button = (kind: EditSubmitKind, primary: boolean) => {
    const makesProposal = kind === "propose" || kind === "approve";
    const blocker = makesProposal ? blockers.propose : blockers.commit;
    const label =
      props.labels?.[kind] ??
      (primary || kind !== "propose" ? SUBMIT_LABELS[kind] : SUBMIT_LABELS.proposeAsExpert);
    return (
      <Button
        {...(primary ? { variant: "primary" as const } : {})}
        disabled={blocker !== undefined || busy || props.isPaused === true}
        aria-describedby={blocker === undefined ? undefined : reasonId}
        onClick={() => props.onSubmit(kind)}
      >
        {t(submitting === kind ? label.running : label.idle)}
      </Button>
    );
  };
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-border border-t px-[18px] py-3">
      {reason !== undefined && (
        <span id={reasonId} className="text-text-muted text-xs">
          {t(reason)}
        </span>
      )}
      <Button disabled={busy} onClick={props.onCancel}>
        {t("proposals.actions.cancel")}
      </Button>
      {modes.alternative !== undefined && button(modes.alternative, false)}
      {button(modes.primary, true)}
    </div>
  );
}

/**
 * The sent state: "Gespeichert" and "main steht jetzt auf e4f5a6b." (or "Zum Vorschlag
 * hinzugefügt") with "Schließen"; for a new proposal "Vorschlag gesendet", its number and title,
 * "Schließen" and "Vorschlag öffnen", as the upload dialog's.
 */
export function ReviewSent(props: SentProps) {
  const { submitted } = props;
  if (submitted.kind === "proposal" && submitted.refused !== undefined) {
    return <NotApproved {...props} proposal={submitted.proposal} refused={submitted.refused} />;
  }
  return <Sent {...props} />;
}

interface SentProps {
  readonly submitted: EditSubmitted;
  readonly currentRef: string;
  readonly onClose: () => void;
}

/** „Speichern und freigeben“ saved the proposal but did not get it in: what holds now, why, and the way on. */
function NotApproved(
  props: SentProps & { readonly proposal: ProposalSummary; readonly refused: ApiError },
) {
  const { t } = useTranslation();
  const { proposal, refused } = props;
  const reason = refusedReason(refused);
  const values = { ref: proposal.target, number: proposal.number };
  // Closed by somebody, its target gone, or nobody knows: then the first sentence would not be true.
  const open = reason !== "closed" && reason !== "targetGone" && reason !== "unknown";
  return (
    <>
      <div
        className="flex flex-col items-start gap-2 px-[18px] py-4"
        role="status"
        data-refused={refused.code}
      >
        <Chip>{t(open ? "documents.write.save.notApproved" : "edit.sent.proposal")}</Chip>
        <p className="text-[13px] text-text-2">
          {open && `${t("documents.write.save.notApprovedText", values)} `}
          {t(`documents.write.save.refused.${reason}`, values)}
        </p>
      </div>
      <ProposalButtons {...props} />
    </>
  );
}

/** Why a proposal that was made at once was not merged, as a key of `documents.write.save.refused`. */
export function refusedReason({ code, details }: ApiError) {
  switch (code) {
    case "ref_changed":
      return "moved";
    case "proposal_changed":
      return "changed";
    case "merge_conflict":
      return "conflict";
    case "compile_errors":
      return "errors";
    case "proposal_not_open":
      return "closed";
    case "ref_not_found":
      return "targetGone";
    case "internal_error":
    case "service_unavailable":
      return "unknown";
    case "forbidden": {
      const parsed = ForbiddenDetails.safeParse(details);
      return parsed.success && parsed.data.expertsOnly !== undefined ? "experts" : "rights";
    }
    default:
      return "failed";
  }
}

function ProposalButtons(
  props: Omit<SentProps, "submitted"> & { readonly proposal: ProposalSummary },
) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
      <Button onClick={props.onClose}>{t("proposals.local.promote.close")}</Button>
      <Button variant="primary" asChild>
        <Link
          to="/r/$ref/review/proposals/$number"
          params={{ ref: props.currentRef, number: String(props.proposal.number) }}
          onClick={props.onClose}
        >
          {t("proposals.local.proposal.open")}
        </Link>
      </Button>
    </div>
  );
}

function Sent(props: SentProps) {
  const { t } = useTranslation();
  const { submitted } = props;
  const shown = submittedText(submitted, t);
  const proposal = submitted.kind === "proposal" ? submitted.proposal : undefined;
  const department = useApprovingDepartment(proposal, props.currentRef);
  const values = { number: proposal?.number, title: proposal?.title, ref: props.currentRef };
  const description =
    proposal === undefined
      ? shown.description
      : department === undefined
        ? t("proposals.local.proposal.sent", values)
        : t("proposals.documents.sent", { ...values, department });
  return (
    <>
      <div className="flex flex-col items-start gap-2 px-[18px] py-4" role="status">
        <Chip tone="ok">{shown.chip}</Chip>
        <p className="text-[13px] text-text-2">{description}</p>
      </div>
      {proposal !== undefined ? (
        <ProposalButtons {...props} proposal={proposal} />
      ) : (
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button variant="primary" onClick={props.onClose}>
            {t("proposals.local.promote.close")}
          </Button>
        </div>
      )}
    </>
  );
}
