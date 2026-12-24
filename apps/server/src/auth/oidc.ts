import {
  type OidcLoginError as LoginErrorCode,
  type OidcProvider,
  safeReturnTo,
} from "@c4visual/api-contract";
import * as client from "openid-client";
import type { OidcConfig } from "../config.ts";

/** Checks kept between the login redirect and the callback, in the signed state cookie. */
export interface PendingLogin {
  readonly state: string;
  readonly nonce: string;
  readonly codeVerifier: string;
  /** App-relative path to return to after login, see {@link safeReturnTo}. */
  readonly returnTo: string;
  /** Epoch milliseconds. */
  readonly expiresAt: number;
}

/** A user as the IdP vouched for them in a validated ID token. */
export interface OidcIdentity {
  /** The issuer, normalized with {@link normalizeIssuer}; stored as `users.provider`. */
  readonly issuer: string;
  readonly subject: string;
  readonly displayName: string | null;
  readonly email: string | null;
  /**
   * The `email_verified` claim: `false` when the IdP sends it with any value but true, `null`
   * when it sends no such claim (AD FS sends none). An unverified address never binds a pending
   * interview invitation (ADR-0017, update 2026-12-10).
   */
  readonly emailVerified: boolean | null;
  /** From the configured groups claim: deduplicated, sorted; empty if missing. */
  readonly groups: readonly string[];
  /**
   * The IdP left the groups out because there are too many (Entra ID: more than 200, signalled
   * by `_claim_names`). `groups` is then empty.
   */
  readonly groupsOverage: boolean;
  readonly idToken: string;
}

/**
 * A failed callback's code: the contract's OIDC login errors but `oidc_unavailable` (discovery).
 */
export type OidcErrorCode = Exclude<LoginErrorCode, "oidc_unavailable">;

/** A failed login callback. `detail` is a library or OAuth error code, safe to log. */
export class OidcLoginError extends Error {
  readonly code: OidcErrorCode;
  readonly detail: string | undefined;

  constructor(code: OidcErrorCode, detail?: string) {
    super(`OIDC login failed: ${code}${detail ? ` (${detail})` : ""}`);
    this.name = "OidcLoginError";
    this.code = code;
    this.detail = detail;
  }
}

export interface OidcClient {
  readonly provider: OidcProvider;
  /** The authorization URL to redirect to, and the checks to keep until the callback. */
  startLogin(returnTo: string, now?: Date): Promise<{ url: URL; pending: PendingLogin }>;
  /**
   * Validates the authorization response (the callback's query), redeems the code with the PKCE
   * verifier and validates the ID token (signature, issuer, audience, expiry, nonce). Throws an
   * {@link OidcLoginError}.
   */
  finishLogin(
    query: URLSearchParams,
    pending: PendingLogin,
    log: { warn(object: object, message: string): void },
  ): Promise<OidcIdentity>;
  /** The IdP's logout URL (RP-initiated logout), or `null` if it has none. */
  endSessionUrl(idToken: string | null): Promise<URL | null>;
}

/** How long a started login stays valid. */
export const LOGIN_TIMEOUT_MS = 10 * 60 * 1000;
/** Longer ID tokens are not sent as `id_token_hint`: the logout URL would get too long. */
const MAX_ID_TOKEN_HINT_LENGTH = 4096;
const MAX_GROUPS = 1000;
const MAX_GROUP_LENGTH = 256;
const MAX_NAME_LENGTH = 256;

