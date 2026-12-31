/**
 * Sign-in and sign-out against the server's login flows (apps/server, ADR-0008): the user name
 * and password login (`ROUTES.login`: the local bootstrap admin or a local account of ADR-0038,
 * whose first sign-in sets a new password, `ROUTES.loginWithNewPassword`) and OIDC, a browser redirect through `ROUTES.oidcLogin`
 * (`?returnTo=…`) that comes back to `returnTo`, or after a failure to `/login?error=<code>`.
 * The routes, the sign-in page's path and search and `safeReturnTo` come from
 * `@c4visual/api-contract`, which the server builds its redirects from, too.
 */
import {
  type AuthMethods,
  LOGIN_PAGE_PATH,
  type LogoutResponse,
  ROUTES,
  routeUrl,
  type Session,
  safeReturnTo,
} from "@c4visual/api-contract";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { redirect, useRouter } from "@tanstack/react-router";
import { ApiRequestError, authMethodsQuery, callApi, sessionQuery } from "./api";
import type { Drafts } from "./drafts";
import { type SignOutGuard, useDrafts, useSignOutGuardSlot } from "./drafts-context";

/** Where the browser goes to sign in with OIDC and come back to `returnTo`. */
export function oidcLoginUrl(oidc: NonNullable<AuthMethods["oidc"]>, returnTo: string): string {
  const { path } = ROUTES.oidcLogin;
  // Only a same-origin API path is followed, whatever the answer says.
  const base = /^\/api\/[A-Za-z0-9/_-]*$/.test(oidc.loginUrl) ? oidc.loginUrl : path;
  // The contract's query (`?returnTo=…`), behind the path the server named.
  const url = routeUrl(ROUTES.oidcLogin, { query: { returnTo: safeReturnTo(returnTo) } });
  return `${base}${url.slice(path.length)}`;
}

/**
 * Leaving the SPA: the automatic OIDC redirect, the IdP's end-session page and the editor's
 * reload into another language, and the sign-in page on a page somebody has used. An object, so tests can replace its methods (jsdom does not
 * navigate).
 */
export const browserNavigation = {
  /** Replaces the current history entry, so Back does not land on the redirecting page again. */
  replace(url: string): void {
    window.location.replace(url);
  },
  assign(url: string): void {
    window.location.assign(url);
  },
  reload(): void {
    window.location.reload();
  },
};

export { authMethodsQuery };

const used = new WeakSet<QueryClient>();

/**
 * Whether somebody was signed in on this page. The form of the sign-in page never shows on such a page (#1063): whatever goes on in it, a loop of requests, a kept file, an answer that is still to
 * come, would go on for the next person, and a request carries the session of now. So the sign-in page is loaded anew first ({@link loadSignIn}), and only a page nobody has used takes a sign-in.
 */
export const isUsedPage = (queryClient: QueryClient): boolean => used.has(queryClient);

/** Leaves this page for good. The browser may bring it back out of its memory („Zurück“) with all that went on in it: then it loads itself anew. */
export function leaveForGood(leave: () => void): void {
  window.addEventListener("pageshow", ({ persisted }) => {
    if (persisted) browserNavigation.reload();
  });
  leave();
}

/** Waits for the drafts in this browser, but not for ever: a storage that never answers must keep nobody from signing out or in. */
const settled = (drafts: Promise<unknown>, atMostMs: number) =>
  Promise.race([drafts, new Promise((resolve) => setTimeout(resolve, atMostMs))]);

/** Loads the sign-in page anew at `href`, once the page before it has put its drafts away: a read waits for the writes before it. `signal`: nobody wants it any more. */
export async function loadSignIn(
  drafts: Drafts,
  href: string,
  signal?: AbortSignal,
): Promise<void> {
  await settled(drafts.list(""), 1000);
  if (signal?.aborted) return;
  leaveForGood(() => browserNavigation.replace(href));
}

export function useAuthMethods() {
  return useQuery(authMethodsQuery);
}

export function isUnauthenticated(error: unknown): boolean {
  return error instanceof ApiRequestError && error.code === "unauthenticated";
}

export function isForbidden(error: unknown): boolean {
  return error instanceof ApiRequestError && error.code === "forbidden";
}

