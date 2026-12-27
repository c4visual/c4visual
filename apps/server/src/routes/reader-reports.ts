import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { principalOf, requireAuth, transportOf } from "../auth/access.ts";
import { ApiProblem } from "../errors.ts";
import type { ReaderReportService } from "../reader-reports/service.ts";
import { addContractRoute } from "./descriptors.ts";

/**
 * Reports of readers (ADR-0052). `createReaderReport` is `anonymous`: no request line, no user id in any line (`anonymous-routes.ts`), and its
 * handler passes on no more of the caller than the key of the limit.
 */
export function registerReaderReportRoutes(
  app: FastifyInstance,
  deps: { readonly reports: ReaderReportService },
): void {
  const { reports } = deps;

  addContractRoute(app, API.openReaderReports, ({ params }) => reports.open(params.ref));

  addContractRoute(
    app,
    API.createReaderReport,
    async ({ params, body }, request, reply) => {
      const { sessionHash } = requireAuth(request);
      // The route is session only; without a session there is no limit, so no report.
      if (sessionHash === undefined) throw new ApiProblem("session_required", "No login session");
      try {
        await reports.create(sessionHash, params.ref, body);
      } catch (error) {
        if (error instanceof ApiProblem && error.code === "rate_limited") {
          const { retryAfterSeconds } = error.details as { retryAfterSeconds: number };
          reply.header("retry-after", retryAfterSeconds);
        }
        throw error;
      }
      return undefined;
    },
    { anonymous: true },
  );

  addContractRoute(app, API.listReaderReports, async ({ query }, request) => ({
    reports: await reports.list(principalOf(request), query.ref),
  }));

  addContractRoute(app, API.setReaderReportState, async ({ params, body }, request) => {
    await reports.setState(principalOf(request), params.id, body.state);
    return undefined;
  });

  addContractRoute(app, API.passReaderReport, async ({ params, body }, request) => {
    await reports.pass(principalOf(request), params.id, body.department);
    return undefined;
  });

  addContractRoute(app, API.answerReaderReport, async ({ params, body }, request) => {
    await reports.answer(principalOf(request), params.id, body);
    return undefined;
  });

  addContractRoute(app, API.deleteReaderReport, async ({ params }, request) => {
    await reports.delete(principalOf(request), transportOf(request), params.id);
    return undefined;
  });

  addContractRoute(app, API.readerReportHelp, () => reports.help());

  addContractRoute(app, API.setReaderReportHelp, ({ body }, request) =>
    reports.setHelp(principalOf(request), transportOf(request), body),
  );
}
