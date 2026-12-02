/**
 * Unsaved work across the reload that switches Monaco's language (Monaco reads its UI strings
 * while its modules load, so only a reload changes them). Kept in `sessionStorage` of this tab
 * for exactly one reload: `takeStash` removes it. Storage can throw (privacy modes), so a failed
 * write means the reload button does not reload (`stashForReload` returns false) and a failed
 * read is "nothing stashed". The lasting drafts (`editor-drafts.ts`) keep the work
 * across other reloads too; the stash is exact (written right before the reload) and works
 * without them.
 */
import { STORAGE_PREFIX } from "../../preferences/storage";
import { readStoreChanges } from "./editor-drafts";
import { type StoreChanges, storeChanges, type WorkingCopyStore } from "./working-copy-store";

const KEY = `${STORAGE_PREFIX}editor.reload`;

interface Stash {
  readonly ref: string;
  readonly base: string | null;
  readonly changes: StoreChanges;
}

const NOTHING: StoreChanges = { upsert: [], delete: [], moves: [], renamedKeys: [] };

/** Stashes the working copy's unsaved work; false if the browser refused to store it. */
export function stashForReload(store: WorkingCopyStore): boolean {
  const stash: Stash = { ref: store.ref, base: store.base, changes: storeChanges(store) };
  try {
    globalThis.sessionStorage.setItem(KEY, JSON.stringify(stash));
    return true;
  } catch {
    return false;
  }
}

/** The stashed work for `ref` at `base`, once; a stash of another ref or commit is dropped. */
export function takeStash(ref: string, base: string | null): StoreChanges {
  try {
    const raw = globalThis.sessionStorage.getItem(KEY);
    if (raw === null) return NOTHING;
    globalThis.sessionStorage.removeItem(KEY);
    const stash = JSON.parse(raw) as Partial<Stash>;
    if (stash.ref !== ref || stash.base !== base) return NOTHING;
    return readStoreChanges(stash.changes) ?? NOTHING;
  } catch {
    return NOTHING;
  }
}
