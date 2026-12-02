import {
  type RefreshVerdict as GateVerdict,
  type RefreshConflicts,
  type RefreshScenarioRequest,
  ROUTES,
  type ScenarioRefreshSource,
} from "@c4visual/api-contract";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { callApi, useSession } from "../../lib/api";
import { useAudience } from "../../preferences/audience-provider";
import {
  isCompileErrors,
  type RefreshProblem,
  type RefreshSend,
} from "../proposals/proposal-refresh";
import {
  RefreshDialog,
  type RefreshSubject,
  subjectQuery,
} from "../proposals/proposal-refresh-dialog";
import { problemValues } from "../proposals/proposal-text";
import { EditErrorsButton, NewErrorList } from "../proposals/refresh-errors";
import {
  scenarioConflictsQuery,
  scenarioRefreshed,
  scenarioRefreshPreviewQuery,
  useMainCommitsSinceFork,
} from "./queries";
import {
  opensConflictDialog,
  SCENARIO_REFRESH_SOURCE,
  type ScenarioRefreshAction,
  scenarioRefreshAction,
  scenarioRefreshProblem,
  scenarioRefreshRequest,
} from "./scenario-refresh";
import { scenarioSlug } from "./scenarios";

/**
 * The fork notice: under the page header of every scenario
 * page, the read-only note's neutral look, "main hat sich seit dem Abzweig geändert (N Commits).".
 * N is `baseCommitsSinceFork` of `GET /api/v1/compare` (main → the scenario, fork mode); without
 * commits on main since the branch point, or while the count is unknown, nothing.
 *
 * At its end: for Experts and admins in Expert mode the secondary 36px "Aus main
 * aktualisieren", which merges `main` into the scenario; in Key-User mode, and for viewers and
 * Key-Users in Expert mode, the line "Ein Experte muss das Szenario aktualisieren."; in
 * Management mode nothing more (`scenarioRefreshAction`).
 */
export function ScenarioForkNotice() {
  const ref = useParams({ strict: false, select: (params) => params.ref });
  const slug = ref === undefined ? undefined : scenarioSlug(ref);
  const count = useMainCommitsSinceFork(ref ?? "main", slug !== undefined);
  const { audience } = useAudience();
  const role = useSession().data?.role;
  if (ref === undefined || slug === undefined) return null;
  return (
    <ForkNotice
      key={ref}
      scenario={ref}
      slug={slug}
      count={count}
      action={scenarioRefreshAction(role, audience)}
    />
  );
}

/**
 * A scenario as the refresh dialog's subject: "Szenario <slug> aus main aktualisieren", or from
 * another scenario `from` with that scenario in place of `main` in every text.
 */
export function scenarioRefreshSubject(
  ref: string,
  slug: string,
  title: string,
  from: ScenarioRefreshSource = SCENARIO_REFRESH_SOURCE,
): RefreshSubject {
  return {
    kind: "scenario",
    title,
    ref,
    target: from,
    conflicts: subjectQuery<RefreshConflicts>()(scenarioConflictsQuery(ref, slug, from)),
    preview: (send) =>
      subjectQuery<GateVerdict>()(
        scenarioRefreshPreviewQuery(
          slug,
          send === undefined ? undefined : scenarioRefreshRequest(send, from),
        ),
      ),
    problem: (error) => scenarioRefreshProblem(error, from),
  };
}

function ForkNotice(props: {
  readonly scenario: string;
  readonly slug: string;
  readonly count: number | undefined;
  readonly action: ScenarioRefreshAction;
}) {
  const { t } = useTranslation();
  const refresh = useScenarioRefresh(props.scenario, props.slug);
  const { problem } = refresh;
  const hasCommits = props.count !== undefined && props.count > 0;
  if (!hasCommits && !refresh.dialog) return null;
  return (
    <>
      {hasCommits && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
        >
          <span className="flex-[1_1_360px]">
            <Trans
              i18nKey="scenarios.forkNotice"
              count={props.count}
              components={{ b: <b className="text-text" /> }}
            />
            {props.action === "note" && <> {t("scenarios.refresh.expertNeeded")}</>}
          </span>
          {props.action === "refresh" && (
            <Button
              className="min-h-9"
              disabled={refresh.pending}
              onClick={() => void refresh.start()}
            >
              {refresh.pending && !refresh.dialog
                ? t("proposals.refresh.pending")
                : t("scenarios.refresh.button")}
            </Button>
          )}
        </div>
      )}
      {problem !== undefined && (
        <div
          role="alert"
          data-refresh-notice={problem.key.slice(problem.key.lastIndexOf(".") + 1)}
          className="rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
        >
          <p>
            <Trans
              i18nKey={problem.key}
              values={problemValues(problem.params, t)}
              components={{
                b: <b className="font-semibold" />,
                mono: <span className="font-mono text-xs" />,
              }}
            />
          </p>
          {/* New errors, named: which error, where. */}
          {problem.errors !== undefined && <NewErrorList errors={problem.errors} />}
          {/* An Expert edits the files they point to in the dialog. */}
          {props.action === "refresh" && isCompileErrors(problem) && (
            <EditErrorsButton onClick={refresh.openDialog} />
          )}
        </div>
      )}
      {props.action === "refresh" && (
        <RefreshDialog
          subject={scenarioRefreshSubject(
            props.scenario,
            props.slug,
            t("scenarios.refresh.dialog.title", {
              slug: props.slug,
              target: SCENARIO_REFRESH_SOURCE,
            }),
          )}
          open={refresh.dialog}
          pending={refresh.pending}
          onClose={refresh.closeDialog}
          onLoadProblem={(next) => {
            refresh.closeDialog();
            void refresh.reload(next);
          }}
          onRefresh={refresh.resolve}
        />
      )}
    </>
  );
}

