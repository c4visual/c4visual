import {
  allowedTokenScopes,
  MissingScopeDetails,
  TOKEN_SCOPES,
  TokenScope,
  type UserRole,
} from "@c4visual/api-contract";
import { z } from "zod";
import { ApiRequestError, isOutcomeUnknown } from "../../lib/api";

/**
 * Why a token call failed, as the dialogs show it (docs/design/README.md, "States"): a 400 marks
 * the field it is about, anything else is a note in the open dialog. A 404 on revoke is not a
 * problem: the token is gone already (`isGone` in queries.ts). A 401 opens the sign-in anyway
 * (lib/query-client.ts).
 */
export type TokenProblem =
  | { readonly kind: "name" }
  | { readonly kind: "days" }
  /** A scope above the role: the server names the scopes the role allows. */
  | { readonly kind: "scopes"; readonly allowed: readonly TokenScope[] }
  | { readonly kind: "forbidden" }
  | { readonly kind: "sessionRequired" }
  /** A token without the route's scope (ADR-0024): never from a session, worded for clients. */
  | {
      readonly kind: "missingScope";
      readonly scope: TokenScope;
      readonly allowed: readonly TokenScope[];
    }
  /** The answer got lost: the token may be there, or be revoked. */
  | { readonly kind: "unknown" }
  | { readonly kind: "failed" };

const BadRequestDetails = z.object({
  issues: z.array(z.object({ path: z.array(z.union([z.string(), z.number()])) })).optional(),
  allowed: z.array(TokenScope).optional(),
});

/** The fields of the create body, in the order the dialog shows them. */
const FIELDS = { name: "name", expiresInDays: "days", scopes: "scopes" } as const;

/** The problem of a failed `createApiToken`, `revokeApiToken` or `listApiTokens` call. */
export function tokenProblem(error: unknown, role: UserRole | null | undefined): TokenProblem {
  if (!(error instanceof ApiRequestError)) return { kind: "failed" };
  if (isOutcomeUnknown(error)) return { kind: "unknown" };
  const allowed = role === null || role === undefined ? [] : allowedTokenScopes(role);
  switch (error.code) {
    case "bad_request": {
      const details = BadRequestDetails.safeParse(error.details);
      if (!details.success) return { kind: "failed" };
      if (details.data.allowed !== undefined) {
        return { kind: "scopes", allowed: sortScopes(details.data.allowed) };
      }
      const fields = new Set((details.data.issues ?? []).map((issue) => String(issue.path[0])));
      for (const [key, kind] of Object.entries(FIELDS)) {
        if (!fields.has(key)) continue;
        return kind === "scopes" ? { kind, allowed } : { kind };
      }
      return { kind: "failed" };
    }
    case "forbidden": {
      const details = MissingScopeDetails.safeParse(error.details);
      return details.success
        ? { kind: "missingScope", scope: details.data.scope, allowed }
        : { kind: "forbidden" };
    }
    case "session_required":
      return { kind: "sessionRequired" };
    default:
      return { kind: "failed" };
  }
}

/** Scopes in `TOKEN_SCOPES` order, as the page lists them. */
export function sortScopes(scopes: readonly TokenScope[]): TokenScope[] {
  return TOKEN_SCOPES.filter((scope) => scopes.includes(scope));
}
