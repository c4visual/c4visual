import { type ProposalDetail, type ProposalSummary, ROUTES } from "@c4visual/api-contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type FormEvent, Fragment, useId, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { callApi, refsQuery } from "../../lib/api";
import { shortCommit } from "../../lib/refs";
import { INPUT, LABEL, ProblemNote, TEXTAREA } from "../scenarios/create-ref-dialogs";
import { PROPOSAL_DESCRIPTION_MAX, PROPOSAL_TITLE_MAX } from "../scenarios/propose-scenario";
import { useOtherRefSearch } from "../scenarios/ref-search";
import { Chip } from "../views/ui/panel";
import {
  type CounterChangeProblem,
  counterChangePreviewProblem,
  counterChangeProblem,
  counterChangeTitle,
} from "./counter-change";
import type { ProposalReviewContext } from "./proposal-review-page";
import { counterChangePreviewQuery, PROPOSALS_QUERY_KEY } from "./queries";
import { NewErrorList } from "./refresh-errors";

const NOTE =
  "flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]";
const MONO = "font-mono text-xs";

/**
 * "Gegenänderung vorschlagen" (ADR-0023 update 2026-11-15; built from the 520px dialog of
 * "Als Vorschlag für main" and the review page's file rows): Titel (prefilled "Gegenänderung zu
 * <title>"), Beschreibung, the meta line (which merge commit it takes back, on which state
 * of the target, and that later changes stay), then the actual change from the preview: the
 * files with their "neu"/"geändert"/"gelöscht" chips. While later changes conflict, a neutral
 * note names the files and says to make the opposite change by hand, and "Vorschlag anlegen" is
 * disabled with "Konflikt mit späteren Änderungen"; with nothing left to take back it is disabled
 * with "Nichts zurückzunehmen". A neutral note names the texts of documents it leaves as they are
 * because the app cannot store their earlier version (ADR-0049); with nothing else to take back it is
 * disabled with "Nichts, was sich zurückschreiben lässt". While a counter-change is open, a note names it with "Vorschlag
 * öffnen". The create sends the target head the meta line shows; a refusal that changes what the
 * dialog shows reads the preview again, new errors are listed, any other refusal is a note. A
 * refused preview names its reason in such a note (the target or the merge commit is gone); only
 * a failure a retry may fix says "Bitte erneut versuchen". `currentRef` is the ref the review
 * page is open on, which the link to an open counter-change keeps.
 */
export function CounterChangeDialog(props: {
  readonly proposal: ProposalDetail;
  readonly currentRef: string;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onCreated: (proposal: ProposalSummary) => void;
}) {
  // While the create runs the dialog stays (Escape, the overlay and "Abbrechen" do nothing), so
  // its answer is shown or followed.
  const [creating, setCreating] = useState(false);
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && !creating && props.onClose()}>
      <DialogContent className="w-[520px]">
        {props.open && <CounterChangeBody {...props} onCreating={setCreating} />}
      </DialogContent>
    </Dialog>
  );
}

