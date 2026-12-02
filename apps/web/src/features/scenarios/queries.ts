import {
  type CompareMode,
  compareRefs,
  PROPOSALS_PAGE_MAX,
  type RefInfo,
  type RefreshScenarioRequest,
  ROUTES,
  type ScenarioRefreshSource,
} from "@c4visual/api-contract";
import { type QueryClient, queryOptions, useQuery } from "@tanstack/react-query";
import { callApi, refQueryKey, refsQuery } from "../../lib/api";
import { PROPOSALS_QUERY_KEY } from "../proposals/queries";
import { comparisonOf } from "./scenarios";

/**
 * `GET /api/v1/compare`: the semantic diff of `base` → `head`, `fork` mode by default.
 * Under `head`'s ref key, so it is fetched again when that ref moves; the fork notice and the
 * scenario diff view share it.
 */
export function compareQuery(base: string, head: string, mode: CompareMode = "fork") {
  return queryOptions({
    queryKey: [...refQueryKey(head), "compare", base, mode] as const,
    queryFn: ({ signal }) => callApi(ROUTES.compare, { query: { base, head, mode }, signal }),
    staleTime: 30_000,
  });
}

/**
 * The compiled model at a commit and its BPMN step order (`GET /api/v1/refs/<commit>/model`): the
 * change overlay's base is `CompareResponse.from`, not the base ref's current model (in `fork`
 * mode that is wrong as soon as `main` moved on); the base's process journey follows its own step
 * order. A commit never changes, so it is never stale.
 */
