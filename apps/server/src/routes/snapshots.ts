import { ROUTES as API, snapshotRef } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { principalOf } from "../auth/access.ts";
import { authorOf } from "../auth/author.ts";
import {
  type Authorization,
  authorizeChange,
  type Principal,
  type Transport,
} from "../auth/permissions.ts";
import type { Database } from "../db/client.ts";
import { ApiProblem } from "../errors.ts";
import type { ModelService } from "../model/model-service.ts";
import { addContractRoute } from "./descriptors.ts";

export interface SnapshotRouteDependencies {
  readonly db: Database;
  readonly models: ModelService;
}

/** Snapshots are taken over REST only: MCP and the interview never create refs (ADR-0013). */
export const SNAPSHOT_TRANSPORT: Transport = "rest";

/**
 * Whether `principal` may take a snapshot of `source` over `transport`: a `commit` onto `source`
 * (`authorizeChange`, ADR-0021): Experts and admins with the `commit` scope, onto `main` or a
 * scenario, over `rest` (or `git`, which pushes no tags). MCP and interview principals are
 * refused on `transport`, KeyUsers and viewers on `role`.
 */
export function authorizeSnapshot(
  principal: Principal,
  source: string,
  transport: Transport,
): Authorization {
  return authorizeChange(principal, { action: "commit", target: source, paths: [], transport });
}

/**
 * Snapshots (ADR-0004, overview §5): `POST /api/v1/snapshots` freezes the head of `main`
 * or a scenario as the annotated tag `snapshot/<name>`. Permanent and read-only: this is the only
 * snapshot route, none moves or deletes one, and git pushes of tags stay refused (ADR-0024). The
 * ref list (`GET /api/v1/refs`) shows each with date, author and note, read from the tag.
 *
 * 1. `authorizeChange`: a `commit` onto `ref` over REST (Experts and admins, a token with the
 *    `commit` scope; MCP and interview principals never pass): 403 `forbidden` with
 *    `details.reason`. The body's schema already refused a proposal, a snapshot or a commit id
 *    as the source (`bad_request`).
 * 2. The branch must exist: 404 `ref_not_found` (also `main` of an empty repository).
 * 3. One annotated tag on the head just read, the caller as tagger (`authorOf`), create-only: an
 *    existing `snapshot/<name>` is 409 `conflict` with `details.ref`. No gate: no content is
 *    written. Audited with the origin `ref` (ADR-0004 update 2026-11-11).
 */
export function registerSnapshotRoutes(
  app: FastifyInstance,
  deps: SnapshotRouteDependencies,
): void {
  addContractRoute(app, API.createSnapshot, async ({ body }, request) => {
    const principal = principalOf(request);
    const verdict = authorizeSnapshot(principal, body.ref, SNAPSHOT_TRANSPORT);
    if (!verdict.allowed) {
      throw new ApiProblem("forbidden", `You may not take a snapshot of ${body.ref}`, {
        reason: verdict.reason,
      });
    }
    const name = snapshotRef(body.name);
    const commit = await deps.models.resolve(body.ref);
    if (commit === null) throw new ApiProblem("ref_not_found", `No branch ${body.ref}`);
    const created = await deps.models.createSnapshot(
      { name, commit, tagger: await authorOf(deps.db, principal.userId), note: body.note },
      { userId: principal.userId, tokenId: principal.tokenId, transport: SNAPSHOT_TRANSPORT },
    );
    if ("status" in created) {
      throw new ApiProblem("conflict", `The snapshot ${name} exists already`, { ref: name });
    }
    request.log.info({ ref: name, source: body.ref, commit }, "snapshot created");
    return created;
  });
}
