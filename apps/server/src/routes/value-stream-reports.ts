import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import type { ValueStreamDraftService } from "../ai/value-stream-draft.ts";
import type { ValueStreamReportService } from "../ai/value-stream-report.ts";
import type { ValueStreamReportScheduler } from "../ai/value-stream-report-schedule.ts";
import { principalOf, requireAuth, transportOf } from "../auth/access.ts";
import { ApiProblem } from "../errors.ts";
import { addContractRoute } from "./descriptors.ts";

/**
 * The AI review reports of value streams (#397, ADR-0045): read by every role that reads the
 * value stream, made by Experts and admins from a login session (the descriptors say so; the
 * access hook enforces it). An idea of a report becomes a draft change proposal and, from it, an
 * ordinary proposal (#399): Experts and admins, the drafting and proposing from a session only.
 */
export function registerValueStreamReportRoutes(
  app: FastifyInstance,
  deps: {
    readonly reports: ValueStreamReportService;
    readonly drafts: ValueStreamDraftService;
    readonly schedules: ValueStreamReportScheduler;
  },
): void {
  const { reports, drafts, schedules } = deps;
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
  addContractRoute(app, API.createValueStreamIdeaDraft, async ({ params, body }, request) => {
    const auth = requireAuth(request);
    return drafts.create({
      reportId: params.id,
      idea: body.idea,
      locale: body.locale,
      actor: { userId: auth.userId, tokenId: auth.tokenId, transport: transportOf(request) },
    });
  });
  addContractRoute(app, API.valueStreamIdeaDraft, async ({ params }) => {
    const draft = await drafts.draft(params.id);
    if (draft === undefined) throw new ApiProblem("not_found", "No such draft");
    return draft;
  });
  addContractRoute(app, API.createValueStreamDraftProposal, async ({ params, body }, request) =>
    drafts.propose({
      id: params.id,
      planHash: body.planHash,
      principal: principalOf(request),
      transport: transportOf(request),
    }),
  );
  // The weekly schedules (#398): admins, from a login session (the descriptors say so).
  addContractRoute(app, API.valueStreamReportSchedules, async () => schedules.list());
  addContractRoute(app, API.setValueStreamReportSchedule, async ({ body }, request) => {
    const auth = requireAuth(request);
    return {
      schedule: await schedules.set({
        valueStream: body.valueStream,
        weekday: body.weekday,
        actor: { userId: auth.userId, tokenId: auth.tokenId, transport: transportOf(request) },
      }),
    };
  });
}