/** The canonical form of an issuer URL (users.provider), e.g. with `/` for an empty path. */
export function normalizeIssuer(issuer: string): string {
  return new URL(issuer).href;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A claim by exact name, else by dotted path (`realm_access.roles`); own properties only. */
function claimAt(claims: Record<string, unknown>, path: string): unknown {
  if (Object.hasOwn(claims, path)) return claims[path];
  let value: unknown = claims;
  for (const key of path.split(".")) {
    if (!isRecord(value) || !Object.hasOwn(value, key)) return undefined;
    value = value[key];
  }
  return value;
}

/**
 * The groups (or app roles) in `claims[path]`: an array of strings or a single string. Other
 * values are ignored; `undefined` if the claim is missing.
 */
export function readGroups(
  claims: Record<string, unknown>,
  path: string,
): readonly string[] | undefined {
  const value = claimAt(claims, path);
  if (value === undefined || value === null) return undefined;
  const values = Array.isArray(value) ? value : [value];
  const groups = values.filter(
    (group): group is string =>
      typeof group === "string" && group !== "" && group.length <= MAX_GROUP_LENGTH,
  );
  return [...new Set(groups)].sort().slice(0, MAX_GROUPS);
}

/** Entra ID's group overage: `_claim_names.groups` (code flow) or `hasgroups` (implicit flow). */
export function hasGroupsOverage(claims: Record<string, unknown>, path: string): boolean {
  const claimNames = claims._claim_names;
  const top = path.split(".")[0] ?? path;
  return (isRecord(claimNames) && Object.hasOwn(claimNames, top)) || claims.hasgroups === true;
}

function stringClaim(claims: Record<string, unknown>, name: string): string | null {
  const value = claims[name];
  return typeof value === "string" && value.trim() !== ""
    ? value.trim().slice(0, MAX_NAME_LENGTH)
    : null;
}

/**
 * A claim that vouches for something: true for `true`, or the text `"true"` some IdPs send; any
 * other value is `false`, an absent claim `null`.
 */
function booleanClaim(claims: Record<string, unknown>, name: string): boolean | null {
  const value = claims[name];
  if (value === undefined) return null;
  return value === true || value === "true";
}

function errorDetail(error: unknown): string | undefined {
  if (error instanceof client.AuthorizationResponseError) return error.error;
  if (error instanceof client.ResponseBodyError) return `${error.code}: ${error.error}`;
  if (typeof error === "object" && error !== null && "code" in error) {
    const { code } = error;
    if (typeof code === "string") return code;
  }
  return error instanceof Error ? error.name : undefined;
}

/**
 * The OIDC relying party (Authorization Code + PKCE with openid-client). Discovery happens on
 * the first login and is cached; a failed discovery is retried on the next login. Plain http is
 * allowed only for a loopback issuer (config.ts).
 *
 * ID token signatures are checked against the IdP's JWKS (cached by openid-client) although
 * OIDC lets a client rely on TLS for tokens from the token endpoint: a TLS-inspecting proxy or a
 * misrouted connection must not be able to forge a login.
 */
export function createOidcClient(config: OidcConfig): OidcClient {
  let configuration: Promise<client.Configuration> | undefined;
  const insecure = new URL(config.issuer).protocol === "http:";
  const extensions = [
    client.enableNonRepudiationChecks,
    ...(insecure ? [client.allowInsecureRequests] : []),
  ];

  const discover = (): Promise<client.Configuration> => {
    configuration ??= client
      .discovery(
        new URL(config.issuer),
        config.clientId,
        {
          ...(config.clientSecret === null ? {} : { client_secret: config.clientSecret }),
          redirect_uris: [config.redirectUrl],
          response_types: ["code"],
        },
        undefined,
        { execute: extensions, timeout: 10 },
      )
      .catch((error: unknown) => {
        configuration = undefined;
        throw error;
      });
    return configuration;
  };

  return {
    provider: config.provider,

    async startLogin(returnTo, now = new Date()) {
      const oidc = await discover();
      const codeVerifier = client.randomPKCECodeVerifier();
      const pending: PendingLogin = {
        state: client.randomState(),
        nonce: client.randomNonce(),
        codeVerifier,
        returnTo: safeReturnTo(returnTo),
        expiresAt: now.getTime() + LOGIN_TIMEOUT_MS,
      };
      const url = client.buildAuthorizationUrl(oidc, {
        redirect_uri: config.redirectUrl,
        scope: config.scopes.join(" "),
        code_challenge: await client.calculatePKCECodeChallenge(codeVerifier),
        code_challenge_method: "S256",
        state: pending.state,
        nonce: pending.nonce,
      });
      return { url, pending };
    },

    async finishLogin(query, pending, log) {
      // Checked here as well as by openid-client, to tell a stale or foreign login apart.
      if (query.get("state") !== pending.state) throw new OidcLoginError("oidc_state");
      let oidc: client.Configuration;
      let tokens: Awaited<ReturnType<typeof client.authorizationCodeGrant>>;
      try {
        oidc = await discover();
        // The redirect URL as registered; only the authorization response parameters come from
        // the request, so a spoofed Host header cannot change the redirect_uri.
        const currentUrl = new URL(config.redirectUrl);
        currentUrl.search = query.toString();
        tokens = await client.authorizationCodeGrant(oidc, currentUrl, {
          pkceCodeVerifier: pending.codeVerifier,
          expectedState: pending.state,
          expectedNonce: pending.nonce,
          idTokenExpected: true,
        });
      } catch (error) {
        if (error instanceof client.AuthorizationResponseError) {
          throw new OidcLoginError("oidc_denied", error.error);
        }
        throw new OidcLoginError("oidc_failed", errorDetail(error));
      }
      const claims = tokens.claims();
      if (!claims || tokens.id_token === undefined) {
        throw new OidcLoginError("oidc_failed", "missing_id_token");
      }

      let profile: Record<string, unknown> = claims;
      const groupsOverage = hasGroupsOverage(claims, config.groupsClaim);
      let groups = groupsOverage ? [] : readGroups(claims, config.groupsClaim);
      // Some IdPs put groups only into the userinfo response.
      if (groups === undefined && oidc.serverMetadata().userinfo_endpoint) {
        try {
          const userinfo = await client.fetchUserInfo(oidc, tokens.access_token, claims.sub);
          groups = readGroups(userinfo, config.groupsClaim);
          profile = { ...userinfo, ...claims };
        } catch (error) {
          log.warn({ detail: errorDetail(error) }, "oidc userinfo request failed");
        }
      }

      return {
        issuer: normalizeIssuer(claims.iss),
        subject: claims.sub,
        displayName: stringClaim(profile, "name") ?? stringClaim(profile, "preferred_username"),
        email: stringClaim(profile, "email"),
        emailVerified: booleanClaim(profile, "email_verified"),
        groups: groups ?? [],
        groupsOverage,
        idToken: tokens.id_token,
      };
    },

    async endSessionUrl(idToken) {
      const oidc = await discover();
      if (!oidc.serverMetadata().end_session_endpoint) return null;
      const parameters: Record<string, string> = {
        post_logout_redirect_uri: config.postLogoutRedirectUrl,
      };
      if (idToken !== null && idToken.length <= MAX_ID_TOKEN_HINT_LENGTH) {
        parameters.id_token_hint = idToken;
      }
      return client.buildEndSessionUrl(oidc, parameters);
    },
  };
}
