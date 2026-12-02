import { ROUTES } from "@c4visual/api-contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent } from "../../components/ui/dialog";
import { callApi, refsQuery } from "../../lib/api";
import { ProblemNote, RefDialogHeader } from "./create-ref-dialogs";
import { openTargetProposalsQuery, scenarioArchived } from "./queries";
import { useOtherRefSearch } from "./ref-search";
import { scenarioSlug, type WriteProblem, writeProblem } from "./scenarios";

/**
 * "Szenario archivieren?" (ScenarioRefs design): one question, "Archivieren" primary
 * (`POST /api/v1/scenarios/:slug/archive`). While an open proposal targets the scenario, a neutral
 * note names it with "Vorschlag öffnen", and "Archivieren" is disabled with the 12px reason
 * "Offener Vorschlag #8"; the open proposals come from the proposal list, and a `proposal_open`
 * refusal (one opened meanwhile) adds its numbers.
 */
export function ArchiveScenarioDialog(props: {
  /** The scenario, `scenario/<slug>`; `undefined` while the dialog is closed. */
  readonly scenario: string | undefined;
  readonly onClose: () => void;
  readonly onArchived: (ref: string) => void;
  readonly onCloseAutoFocus?: (event: Event) => void;
}) {
  return (
    <Dialog open={props.scenario !== undefined} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="w-[520px]" onCloseAutoFocus={props.onCloseAutoFocus}>
        {props.scenario !== undefined && (
          <ArchiveBody key={props.scenario} {...props} scenario={props.scenario} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ArchiveBody(props: {
  readonly scenario: string;
  readonly onClose: () => void;
  readonly onArchived: (ref: string) => void;
}) {
  const { t } = useTranslation();
  const reasonId = useId();
  const queryClient = useQueryClient();
  const open = useQuery(openTargetProposalsQuery(props.scenario));
  const [refused, setRefused] = useState<WriteProblem | undefined>();
  const toRef = useOtherRefSearch();
  const mutation = useMutation({
    mutationFn: (slug: string) => callApi(ROUTES.archiveScenario, { params: { slug } }),
  });

  const titles = new Map(
    (open.data?.proposals ?? []).map((proposal) => [proposal.number, proposal.title]),
  );
  const blocking = [
    ...new Set([...titles.keys(), ...(refused?.kind === "proposalsOpen" ? refused.proposals : [])]),
  ].sort((a, b) => a - b);
  const note = refused?.kind === "note" ? refused.key : undefined;
  const slug = scenarioSlug(props.scenario);

  const archive = async () => {
    if (slug === undefined || blocking.length > 0 || mutation.isPending) return;
    setRefused(undefined);
    try {
      await mutation.mutateAsync(slug);
      await scenarioArchived(queryClient, props.scenario);
      props.onArchived(props.scenario);
    } catch (error) {
      const next = writeProblem(error, "archive");
      setRefused(next);
      if (next.kind === "proposalsOpen") {
        void queryClient.invalidateQueries({
          queryKey: openTargetProposalsQuery(props.scenario).queryKey,
        });
      }
      if (next.kind === "note" && next.key === "notFound") {
        void queryClient.invalidateQueries({ queryKey: refsQuery.queryKey });
      }
    }
  };

  const first = blocking[0];
  const named = blocking
    .map((number) => {
      const title = titles.get(number);
      return title === undefined
        ? `#${number}`
        : t("scenarios.archive.proposal", { number, title });
    })
    .join(", ");

  return (
    <>
      <RefDialogHeader
        title={t("scenarios.archive.title")}
        description={
          <Trans
            i18nKey="scenarios.archive.description"
            values={{ ref: props.scenario }}
            components={{ ref: <span className="font-mono text-xs" /> }}
          />
        }
      />
      {(first !== undefined || note !== undefined) && (
        <div className="flex flex-col gap-4 px-[18px] py-4">
          {first !== undefined && (
            <div
              role="note"
              className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
            >
              <span className="flex-[1_1_280px]">
                <Trans
                  i18nKey="scenarios.archive.blocked"
                  count={blocking.length}
                  values={{ proposals: named }}
                  components={{ b: <b className="text-text" /> }}
                />
              </span>
              <Button asChild>
                <Link
                  to="/r/$ref/review/proposals/$number"
                  params={{ ref: props.scenario, number: String(first) }}
                  search={toRef(props.scenario)}
                  className="no-underline"
                  onClick={props.onClose}
                >
                  {t("scenarios.archive.openProposal")}
                </Link>
              </Button>
            </div>
          )}
          {note !== undefined && <ProblemNote>{t(`scenarios.errors.${note}`)}</ProblemNote>}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button onClick={props.onClose}>{t("scenarios.archive.cancel")}</Button>
        <Button
          variant="primary"
          disabled={open.isPending || blocking.length > 0 || mutation.isPending}
          aria-describedby={first === undefined ? undefined : reasonId}
          onClick={() => void archive()}
        >
          {t(mutation.isPending ? "scenarios.archive.archiving" : "scenarios.archive.confirm")}
        </Button>
        {first !== undefined && (
          <span id={reasonId} className="text-text-muted text-xs">
            {t("scenarios.archive.reason", {
              count: blocking.length,
              numbers: blocking.map((number) => `#${number}`).join(", "),
            })}
          </span>
        )}
      </div>
    </>
  );
}
