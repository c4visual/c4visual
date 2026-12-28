import type { ProposalDetail, ProposalEvent, ProposalReview } from "@c4visual/api-contract";
import type {
  ChangedElement,
  CompanyModel,
  DiffEntry,
  ElementKey,
  OrgKey,
  PropertyScaleChange,
} from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { ApiRequestError, useSession } from "../../lib/api";
import { shortCommit } from "../../lib/refs";
import { fullTime, relativeTime } from "../../lib/relative-time";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { type DeltaRow, DeltaTable, deltaRows, MAX_DELTA_ROWS } from "../diagnostics/delta-table";
import { useExplanations } from "../diagnostics/diagnostic-explanation";
import { type DiagnosticLabels, diagnosticLabels, diagnosticMessage } from "../diagnostics/render";
import { NO_NAMES } from "../edit/labels";
import { summaryText } from "../edit/preview-text";
import { useOtherRefSearch } from "../scenarios/ref-search";
import { useCompiled } from "../views/compiled";
import { enumLabel, usePlainT } from "../views/text";
import { Chip, FINDING_CARD, SEVERITY_TEXT } from "../views/ui/panel";
import {
  AiDescription,
  InterviewDescription,
  interviewDescription,
  useOperationLaneNames,
} from "./description-text";
import {
  type ApprovalViewer,
  approverLine,
  changesOnlyDocuments,
  isTextField,
  withoutDocuments,
} from "./document-review";
import { addedFieldChange, FieldRow, ScaleRow, WorkspaceSettingsChanges } from "./field-row";
import { InterviewReviewPanel } from "./interview-review-panel";
import { showsSwitchModeHint } from "./proposal-actions";
import { type FileComparison, fileComparison, ProposalFileDiff } from "./proposal-file-diff";
import { isRedacted, REDACTED_TEXT_KEYS } from "./proposal-redact";
import {
  CONFLICT_LABELS,
  closingEvent,
  deltaSourceRefs,
  fieldChangeKey,
  introducedErrors,
  type MergeCheck,
  mergeCheck,
  mergeCommit,
  scaleChanges,
  shownFields,
  viewsRef,
} from "./proposal-review";
import {
  HEAD_MISSING_KEY,
  ORIGIN_LABELS,
  originLabel,
  statusChip,
  userName,
} from "./proposal-text";
import { proposalQuery, proposalReviewQuery } from "./queries";
import { ReviewPanel } from "./review-panel";

/** What the slots of the page see. */
export interface ProposalReviewContext {
  readonly proposal: ProposalDetail;
  /** `undefined` while the review loads or when it failed. */
  readonly review: ProposalReview | undefined;
  /** The views' ref of the URL. */
  readonly currentRef: string;
}

/**
 * Places the later stories fill (web-proposal-actions, web-proposal-comments,
 * web-proposal-review-bpmn, the refresh): each renders nothing until it is given.
 */
export interface ProposalReviewSlots {
  /** Header actions after "In den Ansichten öffnen": Übernehmen, Ablehnen, Rückfrage, Zurückziehen. */
  readonly actions?: (context: ProposalReviewContext) => ReactNode;
  /** Notes under the page header: the open Rückfrage, "main hat sich geändert". */
  readonly notices?: (context: ProposalReviewContext) => ReactNode;
  /** "Änderungen im Ablauf" (ProcessReview design), above Änderungen am Modell. */
  readonly processChanges?: (
    context: ProposalReviewContext & { readonly review: ProposalReview },
  ) => ReactNode;
  /** The documents the proposal changes, as text to read, above Änderungen am Modell (which then leaves them out). */
  readonly documentChanges?: (
    context: ProposalReviewContext & { readonly review: ProposalReview },
    names: DiagnosticLabels,
    elementActions: ProposalReviewSlots["elementActions"],
  ) => ReactNode;
  /** The right end of an element's diff row: its comment button. */
  readonly elementActions?: (context: ProposalReviewContext, key: ElementKey) => ReactNode;
  /** The merge panel's action ("Aktualisieren" on a conflict). */
  readonly mergeActions?: (
    context: ProposalReviewContext & { readonly review: ProposalReview },
    check: MergeCheck,
  ) => ReactNode;
  /** "Gespräch", between Übernahme and Verlauf. */
  readonly conversation?: (context: ProposalReviewContext) => ReactNode;
  /** A line in the closing note of a closed proposal: the admins' "Schwärzen". */
  readonly closedActions?: (context: ProposalReviewContext) => ReactNode;
}

const MONO = "font-mono text-xs";

/**
 * The review page of one proposal (`/r/$ref/review/proposals/$number`, Proposal and
 * ProposalKeyUser designs): header with status, origin (an interview is marked), departments,
 * target and creation; "In den Ansichten öffnen"; Beschreibung; Änderungen am Modell (the
 * semantic diff with field lines; keys and field paths in Expert mode only); Diagnosen (the delta;
 * finding cards for Key-Users); Dateien and Übernahme (Expert); Verlauf. Closed proposals render
 * from their archived head. Proposals are not per ref: `$ref` only keeps the views' ref.
 */
