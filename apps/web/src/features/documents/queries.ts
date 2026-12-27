import { ROUTES } from "@c4visual/api-contract";
import type { DocumentKey } from "@c4visual/model";
import { queryOptions } from "@tanstack/react-query";
import { callApi, refQueryKey } from "../../lib/api";

/** A document's text at a ref, with its pictures and who stands behind it. */
export const documentTextQuery = (ref: string, key: DocumentKey) =>
  queryOptions({
    queryKey: [...refQueryKey(ref), "document", key, "text"],
    queryFn: ({ signal }) => callApi(ROUTES.documentText, { params: { ref, key }, signal }),
  });

export const documentVersionsQuery = (ref: string, key: DocumentKey) =>
  queryOptions({
    queryKey: [...refQueryKey(ref), "document", key, "versions"],
    queryFn: ({ signal }) => callApi(ROUTES.documentVersions, { params: { ref, key }, signal }),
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
