import {
  ROUTES as API,
  type OidcLoginError as LoginErrorCode,
  loginPageHref,
  safeReturnTo,
} from "@c4visual/api-contract";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { bindPendingInvitations } from "../ai/pending-invitations.ts";
import type { LoginStateCookie, SessionCookie } from "../auth/cookie.ts";
import { type OidcClient, OidcLoginError } from "../auth/oidc.ts";
import { upsertOidcUser } from "../auth/oidc-users.ts";
import { resolveSession } from "../auth/sessions.ts";
import type { Database } from "../db/client.ts";
import { ApiProblem } from "../errors.ts";
import { type RecordAudit, recordAuditSafely } from "../write/audit.ts";
import { beginSession } from "./auth.ts";
import { addContractRoute } from "./descriptors.ts";

export interface OidcRouteDependencies {
  readonly db: Database;
  readonly cookie: SessionCookie;
  readonly stateCookie: LoginStateCookie;
  readonly oidc: OidcClient | null;
  readonly sessionTtlHours: number;
  readonly publicUrl: string;
  /** Clock of a new session's expiry (`AuthRouteDependencies.now`). */
  readonly now?: () => Date;
  /** The audit port of the sign-in (`login`, method `oidc`). */
  readonly recordAudit: RecordAudit;
  /**
   * Binding pending interview invitations at a sign-in (ADR-0017, update 2026-12-10): whether
   * the assistant has a key, and how to cancel the local work of an interview that expired.
   */
  readonly interviews?: {
    readonly keyConfigured: boolean;
    readonly cancelLocal?: (id: string) => void;
  };
}

function queryString(url: string): string {
  const index = url.indexOf("?");
  return index === -1 ? "" : url.slice(index + 1);
}

/**
 * OIDC login (Authorization Code + PKCE), the contract's `oidcLogin` and `oidcCallback`. Both
 * routes are browser navigations: they answer with redirects, failures go to the web app's
 * sign-in page, `/login?error=<code>&returnTo=<path>` (`loginPageHref`: `returnTo` when the page
 * the user wanted is known, so that trying again, OIDC or the local admin, still leads there):
 * `oidc_unavailable` (discovery failed), `oidc_state` (no, expired or foreign login state; without
 * a login state there is no `returnTo`), `oidc_denied` (the IdP returned an error, e.g. the user
 * cancelled) or `oidc_failed` (code exchange or token validation failed).
 *
 * A callback without a matching login state (`oidc_state`) in a browser that already has a valid
 * session is no failure: it is an older sign-in's page (another tab, the back button, a second
 * click) after the browser signed in. It opens the app, at the pending login's `returnTo` when
 * the login state cookie was there, else at `/`, starts no session and shows no error.
 */
