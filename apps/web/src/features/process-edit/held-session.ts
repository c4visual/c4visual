/**
 * The session the process editor works with. A session that ends while the page is open
 * (after `C4V_SESSION_TTL_HOURS`, or an admin's "Sitzungen beenden") empties the session query
 * (`lib/query-client.ts`), and a page that read its role from the query alone turned read-only:
 * the modeler unmounted and the drawing was gone, under a note about a missing permission. The
 * page holds on to the last session it had instead, so the modeler, the links and the save bar
 * stay as they are; this only shapes the UI, the server still decides (invariant 8). The process
 * editor keeps no draft, so the work must stay on screen until it is saved.
 *
 * While the session is lost, the hook asks again who is signed in when the window gets the focus
 * back or shows again, and when the page asks (`check`, before a save): the user signed in again
 * in another tab of this browser. The same user's new session with the same role and department
 * grant set becomes the app's session (`adoptSession`), and the page goes on as before. Another
 * user's session or changed grants are not taken over: they might close the editor over the
 * unsaved work; every save still goes to the server as the current caller, and the server decides
 * what that caller may do. That holds whichever way such a session reaches the session query
 * (a route guard's read, a refetch when the network is back): once the page holds a lost session,
 * only an equivalent one ends the hold. Once that save went through and the page leaves, or the
 * user confirms discarding the work, nothing is left to hold: `release` lets the app ask who is
 * signed in and adopt that session, including changed grants.
 */
import type { Session } from "@c4visual/api-contract";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useReducer, useRef } from "react";
import { sessionQuery, useSession } from "../../lib/api";
import { adoptSession, isUnauthenticated, probeSession } from "../../lib/auth";

export interface HeldSession {
  /** The session, or while the page holds a lost one the last one it had. */
  readonly session: Session | undefined;
  /**
   * The page had a session and lost it: `session` is the last one, until an equivalent session is
   * back (same user, role and department grant set) or the page lets go (`release`).
   */
  readonly lost: boolean;
  /** The server said the session ended (401), until there is one again: the page says so. */
  readonly ended: boolean;
  /** Asks who is signed in now; true with the same user and permission grants. */
  readonly check: () => Promise<boolean>;
  /**
   * The work was saved before leaving, or explicitly discarded: while the session is lost, the
   * app asks who is signed in and takes that session and its grants (`lib/query-client.ts` reset).
   */
  readonly release: () => void;
}

/** Whether `next` grants what `previous` did: the same user, role and department grant set. */
export function sameGrants(previous: Session, next: Session): boolean {
  if (next.user.id !== previous.user.id || next.role !== previous.role) return false;
  // Set equality: ordering or duplicate entries do not change the effective scopes.
  const before = new Set(previous.departments);
  const after = new Set(next.departments);
  return before.size === after.size && [...before].every((department) => after.has(department));
}

/**
 * `work`: the page holds unsaved work (read on every render). While it does, a session with other
 * grants is not taken over even when the query gets it without a 401 in between (a refetch that
 * answers with the same user's reduced role, or another user signed in in another tab): the page
 * holds the last session as it does after a loss, until an equivalent one is back or `release`.
 */
export function useHeldSession(work: { readonly current: boolean }): HeldSession {
  const query = useSession();
  const queryClient = useQueryClient();
  const last = useRef(query.data);
  // The page lost its session (or got one with other grants under unsaved work) and holds `last`:
  // only an equivalent session, or `release`, ends it.
  const holding = useRef(false);
  // Released: the next session the query gets is the page's, whoever it is.
  const released = useRef(false);
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  if (query.data === undefined) {
    if (last.current !== undefined && !released.current) holding.current = true;
  } else if (last.current !== undefined && !sameGrants(last.current, query.data)) {
    if (!holding.current && (!work.current || released.current)) {
      last.current = query.data;
      released.current = false;
    } else holding.current = true;
  } else {
    last.current = query.data;
    holding.current = false;
    released.current = false;
  }
  const lost = holding.current || (query.data === undefined && last.current !== undefined);
  // "Ended" holds while the query asks again after the next 401 (it clears its error meanwhile).
  const ended = useRef(false);
  if (!lost) ended.current = false;
  else if (isUnauthenticated(query.error)) ended.current = true;
  const check = useCallback(async () => {
    const found = await probeSession(queryClient);
    const previous = last.current;
    if (found === undefined || previous === undefined || !sameGrants(previous, found)) return false;
    adoptSession(queryClient, found);
    return true;
  }, [queryClient]);
  const release = useCallback(() => {
    if (!holding.current) return;
    holding.current = false;
    released.current = true;
    // The session the query has now (someone signed in meanwhile) is the page's from here on.
    const current = queryClient.getQueryData(sessionQuery.queryKey);
    if (current !== undefined) {
      last.current = current;
      rerender();
      return;
    }
    void queryClient.resetQueries({ queryKey: sessionQuery.queryKey });
  }, [queryClient]);
  useEffect(() => {
    if (!lost) return;
    const onReturn = () => {
      if (document.visibilityState !== "hidden") void check();
    };
    globalThis.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      globalThis.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [lost, check]);
  return { session: lost ? last.current : query.data, lost, ended: ended.current, check, release };
}
