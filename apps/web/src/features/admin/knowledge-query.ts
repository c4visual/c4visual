import {
  type KnowledgeContainerResponse,
  type KnowledgeContainerState,
  ROUTES,
} from "@c4visual/api-contract";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { callApi } from "../../lib/api";

/** How often the page reads the status while a job waits or runs, and otherwise: the container comes and goes by itself. */
export const KNOWLEDGE_BUSY_POLL_MS = 2_000;
export const KNOWLEDGE_IDLE_POLL_MS = 15_000;

/** No polling without a container: only a restart of the server changes that. */
export function knowledgePollInterval(
  status: KnowledgeContainerResponse | undefined,
): number | false {
  if (status === undefined || status.state === "off") return false;
  return status.jobs.length > 0 ? KNOWLEDGE_BUSY_POLL_MS : KNOWLEDGE_IDLE_POLL_MS;
}

const STATE_LABELS = {
  off: "admin.knowledge.state.off",
  waiting: "admin.knowledge.state.waiting",
  connected: "admin.knowledge.state.connected",
  unreachable: "admin.knowledge.state.unreachable",
  version: "admin.knowledge.state.version",
} as const satisfies Record<KnowledgeContainerState, string>;

/** The state in a few words. Not heard of for a while, it is not called connected; that is no fault yet, since it may restart. */
export const knowledgeStateLabel = ({ state, quiet }: KnowledgeContainerResponse) =>
  quiet ? "admin.knowledge.state.quiet" : STATE_LABELS[state];

/** The knowledge container and its jobs (`knowledgeContainer`, admins only). */
export const knowledgeContainerQuery = queryOptions({
  queryKey: ["admin", "knowledge-container"],
  queryFn: ({ signal }) => callApi(ROUTES.knowledgeContainer, { signal }),
  refetchInterval: (query) => knowledgePollInterval(query.state.data),
});

/** „Selbsttest starten“: the server answers at once with the job in its list, and the page polls until it ended. */
export function useStartKnowledgeSelfTest() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => callApi(ROUTES.startKnowledgeSelfTest),
    onSuccess: (data) => client.setQueryData(knowledgeContainerQuery.queryKey, data),
  });
}

/** The index of the search in the knowledge base (`knowledgeIndex`, #665); it needs no container. */
export const knowledgeIndexQuery = queryOptions({
  queryKey: ["admin", "knowledge-index"],
  queryFn: ({ signal }) => callApi(ROUTES.knowledgeIndex, { signal }),
});

export function useRebuildKnowledgeIndex() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => callApi(ROUTES.rebuildKnowledgeIndex),
    onSuccess: (data) => client.setQueryData(knowledgeIndexQuery.queryKey, data),
  });
}
