import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import type { ValueStreamReportService } from "../ai/value-stream-report.ts";
import { requireAuth, transportOf } from "../auth/access.ts";
import { ApiProblem } from "../errors.ts";
import { addContractRoute } from "./descriptors.ts";

/**
 * The AI review reports of value streams (#397, ADR-0044): read by every role that reads the
 * value stream, made by Experts and admins from a login session (the descriptors say so; the
 * access hook enforces it).
 */
export function registerValueStreamReportRoutes(
  app: FastifyInstance,
  deps: { readonly reports: ValueStreamReportService },
): void {
  const { reports } = deps;
  addContractRoute(app, API.valueStreamReports, async ({ query }) =>
    reports.list(query.valueStream),
  );
  addContractRoute(app, API.valueStreamReport, async ({ params }) => {
    const report = await reports.report(params.id);
    if (report === undefined) throw new ApiProblem("not_found", "No such report");
    return report;
  });
  addContractRoute(app, API.createValueStreamReport, async ({ body }, request) => {
    const auth = requireAuth(request);
    return reports.create({
      valueStream: body.valueStream,
      locale: body.locale,
      actor: { userId: auth.userId, tokenId: auth.tokenId, transport: transportOf(request) },
    });
  });
}