export function registerOidcRoutes(app: FastifyInstance, deps: OidcRouteDependencies): void {
  const { db, oidc, stateCookie } = deps;
  const base = deps.publicUrl.replace(/\/+$/, "");
  const failLogin = (reply: FastifyReply, error: LoginErrorCode, returnTo?: string) =>
    reply.redirect(`${base}${loginPageHref({ error, returnTo })}`, 302);
  const disabled = () => new ApiProblem("oidc_disabled", "OIDC login is not configured");
  const now = deps.now ?? (() => new Date());

  // A stale callback in a signed-in browser opens the app (never the query's `returnTo`): the
  // session lookup of the access hook (`resolveSession` on the session cookie, on its clock).
  const openAppIfSignedIn = async (
    request: FastifyRequest,
    reply: FastifyReply,
    returnTo: string | undefined,
  ): Promise<FastifyReply | null> => {
    const token = deps.cookie.read(request);
    const auth = token === null ? null : await resolveSession(db, token, now);
    if (auth === null) return null;
    request.log.info(
      { userId: auth.userId, code: "oidc_state" },
      "oidc callback with a stale login state in a signed-in browser: opening the app",
    );
    return reply.redirect(`${base}${safeReturnTo(returnTo)}`, 302);
  };

  // `?returnTo=/app/relative/path` (optional): where to land after a successful login.
  addContractRoute(app, API.oidcLogin, async ({ query }, request, reply) => {
    if (oidc === null) throw disabled();
    const returnTo = safeReturnTo(query.returnTo);
    let login: Awaited<ReturnType<OidcClient["startLogin"]>>;
    try {
      login = await oidc.startLogin(returnTo);
    } catch (error) {
      const detail = error instanceof Error ? error.name : undefined;
      request.log.error({ detail }, "oidc discovery failed");
      return failLogin(reply, "oidc_unavailable", returnTo);
    }
    stateCookie.set(reply, login.pending);
    return reply.redirect(login.url.href, 302);
  });

  // The query is the IdP's authorization response, read as it came (no contract schema).
  addContractRoute(app, API.oidcCallback, async (_input, request, reply) => {
    if (oidc === null) throw disabled();
    const pending = stateCookie.read(request);
    stateCookie.clear(reply);
    if (pending === null) {
      const signedIn = await openAppIfSignedIn(request, reply, undefined);
      if (signedIn !== null) return signedIn;
      request.log.warn({ code: "oidc_state" }, "oidc login failed");
      return failLogin(reply, "oidc_state");
    }

    let identity: Awaited<ReturnType<OidcClient["finishLogin"]>>;
    try {
      identity = await oidc.finishLogin(
        new URLSearchParams(queryString(request.url)),
        pending,
        request.log,
      );
    } catch (error) {
      if (!(error instanceof OidcLoginError)) throw error;
      if (error.code === "oidc_state") {
        const signedIn = await openAppIfSignedIn(request, reply, pending.returnTo);
        if (signedIn !== null) return signedIn;
      }
      request.log.warn({ code: error.code, detail: error.detail }, "oidc login failed");
      return failLogin(reply, error.code, pending.returnTo);
    }

    const userId = await upsertOidcUser(db, identity);
    await bindAtSignIn(request, deps, userId, identity);
    if (identity.groupsOverage) {
      request.log.warn(
        { userId },
        "oidc groups overage: the IdP sent no groups claim (too many groups); map app roles or " +
          "groups assigned to the application instead",
      );
    }
    await beginSession(request, reply, deps, userId, "oidc", identity.idToken);
    request.log.info({ userId, groups: identity.groups.length }, "oidc user logged in");
    return reply.redirect(`${base}${safeReturnTo(pending.returnTo)}`, 302);
  });
}

/**
 * Turns the person's pending interview invitations into ordinary ones (ADR-0017, update
 * 2026-12-10), one audit event each. A failure is logged and never fails the sign-in: the
 * invitations keep waiting for the next one.
 */
async function bindAtSignIn(
  request: FastifyRequest,
  deps: OidcRouteDependencies,
  userId: string,
  identity: { readonly email: string | null; readonly emailVerified: boolean | null },
): Promise<void> {
  if (deps.interviews === undefined) return;
  try {
    const bound = await bindPendingInvitations(deps.db, {
      userId,
      email: identity.email,
      emailVerified: identity.emailVerified,
      keyConfigured: deps.interviews.keyConfigured,
      now: deps.now ?? (() => new Date()),
      ...(deps.interviews.cancelLocal ? { cancelLocal: deps.interviews.cancelLocal } : {}),
    });
    for (const { pending, interview } of bound)
      await recordAuditSafely(
        deps.recordAudit,
        {
          type: "interview-pending",
          actor: { userId, tokenId: null, transport: "rest" },
          action: "bind",
          pendingId: pending.id,
          department: pending.department,
          userId,
          interviewId: interview.id,
        },
        request.log,
      );
    if (bound.length > 0)
      request.log.info({ userId, bound: bound.length }, "pending interview invitations bound");
  } catch (error) {
    request.log.error({ err: error, userId }, "binding pending interview invitations failed");
  }
}
