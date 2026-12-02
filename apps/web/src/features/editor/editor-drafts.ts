/**
 * The editor's lasting drafts, pure: what the page writes to this browser's drafts
 * (`lib/drafts.ts`) and how it reads them back. One draft per user and ref, written while the
 * working copy has unsaved work and removed once it has none (saved or discarded). A draft whose
 * base is still the ref's commit is restored; one whose base is older is stale: it opens on its
 * own base under the "Stand geändert" dialog, which carries it over.
 */
import type { StoredDraft } from "../../lib/drafts";
import {
  hasChanges,
  type StoreChanges,
  storeChanges,
  type WorkingCopyStore,
} from "./working-copy-store";

/** The draft of a working copy with unsaved work; `undefined` when it has none. */
export function draftOf(
  user: string,
  store: WorkingCopyStore,
  savedAt: Date,
): StoredDraft | undefined {
  if (!hasChanges(store)) return undefined;
  return {
    user,
    ref: store.ref,
    base: store.base,
    savedAt: savedAt.toISOString(),
    changes: storeChanges(store),
  };
}

function pairs(value: unknown): (readonly [string, string])[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (entry): entry is [string, string] =>
      Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "string",
  );
}

/**
 * Stored work read back (a draft, the reload stash): browser data from any version of the app,
 * so only entries of the right shape are kept; `undefined` for anything that is not changes.
 * What no longer fits the loaded files, an unsafe path included, `withChanges` drops.
 */
export function readStoreChanges(value: unknown): StoreChanges | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const changes = value as Partial<Record<keyof StoreChanges, unknown>>;
  return {
    upsert: pairs(changes.upsert),
    delete: Array.isArray(changes.delete)
      ? changes.delete.filter((path): path is string => typeof path === "string")
      : [],
    moves: pairs(changes.moves),
    renamedKeys: pairs(changes.renamedKeys),
  };
}

/** True when stored changes hold no work. */
export function isEmptyChanges(changes: StoreChanges): boolean {
  return (
    changes.upsert.length === 0 && changes.delete.length === 0 && changes.renamedKeys.length === 0
  );
}

/** How many files a draft changes: upserts and deletes, a move once. */
export function draftFileCount(changes: StoreChanges): number {
  return changes.upsert.length + changes.delete.length - changes.moves.length;
}

/** A draft found for the loaded ref: `current` on its commit, `stale` on an older one. */
export interface FoundDraft {
  readonly kind: "current" | "stale";
  readonly draft: StoredDraft;
  readonly changes: StoreChanges;
}

/**
 * The draft to open at `head`, the ref's loaded commit: the one on `head` (restored), else the
 * newest on another commit (stale). Drafts without work are left out, and so are drafts with a
 * base while the ref has no commit (an empty `main` cannot be what they changed).
 */
export function findDraft(
  drafts: readonly StoredDraft[],
  head: string | null,
): FoundDraft | undefined {
  const usable: FoundDraft[] = [];
  for (const draft of drafts) {
    const changes = readStoreChanges(draft.changes);
    if (changes === undefined || isEmptyChanges(changes)) continue;
    if (draft.base === head) return { kind: "current", draft, changes };
    if (head !== null) usable.push({ kind: "stale", draft, changes });
  }
  usable.sort((a, b) =>
    a.draft.savedAt < b.draft.savedAt ? 1 : a.draft.savedAt > b.draft.savedAt ? -1 : 0,
  );
  return usable[0];
}
