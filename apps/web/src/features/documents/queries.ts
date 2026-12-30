import { type CompareMode, type DocumentSearchResponse, ROUTES } from "@c4visual/api-contract";
import type { DocumentKey } from "@c4visual/model";
import { hashKey, queryOptions } from "@tanstack/react-query";
import { callApi, refQueryKey } from "../../lib/api";

/** Third part of the keys of the queries about one document. */
const DOCUMENT = "document";
/** Third part of the key of {@link documentStatesQuery}. */
const DOCUMENT_STATES = "document-states";
/** Third part of the key of {@link affectedDocumentsQuery}. */
const AFFECTED_DOCUMENTS = "affected-documents";

/** Whether a query says how texts stand, in whatever version: a confirmation changes that without a commit. */
export const isStandingQuery = ({ queryKey }: { readonly queryKey: readonly unknown[] }): boolean =>
  queryKey[0] === refQueryKey("")[0] &&
  [DOCUMENT, DOCUMENT_STATES, AFFECTED_DOCUMENTS].some((part) => part === queryKey[2]);

/** A document's text at a ref, with its pictures and who stands behind it. */
export const documentTextQuery = (ref: string, key: DocumentKey) =>
  queryOptions({
    queryKey: [...refQueryKey(ref), DOCUMENT, key, "text"],
    queryFn: ({ signal }) => callApi(ROUTES.documentText, { params: { ref, key }, signal }),
  });

export const documentVersionsQuery = (ref: string, key: DocumentKey) =>
  queryOptions({
    queryKey: [...refQueryKey(ref), DOCUMENT, key, "versions"],
    queryFn: ({ signal }) => callApi(ROUTES.documentVersions, { params: { ref, key }, signal }),
  });

/** How every text of a version stands (#571): asked beside a list, which never waits for it. */
/** Texts whose history the server is still looking up, right after a repository was adopted: asked again until it is done. */
const UNSURE_AGAIN_MS = 10_000;

export const documentStatesQuery = (ref: string) =>
  queryOptions({
    queryKey: [...refQueryKey(ref), DOCUMENT_STATES],
    queryFn: ({ signal }) => callApi(ROUTES.documentStates, { params: { ref }, signal }),
    retry: false,
    refetchInterval: ({ state }) =>
      state.data?.documents.some(({ unsure }) => unsure) === true ? UNSURE_AGAIN_MS : false,
  });

export const affectedDocumentsQuery = (base: string, head: string, mode: CompareMode) =>
  queryOptions({
    queryKey: [...refQueryKey(head), AFFECTED_DOCUMENTS, base, mode],
    queryFn: ({ signal }) =>
      callApi(ROUTES.affectedDocuments, { query: { base, head, mode }, signal }),
    // An approval or a proposal changes a state without a commit.
    staleTime: 0,
    refetchInterval: ({ state }) => (state.data?.unsure === undefined ? false : UNSURE_AGAIN_MS),
  });

/** Since when each change of a document's step or system is there. */
export const documentChangeOriginsQuery = (ref: string, key: DocumentKey) =>
  queryOptions({
    queryKey: [...refQueryKey(ref), DOCUMENT, key, "changes"],
    queryFn: ({ signal }) =>
      callApi(ROUTES.documentChangeOrigins, { params: { ref, key }, signal }),
    retry: false,
  });

const documentSearchKey = (
  ref: string,
  query: string,
  documents: DocumentKey[] | undefined,
  limit: number,
) => [...refQueryKey(ref), "document-search", query, documents ?? null, limit];

/**
 * The documents that have the words of `query` in their names or texts (#566). The words travel in the body and
 * stand in this query's key only: nowhere they are logged or kept once the page is left.
 */
export const documentSearchQuery = (
  ref: string,
  query: string,
  {
    documents,
    without,
    limit,
  }: {
    readonly documents?: DocumentKey[] | undefined;
    readonly without?: DocumentKey[] | undefined;
    readonly limit: number;
  },
) =>
  queryOptions({
    queryKey: [...documentSearchKey(ref, query, documents, limit), without ?? null],
    queryFn: ({ signal }) =>
      callApi(ROUTES.searchDocuments, {
        params: { ref },
        body: {
          query,
          limit,
          ...(documents === undefined ? {} : { documents }),
          ...(without === undefined ? {} : { without }),
        },
        signal,
      }),
    // The same search beside another list of the page: its hits stay until the answer is there.
    placeholderData: (previous: DocumentSearchResponse | undefined, before) =>
      before !== undefined &&
      hashKey(before.queryKey.slice(0, -1)) ===
        hashKey(documentSearchKey(ref, query, documents, limit))
        ? previous
        : undefined,
    retry: false,
    gcTime: 60_000,
  });

/** Where a document is on `main` and in a scenario, also under a name of long ago. */
export const documentLinkQuery = (key: DocumentKey, scenario: string | undefined) =>
  queryOptions({
    queryKey: ["document-link", key, scenario ?? null],
    queryFn: ({ signal }) =>
      callApi(ROUTES.documentLink, {
        params: { key },
        query: scenario === undefined ? {} : { scenario },
        signal,
      }),
    // Both refs move without telling this query.
    staleTime: 0,
  });
