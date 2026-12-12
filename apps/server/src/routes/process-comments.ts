import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { principalOf, transportOf } from "../auth/access.ts";
import type { ProcessCommentService } from "../comments/service.ts";
import { addContractRoute } from "./descriptors.ts";

/**
 * Comments on processes and steps (ADR-0044) over REST: list, the open counts per process,
 * write, reply, set the state, delete a comment or a reply, all through
 * `ProcessCommentService`, which decides who may resolve and delete. The routes' roles
 * (`viewer`) and token scopes (`read`, `propose`) come from the contract; the public demo's
 * visitor reaches only the reads (ADR-0037).
 */
export function registerProcessCommentRoutes(
  app: FastifyInstance,
  deps: { readonly comments: ProcessCommentService },
): void {
  const { comments } = deps;

  addContractRoute(app, API.listProcessComments, ({ query }, request) =>
    comments.list(principalOf(request), {
      process: query.process,
      ...(query.state === undefined ? {} : { states: query.state }),
    }),
  );

  addContractRoute(app, API.processCommentCounts, async () => ({
    open: await comments.openCounts(),
  }));

  addContractRoute(app, API.createProcessComment, ({ body }, request) =>
    comments.create(principalOf(request), body),
  );

  addContractRoute(app, API.replyToProcessComment, ({ params, body }, request) =>
    comments.reply(principalOf(request), params.id, body.body),
  );

  addContractRoute(app, API.setProcessCommentState, ({ params, body }, request) =>
    comments.setState(principalOf(request), params.id, body.state),
  );

  addContractRoute(app, API.deleteProcessComment, async ({ params }, request) => {
    await comments.delete(principalOf(request), transportOf(request), params.id);
    return undefined;
  });

  addContractRoute(app, API.deleteProcessCommentReply, async ({ params }, request) => {
    await comments.deleteReply(
      principalOf(request),
      transportOf(request),
      params.id,
      params.replyId,
    );
    return undefined;
  });
}
