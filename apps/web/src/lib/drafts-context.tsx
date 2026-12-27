import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { browserDrafts, type Drafts } from "./drafts";

const DraftsContext = createContext<Drafts | undefined>(undefined);

/**
 * What a page with unsaved work registers so a sign-out asks before the session ends (the
 * editor): `confirm` asks the user (true: sign out); `release` follows once the
 * session has ended, so the page writes no draft and asks nothing more while the app forgets the
 * user and leaves. `failed` follows instead when the server did not end the session: the page stays.
 */
export interface SignOutGuard {
  readonly confirm: () => Promise<boolean>;
  readonly release: () => void;
  readonly failed?: () => void;
}

/** The registered guard: one page at a time registers one. */
export interface SignOutGuardSlot {
  current: SignOutGuard | undefined;
}

const DEFAULT_SLOT: SignOutGuardSlot = { current: undefined };

const SignOutGuardContext = createContext<SignOutGuardSlot>(DEFAULT_SLOT);

/**
 * Hands `drafts` to the app; without one, the app uses this browser's (`browserDrafts`). Also
 * holds the sign-out guard of the page that has unsaved work.
 */
export function DraftsProvider(props: {
  readonly drafts: Drafts | undefined;
  readonly children: ReactNode;
}) {
  const [slot] = useState<SignOutGuardSlot>(() => ({ current: undefined }));
  return (
    <DraftsContext.Provider value={props.drafts}>
      <SignOutGuardContext.Provider value={slot}>{props.children}</SignOutGuardContext.Provider>
    </DraftsContext.Provider>
  );
}

/** The editor's lasting drafts (`lib/drafts.ts`). */
export function useDrafts(): Drafts {
  return useContext(DraftsContext) ?? browserDrafts();
}

/** The slot sign-out (`useLogout`) reads the guard from. */
export function useSignOutGuardSlot(): SignOutGuardSlot {
  return useContext(SignOutGuardContext);
}

/** Registers `guard` while it is defined (a stable object; a new one replaces the old). */
export function useSignOutGuard(guard: SignOutGuard | undefined): void {
  const slot = useSignOutGuardSlot();
  useEffect(() => {
    if (guard === undefined) return;
    slot.current = guard;
    return () => {
      if (slot.current === guard) slot.current = undefined;
    };
  }, [slot, guard]);
}
