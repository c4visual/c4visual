import { LOGIN_PAGE_PATH, type WorkspaceResponse } from "@c4visual/api-contract";
import { useBlocker } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Drafts } from "../../lib/drafts";
import { type SignOutGuard, useSignOutGuard } from "../../lib/drafts-context";
import { draftOf, type FoundDraft, findDraft } from "./editor-drafts";
import { hasChanges, type WorkingCopyStore } from "./working-copy-store";

/**
 * What the page opens with: `pending` while the drafts are looked up, `none` (with
 * whether this browser keeps drafts at all), `restored` (a draft on the ref's commit, applied to
 * the loaded files), or `stale` (a draft on an older commit): it opens on its own base, writable,
 * under the "Stand geändert" dialog, which carries it over to the ref's commit.
 */
export type DraftMode =
  | { readonly kind: "pending" }
  | { readonly kind: "none"; readonly available: boolean }
  | { readonly kind: "restored"; readonly found: FoundDraft }
  | { readonly kind: "stale"; readonly found: FoundDraft };

const PENDING: DraftMode = { kind: "pending" };
const OFF: DraftMode = { kind: "none", available: false };

/**
 * The draft mode of `ref` for `user`, decided once per user and ref when the ref's files are
 * there (`head`): a later commit of the ref (someone else's save) does not turn a restored draft
 * stale. `enabled` is false where the editor reads only: no drafts are looked up there.
 * `dropStale` removes a stale draft, so the ref's commit opens as usual (its own commit could not
 * be loaded).
 */
export function useDraftMode(options: {
  readonly drafts: Drafts;
  readonly user: string | undefined;
  readonly ref: string;
  readonly head: WorkspaceResponse | undefined;
  readonly enabled: boolean;
}): { readonly mode: DraftMode; readonly dropStale: () => void } {
  const { drafts, user, ref, enabled } = options;
  const [state, setState] = useState<{ readonly key: string; readonly mode: DraftMode }>();
  const key = JSON.stringify([user, ref]);
  const decided = state?.key === key;
  const headCommit = options.head?.commit;
  const loaded = options.head !== undefined;
  useEffect(() => {
    if (!enabled || user === undefined || !loaded || decided) return;
    let live = true;
    void drafts.list(user, ref).then((list) => {
      if (!live) return;
      const found = list === undefined ? undefined : findDraft(list, headCommit ?? null);
      let mode: DraftMode;
      if (found === undefined) mode = { kind: "none", available: list !== undefined };
      else if (found.kind === "current" || headCommit == null) mode = { kind: "restored", found };
      else mode = { kind: "stale", found };
      setState({ key, mode });
    });
    return () => {
      live = false;
    };
  }, [drafts, user, ref, key, loaded, headCommit, enabled, decided]);
  const dropStale = useCallback(() => {
    if (user === undefined) return;
    void drafts.replace(user, ref, undefined);
    setState({ key, mode: { kind: "none", available: true } });
  }, [drafts, user, ref, key]);
  const mode = !enabled || user === undefined ? OFF : decided ? state.mode : PENDING;
  return { mode, dropStale };
}

/** How long edits wait before they are written: one write per half second while typing. */
const WRITE_DELAY = 500;

/**
 * Keeps the working copy's unsaved work as the user's draft of its ref: written half a second
 * after an edit (and at once when the page goes away, or the editor turns to another ref or user:
 * each ref keeps its own latest draft), removed as soon as nothing is unsaved (saved, discarded).
 * `enabled` is false where the editor reads only. A stale draft is written again too: on its own
 * commit until the "Stand geändert" dialog carries it over, then on the ref's head.
 * `kept`: whether the last write worked (the leave dialog's wording).
 * `stop` drops a pending write and writes nothing more (a sign-out, which removes the drafts).
 * `replaced`: another tab of this browser replaced or removed the draft of this ref
 * while this tab had unsaved work of it, since this tab last wrote it, and no write of this tab
 * was pending (which would win again); it
 * ends with this tab's next write, so with the next edit or `keepHere`, which writes the working
 * copy's work as the draft at once.
 */
