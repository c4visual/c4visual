// A browser login through the app and the mock provider (mock-oidc-provider.ts), for the tests
// that drive the server with `app.inject`.

import type { FastifyInstance } from "fastify";
import { expect } from "vitest";

export interface OidcLoginResult {
  /** The callback's response (a redirect). */
  readonly response: Awaited<ReturnType<FastifyInstance["inject"]>>;
  /** Where the IdP sent the browser back to (the callback URL with code and state). */
  readonly callbackUrl: URL;
  /** The new session's `Cookie` header, or `null` if the login failed. */
  readonly cookie: string | null;
}

/** The login redirect of the app: the IdP's authorization URL and the state cookie. */
export async function startOidcLogin(
  app: FastifyInstance,
  options: { readonly returnTo?: string; readonly cookie?: string } = {},
): Promise<{ readonly authorizationUrl: string; readonly stateCookie: string }> {
  const query = options.returnTo ? `?returnTo=${encodeURIComponent(options.returnTo)}` : "";
  const start = await app.inject({
    method: "GET",
    url: `/api/v1/auth/oidc/login${query}`,
    ...(options.cookie ? { headers: { cookie: options.cookie } } : {}),
  });
  expect(start.statusCode, start.body).toBe(302);
  const state = start.cookies.find((cookie) => cookie.name === "c4v_oidc");
  if (!state) throw new Error("login set no state cookie");
  return {
    authorizationUrl: start.headers.location ?? "",
    stateCookie: `${state.name}=${state.value}`,
  };
}

/** The app's callback for the IdP's redirect back, carrying the state cookie. */
export async function finishOidcLogin(
  app: FastifyInstance,
  callbackUrl: URL,
  cookies: readonly (string | undefined)[],
): Promise<OidcLoginResult> {
  const response = await app.inject({
    method: "GET",
    url: `${callbackUrl.pathname}${callbackUrl.search}`,
    headers: { cookie: cookies.filter(Boolean).join("; ") },
  });
  const session = response.cookies.find((cookie) => cookie.name === "c4v_session" && cookie.value);
  return {
    response,
    callbackUrl,
    cookie: session ? `${session.name}=${session.value}` : null,
  };
}

/**
 * Runs a browser login through the app and the mock provider: the app's login redirect, the
 * provider's authorization redirect and the app's callback, carrying the state cookie.
 */
export async function oidcLogin(
  app: FastifyInstance,
  options: { readonly returnTo?: string; readonly cookie?: string } = {},
): Promise<OidcLoginResult> {
  const { authorizationUrl, stateCookie } = await startOidcLogin(app, options);
  const authorization = await fetch(authorizationUrl, { redirect: "manual" });
  expect(authorization.status).toBe(302);
  const callbackUrl = new URL(authorization.headers.get("location") ?? "");
  return finishOidcLogin(app, callbackUrl, [stateCookie, options.cookie]);
}
