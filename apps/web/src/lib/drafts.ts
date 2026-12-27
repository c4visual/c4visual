/**
 * Lasting drafts of unsaved editor work in this browser: IndexedDB, keyed by user, ref
 * and base commit, one draft per user and ref. Storage can be missing or throw (private modes,
 * blocked site data, a full disk), so the app only sees the guarded `Drafts`: a failed read is
 * `undefined` ("this browser keeps no drafts"), a failed write is `false`. A draft is data from
 * the browser, so its `changes` are read back as untrusted (`readStoreChanges` in the editor).
 * Sign-out removes the user's drafts (`useLogout`). Server-side drafts are backlog. Two tabs on
 * one ref share the draft (the last write wins); each write tells the other tabs over a
 * `BroadcastChannel` per user and ref (`DraftSignal`), so the editor there can say so.
 */

/** One draft as stored: whose, of which ref, from which commit, when, and the work itself. */
export interface StoredDraft {
  /** `Session.user.id`. */
  readonly user: string;
  readonly ref: string;
  /** The commit the work started from; `null` for an empty `main`. */
  readonly base: string | null;
  /** When it was written (ISO 8601). */
  readonly savedAt: string;
  /** The unsaved work as the editor wrote it (`StoreChanges`); untrusted when read back. */
  readonly changes: unknown;
}

/** The storage behind `Drafts`: IndexedDB in the browser, a map in tests. Calls may reject. */
export interface DraftAdapter {
  /** The drafts of `user` at `ref`, or at every ref; any base. */
  list(user: string, ref?: string): Promise<StoredDraft[]>;
  /** Replaces every draft of `user` at `ref` with `draft`, in one step; none removes them. */
  replace(user: string, ref: string, draft: StoredDraft | undefined): Promise<void>;
  /** Removes every draft of `user`. */
  removeUser(user: string): Promise<void>;
}

/** What the app uses: never throws, never rejects. */
export interface Drafts {
  /** The drafts of `user` at `ref`, or all; `undefined` when this browser keeps none (no storage). */
  list(user: string, ref?: string): Promise<readonly StoredDraft[] | undefined>;
  /** False when the browser refused to store it. */
  replace(user: string, ref: string, draft: StoredDraft | undefined): Promise<boolean>;
  /** Removes every draft of `user` (sign-out); false when that failed. */
  forget(user: string): Promise<boolean>;
  /**
   * Calls `listener` when another tab of this browser replaced or removed the draft of `user` at
   * `ref`; returns what stops it. Nothing is heard without the browser's channels.
   */
  watch(user: string, ref: string, listener: () => void): () => void;
}

/** What `DraftSignal` uses of a `BroadcastChannel`; tests pass a fake. */
export interface DraftChannel {
  postMessage(message: unknown): void;
  addEventListener(type: "message", listener: () => void): void;
  removeEventListener(type: "message", listener: () => void): void;
  close(): void;
}

/**
 * Tells this browser's other tabs that a user's draft of a ref was replaced: one
 * channel per user and ref, named `c4v.editor.drafts ["<user>","<ref>"]`. A channel hears only
 * the others, never itself, so a tab watching a ref posts on the channel it listens to. The
 * message carries nothing; that a write happened is all it says (data from another tab is not
 * read). Never throws.
 */
export interface DraftSignal {
  /** Tells the other tabs that this tab replaced (or removed) the draft of `user` at `ref`. */
  post(user: string, ref: string): void;
  /** Calls `listener` when another tab posts for `user` at `ref`; returns what stops it. */
  watch(user: string, ref: string, listener: () => void): () => void;
}

/** No channels (no `BroadcastChannel`, the tests that leave it out): nothing is posted or heard. */
export const NO_DRAFT_SIGNAL: DraftSignal = {
  post() {},
  watch: () => () => {},
};

/** The prefix of the channels' names; the user and ref follow as a JSON array. */
export const DRAFT_CHANNEL = "c4v.editor.drafts";

/** The message a write posts: what it is is all that counts. */
const REPLACED = { type: "replaced" } as const;

/**
 * A `DraftSignal` on the channels `open` makes (`new BroadcastChannel(name)` in the browser). A
 * watched ref keeps its channel open while anyone listens; a post for a ref nobody here watches
 * opens one for the message and closes it again.
 */