export function commitModelQuery(commit: string) {
  return queryOptions({
    queryKey: ["model", commit] as const,
    queryFn: async ({ signal }) => {
      const answer = await callApi(ROUTES.model, { params: { ref: commit }, signal });
      return { model: answer.model, stepSequences: answer.stepSequences };
    },
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/**
 * The comparison of the ref shown (`comparisonOf`) and its answer: the chip, the side list and the
 * overlay share it, and in `fork` mode the fork notice too (one request).
 */
export function useComparison(ref: string, compare: string | undefined) {
  const comparison = comparisonOf(ref, compare);
  const query = useQuery({
    ...compareQuery(comparison?.base ?? "main", ref, comparison?.mode),
    enabled: comparison !== undefined,
  });
  return { comparison, query };
}

/**
 * The fork notice's count: the commits `main` gained since the scenario
 * branched off (`baseCommitsSinceFork`), `undefined` while unknown, on another ref or on failure.
 */
export function useMainCommitsSinceFork(ref: string, enabled: boolean): number | undefined {
  const compare = useQuery({ ...compareQuery("main", ref), enabled });
  return enabled ? (compare.data?.baseCommitsSinceFork ?? undefined) : undefined;
}

/**
 * The open proposals that target a scenario (`GET /api/v1/proposals?status=open&target=…`): while
 * there is one, the scenario cannot be archived (`proposal_open`).
 */
export function openTargetProposalsQuery(ref: string) {
  return queryOptions({
    queryKey: [...PROPOSALS_QUERY_KEY, "open-target", ref] as const,
    queryFn: ({ signal }) =>
      callApi(ROUTES.listProposals, {
        query: { status: ["open"], target: [ref], limit: PROPOSALS_PAGE_MAX },
        signal,
      }),
    staleTime: 10_000,
  });
}

/**
 * The newest proposal made from the current scenario `ref` (`GET
 * /api/v1/scenarios/:slug/proposal`), for the scenario note and "Als Vorschlag für main". Under
 * `PROPOSALS_QUERY_KEY`: a proposal created, merged, declined or withdrawn invalidates it with
 * every proposal query.
 */
export function scenarioProposalQuery(ref: string) {
  return queryOptions({
    queryKey: [...PROPOSALS_QUERY_KEY, "from-scenario", ref] as const,
    queryFn: ({ signal }) =>
      callApi(ROUTES.scenarioProposal, {
        params: { slug: ref.slice("scenario/".length) },
        signal,
      }),
    staleTime: 10_000,
  });
}

/**
 * What refreshing `scenario/<slug>` from `from` (`main` by default, or another scenario)
 * would conflict on (`GET …/scenarios/:slug/refresh`), under the scenario's ref key: "Aus
 * main aktualisieren" and "Aktualisieren aus …" fetch it fresh on each press (`staleTime: 0`
 * there) and the conflict dialog they open reads that answer without asking again. The query
 * names `from` only when it is not `main`.
 */
export function scenarioConflictsQuery(
  ref: string,
  slug: string,
  from: ScenarioRefreshSource = "main",
) {
  return queryOptions({
    queryKey: [...refQueryKey(ref), "refresh-conflicts", from] as const,
    queryFn: ({ signal }) =>
      callApi(ROUTES.scenarioConflicts, {
        params: { slug },
        query: from === "main" ? {} : { from },
        signal,
      }),
    staleTime: 10_000,
    gcTime: 10_000,
  });
}

/**
 * The gate's verdict on a scenario refresh before it is sent (`previewScenarioRefresh`), keyed by
 * what the refresh would send, like the proposal's (`refreshPreviewQuery`): not under the ref key,
 * so a refresh's invalidation does not ask again for heads that just moved. `body` `undefined`
 * asks nothing.
 */
export function scenarioRefreshPreviewQuery(
  slug: string,
  body: RefreshScenarioRequest | undefined,
) {
  return queryOptions({
    queryKey: ["scenario-refresh-preview", slug, body ?? null] as const,
    queryFn: ({ signal }) =>
      callApi(ROUTES.previewScenarioRefresh, {
        params: { slug },
        body: body as RefreshScenarioRequest,
        signal,
      }),
    enabled: body !== undefined,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/**
 * After a scenario refresh, or one refused because a head moved: everything compiled at the
 * scenario (its views, the comparison and with it the fork notice's count, which drops to 0 after a
 * refresh), the ref list (its head), the proposals (those that target the scenario are stale now)
 * and, as the source's head (`main`'s or another scenario's) may have moved, what is
 * compiled at `main` and at `source` when that is another scenario.
 */
export async function scenarioRefreshed(
  queryClient: QueryClient,
  ref: string,
  source?: string,
): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: refQueryKey(ref) }),
    queryClient.invalidateQueries({ queryKey: refQueryKey("main") }),
    ...(source !== undefined && source !== "main"
      ? [queryClient.invalidateQueries({ queryKey: refQueryKey(source) })]
      : []),
    queryClient.invalidateQueries({ queryKey: refsQuery.queryKey }),
    queryClient.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY }),
  ]);
}

/**
 * After a scenario or snapshot was created: the ref list gains it at once (`RefInfo` of the
 * answer), then is fetched again.
 */
export async function refCreated(queryClient: QueryClient, ref: RefInfo): Promise<void> {
  queryClient.setQueryData(refsQuery.queryKey, (current) =>
    current === undefined || current.refs.some((known) => known.name === ref.name)
      ? current
      : { refs: [...current.refs, ref].sort(compareRefs) },
  );
  await queryClient.invalidateQueries({ queryKey: refsQuery.queryKey });
}

/** After an archive: the scenario leaves the ref list at once, which is then fetched again. */
export async function scenarioArchived(queryClient: QueryClient, ref: string): Promise<void> {
  queryClient.setQueryData(refsQuery.queryKey, (current) =>
    current === undefined ? current : { refs: current.refs.filter((known) => known.name !== ref) },
  );
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: refsQuery.queryKey }),
    queryClient.invalidateQueries({ queryKey: archivedScenariosQuery.queryKey }),
  ]);
}

/** Private metadata only, fetched lazily by the Expert/admin switcher. */
export const archivedScenariosQuery = queryOptions({
  queryKey: ["archived-scenarios"] as const,
  queryFn: ({ signal }) => callApi(ROUTES.archivedScenarios, { signal }),
  staleTime: 10_000,
});
