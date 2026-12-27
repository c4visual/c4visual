import { createHash } from "node:crypto";
import {
  ROUTES as API,
  type CreateProposalBody,
  type FileChangesLimits,
  type ProposalSummary,
} from "@c4visual/api-contract";
import type { Signature } from "@c4visual/workspace";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { principalOf, requireTokenScope, transportOf } from "../auth/access.ts";
import { authorOf } from "../auth/author.ts";
import type { Database } from "../db/client.ts";
import type { ModelService } from "../model/model-service.ts";
import { mergeCreated } from "../proposals/create-and-merge.ts";
import { mergeImportProposals } from "../proposals/merge-import.ts";
import type { Acting, ProposalService } from "../proposals/proposal-service.ts";
import { conflictsEtag } from "../proposals/refresh.ts";
import { reviewEtag } from "../proposals/review.ts";
import { appendOperations, editOrigin, proposeOperations } from "../write/edits.ts";
import { addContractRoute, BODY_OVERHEAD } from "./descriptors.ts";
import { notModified } from "./model.ts";

export interface ProposalRouteDependencies {
  readonly db: Database;
  readonly proposals: ProposalService;
  /** Plans operation proposals and commits (`proposeOperations`, `appendOperations`). */
  readonly models: ModelService;
  /** The compiler's version, part of the review's ETag (`ModelService.engineVersion`). */
  readonly engineVersion: string;
  /** The change set limits (`C4V_UPLOAD_*`), for the body limit of create and append. */
  readonly limits: FileChangesLimits;
  /** How long one request starts new merges of an import (`STEPS_BUDGET_MS`). */
  readonly stepsBudgetMs?: number | undefined;
}

/** The caller and the route's transport (from its descriptor, never from the request). */
function actingOf(request: FastifyRequest): Acting {
  return { principal: principalOf(request), transport: transportOf(request) };
}

/**
 * Change proposals (ADR-0023) over REST: list (with the caller's unread markers), read (which
 * marks it read), the caller's activity counts, review, create, add commits, withdraw, decline,
 * merge, refresh (its preview, and the conflicts it would resolve), the comment thread
 * (read, add, edit, delete) and the edit of an open proposal's title and description, all
 * through `ProposalService`
 * (`app.proposals`), which authorizes (`authorizeChange`), gates and writes git. The routes'
 * roles and token scopes come from the contract (decline and merge need `commit`); list, detail,
 * activity, review and comments are `grantAware`, and the service shows a grant-only principal
 * only its own grant's proposals. Grants are transport-bound and these routes are `rest`: the
 * production grant source (ADR-0017 invitations) binds every grant to `interview`, so an invitee
 * reads and comments on its proposal through routes/interview-proposals.ts, not here. Authors are the caller (`authorOf`), origins the client's
 * (`CLIENT_ORIGINS`, checked by the contract). A create from edit operations
 * (`source: "operations"`) goes through `proposeOperations` (write/edits.ts), a commit from edit
 * operations through `appendOperations`, with the origin the server sets (`editOrigin`: `form`, or
 * `review` for the review queue's operations). `POST /api/v1/scenarios/:slug/proposals` makes a
 * proposal for `main` from a scenario (`createFromScenario`, origin `scenario`), and
 * `GET /api/v1/scenarios/:slug/proposal` reads the newest one of the current scenario
 * (`scenarioProposal`); `POST /api/v1/scenarios/:slug/proposal/follow` fast-forwards it
 * to the scenario head ("Vorschlag nachziehen", `followScenario`).
 */
