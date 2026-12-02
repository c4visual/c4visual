import type { ProposalsResponse } from "@c4visual/api-contract";
import { type ApiRequest, json } from "./helpers";
import { page } from "./proposal-data";

export { BASE, HEAD, page, proposal, totalsOf } from "./proposal-data";

/**
 * `GET /api/v1/proposals`: answers with `answer(query)` and records each query string (the part
 * after `?`, as `routeUrl` builds it: keys sorted). A number fails the route with that status.
 */
export function proposalRoutes(
  answer: (query: URLSearchParams) => ProposalsResponse | number = () => page([]),
) {
  const queries: string[] = [];
  const routes = (request: ApiRequest): Response | undefined => {
    const url = new URL(request.url, "http://localhost");
    if (request.method !== "GET" || url.pathname !== "/api/v1/proposals") return undefined;
    queries.push(decodeURIComponent(url.search.slice(1)));
    const result = answer(url.searchParams);
    return typeof result === "number"
      ? json(result, { code: "internal_error", message: "failed" })
      : json(200, result);
  };
  return { routes, queries };
}
