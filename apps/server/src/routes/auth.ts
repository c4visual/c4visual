import {
  ROUTES as API,
  type Area,
  EndSessionUrl,
  type PublicDemoLinks,
  passwordProblem,
  type Session,
} from "@c4visual/api-contract";
import type { Locale } from "@c4visual/i18n";
import type { OrgKey } from "@c4visual/model";
import { eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { livePrincipalOf, requireAuth } from "../auth/access.ts";
import { clientKey } from "../auth/client-key.ts";
import type { SessionCookie } from "../auth/cookie.ts";
import type { AuthContext } from "../auth/grants.ts";
import {
  type Credentials,
  LOCAL_ACCOUNT_PROVIDER,
  type LoginOutcome,
  replacePassword,
  signInLocalAccount,
} from "../auth/local-accounts.ts";
import { type LocalAdmin, upsertLocalAdmin } from "../auth/local-admin.ts";
import {
  createFailedLoginAudit,
  type FailedLoginAuditSchedule,
  LOGIN_FAILED_AUDIT_MS,
} from "../auth/login-audit.ts";
import type { LoginThrottle } from "../auth/login-throttle.ts";
import type { OidcClient } from "../auth/oidc.ts";
import { checkedCredentials, passwordWork } from "../auth/password-work.ts";
import { PUBLIC_DEMO_SESSION_TTL_HOURS, type PublicDemoAccess } from "../auth/public-demo.ts";
import {
  createSession,
  deleteExpiredSessions,
  deleteSession,
  endUserSessions,
  resolveSession,
} from "../auth/sessions.ts";
import type { Database } from "../db/client.ts";
import { users } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import { isLoopbackHost } from "../loopback.ts";
import type { Stopping } from "../stopping.ts";
import { buildInfo } from "../version.ts";
import { type RecordAudit, recordAuditSafely } from "../write/audit.ts";
import { addContractRoute } from "./descriptors.ts";
import { invalidPassword } from "./local-accounts.ts";

export interface AuthRouteDependencies {
  readonly stopping: Stopping;
  readonly db: Database;
  readonly cookie: SessionCookie;
  readonly localAdmin: LocalAdmin | null;
  /**
   * The one check of a user name and password (ADR-0038): the bootstrap admin or a local
   * account, one scrypt run per attempt.
   */
  readonly credentials: Credentials;
  readonly loginThrottle: LoginThrottle;
  /** Local accounts are on (`C4V_LOCAL_ACCOUNTS`): the sign-in methods say so. */
  readonly localAccounts: boolean;
  readonly oidc: OidcClient | null;
  readonly sessionTtlHours: number;
  /**
   * Clock of a new session's expiry: the access control's (`deps.now`), which checks it.
   * Default: the system clock.
   */
  readonly now?: () => Date;
  /** The session's `aiAvailable` and `aiUses`, read with every answer. */
  readonly aiState: () => Promise<SessionAi>;
  /** The session's `areasOff` (ADR-0055), read with every answer. */
  readonly areasOff: () => Promise<readonly Area[]>;
  /** `C4V_GIT_HTTP` (ADR-0024), the session's `gitHttp`. */
  readonly gitHttp: boolean;
  /** Installation MCP OAuth discovery/sign-in is enabled, never an authorization grant. */
  readonly mcpOAuth?: boolean;
  /** Email notifications are configured (ADR-0036), the session's `mail`. Default: off. */
  readonly mail?: boolean;
  /** `defaultLocale` of `c4visual.json` on `main` (ADR-0011), `undefined` when it sets none. */
  readonly workspaceLocale: () => Promise<Locale | undefined>;
  /** `C4V_PUBLIC_URL`, the session's `publicUrl` unless it is this machine's own. */
  readonly publicUrl: string;
  /** The public demo (ADR-0037): its visitor and the limits of new visitor sessions. Absent: off. */
  readonly publicDemo?: PublicDemoAccess | null;
  /**
   * What the public demo's banner links (ADR-0037 amendment 2026-12-20), the session's and the sign-in
   * methods' `publicDemoLinks`. Absent: nothing.
   */
  readonly publicDemoLinks?: () => PublicDemoLinks | null;
  /** The audit port of the sign-ins: `login`, and `login-failed` once a minute. */
  readonly recordAudit: RecordAudit;
  /**
   * Whether the session cookie is `Secure` (`C4V_PUBLIC_URL` is https): a login over plain http
   * then sets a cookie the browser drops, which the route logs.
   */
  readonly secureCookie: boolean;
  /**
   * How long failed sign-ins are collected into one `login-failed` event. Default:
   * {@link LOGIN_FAILED_AUDIT_MS}.
   */
  readonly failedLoginAuditMs?: number;
  /** Internal audit-only scheduler for deterministic tests. */
  readonly failedLoginAuditSchedule?: FailedLoginAuditSchedule;
}

type SessionAi = Pick<Session, "aiAvailable" | "aiUses">;

const linksOf = (deps: Pick<AuthRouteDependencies, "publicDemo" | "publicDemoLinks">) => {
  const publicDemoLinks = deps.publicDemo ? deps.publicDemoLinks?.() : undefined;
  return publicDemoLinks ? { publicDemoLinks } : {};
};

/**
 * The API's `Session`: departments as org keys (`einkauf` → `org:einkauf`). The workspace
 * language with `locale` and only for a caller with a role: it is workspace content, and a
 * roleless account gains no workspace access. The login answer goes without it, so a login reads
 * nothing from git; the app has it from its next session read.
 */
async function describeSession(
  deps: Pick<
    AuthRouteDependencies,
    | "db"
    | "gitHttp"
    | "mcpOAuth"
    | "mail"
    | "workspaceLocale"
    | "publicUrl"
    | "publicDemo"
    | "publicDemoLinks"
    | "areasOff"
  >,
  auth: AuthContext,
  ai: SessionAi,
  locale: boolean,
): Promise<Session> {
  const [user] = await deps.db
    .select({ displayName: users.displayName, provider: users.provider })
    .from(users)
    .where(eq(users.id, auth.userId));
  const defaultLocale = locale && auth.role !== null ? await deps.workspaceLocale() : undefined;
  // A public demo shows everything there is.
  const areasOff = auth.role === null || deps.publicDemo ? [] : await deps.areasOff();
  return {
    user: { id: auth.userId, displayName: user?.displayName ?? null },
    role: auth.role,
    ...ai,
    build: buildInfo(),
    gitHttp: deps.gitHttp,
    mcpOAuth: deps.mcpOAuth === true,
    ...(deps.mail === true ? { mail: true } : {}),
    departments: auth.departments.map((department): OrgKey => `org:${department}`),
    ...(defaultLocale === undefined ? {} : { defaultLocale }),
    ...(auth.role === null || isLoopbackHost(new URL(deps.publicUrl).hostname)
      ? {}
      : { publicUrl: new URL(deps.publicUrl).origin }),
    ...(auth.visitor === true ? { visitor: true } : {}),
    ...(deps.publicDemo ? { publicDemo: true } : {}),
    ...linksOf(deps),
    // Only a local account changes its password in the app (Konto · Passwort ändern).
    ...(user?.provider === LOCAL_ACCOUNT_PROVIDER ? { localAccount: true } : {}),
    ...(areasOff.length === 0 ? {} : { areasOff: [...areasOff] }),
  };
}

/**
 * Starts a new session for `userId` and sets its cookie. A login always starts a new session (no
 * session fixation): the caller's previous session is deleted. Records the sign-in in the audit
 * log (`login` with its `method`); `method` `null` is no sign-in and records nothing
 * (the public demo's anonymous visitor, ADR-0037: nothing about a visitor is stored).
 */
export async function beginSession(
  request: FastifyRequest,
  reply: FastifyReply,
  deps: SessionDependencies,
  userId: string,
  method: "local" | "oidc" | null,
  idToken: string | null = null,
): Promise<AuthContext> {
  const opened = await openSession(deps.db, request, deps, userId, idToken);
  return finishSession(request, reply, deps, userId, method, opened);
}

type SessionDependencies = Pick<
  AuthRouteDependencies,
  "db" | "cookie" | "sessionTtlHours" | "now" | "recordAudit"
>;

interface OpenedSession {
  readonly token: string;
  readonly expiresAt: Date;
  readonly auth: AuthContext;
}

/**
 * The database part of {@link beginSession} on `db` (a sign-in's own transaction, see
 * `signInLocalAccount`): the caller's previous session deleted, the new one stored and read back.
 */
async function openSession(
  db: Database,
  request: FastifyRequest,
  deps: SessionDependencies,
  userId: string,
  idToken: string | null,
): Promise<OpenedSession> {
  const previous = deps.cookie.read(request);
  if (previous !== null) await deleteSession(db, previous);
  const now = deps.now ?? (() => new Date());
  await deleteExpiredSessions(db, now());
  const session = await createSession(
    db,
    { userId, ttlHours: deps.sessionTtlHours, idToken },
    now(),
  );
  const auth = await resolveSession(db, session.token, now);
  if (auth === null) throw new Error("new session not found");
  return { ...session, auth };
}

/** The rest of {@link beginSession} once the session is stored: its cookie and the audit. */
async function finishSession(
  request: FastifyRequest,
  reply: FastifyReply,
  deps: SessionDependencies,
  userId: string,
  method: "local" | "oidc" | null,
  opened: OpenedSession,
): Promise<AuthContext> {
  const { auth } = opened;
  deps.cookie.set(reply, opened.token, opened.expiresAt);
  // The audit log's sign-in: who and how, no address. A failed record never fails a login.
  if (method !== null) {
    await recordAuditSafely(
      deps.recordAudit,
      { type: "login", actor: { userId, tokenId: null, transport: "rest" }, method },
      request.log,
      { userId },
    );
  }
  return auth;
}

/**
 * Whether the login came from a page opened over plain http on a host other than this machine: a
 * `Secure` cookie set for it is dropped by the browser (loopback counts as secure). Read from
 * `Origin`, which a proxy does not rewrite.
 */
function plainHttpOrigin(origin: string | undefined): boolean {
  if (origin === undefined) return false;
  try {
    const url = new URL(origin);
    return url.protocol === "http:" && !isLoopbackHost(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Login methods, the user name and password login (the local bootstrap admin, or a local account
 * of ADR-0038), logout (RP-initiated at the IdP for OIDC sessions) and the current session, all
 * contract routes. OIDC login itself is in routes/oidc.ts.
 */
export function registerAuthRoutes(app: FastifyInstance, deps: AuthRouteDependencies): void {
  const { db, cookie, localAdmin, oidc, credentials } = deps;
  const now = deps.now ?? (() => new Date());
  const failedLogins = createFailedLoginAudit(
    (count) =>
      recordAuditSafely(
        deps.recordAudit,
        { type: "login-failed", actor: null, method: "local", count },
        app.log,
      ),
    deps.failedLoginAuditMs ?? LOGIN_FAILED_AUDIT_MS,
    deps.failedLoginAuditSchedule,
  );
  deps.stopping.service("failed logins", () => failedLogins.flush());

  addContractRoute(app, API.authMethods, async () => ({
    local: localAdmin !== null,
    // ADR-0038: the sign-in page then shows the user name and password form for everyone.
    ...(deps.localAccounts ? { localAccounts: true } : {}),
    oidc: oidc === null ? null : { provider: oidc.provider, loginUrl: API.oidcLogin.path },
    // ADR-0037: the app then asks for a visitor session instead of opening the sign-in.
    ...(deps.publicDemo ? { publicDemo: true } : {}),
    ...linksOf(deps),
  }));

  const refused = (request: FastifyRequest) => {
    request.log.warn({ clientAddress: request.ip }, "local login failed");
    failedLogins.failed();
    return new ApiProblem("invalid_credentials", "Unknown user or wrong password");
  };

  /**
   * A public demo's sign-in is open to everyone who finds it (ADR-0037): attempts are limited
   * before the password is checked, right or wrong.
   */
  const limitPublicDemo = (request: FastifyRequest, reply: FastifyReply): void => {
    if (!deps.publicDemo) return;
    for (const [limit, key] of [
      [deps.publicDemo.logins, clientKey(request.ip)],
      [deps.publicDemo.loginsTotal, "all"],
    ] as const) {
      if (limit.take(key)) continue;
      reply.header("retry-after", limit.retryAfterSeconds());
      throw new ApiProblem("rate_limited", "Too many sign-in attempts; try again in a minute");
    }
  };

  /**
   * The one password check of a sign-in (ADR-0038): the admin's hash, an account's or a stand-in,
   * one scrypt run. Both sign-in routes call it and nothing else verifies a sign-in's password,
   * so the login throttle has this one call to wrap.
   */
  const checkCredentials = (
    request: FastifyRequest,
    reply: FastifyReply,
    username: string,
    password: string,
  ): Promise<LoginOutcome> =>
    checkedCredentials(deps.loginThrottle, request, reply, () =>
      credentials.verify(username, password),
    );

  /**
   * The session of a local account whose password was checked against `account.passwordHash`:
   * `null` when a disable, a reset or a password change came in since (`signInLocalAccount`).
   */
  const beginLocalAccountSession = async (
    request: FastifyRequest,
    reply: FastifyReply,
    account: { readonly userId: string; readonly passwordHash: string },
  ): Promise<AuthContext | null> => {
    const opened = await signInLocalAccount(db, account, now(), (tx) =>
      openSession(tx, request, deps, account.userId, null),
    );
    if (opened === null) {
      request.log.warn({ userId: account.userId }, "local login refused: the account changed");
      return null;
    }
    return finishSession(request, reply, deps, account.userId, "local", opened);
  };

  /** A password sign-in just set a cookie its page's browser drops ({@link plainHttpOrigin}). */
  const warnDroppedCookie = (request: FastifyRequest, userId: string): void => {
    if (!deps.secureCookie || !plainHttpOrigin(request.headers.origin)) return;
    request.log.warn(
      { userId },
      "local login over plain http: the browser drops the Secure session cookie; open the app at its https address (C4V_PUBLIC_URL)",
    );
  };

  addContractRoute(app, API.login, async ({ body }, request, reply) => {
    // Neither a local admin nor local accounts: nothing to guess and no scrypt to run.
    if (localAdmin === null && !deps.localAccounts) throw refused(request);
    if (localAdmin !== null) limitPublicDemo(request, reply);
    const outcome = await checkCredentials(request, reply, body.username, body.password);
    if (outcome.kind === "refused") throw refused(request);
    if (outcome.kind === "admin") {
      if (localAdmin === null) throw refused(request);
      const userId = await upsertLocalAdmin(db, localAdmin.username);
      const auth = await beginSession(request, reply, deps, userId, "local");
      request.log.info({ userId }, "local admin logged in");
      warnDroppedCookie(request, auth.userId);
      return describeSession(deps, auth, await deps.aiState(), false);
    }
    if (outcome.mustChangePassword) {
      // A one-time password starts no session: the person sets their own first.
      request.log.info(
        { userId: outcome.userId },
        "local login: one-time password, change required",
      );
      throw new ApiProblem(
        "password_change_required",
        "This is a one-time password: set a new password to sign in",
      );
    }
    const auth = await beginLocalAccountSession(request, reply, outcome);
    if (auth === null) throw refused(request);
    request.log.info({ userId: outcome.userId }, "local account logged in");
    warnDroppedCookie(request, auth.userId);
    return describeSession(deps, auth, await deps.aiState(), false);
  });

  // "Neues Passwort festlegen": the sign-in of an account with the password that replaces its
  // (one-time) password. The same check as the login, then the rules, then the session.
  addContractRoute(app, API.loginWithNewPassword, async ({ body }, request, reply) => {
    // A public demo (which never has local accounts) limits the attempts here as on `login`.
    limitPublicDemo(request, reply);
    // Without local accounts nobody has a password to replace here: no scrypt to run.
    if (!deps.localAccounts) throw refused(request);
    const outcome = await checkCredentials(request, reply, body.username, body.password);
    // The bootstrap admin's password is the environment's: nothing to replace here.
    if (outcome.kind !== "account") throw refused(request);
    const problem = passwordProblem(body.newPassword, outcome.username, body.password);
    if (problem !== undefined) throw invalidPassword(problem);
    const hash = await passwordWork(deps.loginThrottle, request, reply, () =>
      credentials.hash(body.newPassword),
    );
    if (!(await replacePassword(db, outcome.userId, outcome.passwordHash, hash, now()))) {
      throw refused(request);
    }
    // Logins opened with the replaced password end; the new session starts below, while the
    // account still has the new password and is enabled.
    await endUserSessions(db, outcome.userId);
    const auth = await beginLocalAccountSession(request, reply, {
      userId: outcome.userId,
      passwordHash: hash,
    });
    if (auth === null) throw refused(request);
    request.log.info({ userId: outcome.userId }, "local account set a new password and logged in");
    await recordAuditSafely(
      deps.recordAudit,
      {
        type: "local-account",
        actor: { userId: outcome.userId, tokenId: null, transport: "rest" },
        action: "password-change",
        userId: outcome.userId,
        username: outcome.username,
      },
      request.log,
      { userId: outcome.userId, action: "password-change" },
    );
    warnDroppedCookie(request, auth.userId);
    return describeSession(deps, auth, await deps.aiState(), false);
  });

  // 204 for local sessions; for an OIDC session at an IdP with an end_session_endpoint, 200 with
  // { endSessionUrl } for the browser to navigate to (RP-initiated logout). `undefined` is the 204.
  addContractRoute(app, API.logout, async (_input, request, reply) => {
    const token = cookie.read(request);
    const deleted = token === null ? null : await deleteSession(db, token);
    // Only a cookie the request carried is cleared: an answer to a request without one sets none.
    if (request.cookies[cookie.name] !== undefined) cookie.clear(reply);
    if (deleted === null) return undefined;
    request.log.info({ userId: deleted.userId }, "logged out");
    if (deleted.idToken === null || oidc === null) return undefined;
    try {
      const url = await oidc.endSessionUrl(deleted.idToken);
      if (url !== null) {
        // The IdP's discovered end_session_endpoint is not bound to the issuer rule: an answer the
        // contract refuses would fail the web's sign-out, so it ends here like one without (204).
        if (EndSessionUrl.safeParse(url.href).success) return { endSessionUrl: url.href };
        request.log.warn("oidc end session URL refused");
      }
    } catch (error) {
      const detail = error instanceof Error ? error.name : undefined;
      request.log.warn({ detail }, "oidc end session URL unavailable");
    }
    return undefined;
  });

  addContractRoute(app, API.identitySession, async (_input, request, reply) => {
    reply.header("cache-control", "no-store");
    const available = await deps.aiState();
    const { defaultLocale, publicUrl, ...described } = await describeSession(
      deps,
      requireAuth(request),
      available,
      true,
    );
    // Last async boundary: logout/expiry/role withdrawal during settings or name reads wins.
    const principal = await livePrincipalOf(request, db, undefined, deps.now);
    if (principal === null) throw new ApiProblem("unauthenticated", "Login session ended");
    return {
      ...described,
      role: principal.role,
      departments: principal.departments.map((id) => `org:${id}` as const),
      // A role withdrawn meanwhile takes the workspace language with it.
      ...(principal.role === null || defaultLocale === undefined ? {} : { defaultLocale }),
      ...(principal.role === null || publicUrl === undefined ? {} : { publicUrl }),
    };
  });

  addContractRoute(app, API.session, async (_input, request) =>
    describeSession(deps, requireAuth(request), await deps.aiState(), true),
  );

  // The public demo (ADR-0037): a session of the shared visitor, without credentials. A real
  // session of a real viewer, so every later request goes through access control like any other;
  // nothing about the visitor is stored (no address, no user agent: the row is a token hash, the
  // shared user and the expiry). 404 when the install is no public demo.
  const publicDemo = deps.publicDemo ?? null;
  addContractRoute(app, API.publicDemoSession, async (_input, request, reply) => {
    const visitorId = publicDemo?.visitorId() ?? null;
    if (publicDemo === null || visitorId === null) {
      throw new ApiProblem("not_found", "This install is no public demo");
    }
    reply.header("cache-control", "no-store");
    const now = deps.now ?? (() => new Date());
    // A live session (the visitor's, or the local admin's) is kept: no row per page load.
    const token = cookie.read(request);
    const live = token === null ? null : await resolveSession(db, token, now);
    if (live !== null) {
      const auth: AuthContext = live.userId === visitorId ? { ...live, visitor: true } : live;
      return describeSession(deps, auth, await deps.aiState(), true);
    }
    for (const [limit, key] of [
      [publicDemo.sessions, clientKey(request.ip)],
      [publicDemo.sessionsTotal, "all"],
    ] as const) {
      if (limit.take(key)) continue;
      reply.header("retry-after", limit.retryAfterSeconds());
      throw new ApiProblem("rate_limited", "Too many new visitor sessions; try again in a minute");
    }
    const auth = await beginSession(
      request,
      reply,
      {
        db,
        cookie,
        sessionTtlHours: PUBLIC_DEMO_SESSION_TTL_HOURS,
        recordAudit: deps.recordAudit,
        ...(deps.now ? { now: deps.now } : {}),
      },
      visitorId,
      // An anonymous visitor's session is no sign-in: not audited.
      null,
    );
    return describeSession(deps, { ...auth, visitor: true }, await deps.aiState(), true);
  });
}
