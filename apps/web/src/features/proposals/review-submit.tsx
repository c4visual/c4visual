/**
 * What the promote and the map dialog (LocalElements design) share around their submit:
 * on `main` and scenarios an Expert commits the review action ("Übernehmen", "Zuordnen") or
 * sends it as a new proposal instead ("Als Vorschlag senden", as the upload dialog's Experts do).
 * The proposal is `createProposal` from the previewed operations (`source: "operations"`); the
 * server re-plans them on the target's head and sets the origin `review` (`editOrigin`). On a
 * proposal ref there is no alternative: the commit is one more commit of that proposal.
 */
import { type EditPreview, ProposalTitle } from "@c4visual/api-contract";
import type { ResourceKey } from "@c4visual/i18n";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import type { EditTextOptions } from "../edit/labels";
import { editPreviewText } from "../edit/preview-text";
import { type EditSubmitted, submitBlocker, submittedText } from "../edit/submit";
import type { EditPreviewState } from "../edit/use-edit";
import { PROPOSAL_TITLE_MAX } from "../editor/save";
import { Chip } from "../views/ui/panel";

const FIELD =
  "box-border min-h-10 rounded-lg border border-border-input bg-surface px-2.5 text-sm text-text";

/** Which submit of a review dialog runs: the commit, or "Als Vorschlag senden". */
export type ReviewSubmitKind = "commit" | "propose";

/** The 12px reason next to the footer's buttons, and the buttons it disables. */
export interface ReviewBlockers {
  /** Why the commit (and with it the proposal) is disabled: no preview yet, or the gate. */
  readonly commit?: Extract<
    ResourceKey<"ui">,
    "edit.submit.waitForPreview" | "edit.submit.fixError"
  >;
  /** Why "Als Vorschlag senden" is disabled: the commit's reason, or the missing title. */
  readonly propose?: Extract<
    ResourceKey<"ui">,
    "edit.submit.waitForPreview" | "edit.submit.fixError" | "proposals.local.proposal.titleMissing"
  >;
}

/**
 * The blockers of a review dialog's footer: both buttons wait for the preview and the "no new
 * errors" gate (`submitBlocker`); "Als Vorschlag senden" also needs a title `createProposal`
 * takes (`ProposalTitle`: 1-120 characters after trimming, one line).
 */
export function reviewBlockers(state: EditPreviewState, title: string): ReviewBlockers {
  const commit = submitBlocker(state.status === "ready" ? state.preview : undefined);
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
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <Section title={t("proposals.local.proposal.section")}>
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
          {t("proposals.local.proposal.titleHint", { max: PROPOSAL_TITLE_MAX })}
        </span>
      </div>
    </Section>
  );
}

/**
 * "Abbrechen", on `main` and scenarios "Als Vorschlag senden" (secondary), and the primary
 * commit ("Übernehmen", "Zuordnen"), with the 12px reason of a disabled button next to them.
 */
export function ReviewFooter(props: {
  readonly blockers: ReviewBlockers;
  /** True where the dialog offers "Als Vorschlag senden" (`editSubmitModes`' alternative). */
  readonly proposes: boolean;
  readonly submitting: ReviewSubmitKind | undefined;
  readonly commitLabel: { readonly idle: string; readonly running: string };
  readonly onCancel: () => void;
  readonly onSubmit: (kind: ReviewSubmitKind) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { blockers, submitting } = props;
  const busy = submitting !== undefined;
  // One reason line: the commit's (both buttons wait for it), else the proposal's own.
  const reason = blockers.commit ?? (props.proposes ? blockers.propose : undefined);
  const reasonId = `${id}-reason`;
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
      {props.proposes && (
        <Button
          disabled={blockers.propose !== undefined || busy}
          aria-describedby={blockers.propose === undefined ? undefined : reasonId}
          onClick={() => props.onSubmit("propose")}
        >
          {submitting === "propose"
            ? t("proposals.local.proposal.proposing")
            : t("proposals.local.proposal.propose")}
        </Button>
      )}
      <Button
        variant="primary"
        disabled={blockers.commit !== undefined || busy}
        aria-describedby={blockers.commit === undefined ? undefined : reasonId}
        onClick={() => props.onSubmit("commit")}
      >
        {submitting === "commit" ? props.commitLabel.running : props.commitLabel.idle}
      </Button>
    </div>
  );
}

/**
 * The sent state: "Gespeichert" and "main steht jetzt auf e4f5a6b." (or "Zum Vorschlag
 * hinzugefügt") with "Schließen"; for a new proposal "Vorschlag gesendet", its number and title,
 * "Schließen" and "Vorschlag öffnen", as the upload dialog's.
 */
export function ReviewSent(props: {
  readonly submitted: EditSubmitted;
  readonly currentRef: string;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const { submitted } = props;
  const shown = submittedText(submitted, t);
  const description =
    submitted.kind === "proposal"
      ? t("proposals.local.proposal.sent", {
          number: submitted.proposal.number,
          title: submitted.proposal.title,
          ref: props.currentRef,
        })
      : shown.description;
  return (
    <>
      <div className="flex flex-col items-start gap-2 px-[18px] py-4" role="status">
        <Chip tone="ok">{shown.chip}</Chip>
        <p className="text-[13px] text-text-2">{description}</p>
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        {submitted.kind === "proposal" ? (
          <>
            <Button onClick={props.onClose}>{t("proposals.local.promote.close")}</Button>
            <Button variant="primary" asChild>
              <Link
                to="/r/$ref/review/proposals/$number"
                params={{ ref: props.currentRef, number: String(submitted.proposal.number) }}
                onClick={props.onClose}
              >
                {t("proposals.local.proposal.open")}
              </Link>
            </Button>
          </>
        ) : (
          <Button variant="primary" onClick={props.onClose}>
            {t("proposals.local.promote.close")}
          </Button>
        )}
      </div>
    </>
  );
}

/** A dialog section with its 12px uppercase label (SCHLÜSSEL, DATEIEN, VORSCHLAG, …). */
export function Section(props: { readonly title: string; readonly children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className="font-semibold text-text-muted text-xs uppercase tracking-[0.04em]">
        {props.title}
      </h3>
      {props.children}
    </section>
  );
}