/**
 * What the session guard found: `granted` (signed in with a role), or `forbidden` (signed in
 * without a role: identity.role is null, or a legacy read answers 403), for which the layout shows the no-access page.
 */
export type SessionAccess = "granted" | "forbidden";

/**
 * `beforeLoad` of every page that needs a session: waits for it, and without one (401) opens the
 * sign-in page, which returns to `href` afterwards. Identity role:null (or a legacy 403) is an expected
 * answer, not an error: it resolves to `forbidden`, so no error boundary catches (and React does
 * not report) it. Other failures (an unreachable server) go to the route's error component.
 */
export async function requireSession(
  queryClient: QueryClient,
  href: string,
): Promise<SessionAccess> {
  try {
    const session = await queryClient.ensureQueryData(sessionQuery);
    used.add(queryClient);
    return session.role === null ? "forbidden" : "granted";
  } catch (error) {
    if (isUnauthenticated(error)) {
      throw redirect({
        to: LOGIN_PAGE_PATH,
        search: { returnTo: safeReturnTo(href) },
        replace: true,
      });
    }
    if (isForbidden(error)) {
      used.add(queryClient);
      return "forbidden";
    }
    throw error;
  }
}

/**
 * Asks once more who is signed in, after the session ended on a page that stays open with unsaved
 * work (the process editor): the user may have signed in again in another tab of this
 * browser. A query of its own beside `sessionQuery` (same key prefix, so its 401 is no second
 * "session ended", `lib/query-client.ts`): a refetch of `sessionQuery` itself would clear its
 * error while it runs, and the layout would open the sign-in again when it fails. The caller
 * decides what a new session means (`adoptSession`). `undefined`: still no session, or no answer.
 */
export async function probeSession(queryClient: QueryClient): Promise<Session | undefined> {
  return (await signedInNow(queryClient).catch(() => null)) ?? undefined;
}

/**
 * Who is signed in now, asked before something goes out in a person's name: `null` for nobody.
 * Rejects without an answer.
 */
export async function signedInNow(queryClient: QueryClient): Promise<Session | null> {
  try {
    return await queryClient.fetchQuery({
      queryKey: [...sessionQuery.queryKey, "probe"],
      queryFn: () => callApi(ROUTES.identitySession),
      staleTime: 0,
      gcTime: 0,
      retry: false,
    });
  } catch (error) {
    if (isUnauthenticated(error)) return null;
    throw error;
  }
}

/** The session a probe found (`probeSession`) is the app's session again: no page shows "ended". */
export function adoptSession(queryClient: QueryClient, session: Session): void {
  queryClient.setQueryData(sessionQuery.queryKey, session);
}

/** Identity-scoped pages admit signed-in accounts without inventing a workspace role. */
export async function requireIdentity(queryClient: QueryClient, href: string): Promise<void> {
  try {
    await queryClient.ensureQueryData(sessionQuery);
    used.add(queryClient);
  } catch (error) {
    if (isUnauthenticated(error))
      throw redirect({
        to: LOGIN_PAGE_PATH,
        search: { returnTo: safeReturnTo(href) },
        replace: true,
      });
    throw error;
  }
}

/** Query keys that survive a change of user: the login methods and the session itself. */
const KEPT_QUERIES: ReadonlySet<unknown> = new Set([
  authMethodsQuery.queryKey[0],
  sessionQuery.queryKey[0],
]);

/** Drops the cached answers of the previous user (everything but {@link KEPT_QUERIES}). */
function dropUserQueries(queryClient: QueryClient): void {
  queryClient.removeQueries({ predicate: (query) => !KEPT_QUERIES.has(query.queryKey[0]) });
}

/**
 * The login answered 200, but the next request carried no session: the browser did not keep the
 * session cookie. That is a server set up for https (`C4V_PUBLIC_URL`, a `Secure` cookie) opened
 * over plain http on another host than this machine.
 */
export class SessionNotKeptError extends Error {
  override readonly name = "SessionNotKeptError";

  constructor() {
    super("The browser did not keep the session");
  }
}