export function registerProposalRoutes(
  app: FastifyInstance,
  deps: ProposalRouteDependencies,
): void {
  const { proposals } = deps;
  // JSON escaping roughly doubles text at worst.
  const bodyLimit = deps.limits.maxBytes * 2 + BODY_OVERHEAD;

  addContractRoute(app, API.listProposals, async ({ query }, request) =>
    proposals.list(query, actingOf(request)),
  );

  // A static path: Fastify's router matches it before `/api/v1/proposals/:number`.
  addContractRoute(app, API.proposalActivity, async (_parsed, request) =>
    proposals.activity(actingOf(request)),
  );

  addContractRoute(app, API.proposal, async ({ params }, request) =>
    proposals.read(params.number, actingOf(request)),
  );

  // The ETag covers status, both heads and the compiler, so a matching If-None-Match is answered
  // after the refs are read, before any merge or compile.
  addContractRoute(app, API.proposalReview, async ({ params }, request, reply) => {
    const heads = await proposals.reviewHeads(params.number, actingOf(request));
    if (notModified(request, reply, reviewEtag(heads, deps.engineVersion))) return reply;
    return proposals.review(heads);
  });

  addContractRoute(app, API.proposalComments, async ({ params }, request) =>
    proposals.comments(params.number, actingOf(request)),
  );

  // "Als Vorschlag für main" (ADR-0023 update 2026-11-12): a scenario's path, a proposal's
  // write, so it lives with the proposal routes and goes through `ProposalService`.
  addContractRoute(app, API.proposeScenario, async ({ params, body }, request) => {
    const created = await proposals.createFromScenario({
      ...actingOf(request),
      slug: params.slug,
      title: body.title,
      description: body.description,
      expectedHead: body.expectedHead,
    });
    request.log.info(
      { number: created.number, source: `scenario/${params.slug}`, commit: created.head },
      "scenario proposed for main",
    );
    return created;
  });

  // "Gegenänderung vorschlagen" (ADR-0023 update 2026-11-15): the preview reads, the
  // create is a new proposal through `ProposalService`.
  addContractRoute(app, API.previewCounterChange, async ({ params }, request) =>
    proposals.counterChangePreview(params.number, actingOf(request)),
  );

  addContractRoute(app, API.createCounterChange, async ({ params, body }, request) => {
    const acting = actingOf(request);
    return proposals.createCounterChange({
      ...acting,
      author: await authorOf(deps.db, acting.principal.userId),
      number: params.number,
      title: body.title,
      description: body.description,
      expectedTargetHead: body.expectedTargetHead,
    });
  });

  // The scenario note: the newest proposal made from the current scenario.
  addContractRoute(app, API.scenarioProposal, async ({ params }) =>
    proposals.scenarioProposal(params.slug),
  );

  // "Vorschlag nachziehen": the scenario's open proposal fast-forwards to its head.
  addContractRoute(app, API.followScenarioProposal, async ({ params, body }, request) => {
    const followed = await proposals.followScenario({
      ...actingOf(request),
      slug: params.slug,
      expectedHead: body.expectedHead,
      expectedProposalHead: body.expectedProposalHead,
    });
    request.log.info(
      { number: followed.number, source: `scenario/${params.slug}`, commit: followed.head },
      "proposal followed its scenario",
    );
    return followed;
  });

  const create = async (
    body: CreateProposalBody,
    request: FastifyRequest,
    author: Signature,
  ): Promise<ProposalSummary> => {
    const acting = actingOf(request);
    const { requestId, ...content } = body;
    const proposalRequest =
      requestId === undefined
        ? undefined
        : {
            id: requestId,
            hash: createHash("sha256").update(JSON.stringify(content)).digest("hex"),
          };
    if (body.source === "operations") {
      const origin = editOrigin(body.operations);
      const created = await proposeOperations(deps, {
        ...acting,
        author,
        target: body.target,
        base: body.base,
        title: body.title,
        request: proposalRequest,
        note: body.note,
        operations: body.operations,
        extraChanges: body.extraChanges,
        origin,
      });
      request.log.info(
        { number: created.number, origin, operations: body.operations.length },
        "operations proposed",
      );
      return created;
    }
    const createChanges = () =>
      proposals.create({
        ...acting,
        request: proposalRequest,
        author,
        target: body.target,
        baseCommit: body.baseCommit,
        title: body.title,
        description: body.description,
        origin: body.origin,
        changes: body.changes,
        message: body.message,
        renamedKeys: body.renamedKeys,
        movedPaths: body.movedPaths,
      });
    return proposalRequest === undefined
      ? createChanges()
      : proposals.withProposalRequest(acting.principal.userId, proposalRequest, createChanges);
  };

  addContractRoute(
    app,
    API.createProposal,
    async ({ body }, request) =>
      create(body, request, await authorOf(deps.db, principalOf(request).userId)),
    { bodyLimit, fileLimits: deps.limits },
  );

  // „Speichern und freigeben“ (ADR-0051): the create above, then the merge below, nothing else.
  addContractRoute(
    app,
    API.createAndMergeProposal,
    async ({ body }, request) => {
      const acting = actingOf(request);
      const author = await authorOf(deps.db, acting.principal.userId);
      const created = await create(body, request, author);
      return mergeCreated(
        { proposals, log: request.log },
        {
          ...acting,
          author,
          proposal: created,
          seen: body.source === "operations" ? body.base : body.baseCommit,
        },
      );
    },
    { bodyLimit, fileLimits: deps.limits },
  );

  addContractRoute(
    app,
    API.commitToProposal,
    async ({ params, body }, request) => {
      const acting = actingOf(request);
      if (body.source === "operations") {
        const appended = await appendOperations(deps, {
          ...acting,
          author: await authorOf(deps.db, acting.principal.userId),
          number: params.number,
          expectedHead: body.expectedHead,
          operations: body.operations,
          extraChanges: body.extraChanges,
          message: body.message,
        });
        request.log.info(
          {
            number: appended.number,
            origin: editOrigin(body.operations),
            operations: body.operations.length,
          },
          "operations appended",
        );
        return appended;
      }
      return proposals.append({
        ...acting,
        author: await authorOf(deps.db, acting.principal.userId),
        number: params.number,
        expectedHead: body.expectedHead,
        changes: body.changes,
        origin: body.origin,
        message: body.message,
        renamedKeys: body.renamedKeys,
        movedPaths: body.movedPaths,
      });
    },
    { bodyLimit, fileLimits: deps.limits },
  );

  // The service logs every write (numbers and commit ids only).
  addContractRoute(app, API.withdrawProposal, async ({ params }, request) =>
    proposals.withdraw({ ...actingOf(request), number: params.number }),
  );

  addContractRoute(app, API.declineProposal, async ({ params, body }, request) =>
    proposals.decline({ ...actingOf(request), number: params.number, reason: body.reason }),
  );

  // The merge commit's author is the merging Expert (the session or token user).
  addContractRoute(app, API.mergeProposal, async ({ params, body }, request) => {
    const acting = actingOf(request);
    return proposals.merge({
      ...acting,
      author: await authorOf(deps.db, acting.principal.userId),
      number: params.number,
      expectedHead: body.expectedHead,
      expectedTargetHead: body.expectedTargetHead,
      message: body.message,
    });
  });

  // Several of one Word import, each through the same merge (ADR-0023 update 2026-12-27).
  addContractRoute(app, API.mergeImportProposals, async ({ body }, request) => {
    const acting = actingOf(request);
    return mergeImportProposals(
      { proposals, log: request.log, budgetMs: deps.stepsBudgetMs },
      { ...acting, ...body, author: await authorOf(deps.db, acting.principal.userId) },
    );
  });

  // ADR-0023 "Refresh and scope", ADR-0024: a clean refresh needs `propose` (the route's scope),
  // one with resolutions `commit`, refused here as the access hook would; the service checks the
  // rights again. The merge commit's author is the caller.
  addContractRoute(
    app,
    API.refreshProposal,
    async ({ params, body }, request) => {
      if (body.resolutions !== undefined) requireTokenScope(request, "commit");
      const acting = actingOf(request);
      return proposals.refresh({
        ...acting,
        author: await authorOf(deps.db, acting.principal.userId),
        number: params.number,
        expectedHead: body.expectedHead,
        expectedTargetHead: body.expectedTargetHead,
        resolutions: body.resolutions,
      });
    },
    { bodyLimit },
  );

  // The refresh's checks and gate on the same body, nothing written (scope `read`, as
  // `previewEdits`); the service checks the role rights of a refresh with resolutions.
  addContractRoute(
    app,
    API.previewRefresh,
    async ({ params, body }, request) =>
      proposals.previewRefresh({
        ...actingOf(request),
        number: params.number,
        expectedHead: body.expectedHead,
        expectedTargetHead: body.expectedTargetHead,
        resolutions: body.resolutions,
      }),
    { bodyLimit },
  );

  // The ETag is both heads, so a matching If-None-Match is answered after the refs are
  // read (and the reader and the open status checked), before the merge and any file read.
  addContractRoute(app, API.proposalConflicts, async ({ params }, request, reply) => {
    const heads = await proposals.conflictHeads(params.number, actingOf(request));
    if (notModified(request, reply, conflictsEtag(heads))) return reply;
    return proposals.conflicts(heads);
  });

  // Comments: every role and a grant-only principal on its own grant's proposals (grantAware, a
  // grant bound to `rest`; an interview invitee comments through routes/interview-proposals.ts);
  // the service checks the rest. Comment text is never logged.
  addContractRoute(app, API.createComment, async ({ params, body }, request) =>
    proposals.addComment({
      ...actingOf(request),
      number: params.number,
      body: body.body,
      elementKey: body.elementKey,
      requestsChanges: body.requestsChanges,
    }),
  );

  addContractRoute(app, API.editComment, async ({ params, body }, request) =>
    proposals.editComment({
      ...actingOf(request),
      number: params.number,
      comment: params.commentId,
      body: body.body,
    }),
  );

  addContractRoute(app, API.deleteComment, async ({ params }, request) => {
    await proposals.deleteComment({
      ...actingOf(request),
      number: params.number,
      comment: params.commentId,
    });
    return undefined;
  });

  // The author or a reviewer renames an open proposal; the texts are never logged.
  addContractRoute(app, API.editProposal, async ({ params, body }, request) =>
    proposals.editTexts({
      ...actingOf(request),
      number: params.number,
      title: body.title,
      description: body.description,
    }),
  );

  // A data-protection request: admins only, from a session; the texts are never logged.
  addContractRoute(app, API.redactProposal, async ({ params, body }, request) =>
    proposals.redact({ ...actingOf(request), number: params.number, fields: body.fields }),
  );
}
