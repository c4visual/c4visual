import { ROUTES as API, allowedTokenScopes } from "@c4visual/api-contract";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { livePrincipalOf, requireAuth, transportOf } from "../auth/access.ts";
import {
  type AdminApiTokenInfo,
  type ApiTokenInfo,
  createApiToken,
  listAllApiTokens,
  listApiTokens,
  type RevokedToken,
  revokeAnyApiToken,
  revokeApiToken,
  revokeUserApiTokens,
} from "../auth/api-tokens.ts";
import type { Database } from "../db/client.ts";
import { ApiProblem } from "../errors.ts";
import { type AuditActor, type RecordAudit, recordAuditSafely } from "../write/audit.ts";
import { addContractRoute } from "./descriptors.ts";

/** Token and user ids are UUIDs; any other text names no row. */
const uuid = z.uuid();

/** A token as the contract lists it (`ApiToken`): dates as ISO text. */
function tokenOut(info: ApiTokenInfo) {
  return {
    id: info.id,
    name: info.name,
    scopes: [...info.scopes],
    createdAt: info.createdAt.toISOString(),
    expiresAt: info.expiresAt?.toISOString() ?? null,
    lastUsedAt: info.lastUsedAt?.toISOString() ?? null,
  };
}

/** A token of the admins' overview (`AdminApiToken`): `ApiToken` plus its owner. */
function adminTokenOut(info: AdminApiTokenInfo) {
  const { owner } = info;
  return {
    ...tokenOut(info),
    owner: { ...owner, lastLoginAt: owner.lastLoginAt?.toISOString() ?? null },
  };
}

/**
 * API tokens for the CLI and MCP clients (ADR-0008, ADR-0024): every role manages its own, from a
 * login session only (the routes' `tokenScope: none`: a token never creates, lists or revokes
 * tokens). A token carries scopes, `[read]` by default and at most what the owner's role allows
 * (`allowedTokenScopes`); it acts with its owner's current grants. The token is shown once, in the
 * create answer. Admins list and revoke every user's token (`/api/v1/admin/api-tokens`), and all
 * tokens of one user at once (`/api/v1/admin/users/:id/api-tokens`, offboarding), also from
 * a session only. Every create and revoke calls the audit port (`token-create`, `token-revoke`,
 * one per token); a failed record is logged at error and the write stands.
 */
export function registerApiTokenRoutes(
  app: FastifyInstance,
  deps: {
    readonly db: Database;
    readonly recordAudit: RecordAudit;
    /** Clock of new tokens (`createdAt`, `expiresAt`). Default: the system clock. */
    readonly now?: () => Date;
  },
) {
  const { db } = deps;
  const { recordAudit } = deps;
  const now = deps.now ?? (() => new Date());

  /** The caller as the audit's actor (a session: the routes are session only). */
  function actorOf(request: FastifyRequest): AuditActor {
    const auth = requireAuth(request);
    return { userId: auth.userId, tokenId: auth.tokenId, transport: transportOf(request) };
  }

  /** Audits a revoke by the caller. */
  async function auditRevoke(request: FastifyRequest, revoked: string, token: RevokedToken) {
    await recordAuditSafely(
      recordAudit,
      {
        type: "token-revoke",
        actor: actorOf(request),
        tokenId: revoked,
        tokenName: token.name,
        ownerId: token.ownerId,
      },
      request.log,
      { tokenId: revoked },
    );
  }

  addContractRoute(app, API.listApiTokens, async (_input, request) => ({
    tokens: (await listApiTokens(db, requireAuth(request).userId)).map(tokenOut),
  }));

  addContractRoute(app, API.createApiToken, async ({ body }, request) => {
    const auth = requireAuth(request);
    // The route requires viewer, so the caller has a role here.
    const allowed = auth.role === null ? [] : allowedTokenScopes(auth.role);
    const above = body.scopes.flatMap((scope, index) =>
      allowed.includes(scope)
        ? []
        : [{ path: ["scopes", index], message: `Scope ${scope} exceeds role ${auth.role}` }],
    );
    if (above.length > 0) {
      throw new ApiProblem("bad_request", "A scope exceeds your role", { issues: above, allowed });
    }
    const { token, info } = await createApiToken(db, { userId: auth.userId, ...body }, now());
    // The login is checked again after the insert: an offboarding or a disable ends sessions
    // before it revokes tokens, so a token stored before that revoke is deleted by it, and one
    // whose login ended meanwhile is withdrawn here.
    if ((await livePrincipalOf(request, db, undefined, now)) === null) {
      await revokeApiToken(db, auth.userId, info.id);
      throw new ApiProblem("unauthenticated", "Login session ended");
    }
    request.log.info({ tokenId: info.id, scopes: info.scopes }, "api token created");
    await recordAuditSafely(
      recordAudit,
      {
        type: "token-create",
        actor: actorOf(request),
        tokenId: info.id,
        tokenName: info.name,
        scopes: info.scopes,
        expiresAt: info.expiresAt,
      },
      request.log,
      { tokenId: info.id },
    );
    return { ...tokenOut(info), token };
  });

  addContractRoute(app, API.revokeApiToken, async ({ params }, request) => {
    const auth = requireAuth(request);
    // Ids are UUIDs; any other text names no token.
    const revoked = uuid.safeParse(params.id).success
      ? await revokeApiToken(db, auth.userId, params.id)
      : null;
    if (revoked === null) throw new ApiProblem("not_found", "No such API token");
    request.log.info({ tokenId: params.id }, "api token revoked");
    await auditRevoke(request, params.id, revoked);
    return undefined;
  });

  addContractRoute(app, API.listAllApiTokens, async () => ({
    tokens: (await listAllApiTokens(db)).map(adminTokenOut),
  }));

  addContractRoute(app, API.revokeAnyApiToken, async ({ params }, request) => {
    // Ids are UUIDs; any other text names no token.
    const revoked = uuid.safeParse(params.id).success
      ? await revokeAnyApiToken(db, params.id)
      : null;
    if (revoked === null) throw new ApiProblem("not_found", "No such API token");
    request.log.info(
      { tokenId: params.id, ownerId: revoked.ownerId },
      "api token revoked by an admin",
    );
    await auditRevoke(request, params.id, revoked);
    return undefined;
  });

  addContractRoute(app, API.revokeUserApiTokens, async ({ params }, request) => {
    // Ids are UUIDs; any other text names no user.
    const revoked = uuid.safeParse(params.id).success
      ? await revokeUserApiTokens(db, params.id)
      : null;
    if (revoked === null) throw new ApiProblem("not_found", "No such user");
    request.log.info(
      { ownerId: params.id, revoked: revoked.length },
      "all api tokens of a user revoked by an admin",
    );
    // One event per token, as a revoke one at a time would record them.
    for (const token of revoked) {
      await auditRevoke(request, token.id, { ownerId: params.id, name: token.name });
    }
    return { revoked: revoked.length };
  });
}
