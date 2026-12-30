import { type ProposalSummary, ROUTES } from "@c4visual/api-contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type FormEvent, useId, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { callApi, refQueryKey, refsQuery } from "../../lib/api";
import { shortCommit } from "../../lib/refs";
import { PROPOSALS_QUERY_KEY } from "../proposals/queries";
import { INPUT, LABEL, ProblemNote, TEXTAREA } from "./create-ref-dialogs";
import {
  nothingToPropose,
  PROPOSAL_DESCRIPTION_MAX,
  PROPOSAL_TITLE_MAX,
  type ProposeProblem,
  proposeProblem,
  scenarioNoteOf,
} from "./propose-scenario";
import { compareQuery, openTargetProposalsQuery, scenarioProposalQuery } from "./queries";
import { useOtherRefSearch } from "./ref-search";
import { scenarioSlug } from "./scenarios";

const NOTE =
  "flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]";

/**
 * "Als Vorschlag für main" (docs/design/README.md "Szenario-Abgleich", 520px): Titel
 * (prefilled "Szenario <slug>"), Beschreibung, the meta line "N Änderungen aus scenario/<slug>,
 * Stand <commit>. Das Szenario bleibt bestehen." (N as the scenario chip counts it, from the
 * branch point), and while proposals target the scenario the neutral note that they are not
 * included. "Vorschlag anlegen" creates one proposal for `main` from the head the meta line shows
 * (`POST /api/v1/scenarios/:slug/proposals` with `expectedHead`) and hands it over, which the
 * caller opens. While a proposal from the scenario is open, a neutral note names it with
 * "Vorschlag öffnen" and the button is disabled with "Offener Vorschlag #n"; with nothing to
 * propose it is disabled with "Keine Änderungen gegenüber main". Other refusals are a neutral
 * note above the footer; a moved scenario (`ref_changed`) reloads the count and the head.
 */
export function ProposeScenarioDialog(props: {
  /** The scenario, `scenario/<slug>`; `undefined` while the dialog is closed. */
  readonly scenario: string | undefined;
  readonly onClose: () => void;
  readonly onCreated: (proposal: ProposalSummary) => void;
  readonly onCloseAutoFocus?: (event: Event) => void;
}) {
  return (
    <Dialog open={props.scenario !== undefined} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="w-[520px]" onCloseAutoFocus={props.onCloseAutoFocus}>
        {props.scenario !== undefined && (
          // A new key per opening, so the fields start from the prefilled title.
          <ProposeBody key={props.scenario} {...props} scenario={props.scenario} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ProposeBody(props: {
  readonly scenario: string;
  readonly onClose: () => void;
  readonly onCreated: (proposal: ProposalSummary) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const queryClient = useQueryClient();
  const toRef = useOtherRefSearch();
  const slug = scenarioSlug(props.scenario) ?? "";
  const compare = useQuery(compareQuery("main", props.scenario));
  const targeting = useQuery(openTargetProposalsQuery(props.scenario));
  const fromScenario = useQuery(scenarioProposalQuery(props.scenario));
  const [title, setTitle] = useState(() => t("scenarios.propose.prefill", { slug }));
  const [description, setDescription] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [refused, setRefused] = useState<ProposeProblem | undefined>();
  const mutation = useMutation({
    mutationFn: (expectedHead: string) =>
      callApi(ROUTES.proposeScenario, {
        params: { slug },
        body: {
          title: title.trim(),
          ...(description.trim() === "" ? {} : { description }),
          expectedHead,
        },
      }),
  });

  const head = compare.data?.head.commit;
  const listed = scenarioNoteOf(fromScenario.data);
  const open =
    refused?.kind === "open"
      ? refused.proposal
      : listed?.state === "open"
        ? listed.number
        : undefined;
  const noChanges =
    refused?.kind === "noChanges" || (compare.data !== undefined && nothingToPropose(compare.data));
  const note = refused?.kind === "note" ? refused.key : undefined;
  const titleEmpty = title.trim() === "";
  const titleProblem = submitted && titleEmpty;
  const targetNumbers = (targeting.data?.proposals ?? [])
    .map((proposal) => proposal.number)
    .sort((a, b) => a - b);
  const reason =
    open !== undefined
      ? t("scenarios.propose.reasonOpen", { number: open })
      : noChanges
        ? t("scenarios.propose.reasonNoChanges")
        : undefined;
  const blocked =
    head === undefined || fromScenario.isPending || reason !== undefined || mutation.isPending;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (titleEmpty || blocked || head === undefined) return;
    setRefused(undefined);
    try {
      const created = await mutation.mutateAsync(head);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: refsQuery.queryKey }),
      ]);
      props.onCreated(created);
    } catch (error) {
      const next = proposeProblem(error);
      setRefused(next);
      if (next.kind === "open") {
        void queryClient.invalidateQueries({
          queryKey: scenarioProposalQuery(props.scenario).queryKey,
        });
      }
      if (next.kind === "note" && next.key === "moved") {
        // The count and "Stand <commit>" are read again: the next create names the new head.
        void queryClient.invalidateQueries({ queryKey: refQueryKey(props.scenario) });
      }
      if (next.kind === "note" && next.key === "notFound") {
        void queryClient.invalidateQueries({ queryKey: refsQuery.queryKey });
      }
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} noValidate>
      <div className="border-border border-b px-[18px] py-3.5">
        <DialogTitle>{t("scenarios.propose.title")}</DialogTitle>
      </div>
      <div className="flex flex-col gap-4 px-[18px] py-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-title`} className={LABEL}>
            {t("scenarios.propose.titleLabel")}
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
              {t("scenarios.propose.titleEmpty")}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-description`} className={LABEL}>
            {t("scenarios.propose.descriptionLabel")}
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
          {compare.data === undefined ? (
            t(compare.isError ? "scenarios.propose.metaFailed" : "scenarios.propose.metaLoading")
          ) : (
            <Trans
              i18nKey="scenarios.propose.meta"
              count={compare.data.changeCount}
              values={{ ref: props.scenario, commit: shortCommit(compare.data.head.commit) }}
              components={{ mono: <span className="font-mono text-xs" /> }}
            />
          )}
        </DialogDescription>
        {open !== undefined && (
          <div role="note" className={NOTE}>
            <span className="flex-[1_1_280px]">
              {t("scenarios.propose.openFromScenario", { number: open })}
            </span>
            <Button asChild>
              <Link
                to="/r/$ref/review/proposals/$number"
                params={{ ref: "main", number: String(open) }}
                search={toRef("main")}
                className="no-underline"
                onClick={props.onClose}
              >
                {t("scenarios.propose.openProposal")}
              </Link>
            </Button>
          </div>
        )}
        {targetNumbers.length > 0 && (
          <p role="note" className={NOTE}>
            {t("scenarios.propose.targeting", {
              count: targetNumbers.length,
              numbers: targetNumbers.map((number) => `#${number}`).join(", "),
            })}
          </p>
        )}
        {note !== undefined && (
          <ProblemNote>
            {t(note === "unknown" ? "shell.unknown.proposal" : `scenarios.propose.errors.${note}`)}
          </ProblemNote>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button onClick={props.onClose}>{t("scenarios.propose.cancel")}</Button>
        <Button
          type="submit"
          variant="primary"
          disabled={blocked}
          aria-describedby={reason === undefined ? undefined : `${id}-reason`}
        >
          {t(mutation.isPending ? "scenarios.propose.creating" : "scenarios.propose.confirm")}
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