function CounterChangeBody(props: {
  readonly proposal: ProposalDetail;
  readonly currentRef: string;
  readonly onClose: () => void;
  readonly onCreated: (proposal: ProposalSummary) => void;
  /** Whether the create runs (the dialog does not close meanwhile). */
  readonly onCreating: (creating: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const queryClient = useQueryClient();
  const toRef = useOtherRefSearch();
  const { proposal } = props;
  const preview = useQuery(counterChangePreviewQuery(proposal.number));
  const [title, setTitle] = useState(() => counterChangeTitle(proposal, t));
  const [description, setDescription] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [refused, setRefused] = useState<CounterChangeProblem | undefined>();
  const mutation = useMutation({
    mutationFn: (expectedTargetHead: string) =>
      callApi(ROUTES.createCounterChange, {
        params: { number: proposal.number },
        body: {
          title: title.trim(),
          ...(description.trim() === "" ? {} : { description }),
          expectedTargetHead,
        },
      }),
  });

  const data = preview.data;
  const previewProblem =
    data === undefined && preview.isError ? counterChangePreviewProblem(preview.error) : undefined;
  const target = data?.target ?? proposal.target;
  const open = refused?.kind === "open" ? refused.proposal : (data?.open ?? undefined);
  const conflicts = data?.conflicts ?? [];
  const omitted = data?.omitted ?? [];
  const noFiles = data !== undefined && conflicts.length === 0 && data.files.length === 0;
  const onlyOmitted = noFiles && omitted.length > 0;
  const nothing =
    (noFiles && !onlyOmitted) ||
    (previewProblem?.kind === "reload" && previewProblem.key === "nothing");
  const titleEmpty = title.trim() === "";
  const titleProblem = submitted && titleEmpty;
  const reason =
    open !== undefined
      ? t("proposals.counterChange.reasonOpen", { number: open })
      : conflicts.length > 0
        ? t("proposals.counterChange.reasonConflict")
        : nothing
          ? t("proposals.counterChange.reasonNothing")
          : onlyOmitted
            ? t("proposals.counterChange.reasonOmitted")
            : undefined;
  const blocked = data === undefined || reason !== undefined || mutation.isPending;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (titleEmpty || blocked || data === undefined) return;
    setRefused(undefined);
    props.onCreating(true);
    try {
      const created = await mutation.mutateAsync(data.targetHead);
      // The new proposal's branch is a new ref: the ref switcher lists it.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: refsQuery.queryKey }),
      ]);
      props.onCreating(false);
      props.onCreated(created);
    } catch (error) {
      props.onCreating(false);
      const next = counterChangeProblem(error);
      setRefused(next);
      if (next.kind === "reload" || next.kind === "open") void preview.refetch();
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} noValidate>
      <div className="border-border border-b px-[18px] py-3.5">
        <DialogTitle>{t("proposals.counterChange.title", { number: proposal.number })}</DialogTitle>
      </div>
      <div className="flex flex-col gap-4 px-[18px] py-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-title`} className={LABEL}>
            {t("proposals.counterChange.titleLabel")}
          </label>
          <input
            id={`${id}-title`}
            type="text"
            value={title}
            maxLength={PROPOSAL_TITLE_MAX}
            onChange={(event) => setTitle(event.currentTarget.value)}
            aria-invalid={titleProblem}
            aria-describedby={titleProblem ? `${id}-title-error` : undefined}
            autoComplete="off"
            className={INPUT}
          />
          {titleProblem && (
            <p
              id={`${id}-title-error`}
              role="alert"
              className="text-[13px] text-error-text leading-[19px]"
            >
              {t("proposals.counterChange.titleEmpty")}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-description`} className={LABEL}>
            {t("proposals.counterChange.descriptionLabel")}
          </label>
          <textarea
            id={`${id}-description`}
            rows={3}
            value={description}
            maxLength={PROPOSAL_DESCRIPTION_MAX}
            onChange={(event) => setDescription(event.currentTarget.value)}
            className={TEXTAREA}
          />
        </div>
        <DialogDescription className="text-[13px] text-text-3 leading-[19px]">
          {data === undefined ? (
            t(
              previewProblem !== undefined
                ? "proposals.counterChange.metaUnavailable"
                : preview.isError
                  ? "proposals.counterChange.metaFailed"
                  : "proposals.counterChange.metaLoading",
            )
          ) : (
            <Trans
              i18nKey="proposals.counterChange.meta"
              values={{
                number: proposal.number,
                target,
                merge: shortCommit(data.mergeCommit),
                commit: shortCommit(data.targetHead),
              }}
              components={{ mono: <span className={MONO} /> }}
            />
          )}
        </DialogDescription>
        {data !== undefined && data.files.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <p className={LABEL}>
              {t("proposals.counterChange.files", { count: data.files.length })}
            </p>
            <ul
              className="flex flex-col gap-1.5"
              aria-label={t("proposals.counterChange.filesList")}
            >
              {data.files.map((file) => (
                <li
                  key={file.path}
                  className="flex flex-wrap items-center gap-2"
                  data-counter-file={file.path}
                >
                  <span className={MONO}>{file.path}</span>
                  <Chip className="whitespace-nowrap">
                    {t(`proposals.review.files.change.${file.change}`)}
                  </Chip>
                </li>
              ))}
            </ul>
          </div>
        )}
        {conflicts.length > 0 && (
          <p role="note" className={NOTE} data-counter-conflict>
            <span>
              <Trans
                i18nKey="proposals.counterChange.conflict"
                count={conflicts.length}
                values={{ target, paths: conflicts.map((conflict) => conflict.path).join(", ") }}
                components={{ b: <b className="font-semibold" /> }}
              />
            </span>
          </p>
        )}
        {omitted.length > 0 && (
          <p role="note" className={NOTE} data-counter-omitted>
            <span>
              <Trans
                i18nKey="proposals.counterChange.omitted"
                count={omitted.length}
                values={{ target, paths: omitted.join(", ") }}
                components={{ b: <b className="font-semibold" /> }}
              />
            </span>
          </p>
        )}
        {nothing && open === undefined && (
          <p role="note" className={NOTE}>
            {t("proposals.counterChange.nothing", { target, number: proposal.number })}
          </p>
        )}
        {open !== undefined && (
          <div role="note" className={NOTE}>
            <span className="flex-[1_1_280px]">
              {t("proposals.counterChange.openNote", { number: open })}
            </span>
            <Button asChild>
              <Link
                to="/r/$ref/review/proposals/$number"
                params={{ ref: props.currentRef, number: String(open) }}
                search={toRef(props.currentRef)}
                className="no-underline"
                onClick={props.onClose}
              >
                {t("proposals.counterChange.openProposal")}
              </Link>
            </Button>
          </div>
        )}
        {refused?.kind === "reload" && refused.key === "moved" && (
          <ProblemNote>{t("proposals.counterChange.errors.moved", { target })}</ProblemNote>
        )}
        {refused?.kind === "errors" && (
          <div role="alert" className={NOTE} data-counter-errors>
            <div>
              <p>
                {t("proposals.counterChange.errors.newErrors", {
                  count: refused.errors.length,
                  target,
                  number: proposal.number,
                })}
              </p>
              <NewErrorList errors={refused.errors} />
            </div>
          </div>
        )}
        {previewProblem?.kind === "note" && refused === undefined && (
          <ProblemNote>
            {t(`proposals.counterChange.errors.${previewProblem.key}`, {
              target,
              number: proposal.number,
            })}
          </ProblemNote>
        )}
        {refused?.kind === "note" && (
          <ProblemNote>
            {t(`proposals.counterChange.errors.${refused.key}`, {
              target,
              number: proposal.number,
            })}
          </ProblemNote>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button onClick={props.onClose} disabled={mutation.isPending}>
          {t("proposals.counterChange.cancel")}
        </Button>
        <Button
          type="submit"
          variant="primary"
          disabled={blocked}
          aria-describedby={reason === undefined ? undefined : `${id}-reason`}
        >
          {t(
            mutation.isPending
              ? "proposals.counterChange.creating"
              : "proposals.counterChange.confirm",
          )}
        </Button>
        {reason !== undefined && (
          <span id={`${id}-reason`} className="text-text-muted text-xs">
            {reason}
          </span>
        )}
      </div>
    </form>
  );
}

/**
 * The merged proposal's closing note names its counter-changes, "Gegenänderung: #13",
 * each a link to its review page; nothing while it has none.
 */
export function CounterChangeLine(props: { readonly context: ProposalReviewContext }) {
  const { t } = useTranslation();
  const toRef = useOtherRefSearch();
  const { proposal, currentRef } = props.context;
  const numbers = proposal.counterChanges ?? [];
  if (numbers.length === 0) return null;
  return (
    <span className="text-text-muted text-xs" data-counter-changes>
      {t("proposals.counterChange.links", { count: numbers.length })}{" "}
      {numbers.map((number, index) => (
        <Fragment key={number}>
          {index > 0 && ", "}
          <Link
            to="/r/$ref/review/proposals/$number"
            params={{ ref: currentRef, number: String(number) }}
            search={toRef(currentRef)}
            className="font-semibold text-accent no-underline hover:text-accent-hover"
          >
            #{number}
          </Link>
        </Fragment>
      ))}
    </span>
  );
}
