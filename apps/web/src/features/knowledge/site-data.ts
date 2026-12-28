/** Reading a site on the internet (#662): the queries and writes of a source's card and its dialog. */
import {
  type LookAtKnowledgeSiteRequest,
  ROUTES,
  type StartKnowledgeSiteRequest,
} from "@c4visual/api-contract";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { callApi } from "../../lib/api";
import { KNOWLEDGE_KEY } from "./knowledge-data";

const siteKey = (source: string) => [...KNOWLEDGE_KEY, "site", source] as const;

/** What is possible and how far a reading is; while one goes on it is asked for every few seconds. */
export const siteQuery = (source: string) =>
  queryOptions({
    queryKey: siteKey(source),
    queryFn: ({ signal }) => callApi(ROUTES.knowledgeSite, { params: { id: source }, signal }),
    refetchInterval: ({ state }) => (state.data?.progress?.status === "reading" ? 5000 : false),
  });

export const siteLookQuery = (source: string, look: string) =>
  queryOptions({
    queryKey: [...KNOWLEDGE_KEY, "site-look", source, look],
    queryFn: ({ signal }) =>
      callApi(ROUTES.knowledgeSiteLook, { params: { id: source, look }, signal }),
    refetchInterval: ({ state }) =>
      state.data === undefined || state.data.status === "waiting" ? 1000 : false,
  });

export function useSiteWrites(source: string) {
  const client = useQueryClient();
  const params = { id: source };
  const onSettled = () => client.invalidateQueries({ queryKey: KNOWLEDGE_KEY });
  const look = useMutation({
    mutationFn: (body: LookAtKnowledgeSiteRequest) =>
      callApi(ROUTES.lookAtKnowledgeSite, { params, body }),
  });
  const start = useMutation({
    mutationFn: (body: StartKnowledgeSiteRequest) =>
      callApi(ROUTES.startKnowledgeSite, { params, body }),
    onSettled,
  });
  const pause = useMutation({
    mutationFn: () => callApi(ROUTES.pauseKnowledgeSite, { params }),
    onSettled,
  });
  const goOn = useMutation({
    mutationFn: () => callApi(ROUTES.continueKnowledgeSite, { params }),
    onSettled,
  });
  return { look, start, pause, goOn };
}
