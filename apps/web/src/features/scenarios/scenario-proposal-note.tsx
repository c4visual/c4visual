import {
  type FollowScenarioProposalRequest,
  ROUTES,
  refKind,
  type ScenarioProposalFollow,
} from "@c4visual/api-contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useRefNavigation } from "../../components/shell/use-ref-navigation";
import { Button } from "../../components/ui/button";
import { callApi, refQueryKey, useSession } from "../../lib/api";
import { useAudience } from "../../preferences/audience-provider";
import { Note } from "../editor/note";
import { ArchiveScenarioDialog } from "./archive-scenario-dialog";
import { scenarioNoteOf } from "./propose-scenario";
import { scenarioProposalQuery, scenarioRefreshed } from "./queries";
import { useOtherRefSearch } from "./ref-search";
import { canFollow, type FollowProblem, followProblem, followRequest } from "./scenario-follow";
import { canManageRefs, scenarioSlug } from "./scenarios";

/**
 * The scenario note (docs/design/README.md "Szenario-Abgleich"): under the fork notice of
 * every scenario page, in the read-only note's look, the newest proposal made from the current
 * scenario (`GET /api/v1/scenarios/:slug/proposal`): "Vorschlag #n für main ist offen." with
 * "Vorschlag öffnen" for everyone who reads the scenario, after the merge "Mit Vorschlag #n in main
 * übernommen." with "Archivieren" for Experts and admins. Nothing after a decline or a withdraw,
 * without a proposal, while loading or on failure.
 *
 * "Vorschlag nachziehen" (built from approved parts, the note's action slot and its secondary
 * button, as "Vorschlag öffnen" beside it; no design): for Experts and admins in Expert mode
 * (`canFollow`), while the open proposal is behind the scenario head (`follow.state` `behind`),
 * the note adds "Das Szenario hat Änderungen, die der Vorschlag noch nicht enthält." and the
 * secondary "Vorschlag nachziehen" before "Vorschlag öffnen", which fast-forwards the proposal
 * (`followScenarioProposal`); when both moved (`diverged`) the note says why it cannot follow,
 * without a button. A refusal is a line under the note in its look.
 */
export function ScenarioProposalNote() {
  const ref = useParams({ strict: false, select: (params) => params.ref });
  const scenario = ref !== undefined && refKind(ref) === "scenario" ? ref : undefined;
  const answer = useQuery({
    ...scenarioProposalQuery(scenario ?? "scenario/-"),
    enabled: scenario !== undefined,
  });
  const note = scenario === undefined ? undefined : scenarioNoteOf(answer.data);
  if (scenario === undefined || note === undefined) return null;
  return note.state === "open" ? (
    <OpenNote
      key={scenario}
      scenario={scenario}
      number={note.number}
      follow={answer.data?.proposal?.follow}
    />
  ) : (
    <MergedNote scenario={scenario} number={note.number} />
  );
}

function OpenNote(props: {
  readonly scenario: string;
  readonly number: number;
  readonly follow: ScenarioProposalFollow | undefined;
}) {
  const { t } = useTranslation();
  const toRef = useOtherRefSearch();
  const role = useSession().data?.role;
  const { audience } = useAudience();
  const following = useFollow(props.scenario, props.number);
  const { follow } = props;
  const state = canFollow(role, audience) ? follow?.state : undefined;
  return (
    <>
      <Note
        action={
          <>
            {state === "behind" && follow !== undefined && (
              <Button
                disabled={following.pending}
                onClick={() => void following.start(followRequest(follow))}
              >
                {following.pending
                  ? t("scenarios.proposalNote.followPending")
                  : t("scenarios.proposalNote.follow")}
              </Button>
            )}
            <Button asChild>
              <Link
                to="/r/$ref/review/proposals/$number"
                params={{ ref: "main", number: String(props.number) }}
                search={toRef("main")}
                className="no-underline"
              >
                {t("scenarios.proposalNote.openProposal")}
              </Link>
            </Button>
          </>
        }
      >
        {t("scenarios.proposalNote.open", { number: props.number })}
        {state === "behind" && <> {t("scenarios.proposalNote.behind")}</>}
        {state === "diverged" && <> {t("scenarios.proposalNote.diverged")}</>}
      </Note>
      {following.problem !== undefined && (
        <p
          role="alert"
          data-follow-problem={following.problem.key}
          className="rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
        >
          {t(`scenarios.proposalNote.followProblem.${following.problem.key}`)}
        </p>
      )}
    </>
  );
}

/**
 * "Vorschlag nachziehen" for the open proposal `number` of `scenario`. A success invalidates what
 * the move changed (the scenario's proposal with every proposal query, the ref list and the
 * proposal ref's views), inside the mutation, so the button stays pending until the note has
 * reloaded; a refusal that says the note is stale loads it again.
 */
function useFollow(scenario: string, number: number) {
  const queryClient = useQueryClient();
  const [problem, setProblem] = useState<FollowProblem | undefined>(undefined);
  const slug = scenarioSlug(scenario) ?? "";
  const reload = async () => {
    await Promise.all([
      scenarioRefreshed(queryClient, scenario),
      queryClient.invalidateQueries({ queryKey: refQueryKey(`proposal/${number}`) }),
    ]);
  };
  const mutation = useMutation({
    mutationFn: (body: FollowScenarioProposalRequest) =>
      callApi(ROUTES.followScenarioProposal, { params: { slug }, body }),
    onSuccess: reload,
  });
  const start = async (body: FollowScenarioProposalRequest) => {
    setProblem(undefined);
    try {
      await mutation.mutateAsync(body);
    } catch (error) {
      const refused = followProblem(error);
      setProblem(refused);
      if (refused.reload) await reload();
    } finally {
      mutation.reset();
    }
  };
  return { problem, pending: mutation.isPending, start };
}

function MergedNote(props: { readonly scenario: string; readonly number: number }) {
  const { t } = useTranslation();
  const session = useSession();
  const switchRef = useRefNavigation();
  const [archiving, setArchiving] = useState(false);
  const manage = canManageRefs(session.data?.role);
  return (
    <>
      <Note
        action={
          manage ? (
            <Button onClick={() => setArchiving(true)}>
              {t("scenarios.proposalNote.archive")}
            </Button>
          ) : undefined
        }
      >
        {t("scenarios.proposalNote.merged", { number: props.number })}
      </Note>
      {manage && (
        <ArchiveScenarioDialog
          scenario={archiving ? props.scenario : undefined}
          onClose={() => setArchiving(false)}
          onArchived={() => {
            setArchiving(false);
            switchRef("main");
          }}
        />
      )}
    </>
  );
}
