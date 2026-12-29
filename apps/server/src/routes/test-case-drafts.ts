import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import type { TestCaseDraftService } from "../ai/test-case-drafts.ts";
import { principalOf } from "../auth/access.ts";
import { addContractRoute } from "./descriptors.ts";

/**
 * „Testfälle entwerfen“ (#578): from a login session only; the service asks who may write the department's documents, and a draft is
 * its person's own. Logs hold ids and numbers, never a text.
 */
export function registerTestCaseDraftRoutes(
  app: FastifyInstance,
  { drafts }: { readonly drafts: TestCaseDraftService },
): void {
  addContractRoute(app, API.testCaseDraftBasis, ({ params, query }, request) =>
    drafts.basis(principalOf(request), { ...params, ...query }),
  );
  addContractRoute(app, API.startTestCaseDraft, async ({ params, body }, request) => {
    const draft = await drafts.start(principalOf(request), {
      ...params,
      commit: body.commit,
      named: body.named,
      locale: body.locale,
    });
    request.log.info({ draft: draft.id }, "test case draft started");
    return draft;
  });
  addContractRoute(app, API.testCaseDraft, ({ params }, request) =>
    drafts.get(principalOf(request), params.id),
  );
  addContractRoute(app, API.discardTestCaseDraft, async ({ params }, request) => {
    await drafts.discard(principalOf(request), params.id);
    request.log.info({ draft: params.id }, "test case draft deleted");
    return undefined;
  });
}
