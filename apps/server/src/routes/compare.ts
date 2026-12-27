import { ROUTES as API } from "@c4visual/api-contract";
import type { GitWorkspace } from "@c4visual/workspace";
import type { FastifyInstance } from "fastify";
import type { Database } from "../db/client.ts";
import { AffectedDocumentsService } from "../documents/affected.ts";
import type { DocumentApprovals } from "../documents/approvals.ts";
import { type CompareDependencies, compareRefModels } from "../model/compare.ts";
import type { ModelService } from "../model/model-service.ts";
import { appCommitsAmong } from "../proposals/store.ts";
import { addContractRoute } from "./descriptors.ts";

export interface CompareRouteDependencies {
  readonly db: Database;
  readonly models: ModelService;
  readonly workspace: () => Promise<GitWorkspace>;
}

/**
 * What `compareRefModels` needs, for the compare route and MCP's `compare_refs`: the
 * app's commits are the content writes `app_commits` records (`appCommitsAmong`).
 */
export function compareDependencies(deps: CompareRouteDependencies): CompareDependencies {
  return {
    models: deps.models,
    workspace: deps.workspace,
    appCommits: (commits: readonly string[]) => appCommitsAmong(deps.db, commits),
  };
}

/**
 * Comparing two refs: `GET /api/v1/compare?base=&head=&mode=fork|direct`, the
 * semantic diff of two compiled refs (`compareRefModels`, model/compare.ts). Readable by every
 * role, like the models it compares (overview §6). Not cached by the client: the renamed keys
 * come from the database (`app_commits`) as well as from git.
 */
export function registerCompareRoutes(
  app: FastifyInstance,
  deps: CompareRouteDependencies & { readonly approvals: DocumentApprovals },
): void {
  const compare = compareDependencies(deps);
  addContractRoute(app, API.compare, async ({ query }, _request, reply) => {
    reply.header("cache-control", "private, no-cache");
    return compareRefModels(compare, query);
  });

  // The documents such a change touches (#574). The approvals and the open proposals change without a commit.
  const affected = new AffectedDocumentsService({ ...deps, compare });
  addContractRoute(app, API.affectedDocuments, async ({ query }, _request, reply) => {
    reply.header("cache-control", "private, no-cache");
    return affected.list(query);
  });
}