export function ProposalReviewPage(props: {
  readonly currentRef: string;
  readonly number: number;
  readonly slots?: ProposalReviewSlots;
}) {
  const { t } = useTranslation();
  const detail = useQuery(proposalQuery(props.number));
  const review = useQuery(proposalReviewQuery(props.number));
  const slots = props.slots ?? {};

  if (detail.data === undefined) {
    const missing =
      detail.error instanceof ApiRequestError && detail.error.code === "proposal_not_found";
    return (
      <>
        <PageHeader eyebrow={t("proposals.review.eyebrow")} title={`#${props.number}`} />
        <p
          role={detail.isPending ? "status" : "alert"}
          className="rounded-xl border border-border bg-surface px-4 py-6 text-sm text-text-3"
        >
          {detail.isPending
            ? t("proposals.review.loading")
            : missing
              ? t("proposals.review.notFound", { number: props.number })
              : t("proposals.review.error")}
        </p>
      </>
    );
  }

  const context: ProposalReviewContext = {
    proposal: detail.data,
    review: review.data,
    currentRef: props.currentRef,
  };
  return <ReviewLayout context={context} slots={slots} reviewState={reviewState(review)} />;
}

/**
 * What the main column shows while the review is not there: loading, failed, or failed with 404
 * `proposal_head_missing` (the head commit is gone after a partial restore), which has
 * its own text: `HEAD_MISSING_KEY`, which also says that an admin must restore the backup, as every
 * other path that meets the code does.
 */
type ReviewState = "loading" | "error" | "headMissing" | "ready";

function reviewState(review: {
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly error: unknown;
}): ReviewState {
  if (review.isPending) return "loading";
  if (!review.isError) return "ready";
  return review.error instanceof ApiRequestError && review.error.code === "proposal_head_missing"
    ? "headMissing"
    : "error";
}

