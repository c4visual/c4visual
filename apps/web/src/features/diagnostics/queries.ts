import { ROUTES } from "@c4visual/api-contract";
import type { OrgKey } from "@c4visual/model";
import { queryOptions } from "@tanstack/react-query";
import { callApi, refQueryKey } from "../../lib/api";

/**
 * Diagnostics at a ref (`GET /api/v1/refs/:ref/diagnostics`), optionally only those of one
 * department. The server applies the department rule of Mein Bereich's "Zu prüfen" (model
 * `departmentFindingFilter`); severity is filtered on the page, so its counts stay complete.
 */
export function diagnosticsQuery(ref: string, department?: OrgKey) {
  return queryOptions({
    queryKey: [...refQueryKey(ref), "diagnostics", department ?? null],
    queryFn: ({ signal }) =>
      callApi(ROUTES.diagnostics, {
        params: { ref },
        query: department === undefined ? {} : { department: [department] },
        signal,
      }),
    staleTime: 30_000,
  });
}
