/**
 * What waits for a department or for the Experts (#573): the list, and the number at „Mein Bereich“. Both lie under the key of
 * the proposals, so whatever changes a proposal asks again; „Gilt weiterhin“ and a settled report say so themselves
 * (`refreshWaiting`).
 */
import {
  ROUTES,
  roleAllows,
  type Session,
  type WaitingCountResponse,
  type WaitingScope,
  WritableRef,
} from "@c4visual/api-contract";
import type { OrgKey } from "@c4visual/model";
import { type QueryClient, queryOptions, useQuery } from "@tanstack/react-query";
import { callApi, useSession } from "../../lib/api";
import { showsEditEntries } from "../../preferences/audience";
import { useAudience } from "../../preferences/audience-provider";
import { PROPOSALS_QUERY_KEY } from "../proposals/queries";

const LIST_KEY = [...PROPOSALS_QUERY_KEY, "waiting"] as const;
const COUNT_KEY = [...PROPOSALS_QUERY_KEY, "waiting-count"] as const;

/** How often the number and an open list are asked for again, as the number at „Prüfung“. */
const WAITING_INTERVAL = 60_000;

/** While the server still works something out: soon, then less often. */
function untilComplete(complete: boolean | undefined, answers: number): number | false {
  return complete === false ? Math.min(1500 * 2 ** Math.max(0, answers - 1), 10_000) : false;
}

/** The list of `scope` in the version `ref`; `commit`, the one the page shows, so that a new version asks anew. */
export function waitingQuery(ref: string, scope: WaitingScope, commit: string | undefined) {
  return queryOptions({
    queryKey: [...LIST_KEY, ref, scope, commit ?? null],
    queryFn: async ({ client, signal }) => {
      const answer = await callApi(ROUTES.waiting, {
        params: { ref: WritableRef.parse(ref) },
        query: { for: scope },
        signal,
      });
      // The number beside „Mein Bereich“ is never another one than the list just told.
      void client.invalidateQueries({ queryKey: COUNT_KEY });
      return answer;
    },
    // What is settled has to be gone when somebody comes back.
    staleTime: 0,
    placeholderData: (before) => (before?.commit === commit ? before : undefined),
    // As often as the number, or an open page would contradict it.
    refetchInterval: ({ state }) =>
      untilComplete(state.data?.complete, state.dataUpdateCount) || WAITING_INTERVAL,
  });
}

const waitingCountQuery = (ref: string) =>
  queryOptions({
    queryKey: [...COUNT_KEY, ref],
    queryFn: ({ signal }) =>
      callApi(ROUTES.waitingCount, { params: { ref: WritableRef.parse(ref) }, signal }),
    staleTime: 30_000,
    refetchInterval: ({ state }) =>
      untilComplete(state.data?.complete, state.dataUpdateCount) || WAITING_INTERVAL,
  });

/** Something was settled that is no proposal: the lists and the number ask again. */
export function refreshWaiting(client: QueryClient): Promise<unknown> {
  return Promise.all([
    client.invalidateQueries({ queryKey: LIST_KEY }),
    client.invalidateQueries({ queryKey: COUNT_KEY }),
  ]);
}

/** Whether something can wait in the version: `main` and the scenarios, where somebody approves and confirms. */
const canWait = (ref: string) => WritableRef.safeParse(ref).success;

/** Whether the session sees the list of a department: its KeyUsers, Experts and admins. */
export function seesWaiting(
  session: Session | undefined,
  ref: string,
  department: OrgKey,
): boolean {
  return (
    canWait(ref) &&
    (roleAllows("expert", session?.role) ||
      (roleAllows(ROUTES.waiting.role, session?.role) &&
        session?.departments.includes(department) === true))
  );
}

/** Whether the session sees the list of the Experts, the tab at „Prüfung“. */
export function seesExpertsWaiting(session: Session | undefined): boolean {
  return roleAllows("expert", session?.role);
}

/** The number at „Mein Bereich“ and what it is made of: for whoever is a KeyUser, in the modes that show the list. */
export function useWaitingCount(ref: string): WaitingCountResponse | undefined {
  const session = useSession().data;
  const { audience } = useAudience();
  const enabled =
    canWait(ref) &&
    showsEditEntries(audience) &&
    roleAllows(ROUTES.waitingCount.role, session?.role) &&
    (session?.departments.length ?? 0) > 0;
  const { data } = useQuery({ ...waitingCountQuery(ref), enabled });
  return enabled ? data : undefined;
}