function ReviewLayout(props: {
  readonly context: ProposalReviewContext;
  readonly slots: ProposalReviewSlots;
  readonly reviewState: ReviewState;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const session = useSession().data;
  const viewer = { role: session?.role, departments: session?.departments ?? [], audience };
  const { context, slots } = props;
  const { proposal, review } = context;
  const expert = audience === "expert";
  // Immutable proposal content names the header, also after merge/withdraw deletes its branch.
  const model = useCompiled(proposal.head).data?.model;
  const names = diagnosticLabels(model, "keyuser", review);
  const labels = diagnosticLabels(model, audience, review);
  const check = review === undefined ? undefined : mergeCheck(review);

  let main: ReactNode;
  if (review === undefined) {
    main = (
      <p
        role={props.reviewState === "loading" ? "status" : "alert"}
        className="rounded-xl border border-border bg-surface px-4 py-6 text-sm text-text-3"
      >
        {props.reviewState === "loading"
          ? t("proposals.review.reviewLoading")
          : props.reviewState === "headMissing"
            ? t(HEAD_MISSING_KEY)
            : t("proposals.review.reviewError")}
      </p>
    );
  } else {
    const ready = { ...context, review };
    main = (
      <>
        {slots.documentChanges?.(ready, names, slots.elementActions)}
        {slots.processChanges?.(ready)}
        <ModelChanges
          context={context}
          review={review}
          elsewhere={slots.documentChanges !== undefined}
          names={names}
          elementActions={slots.elementActions}
        />
        <DiagnosticsDelta proposal={proposal} review={review} labels={labels} />
        {expert && <Files proposal={proposal} review={review} />}
      </>
    );
  }

  return (
    <>
      <ReviewHeader context={context} names={names} actions={slots.actions?.(context)} />
      <div className="mt-4 flex flex-col gap-4">
        <ClosedNote proposal={proposal} action={slots.closedActions?.(context)} />
        <ApproverNote proposal={proposal} review={review} viewer={viewer} names={names} />
        {showsSwitchModeHint(proposal, viewer) && (
          // Why an Expert or admin sees no "Übernehmen" here (the upload hint's look).
          <p
            data-notice="switch-mode"
            className="rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
          >
            {t("proposals.review.switchMode")}
          </p>
        )}
        {!expert && check?.state === "conflict" && (
          <p
            role="status"
            className="rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
          >
            <Trans
              i18nKey="proposals.review.conflictNotice"
              values={{ target: proposal.target }}
              components={{ b: <b className="font-semibold" /> }}
            />
          </p>
        )}
        {slots.notices?.(context)}
        <div className="flex flex-wrap items-start gap-4">
          <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-4">
            <Description proposal={proposal} review={review} model={model} names={names} />
            {proposal.origin === "interview" && <InterviewReviewPanel number={proposal.number} />}
            {main}
          </div>
          <div className="flex min-w-0 max-w-[384px] flex-[1_1_384px] flex-col gap-4">
            {expert && review !== undefined && check !== undefined && (
              <MergePanel
                proposal={proposal}
                review={review}
                check={check}
                action={slots.mergeActions?.({ ...context, review }, check)}
              />
            )}
            {slots.conversation?.(context)}
            <Timeline proposal={proposal} />
          </div>
        </div>
      </div>
    </>
  );
}

/** Who approves a proposal about documents, for everyone who does not see „Freigeben“ (ADR-0051), and who is asked instead (#573). */
function ApproverNote(props: {
  readonly proposal: ProposalDetail;
  readonly review: ProposalReview | undefined;
  readonly viewer: ApprovalViewer;
  readonly names: DiagnosticLabels;
}) {
  const { t } = useTranslation();
  const line = approverLine(props.proposal, props.review, props.viewer);
  if (line === undefined) return null;
  return (
    <p
      role="status"
      data-notice="approver"
      className="rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px] first-letter:uppercase"
    >
      {line.key === "department"
        ? t("proposals.documents.approver.department", {
            department: props.names.element(line.department),
          })
        : line.key === "asksExperts"
          ? // The words of the chip in „Meine Vorschläge“.
            t("proposals.mine.status.open")
          : t(`proposals.documents.approver.${line.key}`)}
    </p>
  );
}

/** Relative time of an ISO instant ("vor 20 Min.") with the full time for its `title`. */
export function useTime() {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const now = new Date();
  return (at: string) => {
    const time = relativeTime(new Date(at), now, locale);
    return {
      text: time.key === "date" ? time.date : t(time.key, time),
      title: fullTime(new Date(at), locale),
    };
  };
}

function ReviewHeader(props: {
  readonly context: ProposalReviewContext;
  readonly names: DiagnosticLabels;
  readonly actions: ReactNode;
}) {
  const { t } = useTranslation();
  const toRef = useOtherRefSearch();
  const { audience } = useAudience();
  const session = useSession().data;
  const time = useTime();
  const { proposal, review } = props.context;
  const expert = audience === "expert";
  const chip = statusChip(proposal);
  const created = time(proposal.createdAt);
  const departments = [
    ...proposal.departments.map((key: OrgKey) => props.names.element(key)),
    ...(proposal.touchesCatalog ? [t("proposals.list.catalog")] : []),
  ];
  // A proposal made from a scenario names it, "aus scenario/<slug>", the ref in
  // Plex Mono; every other origin its label.
  // A counter-change names the merged proposal it takes back, "Gegenänderung zu #12".
  const origin: ReactNode =
    proposal.counters !== undefined ? (
      <Trans
        i18nKey="proposals.review.meta.counters"
        values={{ number: proposal.counters }}
        components={{
          proposal: (
            <Link
              to="/r/$ref/review/proposals/$number"
              params={{ ref: props.context.currentRef, number: String(proposal.counters) }}
              search={toRef(props.context.currentRef)}
              className="font-semibold text-accent no-underline hover:text-accent-hover"
            />
          ),
        }}
      />
    ) : proposal.source === undefined ? (
      t(originLabel(proposal))
    ) : (
      <Trans
        i18nKey="proposals.review.meta.fromScenario"
        values={{ ref: proposal.source.ref }}
        components={{ ref: <span className={MONO} /> }}
      />
    );
  const before = [
    `#${proposal.number}`,
    proposal.createdBy.id === session?.user.id
      ? t("proposals.review.meta.byYou")
      : t("proposals.review.meta.by", { name: userName(proposal.createdBy) }),
  ];
  const after = [
    ...(departments.length === 0 ? [] : [departments.join(", ")]),
    t("proposals.review.meta.target", { target: proposal.target }),
    t("proposals.review.meta.created", { time: created.text }),
  ];
  const open = proposal.status === "open";
  return (
    <PageHeader
      eyebrow={t("proposals.review.eyebrow")}
      title={isRedacted(proposal, "title") ? t(REDACTED_TEXT_KEYS.title) : proposal.title}
      subtitle={
        <span className="flex flex-wrap items-center gap-2 text-text-3">
          <Chip
            tone={chip.tone}
            className={cn("whitespace-nowrap", chip.strong && "font-semibold")}
          >
            {t(chip.label)}
          </Chip>
          {open && proposal.stale && (
            <Chip className="whitespace-nowrap">{t("proposals.chip.stale")}</Chip>
          )}
          {open && review !== undefined && review.conflicts.length > 0 && (
            <Chip className="whitespace-nowrap">{t("proposals.review.conflictChip")}</Chip>
          )}
          {proposal.origin === "interview" && (
            <Chip tone="accent" className="whitespace-nowrap">
              {t("proposals.review.interview")}
            </Chip>
          )}
          <span title={created.title}>
            {`${before.join(" · ")} · `}
            {origin}
            {` · ${after.join(" · ")}`}
          </span>
          {expert && (
            <span className={cn(MONO, "text-text-muted")}>
              {proposal.ref} · {shortCommit(proposal.head)}
            </span>
          )}
        </span>
      }
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild>
            <Link
              to="/r/$ref/landscape"
              params={{ ref: viewsRef(proposal) }}
              search={toRef(viewsRef(proposal))}
            >
              {t("proposals.review.openViews")}
            </Link>
          </Button>
          {open && (
            <Button asChild>
              <Link
                to="/r/$ref/instructions/changes"
                params={{ ref: viewsRef(proposal) }}
                search={toRef(viewsRef(proposal))}
              >
                {t("documents.affected.title")}
              </Link>
            </Button>
          )}
          {props.actions}
        </div>
      }
    />
  );
}

/**
 * Closed: who closed it and, for a decline, the reviewer's reason (company data, as written; a
 * redacted one is not quoted), then the `closedActions` slot.
 */
