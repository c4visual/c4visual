/**
 * Unsaved work across the reload that switches Monaco's language (Monaco reads its UI strings
 * while its modules load, so only a reload changes them). Kept in `sessionStorage` of this tab
 * for exactly one reload: `takeStash` removes it. Storage can throw (privacy modes), so a failed
 * write means the reload button does not reload (`stashForReload` returns false) and a failed
 * read is "nothing stashed". The lasting drafts (`editor-drafts.ts`) keep the work
 * across other reloads too; the stash is exact (written right before the reload) and works
 * without them. Like a draft it belongs to one user: the reload may end on the sign-in page (an
 * expired session), and the work goes back only to the account that stashed it.
 */
import { STORAGE_PREFIX } from "../../preferences/storage";
import { readStoreChanges } from "./editor-drafts";
import { type StoreChanges, storeChanges, type WorkingCopyStore } from "./working-copy-store";

const KEY = `${STORAGE_PREFIX}editor.reload`;

interface Stash {
  readonly user: string;
  readonly ref: string;
  readonly base: string | null;
  readonly changes: StoreChanges;
}

const NOTHING: StoreChanges = { upsert: [], delete: [], moves: [], renamedKeys: [] };

/** Stashes `user`'s unsaved work in the working copy; false if the browser refused to store it. */
export function stashForReload(store: WorkingCopyStore, user: string): boolean {
  const stash: Stash = { user, ref: store.ref, base: store.base, changes: storeChanges(store) };
  try {
    globalThis.sessionStorage.setItem(KEY, JSON.stringify(stash));
    return true;
  } catch {
    return false;
  }
}

/**
 * The work `user` stashed for `ref` at `base`, once; a stash of another user, ref or commit is
 * dropped.
 */
export function takeStash(ref: string, base: string | null, user: string): StoreChanges {
  try {
    const raw = globalThis.sessionStorage.getItem(KEY);
    if (raw === null) return NOTHING;
    globalThis.sessionStorage.removeItem(KEY);
    const stash = JSON.parse(raw) as Partial<Stash>;
    if (stash.user !== user || stash.ref !== ref || stash.base !== base) return NOTHING;
    return readStoreChanges(stash.changes) ?? NOTHING;
  } catch {
    return NOTHING;
  }
}
