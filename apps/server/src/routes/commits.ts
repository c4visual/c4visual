import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { principalOf } from "../auth/access.ts";
import { authorOf } from "../auth/author.ts";
import type { Database } from "../db/client.ts";
import { type CommitChangesDependencies, commitChanges } from "../write/commit-changes.ts";
import { addContractRoute, BODY_OVERHEAD } from "./descriptors.ts";

export interface CommitRouteDependencies extends CommitChangesDependencies {
  readonly db: Database;
}

/**
 * Direct commits of a change set (overview §7 "Edit", ADR-0021): the DSL editor and the
 * BPMN modeler save `FileChanges` on the commit they loaded onto `main` or a scenario. Expert and
 * admin (the route role); the handler calls `authorizeChange` (a `commit` over `rest`: ref,
 * paths, token scope). KeyUsers propose instead (`createProposal`).
 */
export function registerCommitRoutes(app: FastifyInstance, deps: CommitRouteDependencies): void {
  addContractRoute(
    app,
    API.commitChanges,
    async ({ params, body }, request) => {
      const principal = principalOf(request);
      const committed = await commitChanges(deps, {
        principal,
        ref: params.ref,
        expectedParent: body.expectedParent,
        changes: body.changes,
        origin: body.origin,
        renamedKeys: body.renamedKeys,
        movedPaths: body.movedPaths,
        message: body.message,
        author: await authorOf(deps.db, principal.userId),
      });
      request.log.info(
        {
          ref: params.ref,
          commit: committed.commit,
          origin: body.origin,
          files: committed.files.length,
        },
        "changes committed",
      );
      return committed;
    },
    // JSON escaping roughly doubles text at worst.
    { bodyLimit: deps.limits.maxBytes * 2 + BODY_OVERHEAD, fileLimits: deps.limits },
  );
}