export function channelDraftSignal(open: (name: string) => DraftChannel): DraftSignal {
  interface Watched {
    readonly channel: DraftChannel;
    readonly listeners: Set<() => void>;
    readonly onMessage: () => void;
  }
  const watched = new Map<string, Watched>();
  const nameOf = (user: string, ref: string) => `${DRAFT_CHANNEL} ${JSON.stringify([user, ref])}`;
  return {
    post(user, ref) {
      const name = nameOf(user, ref);
      try {
        const entry = watched.get(name);
        if (entry !== undefined) {
          entry.channel.postMessage(REPLACED);
          return;
        }
        const channel = open(name);
        try {
          channel.postMessage(REPLACED);
        } finally {
          channel.close();
        }
      } catch {
        // No channel: the other tabs are not told.
      }
    },
    watch(user, ref, listener) {
      const name = nameOf(user, ref);
      let entry = watched.get(name);
      if (entry === undefined) {
        let channel: DraftChannel;
        try {
          channel = open(name);
        } catch {
          return () => {};
        }
        const listeners = new Set<() => void>();
        const onMessage = () => {
          for (const each of [...listeners]) each();
        };
        channel.addEventListener("message", onMessage);
        entry = { channel, listeners, onMessage };
        watched.set(name, entry);
      }
      const current = entry;
      // Its own function, so one listener watching twice is stopped once per watch.
      const own = () => listener();
      current.listeners.add(own);
      return () => {
        current.listeners.delete(own);
        if (current.listeners.size > 0 || watched.get(name) !== current) return;
        watched.delete(name);
        try {
          current.channel.removeEventListener("message", current.onMessage);
          current.channel.close();
        } catch {
          // Closing failed: the channel goes with the page.
        }
      };
    },
  };
}

function isStoredDraft(value: unknown): value is StoredDraft {
  if (typeof value !== "object" || value === null) return false;
  const draft = value as Record<string, unknown>;
  return (
    typeof draft.user === "string" &&
    typeof draft.ref === "string" &&
    (draft.base === null || typeof draft.base === "string") &&
    typeof draft.savedAt === "string" &&
    "changes" in draft
  );
}

/**
 * Guards an adapter: `open` may throw (no IndexedDB), and every call may reject. Records that are
 * not drafts (another version's data) are left out of `list`. A `replace` that worked is posted
 * on `signal` for the other tabs; `watch` listens there.
 */
export function guardDrafts(
  open: () => DraftAdapter,
  signal: DraftSignal = NO_DRAFT_SIGNAL,
): Drafts {
  let adapter: DraftAdapter | undefined;
  const opened = (): DraftAdapter => {
    adapter ??= open();
    return adapter;
  };
  return {
    async list(user, ref) {
      try {
        const found = await opened().list(user, ref);
        return found.filter(
          (draft) =>
            isStoredDraft(draft) && draft.user === user && (ref === undefined || draft.ref === ref),
        );
      } catch {
        return undefined;
      }
    },
    async replace(user, ref, draft) {
      try {
        await opened().replace(user, ref, draft);
        signal.post(user, ref);
        return true;
      } catch {
        return false;
      }
    },
    async forget(user) {
      try {
        await opened().removeUser(user);
        return true;
      } catch {
        return false;
      }
    },
    watch(user, ref, listener) {
      return signal.watch(user, ref, listener);
    },
  };
}

/** The key of a draft: IndexedDB keys cannot be `null`, so an empty `main`'s base is `""`. */
function draftKey(draft: Pick<StoredDraft, "user" | "ref" | "base">): [string, string, string] {
  return [draft.user, draft.ref, draft.base ?? ""];
}

/**
 * Drafts in a map, copied in and out as IndexedDB does (structured clone): the tests' storage.
 */
