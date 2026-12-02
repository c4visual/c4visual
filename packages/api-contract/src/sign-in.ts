/**
 * The web app's sign-in page, as the server sends browsers there: its path, its search
 * params, the OIDC login error codes and the one `returnTo` rule. The server's OIDC routes send a
 * failed login to it, logout and the IdP (the default post-logout URL) land on it, and the web
 * app reads its search with {@link readLoginPageSearch}. Both sides build on these, so a renamed
 * param or a new error code reaches both.
 */

/** The sign-in page of the web app. */
export const LOGIN_PAGE_PATH = "/login";

/** The search param names of the sign-in page. */
export const LOGIN_PAGE_PARAMS = {
  /** App-relative href to open after login ({@link safeReturnTo}). */
  returnTo: "returnTo",
  /** Why the last login failed: an OIDC login error code ({@link OIDC_LOGIN_ERRORS}). */
  error: "error",
  /** `local`: show the local admin form even when OIDC is configured (first setup, break-glass). */
  method: "method",
  /** `true`: the user has just signed out; no automatic redirect to the IdP. */
  signedOut: "signedOut",
} as const;

/**
 * Failed OIDC logins, as the server's OIDC routes report them in `/login?error=<code>`:
 * `oidc_unavailable` (discovery failed), `oidc_state` (no, expired or foreign login state),
 * `oidc_denied` (the IdP returned an error, e.g. the user cancelled) and `oidc_failed` (code
 * exchange or token validation failed). Append only: the web app shows a text per code.
 */
export const OIDC_LOGIN_ERRORS = [
  "oidc_unavailable",
  "oidc_state",
  "oidc_denied",
  "oidc_failed",
] as const;

export type OidcLoginError = (typeof OIDC_LOGIN_ERRORS)[number];

export function isOidcLoginError(value: unknown): value is OidcLoginError {
  return (OIDC_LOGIN_ERRORS as readonly unknown[]).includes(value);
}

/** The search of the sign-in page, read with {@link readLoginPageSearch}. */
export interface LoginPageSearch {
  /** App-relative href to open after login; the page passes it through {@link safeReturnTo}. */
  readonly returnTo?: string;
  /** Why the last login failed: an OIDC login error code, or another lower-case code. */
  readonly error?: string;
  /** Show the local admin form even when OIDC is configured. */
  readonly method?: "local";
  /** The user has just signed out: no automatic OIDC redirect. */
  readonly signedOut?: true;
}

/**
 * The sign-in page's search from parsed search params: `signedOut` as `true` or the text `true`
 * (a router may parse values as JSON), `error` as a lower-case code (letters and `_`, at most 64),
 * anything else left out.
 */
export function readLoginPageSearch(search: Readonly<Record<string, unknown>>): LoginPageSearch {
  const returnTo = search[LOGIN_PAGE_PARAMS.returnTo];
  const error = search[LOGIN_PAGE_PARAMS.error];
  const signedOut = search[LOGIN_PAGE_PARAMS.signedOut];
  return {
    returnTo: typeof returnTo === "string" ? returnTo : undefined,
    error: typeof error === "string" && /^[a-z_]{1,64}$/.test(error) ? error : undefined,
    method: search[LOGIN_PAGE_PARAMS.method] === "local" ? "local" : undefined,
    signedOut: signedOut === true || signedOut === "true" ? true : undefined,
  };
}

/**
 * The sign-in page's path with its search, in a fixed order (`error`, `returnTo`, `method`,
 * `signedOut`), values URL-encoded; `returnTo` passes through {@link safeReturnTo}.
 */
export function loginPageHref(search: LoginPageSearch = {}): string {
  const pairs: string[] = [];
  const add = (name: string, value: string) => pairs.push(`${name}=${encodeURIComponent(value)}`);
  if (search.error !== undefined) add(LOGIN_PAGE_PARAMS.error, search.error);
  if (search.returnTo !== undefined) add(LOGIN_PAGE_PARAMS.returnTo, safeReturnTo(search.returnTo));
  if (search.method !== undefined) add(LOGIN_PAGE_PARAMS.method, search.method);
  if (search.signedOut === true) add(LOGIN_PAGE_PARAMS.signedOut, "true");
  return pairs.length === 0 ? LOGIN_PAGE_PATH : `${LOGIN_PAGE_PATH}?${pairs.join("&")}`;
}

/**
 * The sign-in page after a sign-out (`/login?signedOut=true`): it says so and waits for a click
 * instead of sending the browser to the IdP again. The server's default post-logout redirect.
 */
export const SIGNED_OUT_PAGE = loginPageHref({ signedOut: true });

/** Longer `returnTo` values are dropped. */
const MAX_RETURN_TO_LENGTH = 2048;

/**
 * `value` if it is an app-relative path (`/r/main/landscape?x=1`), else `/`. Guards against open
 * redirects: no scheme, no `//host`, no backslashes or control characters, at most
 * {@link MAX_RETURN_TO_LENGTH} characters. Never the sign-in page itself: with single sign-on,
 * landing there after a login would start the next login.
 */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== "string" || value.length > MAX_RETURN_TO_LENGTH) return "/";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting them is the point
  if (!value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(value)) {
    return "/";
  }
  const path = value.split(/[?#]/, 1)[0] ?? "";
  if (path === LOGIN_PAGE_PATH || path.startsWith(`${LOGIN_PAGE_PATH}/`)) return "/";
  return value;
}