export function useDraftAutosave(options: {
  readonly drafts: Drafts;
  readonly user: string | undefined;
  readonly store: WorkingCopyStore | undefined;
  readonly enabled: boolean;
}): {
  readonly kept: boolean;
  readonly stop: () => void;
  readonly replaced: boolean;
  readonly keepHere: () => void;
} {
  const { drafts, user, store, enabled } = options;
  const [kept, setKept] = useState(true);
  // The user and ref (`draftKey`) whose draft another tab replaced since this tab wrote it.
  const [replaced, setReplaced] = useState<string>();
  const next = useRef<{ readonly user: string; readonly store: WorkingCopyStore }>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stopped = useRef(false);
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const target = next.current;
    if (target === undefined || stopped.current) return;
    next.current = undefined;
    const draft = draftOf(target.user, target.store, new Date());
    const key = draftKey(target.user, target.store.ref);
    void drafts.replace(target.user, target.store.ref, draft).then((written) => {
      setKept(written);
      if (written) setReplaced((current) => (current === key ? undefined : current));
    });
  }, [drafts]);
  const ref = store?.ref;
  const latest = useRef(store);
  latest.current = store;
  useEffect(() => {
    if (!enabled || user === undefined || ref === undefined) return;
    const key = draftKey(user, ref);
    return drafts.watch(user, ref, () => {
      // Without unsaved work here, nothing of this tab was replaced: its next edit writes anew.
      const current = latest.current;
      if (current?.ref !== ref || !hasChanges(current)) return;
      // A write of this tab is still to come: it replaces the other tab's again.
      const pending = next.current;
      if (timer.current !== undefined && pending?.user === user && pending.store.ref === ref) {
        return;
      }
      setReplaced(key);
    });
  }, [drafts, enabled, user, ref]);
  const keepHere = useCallback(() => {
    const current = latest.current;
    if (user === undefined || current === undefined) return;
    next.current = { user, store: current };
    flush();
  }, [user, flush]);
  useEffect(() => {
    // The page stays mounted across a ref switch: a pending write of another ref or
    // user goes at once, before the next working copy takes the one pending slot, and so does one
    // left while the hook is off (the next ref's drafts still looked up, or it reads only).
    const pending = next.current;
    const live = enabled && user !== undefined && store !== undefined;
    if (
      pending !== undefined &&
      (!live || pending.user !== user || pending.store.ref !== store.ref)
    ) {
      flush();
    }
    if (!live) return;
    next.current = { user, store };
    if (!hasChanges(store)) flush();
    else timer.current ??= setTimeout(flush, WRITE_DELAY);
  }, [enabled, user, store, flush]);
  useEffect(() => {
    globalThis.addEventListener("pagehide", flush);
    return () => {
      globalThis.removeEventListener("pagehide", flush);
      flush();
    };
  }, [flush]);
  const stop = useCallback(() => {
    stopped.current = true;
    next.current = undefined;
    clearTimeout(timer.current);
    timer.current = undefined;
  }, []);
  const live = enabled && user !== undefined && ref !== undefined;
  return {
    kept: enabled && kept,
    stop,
    replaced: live && replaced === draftKey(user, ref),
    keepHere,
  };
}

/** Which user's draft of which ref, as one string. */
function draftKey(user: string, ref: string): string {
  return JSON.stringify([user, ref]);
}

/** The parts of a location the leave guard reads. */
interface GuardLocation {
  readonly pathname: string;
  readonly search: unknown;
}

/**
 * Whether going from `current` to `next` leaves this ref's editor: another page or another ref.
 * Another file of the editor (`?file=`) stays. The sign-in page after an ended session is let
 * through: the draft keeps the work, and the sign-in comes back here (`returnTo`); a sign-out
 * (`signedOut`) is not, as it removes the drafts. (A sign-out asks before the session ends, through
 * the editor's `SignOutGuard`, and its navigation then passes every blocker.)
 */
export function leavesEditor(current: GuardLocation, next: GuardLocation): boolean {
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
      dirtyNow.current && !released.current && leavesEditor(args.current, args.next),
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
