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
 * what that caller may do. Once that save went through and the page leaves, or the user confirms discarding the
 * work, nothing is left to hold: `release` lets the app ask who is signed in and adopt that
 * session, including changed grants.
 */
import type { Session } from "@c4visual/api-contract";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { sessionQuery, useSession } from "../../lib/api";
import { adoptSession, isUnauthenticated, probeSession } from "../../lib/auth";

export interface HeldSession {
  /** The session, or while there is none the last one the page had. */
  readonly session: Session | undefined;
  /** The page had a session and has none now: `session` is the last one. */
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

export function useHeldSession(): HeldSession {
  const query = useSession();
  const queryClient = useQueryClient();
  const last = useRef(query.data);
  if (query.data !== undefined) last.current = query.data;
  const lost = query.data === undefined && last.current !== undefined;
  // "Ended" holds while the query asks again after the next 401 (it clears its error meanwhile).
  const ended = useRef(false);
  if (!lost) ended.current = false;
  else if (isUnauthenticated(query.error)) ended.current = true;
  const check = useCallback(async () => {
    const found = await probeSession(queryClient);
    const previous = last.current;
    if (
      found === undefined ||
      previous === undefined ||
      found.user.id !== previous.user.id ||
      found.role !== previous.role
    )
      return false;
    // Set equality: ordering or duplicate entries do not change the effective scopes.
    const before = new Set(previous.departments);
    const after = new Set(found.departments);
    if (before.size !== after.size || ![...before].every((department) => after.has(department))) {
      return false;
    }
    adoptSession(queryClient, found);
    return true;
  }, [queryClient]);
  const release = useCallback(() => {
    if (queryClient.getQueryData(sessionQuery.queryKey) !== undefined) return;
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
  return { session: query.data ?? last.current, lost, ended: ended.current, check, release };
}
