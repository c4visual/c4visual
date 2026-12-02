import { z } from "zod";

/**
 * MCP sign-in with the company login ([ADR-0034](../../../docs/adr/0034-mcp-oauth.md)). The
 * authorization endpoint of C4visual's OAuth 2.1 server, `GET /oauth/authorize`, checks the MCP
 * client's request and sends the browser to the web app's consent page
 * `/oauth/consent?request=<the parameters>` ({@link encodeAuthorizationRequest}). The page hands
 * them to the server (`oauthAuthorization`), shows what it answers and sends the user's decision
 * (`decideOAuthAuthorization`); the server checks the request again then and answers where the
 * browser goes next. The browser goes to the client's redirect URI only then, after the signed-in
 * user's allow or deny: a request the server refuses before that is an error text on the
 * consent page ({@link OAUTH_REFUSALS}), never a redirect.
 */

/** The scopes an MCP client may get, in this order: `commit` adds nothing on `/mcp` (ADR-0024). */
export const OAUTH_SCOPES = ["read", "propose"] as const;

export const OAuthScope = z.enum(OAUTH_SCOPES);

export type OAuthScope = z.infer<typeof OAuthScope>;

const parameter = z.string().max(4096).optional();

/**
 * The authorization request's parameters (OAuth 2.1 §4.1.1, RFC 8707's `resource`), as the client
 * put them into the consent page's URL, strict: `/oauth/authorize` has already dropped the ones
 * OAuth says to ignore, so an unknown key here is `bad_request`. The server judges the values.
 */
export const OAuthAuthorizationQuery = z.strictObject({
  response_type: parameter,
  client_id: parameter,
  redirect_uri: parameter,
  code_challenge: parameter,
  code_challenge_method: parameter,
  state: parameter,
  scope: parameter,
  resource: parameter,
});

export type OAuthAuthorizationQuery = z.infer<typeof OAuthAuthorizationQuery>;

/** What the consent page asks the user to approve. */
export const OAuthConsent = z.object({
  status: z.literal("consent"),
  client: z.object({
    /** The client's own name from its registration, unverified; `null` if it gave none. */
    name: z.string().nullable(),
    /** Where the browser goes after the decision: the redirect URI's host, or its scheme. */
    redirectTarget: z.string(),
  }),
  /** What the connection may do: the requested scopes the user's role allows. Never empty. */
  scopes: z.array(OAuthScope).min(1),
});

export type OAuthConsent = z.infer<typeof OAuthConsent>;

/**
 * Answer of `decideOAuthAuthorization`: the browser goes to `redirectTo`, the client's redirect
 * URI with the code (allow) or `access_denied` (deny).
 */
export const OAuthRedirect = z.object({
  status: z.literal("redirect"),
  redirectTo: z.string().min(1),
});

export type OAuthRedirect = z.infer<typeof OAuthRedirect>;

/** Body of `decideOAuthAuthorization`: the request again, and the user's decision. */
export const OAuthDecisionRequest = OAuthAuthorizationQuery.extend({
  decision: z.enum(["allow", "deny"]),
});

export type OAuthDecisionRequest = z.infer<typeof OAuthDecisionRequest>;

/**
 * Why the server refuses an authorization request (`bad_request` `details.reason`, and the
 * consent page's `?error=`). Never with a redirect to the client: clients register
 * anonymously, so a redirect before the user's decision would send anyone's browser to any
 * registered URL (RFC 9700 §4.11.2 allows telling the user instead).
 *
 * - `invalid_client`, `invalid_redirect_uri`: an unknown client, or a redirect URI it did not
 *   register.
 * - `unsupported_response_type`: `response_type` is not `code`.
 * - `invalid_request`: no PKCE `code_challenge`, a method other than `S256`, a repeated
 *   parameter or a request too long for the consent page's URL.
 * - `invalid_target`: `resource` names neither the MCP endpoint nor the server.
 * - `invalid_scope`: the user's role allows none of the requested scopes.
 */
export const OAUTH_REFUSALS = [
  "invalid_client",
  "invalid_redirect_uri",
  "unsupported_response_type",
  "invalid_request",
  "invalid_target",
  "invalid_scope",
] as const;

export const OAuthRefusal = z.enum(OAUTH_REFUSALS);

export type OAuthRefusal = z.infer<typeof OAuthRefusal>;

/** `details` of the `bad_request` of an authorization request the server refuses. */
export const OAuthRefusedDetails = z.object({ reason: OAuthRefusal });

export type OAuthRefusedDetails = z.infer<typeof OAuthRefusedDetails>;

/** The longest `request` of the consent page's URL (the sign-in's `returnTo` holds 2048). */
export const MAX_ENCODED_AUTHORIZATION_REQUEST = 1800;

const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** `text` (ASCII only) as unpadded base64url. */
function toBase64Url(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i += 3) {
    const a = text.charCodeAt(i);
    const b = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
    const c = i + 2 < text.length ? text.charCodeAt(i + 2) : 0;
    const bits = (a << 16) | (b << 8) | c;
    const chars = Math.min(4, Math.ceil(((text.length - i) * 8) / 6));
    for (let k = 0; k < chars; k++) out += BASE64URL[(bits >> (18 - 6 * k)) & 63];
  }
  return out;
}

/** Unpadded base64url back to its ASCII text; `null` for anything else. */
function fromBase64Url(value: string): string | null {
  if (value.length % 4 === 1) return null;
  let out = "";
  for (let i = 0; i < value.length; i += 4) {
    const group = value.slice(i, i + 4);
    let bits = 0;
    for (let k = 0; k < 4; k++) {
      const index = k < group.length ? BASE64URL.indexOf(group.charAt(k)) : 0;
      if (index === -1) return null;
      bits = (bits << 6) | index;
    }
    const bytes = group.length - 1;
    for (let k = 0; k < bytes; k++) {
      const byte = (bits >> (16 - 8 * k)) & 255;
      if (byte > 127) return null;
      out += String.fromCharCode(byte);
    }
  }
  return out;
}

/**
 * The consent page's `request` parameter: the authorization request's parameters as base64url
 * JSON (non-ASCII characters as `\u` escapes, so the text is ASCII), so they reach the page
 * exactly as the client sent them (the web app's router would read a bare `state=123` as a
 * number). `null` if it is longer than {@link MAX_ENCODED_AUTHORIZATION_REQUEST}.
 */
export function encodeAuthorizationRequest(query: OAuthAuthorizationQuery): string | null {
  const json = JSON.stringify(query).replace(
    /[\u007f-\uffff]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
  const encoded = toBase64Url(json);
  return encoded.length > MAX_ENCODED_AUTHORIZATION_REQUEST ? null : encoded;
}

/** The parameters of a consent page's `request`, or `null` if it is none. */
export function decodeAuthorizationRequest(value: unknown): OAuthAuthorizationQuery | null {
  if (typeof value !== "string" || value.length > MAX_ENCODED_AUTHORIZATION_REQUEST) return null;
  const json = fromBase64Url(value);
  if (json === null) return null;
  try {
    const parsed = OAuthAuthorizationQuery.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
