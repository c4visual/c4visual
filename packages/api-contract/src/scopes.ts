import { z } from "zod";
import type { UserRole } from "./roles";

/**
 * Scopes of an API token ([ADR-0024](../../../docs/adr/0024-api-tokens-and-git-access.md)), in
 * this order. A token carries a non-empty subset; each action needs its own scope, and scopes do
 * not imply each other. A login session carries all of them. Effective rights = the owner's
 * current grants ∩ the token's scopes ∩ the transport rules.
 */
export const TOKEN_SCOPES = ["read", "propose", "commit"] as const;

export type TokenScope = (typeof TOKEN_SCOPES)[number];

export const TokenScope = z.enum(TOKEN_SCOPES);

/** The scopes of a new token when the owner names none: least privilege. */
export const DEFAULT_TOKEN_SCOPES: readonly TokenScope[] = ["read"];

/**
 * The scopes an owner of each role may give a token (ADR-0024): viewer `read`; keyuser `read`
 * and `propose`; expert and admin all three. A scope above the role is refused at creation.
 */
export const ROLE_TOKEN_SCOPES: Readonly<Record<UserRole, readonly TokenScope[]>> = {
  viewer: ["read"],
  keyuser: ["read", "propose"],
  expert: TOKEN_SCOPES,
  admin: TOKEN_SCOPES,
};

/** The scopes a token of an owner with `role` may carry: `ROLE_TOKEN_SCOPES[role]`. */
export function allowedTokenScopes(role: UserRole): readonly TokenScope[] {
  return ROLE_TOKEN_SCOPES[role];
}

/**
 * What a route asks of an API token: one scope, or `none` for a session-only route (token routes,
 * role mappings, the admin token overview, the audit log, settings), which answers a token with
 * 403 `session_required`. Public routes authenticate nobody and declare `none`.
 */
export const ROUTE_TOKEN_SCOPES = [...TOKEN_SCOPES, "none"] as const;

export type RouteTokenScope = (typeof ROUTE_TOKEN_SCOPES)[number];

export function isTokenScope(value: unknown): value is TokenScope {
  return typeof value === "string" && (TOKEN_SCOPES as readonly string[]).includes(value);
}

export function isRouteTokenScope(value: unknown): value is RouteTokenScope {
  return value === "none" || isTokenScope(value);
}

/** `details` of a 403 `forbidden` for an API token that lacks the route's scope. */
export const MissingScopeDetails = z.object({ scope: TokenScope });

export type MissingScopeDetails = z.infer<typeof MissingScopeDetails>;