function ClosedNote(props: { readonly proposal: ProposalDetail; readonly action: ReactNode }) {
  const { proposal } = props;
  if (proposal.status === "open") return null;
  const event = closingEvent(proposal);
  const name = event?.by == null ? "" : userName(event.by);
  let key:
    | "proposals.review.closed.merged"
    | "proposals.review.closed.declined"
    | "proposals.review.closed.declinedRedacted"
    | "proposals.review.closed.withdrawn"
    | "proposals.review.closed.reconciledMerged"
    | "proposals.review.closed.reconciledDeclined";
  let reason = "";
  if (event?.type === "reconciled") {
    key =
      event.status === "merged"
        ? "proposals.review.closed.reconciledMerged"
        : "proposals.review.closed.reconciledDeclined";
  } else if (proposal.status === "merged") {
    key = "proposals.review.closed.merged";
  } else if (proposal.status === "declined") {
    key = isRedacted(proposal, "reason")
      ? "proposals.review.closed.declinedRedacted"
      : "proposals.review.closed.declined";
    reason = event?.type === "declined" ? event.reason : "";
  } else {
    key = "proposals.review.closed.withdrawn";
  }
  return (
    // Focusable for the "Schwärzen" line: the focus lands here once no text is left to redact.
    <div
      tabIndex={-1}
      data-closed-note
      className="flex flex-col gap-1.5 rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px] outline-none"
    >
      <p role="status" className="m-0">
        <Trans
          i18nKey={key}
          values={{ name, reason, target: proposal.target }}
          components={{ b: <b className="font-semibold" /> }}
        />
      </p>
      {props.action}
    </div>
  );
}