/**
 * "Aus main aktualisieren" for one scenario (`refreshScenario`: a merge commit of `from`, `main`
 * by default or another scenario, into the scenario, compare-and-swap on both heads).
 * `start` asks for the conflicts (`GET …/refresh`, fresh): with none it refreshes at once with
 * the heads of that answer, with some it opens the conflict dialog, whose `resolve` sends its
 * resolutions. A success invalidates the scenario's queries, so the notice's count drops to 0 and
 * the notice goes, and calls `onRefreshed`; a refusal that reloads puts its note under the notice
 * (or in "Aktualisieren aus …") and fetches the data again, the others stay where they happened
 * (the dialog, or under the notice); one for new errors carries them, and the note lists them
 * (`RefreshProblem.errors`).
 */
export function useScenarioRefresh(
  scenario: string,
  slug: string,
  from: ScenarioRefreshSource = SCENARIO_REFRESH_SOURCE,
  onRefreshed?: () => void,
) {
  const queryClient = useQueryClient();
  const [problem, setProblem] = useState<RefreshProblem | undefined>(undefined);
  const [dialog, setDialog] = useState(false);
  const [checking, setChecking] = useState(false);
  const mutation = useMutation({
    mutationFn: (body: RefreshScenarioRequest) =>
      callApi(ROUTES.refreshScenario, { params: { slug }, body }),
    // Inside the mutation, as the proposal's "Aktualisieren" does: the pending state lasts until
    // the scenario's queries have reloaded, so the button cannot send a second refresh meanwhile.
    onSuccess: () => scenarioRefreshed(queryClient, scenario),
  });

  const reload = async (next: RefreshProblem) => {
    setProblem(next);
    // A refusal because a head moved may mean the source moved: its data is fetched again too.
    await scenarioRefreshed(queryClient, scenario, from);
  };
  /** Sends a refresh; resolves with the refusal that stays where it happened, if any. */
  const send = async (body: RefreshSend, direct: boolean) => {
    setProblem(undefined);
    try {
      await mutation.mutateAsync(scenarioRefreshRequest(body, from));
      mutation.reset();
      onRefreshed?.();
      return undefined;
    } catch (error) {
      mutation.reset();
      const refused = scenarioRefreshProblem(error, from);
      // The merge conflicts after all (it changed since the conflicts were read): resolve it.
      if (direct && opensConflictDialog(refused)) {
        // The answer read before has no conflicts: the dialog loads them again.
        queryClient.removeQueries({
          queryKey: scenarioConflictsQuery(scenario, slug, from).queryKey,
        });
        setDialog(true);
        return undefined;
      }
      if (!direct || !refused.reload) return refused;
      await reload(refused);
      return undefined;
    }
  };
  const start = async () => {
    setProblem(undefined);
    setChecking(true);
    try {
      const conflicts = await queryClient.fetchQuery({
        ...scenarioConflictsQuery(scenario, slug, from),
        staleTime: 0,
      });
      if (conflicts.conflicts.length > 0) {
        setDialog(true);
        return;
      }
      const refused = await send(
        { heads: { head: conflicts.head, targetHead: conflicts.targetHead } },
        true,
      );
      if (refused !== undefined) setProblem(refused);
    } catch (error) {
      const refused = scenarioRefreshProblem(error, from);
      if (refused.reload) await reload(refused);
      else setProblem(refused);
    } finally {
      setChecking(false);
    }
  };
  const resolve = async (body: RefreshSend) => {
    const refused = await send(body, false);
    // The conflict dialog owns refusals because it may have unsaved resolutions.
    if (refused === undefined) setDialog(false);
    return refused;
  };
  return {
    problem,
    dialog,
    pending: checking || mutation.isPending,
    start,
    resolve,
    reload,
    /** Opens the dialog, to edit the files new errors point to. */
    openDialog: () => setDialog(true),
    closeDialog: () => setDialog(false),
  };
}
