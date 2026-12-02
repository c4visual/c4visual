import { z } from "zod";
import { IsoDateTime } from "./primitives";
import { DEFAULT_TOKEN_SCOPES, TokenScope } from "./scopes";

// API tokens (ADR-0008, ADR-0024): every role manages its own, from a login session only; admins
// list and revoke every token, also from a session only.

/** Expiry of a new token in days when the owner names none. */
export const API_TOKEN_DEFAULT_DAYS = 90;

/** The longest expiry an owner may choose (ADR-0024: no inactivity pause, at most 365 days). */
export const API_TOKEN_MAX_DAYS = 365;

/** The owner's label for a token ("CLI on build server"), trimmed, 1-100 characters. */
export const ApiTokenName = z.string().trim().min(1).max(100);

export type ApiTokenName = z.infer<typeof ApiTokenName>;

/**
 * The secret, shown once in the create answer: `c4v_` (a prefix secret scanners and logs
 * recognize) plus 32 random bytes in base64url.
 */
export const ApiTokenSecret = z.string().regex(/^c4v_[A-Za-z0-9_-]{43}$/, "Expected an API token");

/**
 * Body of `createApiToken`. `scopes` is a non-empty list of distinct scopes, `[read]` by default
 * (least privilege); the server refuses a scope above the caller's role (`allowedTokenScopes`)
 * with `bad_request` and `details { issues, allowed }`. `expiresInDays` is a whole number of
 * days, 1 to `API_TOKEN_MAX_DAYS`, `API_TOKEN_DEFAULT_DAYS` by default.
 */
export const CreateApiTokenRequest = z.strictObject({
  name: ApiTokenName,
  expiresInDays: z.int().min(1).max(API_TOKEN_MAX_DAYS).default(API_TOKEN_DEFAULT_DAYS),
  scopes: z
    .array(TokenScope)
    .min(1)
    .refine((scopes) => new Set(scopes).size === scopes.length, "Scopes must be unique")
    .default([...DEFAULT_TOKEN_SCOPES]),
});

export type CreateApiTokenRequest = z.infer<typeof CreateApiTokenRequest>;

/** A token as listed: never the secret. `scopes` in `TOKEN_SCOPES` order, fixed at creation. */
export const ApiToken = z.object({
  id: z.uuid(),
  name: z.string(),
  scopes: z.array(TokenScope).min(1),
  createdAt: IsoDateTime,
  /** `null` only for tokens without an expiry (none are created any more). */
  expiresAt: IsoDateTime.nullable(),
  /** Updated at most once a minute; `null` until the first use. */
  lastUsedAt: IsoDateTime.nullable(),
});

export type ApiToken = z.infer<typeof ApiToken>;

/** Answer of `createApiToken`: the token with its secret, which no later answer repeats. */
export const CreatedApiToken = ApiToken.extend({ token: ApiTokenSecret });

export type CreatedApiToken = z.infer<typeof CreatedApiToken>;

/** Answer of `listApiTokens`: the caller's own tokens, oldest first. */
export const ApiTokensResponse = z.object({ tokens: z.array(ApiToken) });

export type ApiTokensResponse = z.infer<typeof ApiTokensResponse>;

/**
 * The owner of a token in the admins' overview (ADR-0024): who to ask, and when they last signed
 * in (`lastLoginAt`), which helps to spot leavers. `displayName` and `email` come from the IdP's
 * last sign-in (the local admin has its user name and no email).
 */
export const ApiTokenOwner = z.object({
  id: z.uuid(),
  displayName: z.string().nullable(),
  email: z.string().nullable(),
  /** `null` for a user who never signed in. */
  lastLoginAt: IsoDateTime.nullable(),
});

export type ApiTokenOwner = z.infer<typeof ApiTokenOwner>;

/** A token in the admins' overview: `ApiToken` plus its owner; never the secret. */
export const AdminApiToken = ApiToken.extend({ owner: ApiTokenOwner });

export type AdminApiToken = z.infer<typeof AdminApiToken>;

/**
 * Answer of `listAllApiTokens`: every user's tokens, oldest first, expired ones included (they
 * answer 401 and stay listed until revoked).
 */
export const AdminApiTokensResponse = z.object({ tokens: z.array(AdminApiToken) });

export type AdminApiTokensResponse = z.infer<typeof AdminApiTokensResponse>;

/**
 * `:id` of a token or a role mapping: opaque text (a UUID today). An id the server does not know,
 * also one that is not a UUID, is `not_found`.
 */
export const ResourceId = z.string().min(1).max(128);

/** Path params of `revokeApiToken` and `revokeAnyApiToken`. */
export const ApiTokenParams = z.strictObject({ id: ResourceId });

export type ApiTokenParams = z.infer<typeof ApiTokenParams>;