function Description(props: {
  readonly proposal: ProposalDetail;
  readonly review: ProposalReview | undefined;
  readonly model: CompanyModel | undefined;
  readonly names: DiagnosticLabels;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const { locale } = useLocale();
  const batches = props.proposal.operations ?? [];
  const { description } = props.proposal;
  const interview = interviewDescription(props.proposal);
  const laneName = useOperationLaneNames(props.proposal.head, props.model, batches);
  return (
    <ReviewPanel title={t("proposals.review.description.title")}>
      <div className="flex flex-col gap-1.5 px-4 pt-3 pb-4">
        {isRedacted(props.proposal, "description") ? (
          <p className="text-sm text-text-3">{t(REDACTED_TEXT_KEYS.description)}</p>
        ) : description.trim() === "" ? (
          <p className="text-sm text-text-3">{t("proposals.review.description.none")}</p>
        ) : interview !== undefined ? (
          <InterviewDescription
            proposal={props.proposal}
            ids={interview}
            names={props.names}
            locale={locale}
          />
        ) : props.proposal.origin === "ai" ? (
          <AiDescription description={description} />
        ) : (
          // Plain text, never HTML; line breaks as written.
          <p className="whitespace-pre-line text-sm leading-[21px]">{description}</p>
        )}
        {batches.some((batch) => batch.summaries.length > 0) && (
          <>
            <p className="mt-1.5 text-sm text-text-3">{t("proposals.review.operationSummaries")}</p>
            <ul
              aria-label={t("edit.preview.changes")}
              className="list-disc space-y-1 pl-5 text-sm leading-[21px]"
            >
              {batches.flatMap((batch) =>
                batch.summaries.map((summary, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: operation order is immutable within its stored commit.
                  <li key={`${batch.commit}-${index}`}>
                    {summaryText(summary, props.review ?? NO_NAMES, {
                      t,
                      locale,
                      audience,
                      ...(props.model === undefined ? {} : { model: props.model }),
                      laneName,
                    })}
                  </li>
                )),
              )}
            </ul>
          </>
        )}
      </div>
    </ReviewPanel>
  );
}

// --- Änderungen am Modell -----------------------------------------------------------------------

/** Element blocks shown; the rest is counted (a first upload adds every element). */
const MAX_ELEMENTS = 100;

type Block =
  | { readonly change: "added"; readonly entry: DiffEntry }
  | { readonly change: "changed"; readonly entry: ChangedElement }
  | { readonly change: "removed"; readonly entry: DiffEntry };

const CHANGE_LABELS = {
  added: "proposals.review.changes.added",
  changed: "proposals.review.changes.changed",
  removed: "proposals.review.changes.removed",
} as const;

function ModelChanges(props: {
  readonly context: ProposalReviewContext;
  readonly review: ProposalReview;
  /** The documents stand in a panel of their own. */
  readonly elsewhere: boolean;
  readonly names: DiagnosticLabels;
  readonly elementActions: ProposalReviewSlots["elementActions"];
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const { review } = props;
  const diff = props.elsewhere ? withoutDocuments(review.diff) : review.diff;
  const expert = audience === "expert";
  const blocks: Block[] = [
    ...diff.added.map((entry) => ({ change: "added" as const, entry })),
    ...diff.changed.map((entry) => ({ change: "changed" as const, entry })),
    ...diff.removed.map((entry) => ({ change: "removed" as const, entry })),
  ];
  // The value scales the proposal changes: no elements, one block each after them, counted
  // with the elements under "Neu", "Geändert" and "Entfernt".
  const scales = scaleChanges(diff);
  const settings = diff.workspaceSettings?.length ?? 0;
  const counts = (["added", "changed", "removed"] as const)
    .map((change) => ({
      change,
      count:
        diff[change].length +
        scales.filter((scale) => scale.change === change).length +
        (change === "changed" ? settings : 0),
    }))
    .filter(({ count }) => count > 0)
    .map(({ change, count }) =>
      t("proposals.review.changes.count", { label: t(CHANGE_LABELS[change]), count }),
    );
  // Nothing but documents: the panel above has said it all.
  if (props.elsewhere && changesOnlyDocuments(review.diff)) return null;
  return (
    <ReviewPanel
      title={
        audience === "keyuser"
          ? t("proposals.review.changes.titleKeyUser")
          : t("proposals.review.changes.title")
      }
      hint={
        counts.length > 0 && (
          <span className="text-[13px] text-text-muted">{counts.join(" · ")}</span>
        )
      }
      extra={
        expert && (
          <>
            <span className="flex-1" />
            <span className="text-text-muted text-xs">
              <Compared review={review} target={props.context.proposal.target} />
            </span>
          </>
        )
      }
    >
      {blocks.length === 0 && scales.length === 0 && settings === 0 ? (
        <p className="px-4 py-3 text-sm text-text-3">{t("proposals.review.changes.none")}</p>
      ) : (
        <>
          {blocks.slice(0, MAX_ELEMENTS).map((block) => (
            <ElementBlock
              key={`${block.change}:${block.entry.key}`}
              block={block}
              review={review}
              names={props.names}
              action={props.elementActions?.(props.context, block.entry.key)}
            />
          ))}
          {scales.map((scale) => (
            <ScaleBlock key={scale.property} change={scale} />
          ))}
          {settings > 0 && (
            <div className="border-border border-t px-4 py-3 first:border-t-0">
              <WorkspaceSettingsChanges changes={diff.workspaceSettings} />
            </div>
          )}
          {review.addedElements?.truncated === true && (
            <p className="border-border border-t px-4 py-3 text-[13px] text-text-3">
              {t("proposals.review.changes.addedDetailsOmitted")}
            </p>
          )}
          {blocks.length > MAX_ELEMENTS && (
            <p className="border-border border-t px-4 py-3 text-[13px] text-text-3">
              {t("proposals.review.changes.more", { count: blocks.length - MAX_ELEMENTS })}
            </p>
          )}
        </>
      )}
    </ReviewPanel>
  );
}

/**
 * A value scale the proposal adds, removes or changes (`PropertyScaleChange`), in the look
 * of an element's block: the chip, the property in 600, "Werteskala" where an element names its
 * kind, and one field line with the values, lowest first. A scale has no key, so no comment
 * button.
 */
function ScaleBlock(props: { readonly change: PropertyScaleChange }) {
  const { t } = useTranslation();
  const { change } = props;
  return (
    <div
      className="border-border border-t px-4 py-3 first:border-t-0"
      data-change={change.change}
      data-scale={change.property}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Chip className="whitespace-nowrap">{t(CHANGE_LABELS[change.change])}</Chip>
        <b className="font-semibold text-sm">{change.property}</b>
      </div>
      <p className="mt-1 text-[13px] text-text-3">{t("proposals.review.changes.propertyScale")}</p>
      <div className="mt-1.5 rounded-lg bg-surface-subtle px-3 py-0.5">
        <ScaleRow change={change} />
      </div>
    </div>
  );
}

/** What the diff compares (Expert): "main 9b31e07 → Ergebnis der Übernahme". */
function Compared(props: { readonly review: ProposalReview; readonly target: string }) {
  const { review } = props;
  const components = { commit: <span className={MONO} /> };
  if (review.from === null) {
    return <Trans i18nKey="proposals.review.changes.compared.headEmpty" />;
  }
  return (
    <Trans
      i18nKey={`proposals.review.changes.compared.${review.compared}`}
      values={{ target: props.target, from: shortCommit(review.from) }}
      components={components}
    />
  );
}

export function ElementBlock(props: {
  readonly block: Block;
  readonly review: ProposalReview;
  readonly names: DiagnosticLabels;
  readonly action: ReactNode;
  /** Under the field lines: a document's text. */
  readonly children?: ReactNode;
}) {
  const { t } = useTranslation();
  const plain = usePlainT();
  const { audience } = useAudience();
  const expert = audience === "expert";
  const { block } = props;
  const { entry } = block;
  const kind = enumLabel(plain, "elementKind", entry.kind);
  // A document's text is shown itself, not the file it is in or its content id.
  const isShown = (field: { readonly path: readonly unknown[] }) =>
    props.children === undefined || !isTextField(field);
  const added =
    block.change === "added"
      ? props.review.addedElements?.items.find((item) => item.key === entry.key)
      : undefined;
  // The physical details of schemas, tables and columns show in Expert mode only.
  const addedFields =
    added === undefined ? [] : shownFields(added.fields, entry.kind, expert).filter(isShown);
  const changedFields =
    block.change === "changed"
      ? shownFields(block.entry.fields, entry.kind, expert).filter(isShown)
      : [];
  return (
    <div
      className="border-border border-t px-4 py-3 first:border-t-0"
      data-change={block.change}
      data-key={entry.key}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Chip className="whitespace-nowrap">{t(CHANGE_LABELS[block.change])}</Chip>
        <b className="font-semibold text-sm">{props.names.element(entry.key)}</b>
        {expert && <span className={cn(MONO, "text-text-muted")}>{entry.key}</span>}
        <span className="flex-1" />
        {props.action}
      </div>
      <p className="mt-1 text-[13px] text-text-3">
        {entry.department === undefined
          ? kind
          : t("proposals.review.changes.kindOf", {
              kind,
              department: props.names.element(entry.department),
            })}
      </p>
      {addedFields.length > 0 && (
        <div
          className="mt-1.5 rounded-lg bg-surface-subtle px-3 py-0.5"
          data-added-fields={entry.key}
        >
          {addedFields.map((field) => (
            <FieldRow
              key={JSON.stringify(field.path)}
              change={addedFieldChange(field, entry.kind)}
              added
              element={{ ...entry, fields: [] }}
              review={props.review}
              names={props.names}
            />
          ))}
        </div>
      )}
      {added?.truncated === true && (
        <p className="mt-1.5 text-[13px] text-text-3" data-added-truncated={entry.key}>
          {t("proposals.review.changes.addedFieldsOmitted")}
        </p>
      )}
      {block.change === "changed" && changedFields.length > 0 && (
        <div className="mt-1.5 rounded-lg bg-surface-subtle px-3 py-0.5">
          {changedFields.map((field) => (
            <FieldRow
              key={fieldChangeKey(field)}
              change={field}
              element={block.entry}
              review={props.review}
              names={props.names}
            />
          ))}
        </div>
      )}
      {props.children}
    </div>
  );
}

// --- Diagnosen -----------------------------------------------------------------------------------

function DiagnosticsDelta(props: {
  readonly proposal: ProposalDetail;
  readonly review: ProposalReview;
  readonly labels: DiagnosticLabels;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const keyuser = audience === "keyuser";
  const { introduced, resolved } = props.review.diagnostics;
  const errors = introducedErrors(props.review);
  const rows = deltaRows(props.review.diagnostics);
  return (
    <ReviewPanel
      title={
        keyuser
          ? t("proposals.review.diagnostics.titleKeyUser")
          : t("proposals.review.diagnostics.title")
      }
      hint={
        <>
          {errors === 0 && keyuser ? (
            <Chip tone="ok">{t("proposals.review.diagnostics.noErrors")}</Chip>
          ) : (
            <Chip tone={errors === 0 ? "ok" : "error"}>
              {t("proposals.review.diagnostics.newErrors", { count: errors })}
            </Chip>
          )}
          {introduced.length > 0 && (
            <Chip>
              {t("proposals.review.diagnostics.introduced", { count: introduced.length })}
            </Chip>
          )}
          {resolved.length > 0 && (
            <Chip tone="ok">
              {t("proposals.review.diagnostics.resolved", { count: resolved.length })}
            </Chip>
          )}
        </>
      }
    >
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-sm text-text-3">{t("proposals.review.diagnostics.none")}</p>
      ) : keyuser ? (
        <FindingCards rows={rows.slice(0, MAX_DELTA_ROWS)} labels={props.labels} />
      ) : (
        <DeltaTable
          rows={rows.slice(0, MAX_DELTA_ROWS)}
          labels={{ before: props.labels, after: props.labels }}
          stateText={{
            column: t("proposals.review.diagnostics.column.state"),
            introduced: t("proposals.review.diagnostics.stateIntroduced"),
            resolved: t("proposals.review.diagnostics.stateResolved"),
          }}
          source
          sourceRefs={deltaSourceRefs(props.review, props.proposal)}
        />
      )}
      {rows.length > MAX_DELTA_ROWS && (
        <p className="border-border border-t px-4 py-3 text-[13px] text-text-3">
          {t("proposals.review.diagnostics.more", { count: rows.length - MAX_DELTA_ROWS })}
        </p>
      )}
    </ReviewPanel>
  );
}

function stateChip(state: DeltaRow["state"]) {
  return state === "resolved"
    ? ({ tone: "ok", key: "proposals.review.diagnostics.stateResolved" } as const)
    : ({ tone: "neutral", key: "proposals.review.diagnostics.stateIntroduced" } as const);
}

/** Key-User mode: the check result as finding cards; fixed ones neutral with "behoben". */
function FindingCards(props: {
  readonly rows: readonly DeltaRow[];
  readonly labels: DiagnosticLabels;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const explanations = useExplanations<HTMLUListElement>(
    props.rows.map(({ diagnostic }) => diagnostic),
  );
  return (
    <ul ref={explanations.region} className="flex flex-col gap-2.5 px-4 pt-3 pb-4">
      {props.rows.map((row, index) => {
        const { diagnostic, state } = row;
        const resolved = state === "resolved";
        const chip = stateChip(state);
        const { name, explanation } = explanations.of(index, diagnostic);
        return (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: findings may repeat
            key={index}
            className={cn(
              "flex flex-wrap items-start gap-2.5 rounded-lg border p-3",
              resolved ? "border-border bg-surface-subtle" : FINDING_CARD[diagnostic.severity],
            )}
            data-code={diagnostic.code}
            data-state={state}
          >
            <span
              className={cn(
                "min-w-[72px] font-semibold text-xs leading-[19px]",
                resolved ? "text-text-3" : SEVERITY_TEXT[diagnostic.severity],
              )}
            >
              {t(`diagnostics.severity.${diagnostic.severity}`)}
            </span>
            <span className={cn("min-w-0 flex-1 text-[13px]", resolved && "text-text-3")}>
              {name}
              {diagnosticMessage(locale, diagnostic, props.labels)}
            </span>
            <Chip tone={chip.tone}>{t(chip.key)}</Chip>
            {explanation !== undefined && <div className="basis-full">{explanation}</div>}
          </li>
        );
      })}
    </ul>
  );
}

// --- Dateien, Übernahme, Verlauf -----------------------------------------------------------------

function Files(props: { readonly proposal: ProposalDetail; readonly review: ProposalReview }) {
  const { t } = useTranslation();
  const files =
    props.review.compared === "merge"
      ? (props.review.textFiles ?? props.review.files)
      : props.review.files;
  const [comparison, setComparison] = useState<FileComparison>();
  const ref =
    props.review.compared === "merged"
      ? (mergeCommit(props.proposal) ?? viewsRef(props.proposal))
      : viewsRef(props.proposal);
  const toRef = useOtherRefSearch();
  return (
    <ReviewPanel
      title={t("proposals.review.files.title")}
      hint={
        <span className="text-[13px] text-text-muted">
          {t("proposals.review.files.count", { count: files.length })}
        </span>
      }
    >
      {files.length === 0 ? (
        <p className="px-4 py-3 text-sm text-text-3">{t("proposals.review.files.none")}</p>
      ) : (
        <ul className="flex flex-col gap-2 px-4 py-3">
          {files.map((file) => (
            <li key={file.path} className="flex flex-wrap items-center gap-2" data-file={file.path}>
              <span className={MONO}>{file.path}</span>
              <Chip className="whitespace-nowrap">
                {t(`proposals.review.files.change.${file.change}`)}
              </Chip>
              <span className="flex-1" />
              <Button
                variant="secondary"
                disabled={fileComparison(props.review, props.proposal, file) === undefined}
                onClick={() => setComparison(fileComparison(props.review, props.proposal, file))}
              >
                {t("proposals.review.files.compare")}
              </Button>
              {file.change !== "deleted" && (
                <Link
                  to="/r/$ref/editor"
                  params={{ ref }}
                  search={{ file: file.path, ...toRef(ref) }}
                  className="font-semibold text-[13px] text-accent no-underline hover:text-accent-hover"
                >
                  {t("proposals.review.files.openEditor")}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
      {props.review.compared === "merge" && props.review.textFiles === undefined && (
        <p role="status" className="px-4 pb-3 text-sm text-text-3">
          {t("proposals.review.files.compareUnavailable")}
        </p>
      )}
      {comparison !== undefined && (
        <ProposalFileDiff
          key={`${comparison.before}:${comparison.after}:${comparison.path}`}
          comparison={comparison}
          onClose={() => setComparison(undefined)}
        />
      )}
    </ReviewPanel>
  );
}

/** Übernahme (Expert): checked against which commit, the chips, and why it cannot merge. */
function MergePanel(props: {
  readonly proposal: ProposalDetail;
  readonly review: ProposalReview;
  readonly check: MergeCheck;
  readonly action: ReactNode;
}) {
  const { t } = useTranslation();
  const { proposal, review, check } = props;
  const target = proposal.target;
  const commit = { commit: <span className={MONO} /> };
  let body: ReactNode;
  if (check.state === "closed") {
    const merged = proposal.status === "merged" ? mergeCommit(proposal) : undefined;
    body =
      merged === undefined ? (
        <p className="text-[13px] text-text-3 leading-[19px]">
          {proposal.status === "merged"
            ? t("proposals.review.merge.mergedChip")
            : t("proposals.review.merge.notMerged")}
        </p>
      ) : (
        <p className="text-[13px] text-text-3 leading-[19px]">
          <Trans
            i18nKey="proposals.review.merge.merged"
            values={{ target, commit: shortCommit(merged) }}
            components={commit}
          />
        </p>
      );
  } else if (check.state === "targetGone") {
    body = (
      <p className="text-[13px] text-text-3 leading-[19px]">
        {t("proposals.review.merge.targetGone", { target })}
      </p>
    );
  } else {
    body = (
      <>
        {review.targetHead !== null && (
          <p className="text-[13px] text-text-3">
            <Trans
              i18nKey="proposals.review.merge.checkedAgainst"
              values={{ target, commit: shortCommit(review.targetHead) }}
              components={commit}
            />
          </p>
        )}
        <div className="flex flex-wrap gap-1.5">
          {review.stale && <Chip className="whitespace-nowrap">{t("proposals.chip.stale")}</Chip>}
          {check.state === "conflict" ? (
            <Chip className="whitespace-nowrap">
              {t("proposals.review.merge.conflicts", { count: check.files })}
            </Chip>
          ) : (
            <>
              <Chip tone="ok" className="whitespace-nowrap">
                {t("proposals.review.merge.noConflicts")}
              </Chip>
              {check.state === "errors" ? (
                <Chip tone="error" className="whitespace-nowrap">
                  {t("proposals.review.diagnostics.newErrors", { count: check.count })}
                </Chip>
              ) : (
                <Chip tone="ok" className="whitespace-nowrap">
                  {t("proposals.review.merge.noNewErrors")}
                </Chip>
              )}
            </>
          )}
        </div>
        {check.state === "ready" && (
          <p className="text-[13px] text-text-3 leading-[19px]">
            <Trans
              i18nKey="proposals.review.merge.ready"
              values={{ target, number: proposal.number }}
              components={{ trailer: <span className={MONO} /> }}
            />
          </p>
        )}
        {check.state === "errors" && (
          <p className="text-[13px] text-text-3 leading-[19px]">
            {t("proposals.review.merge.errors", { target })}
          </p>
        )}
        {check.state === "conflict" && (
          <>
            <p className="text-[13px] text-text-3 leading-[19px]">
              {t("proposals.review.merge.conflict", { target })}
            </p>
            <ul className="flex flex-col gap-1">
              {review.conflicts.map((conflict) => (
                <li
                  key={conflict.path}
                  className="flex flex-wrap items-center gap-2 text-[13px]"
                  data-conflict={conflict.kind}
                >
                  <span className={MONO}>{conflict.path}</span>
                  <span className="text-text-3">{t(CONFLICT_LABELS[conflict.kind])}</span>
                </li>
              ))}
            </ul>
            <p className="text-[13px] text-text-3 leading-[19px]">
              {review.mergeBase === null ? (
                t("proposals.review.merge.conflictComparedEmpty")
              ) : (
                <Trans
                  i18nKey="proposals.review.merge.conflictCompared"
                  values={{ base: shortCommit(review.mergeBase) }}
                  components={commit}
                />
              )}
            </p>
          </>
        )}
      </>
    );
  }
  return (
    <ReviewPanel title={t("proposals.review.merge.title")}>
      <div className="flex flex-col gap-2.5 px-4 pt-3 pb-4" data-merge-check={check.state}>
        {body}
        {props.action}
      </div>
    </ReviewPanel>
  );
}

function Timeline(props: { readonly proposal: ProposalDetail }) {
  const { t } = useTranslation();
  const time = useTime();
  return (
    <ReviewPanel title={t("proposals.review.timeline.title")}>
      <ol className="m-0 flex list-none flex-col gap-2 px-4 pt-3 pb-4">
        {props.proposal.events.map((event, index) => {
          const at = time(event.at);
          return (
            <li
              // Events have no id; their order is their identity.
              // biome-ignore lint/suspicious/noArrayIndexKey: see above
              key={index}
              className="grid grid-cols-[96px_minmax(0,1fr)] gap-2 text-[13px] leading-[19px]"
              data-event={event.type}
            >
              <time dateTime={event.at} title={at.title} className="text-text-muted">
                {at.text}
              </time>
              <span className="min-w-0 break-words">
                <EventText event={event} proposal={props.proposal} />
              </span>
            </li>
          );
        })}
      </ol>
    </ReviewPanel>
  );
}

/** The commit an event wrote, shown in Expert mode. */
function eventCommit(event: ProposalEvent): string | undefined {
  switch (event.type) {
    case "created":
    case "committed":
    case "refreshed":
    case "merged":
    case "reconciled":
      return event.commit;
    default:
      return undefined;
  }
}

function EventText(props: { readonly event: ProposalEvent; readonly proposal: ProposalDetail }) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const { event } = props;
  const name = event.by === null ? t("proposals.review.timeline.system") : userName(event.by);
  const commit = audience === "expert" ? eventCommit(event) : undefined;
  // One timeline entry in words; reasons are company data, as written.
  const sentence = (): string => {
    switch (event.type) {
      case "created":
        return t("proposals.review.timeline.created", {
          name,
          origin: t(originLabel(props.proposal)),
        });
      case "committed":
        return t("proposals.review.timeline.committed", {
          name,
          origin: t(ORIGIN_LABELS[event.origin]),
        });
      case "refreshed":
        return event.resolved
          ? t("proposals.review.timeline.refreshedResolved", { name })
          : t("proposals.review.timeline.refreshed", { name });
      case "review_restarted":
        return t("proposals.review.timeline.reviewRestarted");
      case "commented":
        return event.requestsChanges
          ? t("proposals.review.timeline.requestedChanges", { name })
          : t("proposals.review.timeline.commented", { name });
      case "merged":
        return t("proposals.review.timeline.merged", { name });
      case "declined":
        return isRedacted(props.proposal, "reason")
          ? t("proposals.review.timeline.declinedRedacted", { name })
          : t("proposals.review.timeline.declined", { name, reason: event.reason });
      case "withdrawn":
        return t("proposals.review.timeline.withdrawn", { name });
      case "reconciled":
        return event.status === "merged"
          ? t("proposals.review.timeline.reconciledMerged")
          : t("proposals.review.timeline.reconciledDeclined");
    }
  };
  return (
    <>
      {sentence()}
      {commit !== undefined && (
        <>
          {", "}
          <Trans
            i18nKey="proposals.review.timeline.commit"
            values={{ commit: shortCommit(commit) }}
            components={{ commit: <span className={MONO} /> }}
          />
        </>
      )}
    </>
  );
}