/**
 * Local admin login. After the login it reads the session once: that read proves the
 * browser kept the cookie (else `SessionNotKeptError`, and the form says why instead of coming
 * back empty), and it brings the workspace language, which the login answer goes without.
 * On success the cache holds the new session and nothing of an earlier user, so the page the user
 * returns to needs no extra round trip.
 */
export function useLocalLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    gcTime: 0,
    mutationFn: async (body: { readonly username: string; readonly password: string }) => {
      const session = await callApi(ROUTES.login, { body });
      try {
        return { session: await callApi(ROUTES.identitySession), complete: true };
      } catch (error) {
        if (isUnauthenticated(error)) throw new SessionNotKeptError();
        // Any other failure of the read (a passing network error): the login itself stands.
        return { session, complete: false };
      }
    },
    onSuccess: ({ session, complete }) => {
      dropUserQueries(queryClient);
      queryClient.setQueryData(sessionQuery.queryKey, session);
      // Without the read, the workspace language is still missing: the next read brings it.
      if (!complete) void queryClient.invalidateQueries({ queryKey: sessionQuery.queryKey });
    },
  });
}

/**
 * "Neues Passwort festlegen": uses the same kept-cookie proof as an ordinary login.
 */
export function useLoginWithNewPassword() {
  const queryClient = useQueryClient();
  return useMutation({
    gcTime: 0,
    mutationFn: async (body: {
      readonly username: string;
      readonly password: string;
      readonly newPassword: string;
    }) => {
      const session = await callApi(ROUTES.loginWithNewPassword, { body });
      try {
        return { session: await callApi(ROUTES.identitySession), complete: true };
      } catch (error) {
        if (isUnauthenticated(error)) throw new SessionNotKeptError();
        return { session, complete: false };
      }
    },
    onSuccess: ({ session, complete }) => {
      dropUserQueries(queryClient);
      queryClient.setQueryData(sessionQuery.queryKey, session);
      if (!complete) void queryClient.invalidateQueries({ queryKey: sessionQuery.queryKey });
    },
  });
}

/** What a sign-out came to: the user chose to stay, or the session ended with `answer`. */
type SignOutResult =
  | { readonly stayed: true }
  | {
      readonly stayed: false;
      readonly answer: LogoutResponse;
      readonly guard: SignOutGuard | undefined;
    };

/**
 * Sign-out: a page with unsaved work (the editor) asks first (its `SignOutGuard`); staying keeps
 * the session, the drafts and everything else. Then it ends the session, the page is released (no
 * more draft writes, no second question from the leave guards), and it either ends the IdP
 * session (OIDC) or shows the sign-in page, and forgets the user: the user's editor drafts in this
 * browser are removed, cached answers are dropped and the session query is reset.
 * That happens after leaving the page, so its queries do not refetch without a session. The IdP's
 * page is another site: the drafts go before the browser leaves. Without one the sign-in page is loaded anew ({@link isUsedPage}).
 */
export function useLogout() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const drafts = useDrafts();
  const guards = useSignOutGuardSlot();
  return useMutation({
    mutationFn: async (): Promise<SignOutResult> => {
      const guard = guards.current;
      if (guard !== undefined && !(await guard.confirm())) return { stayed: true };
      try {
        return { stayed: false, answer: await callApi(ROUTES.logout), guard };
      } catch (error) {
        guard?.failed?.();
        throw error;
      }
    },
    onSuccess: async (result) => {
      if (result.stayed) return;
      const { answer } = result;
      result.guard?.release();
      const user = queryClient.getQueryData(sessionQuery.queryKey)?.user.id;
      // Leave both guarded shells before clearing their session; otherwise their 401 handling
      // can start a new sign-in and cancel the pending IdP end-session navigation.
      await router.navigate({
        to: LOGIN_PAGE_PATH,
        search: { signedOut: true },
        replace: true,
        ignoreBlocker: true,
      });
      if (user !== undefined) await settled(drafts.forget(user), 5000);
      dropUserQueries(queryClient);
      // Empty at once. The read that follows is not waited for: a server that does not answer it would leave the person signed in at the IdP.
      void queryClient.resetQueries({ queryKey: sessionQuery.queryKey });
      if (answer === undefined) return loadSignIn(drafts, router.state.location.href);
      leaveForGood(() => browserNavigation.assign(answer.endSessionUrl));
    },
  });
}