export function memoryDraftAdapter(): DraftAdapter & { readonly size: () => number } {
  const drafts = new Map<string, StoredDraft>();
  const prefix = (...parts: string[]) => JSON.stringify(parts).slice(0, -1);
  return {
    async list(user, ref) {
      const start = `${ref === undefined ? prefix(user) : prefix(user, ref)},`;
      return [...drafts]
        .filter(([key]) => key.startsWith(start))
        .map(([, draft]) => structuredClone(draft));
    },
    async replace(user, ref, draft) {
      const start = `${prefix(user, ref)},`;
      for (const key of [...drafts.keys()]) if (key.startsWith(start)) drafts.delete(key);
      if (draft !== undefined) drafts.set(JSON.stringify(draftKey(draft)), structuredClone(draft));
    },
    async removeUser(user) {
      const start = `${prefix(user)},`;
      for (const key of [...drafts.keys()]) if (key.startsWith(start)) drafts.delete(key);
    },
    size: () => drafts.size,
  };
}

const DATABASE = "c4v.editor";
const STORE = "drafts";

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

/**
 * Drafts in IndexedDB (database `c4v.editor`, store `drafts`, keys `[user, ref, base]`; arrays
 * sort after strings, so `[user, ref, []]` bounds every base of a ref). The database opens on the
 * first call and stays open; a failed or blocked open and a connection that was closed (another
 * tab's upgrade, the browser) are not kept, so the next call opens again. `factory` and `keyRange`
 * are the browser's unless a test passes its own.
 */
export function indexedDbDraftAdapter(
  factory: IDBFactory = globalThis.indexedDB,
  keyRange: typeof IDBKeyRange = globalThis.IDBKeyRange,
): DraftAdapter {
  if (factory === undefined || keyRange === undefined) throw new Error("no IndexedDB");
  let database: Promise<IDBDatabase> | undefined;
  /** Drops a connection (or its failed open) unless a later one took its place. */
  const forget = (opening: Promise<IDBDatabase>) => {
    if (database === opening) database = undefined;
  };
  const open = (): Promise<IDBDatabase> => {
    if (database !== undefined) return database;
    const opening: Promise<IDBDatabase> = new Promise<IDBDatabase>((resolve, reject) => {
      // `blocked` fails the call but does not end the request, which may still succeed.
      let blocked = false;
      const req = factory.open(DATABASE, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => {
        const db = req.result;
        if (blocked) {
          // Nobody waits for this connection any more, and kept open it would block another
          // tab's upgrade.
          db.close();
          return;
        }
        // Another tab upgrading the database: let it, and open again on the next call.
        db.onversionchange = () => {
          db.close();
          forget(opening);
        };
        // Closed by the browser (evicted storage, a backing-store error): open again on the
        // next call.
        db.onclose = () => forget(opening);
        resolve(db);
      };
      req.onerror = () => reject(req.error);
      req.onblocked = () => {
        blocked = true;
        reject(new Error("IndexedDB blocked"));
      };
    });
    database = opening;
    // A failed open is not kept: this call fails, the next one opens again.
    opening.catch(() => forget(opening));
    return opening;
  };
  const ofUser = (user: string) => keyRange.bound([user], [user, []]);
  const ofRef = (user: string, ref: string) => keyRange.bound([user, ref], [user, ref, []]);
  return {
    async list(user, ref) {
      const db = await open();
      const store = db.transaction(STORE, "readonly").objectStore(STORE);
      return (await request(
        store.getAll(ref === undefined ? ofUser(user) : ofRef(user, ref)),
      )) as StoredDraft[];
    },
    async replace(user, ref, draft) {
      const db = await open();
      const transaction = db.transaction(STORE, "readwrite");
      const store = transaction.objectStore(STORE);
      store.delete(ofRef(user, ref));
      if (draft !== undefined) store.put(draft, draftKey(draft));
      await done(transaction);
    },
    async removeUser(user) {
      const db = await open();
      const transaction = db.transaction(STORE, "readwrite");
      transaction.objectStore(STORE).delete(ofUser(user));
      await done(transaction);
    },
  };
}

let browser: Drafts | undefined;

/** This browser's channels between tabs; none without `BroadcastChannel`. */
function browserDraftSignal(): DraftSignal {
  if (typeof globalThis.BroadcastChannel !== "function") return NO_DRAFT_SIGNAL;
  return channelDraftSignal((name) => new BroadcastChannel(name));
}

/**
 * The app's drafts: this browser's IndexedDB, guarded (`undefined` and `false` without it), and
 * its `BroadcastChannel`s between tabs.
 */
export function browserDrafts(): Drafts {
  browser ??= guardDrafts(() => indexedDbDraftAdapter(), browserDraftSignal());
  return browser;
}
