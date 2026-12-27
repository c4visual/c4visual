/**
 * Asks before unsaved work is left: the Expert editor and the writing page of a document, whose drafts in this browser
 * keep the work (`lib/drafts.ts`).
 */
import { LOGIN_PAGE_PATH } from "@c4visual/api-contract";
import { useBlocker } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type SignOutGuard, useSignOutGuard } from "./drafts-context";

/** The parts of a location the leave guard reads. */
interface GuardLocation {
  readonly pathname: string;
  readonly search: unknown;
}

/**
 * Whether going from `current` to `next` leaves the page of the unsaved work: another page or another ref.
 * Another search on it (the editor's `?file=`) stays. The sign-in page after an ended session is let
 * through: the draft keeps the work, and the sign-in comes back here (`returnTo`); a sign-out
 * (`signedOut`) is not, as it removes the drafts. (A sign-out asks before the session ends, through
 * the page's `SignOutGuard`, and its navigation then passes every blocker.)
 */
export function leavesPage(current: GuardLocation, next: GuardLocation): boolean {
  if (next.pathname === current.pathname) return false;
  if (next.pathname !== LOGIN_PAGE_PATH) return true;
  const search = next.search as { readonly signedOut?: unknown } | undefined;
  return search?.signedOut === true;
}

/** What the leave dialog shows: whether the user signs out (which removes the drafts). */
export interface LeaveRequest {
  readonly signOut: boolean;
  readonly proceed: () => void;
  readonly stay: () => void;
}

/**
 * Leave guards while `dirty` (unsaved work): the browser asks before a reload, closing the tab or
 * leaving the app (`beforeunload`; a listener of its own rather than the router's, so it does not
 * depend on the kind of history), navigating away inside the app opens the page's leave dialog
 * (`request`), and so does signing out, before the session ends (a `SignOutGuard`: staying keeps
 * the session). Once the session has ended, the guard releases the page: `stopDrafts` drops the
 * pending draft write, and neither the blocker nor `beforeunload` asks again. `allowUnload` lets
 * one reload of the page's own through (the language reload, which stashes the work first).
 */
export function useLeaveGuard(
  dirty: boolean,
  stopDrafts: () => void,
): {
  readonly request: LeaveRequest | undefined;
  readonly allowUnload: () => void;
} {
  const dirtyNow = useRef(dirty);
  const unloading = useRef(false);
  const released = useRef(false);
  const [signOut, setSignOut] = useState<LeaveRequest>();
  const guard = useMemo<SignOutGuard | undefined>(
    () =>
      dirty
        ? {
            confirm: () =>
              new Promise<boolean>((resolve) => {
                const answer = (proceed: boolean) => () => {
                  setSignOut(undefined);
                  resolve(proceed);
                };
                setSignOut({ signOut: true, proceed: answer(true), stay: answer(false) });
              }),
            release: () => {
              released.current = true;
              unloading.current = true;
              stopDrafts();
            },
          }
        : undefined,
    [dirty, stopDrafts],
  );
  useSignOutGuard(guard);
  useEffect(() => {
    dirtyNow.current = dirty;
  }, [dirty]);
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirtyNow.current || unloading.current) return;
      event.preventDefault();
      // Older browsers ask only when the event carries a return value.
      event.returnValue = "";
    };
    globalThis.addEventListener("beforeunload", onBeforeUnload);
    return () => globalThis.removeEventListener("beforeunload", onBeforeUnload);
  }, []);
  const shouldBlockFn = useCallback(
    (args: { readonly current: GuardLocation; readonly next: GuardLocation }) =>
      dirtyNow.current && !released.current && leavesPage(args.current, args.next),
    [],
  );
  const blocker = useBlocker({ shouldBlockFn, enableBeforeUnload: false, withResolver: true });
  const allowUnload = useCallback(() => {
    unloading.current = true;
  }, []);
  const request: LeaveRequest | undefined =
    blocker.status === "blocked"
      ? {
          signOut: (blocker.next.search as { readonly signedOut?: unknown }).signedOut === true,
          proceed: blocker.proceed,
          stay: blocker.reset,
        }
      : signOut;
  return { request, allowUnload };
}
