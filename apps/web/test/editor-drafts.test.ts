// The editor's lasting drafts without the page: the storage adapters (the in-memory one and
// IndexedDB, here fake-indexeddb's), the guard that turns failing storage into "no drafts", and
// the pure parts (the draft of a working copy, reading stored changes back, picking the draft
// to open, which navigations leave the editor), and the autosave hook on its own (renderHook).
// The signal between tabs runs on fake channels (`draft-channels.ts`).
import { act, renderHook } from "@testing-library/react";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  draftFileCount,
  draftOf,
  findDraft,
  readStoreChanges,
} from "../src/features/editor/editor-drafts";
import { useDraftAutosave } from "../src/features/editor/use-editor-drafts";
import {
  createWorkingCopyStore,
  editFile,
  moveFile,
  type WorkingCopyStore,
  withChanges,
} from "../src/features/editor/working-copy-store";
import {
  channelDraftSignal,
  DRAFT_CHANNEL,
  type DraftAdapter,
  guardDrafts,
  indexedDbDraftAdapter,
  memoryDraftAdapter,
  type StoredDraft,
} from "../src/lib/drafts";
import { leavesPage } from "../src/lib/leave-guard";
import { fakeChannels } from "./draft-channels";

const A = `4f2c9a1${"0".repeat(33)}`;
const B = `9b31e07${"0".repeat(33)}`;

function draft(overrides: Partial<StoredDraft> = {}): StoredDraft {
  return {
    user: "u-dirk",
    ref: "main",
    base: A,
    savedAt: "2026-11-06T09:00:00.000Z",
    changes: { upsert: [["catalog/systems.c4v", 'system erp "ERP"\n']], delete: [], moves: [] },
    ...overrides,
  };
}

const ADAPTERS: [string, () => DraftAdapter][] = [
  ["in memory", () => memoryDraftAdapter()],
  ["IndexedDB", () => indexedDbDraftAdapter(new IDBFactory(), IDBKeyRange)],
];

describe.each(ADAPTERS)("the %s adapter", (_name, create) => {
  test("keyed by user, ref and base: a ref's drafts are listed whatever their base", async () => {
    const adapter = create();
    await adapter.replace("u-dirk", "main", draft());
    await adapter.replace("u-dirk", "scenario/erp-2027", draft({ ref: "scenario/erp-2027" }));
    await adapter.replace("u-sabine", "main", draft({ user: "u-sabine", base: B }));

    expect(await adapter.list("u-dirk", "main")).toEqual([draft()]);
    expect(await adapter.list("u-sabine", "main")).toEqual([draft({ user: "u-sabine", base: B })]);
    expect(await adapter.list("u-dirk", "scenario")).toEqual([]);
    expect((await adapter.list("u-dirk")).map(({ ref }) => ref)).toEqual([
      "main",
      "scenario/erp-2027",
    ]);
    expect(await adapter.list("u-dan", "main")).toEqual([]);
  });

  test("one draft per user and ref: a write replaces the one on another base; none removes it", async () => {
    const adapter = create();
    await adapter.replace("u-dirk", "main", draft());
    await adapter.replace("u-dirk", "main", draft({ base: B, savedAt: "2026-11-06T10:00:00Z" }));
    expect(await adapter.list("u-dirk", "main")).toEqual([
      draft({ base: B, savedAt: "2026-11-06T10:00:00Z" }),
    ]);

    await adapter.replace("u-dirk", "main", undefined);
    expect(await adapter.list("u-dirk", "main")).toEqual([]);
  });

  test("an empty main's draft (base null) is kept and read back as null", async () => {
    const adapter = create();
    await adapter.replace("u-dirk", "main", draft({ base: null }));
    expect(await adapter.list("u-dirk", "main")).toEqual([draft({ base: null })]);
  });

  test("removeUser removes every draft of the user and only theirs", async () => {
    const adapter = create();
    await adapter.replace("u-dirk", "main", draft());
    await adapter.replace("u-dirk", "proposal/7", draft({ ref: "proposal/7" }));
    await adapter.replace("u-sabine", "main", draft({ user: "u-sabine" }));

    await adapter.removeUser("u-dirk");

    expect(await adapter.list("u-dirk", "main")).toEqual([]);
    expect(await adapter.list("u-dirk", "proposal/7")).toEqual([]);
    expect(await adapter.list("u-sabine", "main")).toEqual([draft({ user: "u-sabine" })]);
  });

  test("what is listed is a copy: changing it changes nothing stored", async () => {
    const adapter = create();
    await adapter.replace("u-dirk", "main", draft());
    const [listed] = await adapter.list("u-dirk", "main");
    if (listed === undefined) throw new Error("nothing listed");
    (listed.changes as { upsert: unknown[] }).upsert.length = 0;
    expect(await adapter.list("u-dirk", "main")).toEqual([draft()]);
  });
});

describe("the IndexedDB adapter's connection", () => {
  /** An open request the test settles by hand. */
  interface HeldRequest {
    result: unknown;
    error: unknown;
    onupgradeneeded: (() => void) | null;
    onsuccess: (() => void) | null;
    onerror: (() => void) | null;
    onblocked: (() => void) | null;
  }

  /**
   * fake-indexeddb's factory, with the first `held` opens handed to the test instead; `opened`
   * lists the real requests of the opens after them.
   */
  function factoryHolding(held: number) {
    const real = new IDBFactory();
    const requests: HeldRequest[] = [];
    const opened: IDBOpenDBRequest[] = [];
    const factory = {
      open(name: string, version?: number) {
        if (requests.length < held) {
          const request: HeldRequest = {
            result: undefined,
            error: null,
            onupgradeneeded: null,
            onsuccess: null,
            onerror: null,
            onblocked: null,
          };
          requests.push(request);
          return request;
        }
        const request = real.open(name, version);
        opened.push(request);
        return request;
      },
    } as unknown as IDBFactory;
    return { factory, requests, opened };
  }

  function heldRequest(requests: HeldRequest[]): HeldRequest {
    const [request] = requests;
    if (request === undefined) throw new Error("nothing was opened");
    return request;
  }

  test("a failed open is not kept: the next call opens again", async () => {
    const { factory, requests } = factoryHolding(1);
    const adapter = indexedDbDraftAdapter(factory, IDBKeyRange);

    const first = adapter.replace("u-dirk", "main", draft());
    const request = heldRequest(requests);
    request.error = new Error("UnknownError");
    request.onerror?.();
    await expect(first).rejects.toThrow("UnknownError");

    await adapter.replace("u-dirk", "main", draft());
    expect(await adapter.list("u-dirk", "main")).toEqual([draft()]);
  });

  test("a factory that throws on open is asked again by the next call", async () => {
    const real = new IDBFactory();
    let calls = 0;
    const factory = {
      open(name: string, version?: number) {
        calls += 1;
        if (calls === 1) throw new Error("SecurityError");
        return real.open(name, version);
      },
    } as unknown as IDBFactory;
    const adapter = indexedDbDraftAdapter(factory, IDBKeyRange);

    await expect(adapter.list("u-dirk", "main")).rejects.toThrow("SecurityError");
    expect(await adapter.list("u-dirk", "main")).toEqual([]);
    expect(calls).toBe(2);
  });

  test("a blocked open fails the call; the next opens again, and a late connection is closed", async () => {
    const { factory, requests } = factoryHolding(1);
    const adapter = indexedDbDraftAdapter(factory, IDBKeyRange);

    const first = adapter.list("u-dirk", "main");
    const request = heldRequest(requests);
    request.onblocked?.();
    await expect(first).rejects.toThrow("IndexedDB blocked");

    await adapter.replace("u-dirk", "main", draft());

    // `blocked` does not end an open request: it may still succeed. Nobody uses that
    // connection, and kept open it would block another tab's upgrade.
    const late = { close: vi.fn(), onversionchange: null, onclose: null };
    request.result = late;
    request.onsuccess?.();
    expect(late.close).toHaveBeenCalledTimes(1);

    // The connection in use is the second one, untouched by the late one.
    expect(await adapter.list("u-dirk", "main")).toEqual([draft()]);
  });

  test("a connection the browser closed is not kept: the next call opens again", async () => {
    const { factory, opened } = factoryHolding(0);
    const adapter = indexedDbDraftAdapter(factory, IDBKeyRange);
    await adapter.replace("u-dirk", "main", draft());
    expect(opened).toHaveLength(1);

    // What the browser does on an abnormal close (evicted storage, a backing-store error):
    // the connection is closed, then `close` fires on it.
    const db = opened[0]?.result;
    if (db === undefined) throw new Error("no connection");
    db.close();
    db.onclose?.call(db, new Event("close"));

    expect(await adapter.list("u-dirk", "main")).toEqual([draft()]);
    expect(opened).toHaveLength(2);
  });

  test("an old connection's close does not drop the one opened after it", async () => {
    const { factory, opened } = factoryHolding(0);
    const adapter = indexedDbDraftAdapter(factory, IDBKeyRange);
    await adapter.list("u-dirk", "main");
    const old = opened[0]?.result;
    if (old === undefined) throw new Error("no connection");
    old.close();
    old.onclose?.call(old, new Event("close"));
    await adapter.list("u-dirk", "main");
    expect(opened).toHaveLength(2);

    old.onclose?.call(old, new Event("close"));
    await adapter.list("u-dirk", "main");
    expect(opened).toHaveLength(2);
  });
});

describe("the guard", () => {
  const failing: DraftAdapter = {
    list: () => Promise.reject(new Error("QuotaExceededError")),
    replace: () => Promise.reject(new Error("QuotaExceededError")),
    removeUser: () => Promise.reject(new Error("QuotaExceededError")),
  };

  test("no IndexedDB: nothing is kept, and nothing throws", async () => {
    const drafts = guardDrafts(() => indexedDbDraftAdapter(undefined, undefined));
    expect(await drafts.list("u-dirk", "main")).toBeUndefined();
    expect(await drafts.replace("u-dirk", "main", draft())).toBe(false);
    expect(await drafts.forget("u-dirk")).toBe(false);
  });

  test("failing calls are undefined and false", async () => {
    const drafts = guardDrafts(() => failing);
    expect(await drafts.list("u-dirk", "main")).toBeUndefined();
    expect(await drafts.replace("u-dirk", "main", undefined)).toBe(false);
    expect(await drafts.forget("u-dirk")).toBe(false);
  });

  test("records that are not drafts, or of another user or ref, are left out", async () => {
    const stored = [
      draft(),
      { user: "u-dirk", ref: "main" },
      draft({ ref: "scenario/x" }),
      draft({ base: 7 as unknown as string }),
      null,
    ] as StoredDraft[];
    const drafts = guardDrafts(() => ({ ...failing, list: async () => stored }));
    expect(await drafts.list("u-dirk", "main")).toEqual([draft()]);
  });

  test("a working adapter: true, and the drafts", async () => {
    const drafts = guardDrafts(() => memoryDraftAdapter());
    expect(await drafts.replace("u-dirk", "main", draft())).toBe(true);
    expect(await drafts.list("u-dirk", "main")).toEqual([draft()]);
    expect(await drafts.forget("u-dirk")).toBe(true);
    expect(await drafts.list("u-dirk", "main")).toEqual([]);
  });
});

const FILES = {
  commit: A,
  files: [{ path: "catalog/systems.c4v", content: 'system erp "ERP"\n' }],
};

describe("the draft of a working copy", () => {
  test("its unsaved work, with ref, base and time; none without unsaved work", () => {
    const store = createWorkingCopyStore("main", FILES);
    expect(draftOf("u-dirk", store, new Date("2026-11-06T09:00:00Z"))).toBeUndefined();

    const edited = editFile(store, "catalog/systems.c4v", 'system crm "CRM"\n');
    expect(draftOf("u-dirk", edited, new Date("2026-11-06T09:00:00Z"))).toEqual({
      user: "u-dirk",
      ref: "main",
      base: A,
      savedAt: "2026-11-06T09:00:00.000Z",
      changes: {
        upsert: [["catalog/systems.c4v", 'system crm "CRM"\n']],
        delete: [],
        moves: [],
        renamedKeys: [],
      },
    });
  });

  test("written and read back, it restores the same working copy; a move counts once", () => {
    const store = createWorkingCopyStore("main", FILES);
    const moved = moveFile(store, "catalog/systems.c4v", "catalog/it/systems.c4v");
    if (!moved.ok) throw new Error(moved.problem);
    const written = draftOf("u-dirk", moved.store, new Date());
    const changes = readStoreChanges(structuredClone(written?.changes));
    if (changes === undefined) throw new Error("no changes read");

    expect(draftFileCount(changes)).toBe(1);
    const restored = withChanges(createWorkingCopyStore("main", FILES), changes);
    expect(restored.files).toEqual(moved.store.files);
    expect(restored.moves).toEqual(moved.store.moves);
  });

  test("stored changes are read as untrusted data", () => {
    expect(readStoreChanges(null)).toBeUndefined();
    expect(readStoreChanges("text")).toBeUndefined();
    expect(readStoreChanges([])).toBeUndefined();
    expect(
      readStoreChanges({ upsert: [["a.c4v", "x"], ["b.c4v"], [1, "y"]], delete: ["c.c4v", 2] }),
    ).toEqual({ upsert: [["a.c4v", "x"]], delete: ["c.c4v"], moves: [], renamedKeys: [] });
  });
});

describe("the draft to open", () => {
  test("the one on the ref's commit is restored", () => {
    const found = findDraft([draft({ base: B }), draft()], A);
    expect(found?.kind).toBe("current");
    expect(found?.draft.base).toBe(A);
  });

  test("else the newest on another commit is stale", () => {
    const older = draft({ base: B, savedAt: "2026-11-05T09:00:00.000Z" });
    const newer = draft({ base: B, savedAt: "2026-11-06T09:00:00.000Z" });
    expect(findDraft([older, newer], `${"1".repeat(40)}`)).toMatchObject({
      kind: "stale",
      draft: newer,
    });
    // Begun on an empty main, which has a commit now.
    expect(findDraft([draft({ base: null })], A)?.kind).toBe("stale");
  });

  test("drafts without work, and drafts with a base on an empty main, are left out", () => {
    expect(findDraft([draft({ changes: { upsert: [], delete: [] } })], A)).toBeUndefined();
    expect(findDraft([draft({ changes: "broken" })], A)).toBeUndefined();
    expect(findDraft([draft()], null)).toBeUndefined();
    expect(findDraft([draft({ base: null })], null)?.kind).toBe("current");
  });
});

describe("leaving the editor", () => {
  const editor = { pathname: "/r/main/editor", search: { file: "c4visual.json" } };

  test("another page or ref leaves; another file of the editor does not", () => {
    expect(leavesPage(editor, { pathname: "/r/main/editor", search: {} })).toBe(false);
    expect(leavesPage(editor, { pathname: "/r/main/landscape", search: {} })).toBe(true);
    expect(leavesPage(editor, { pathname: "/r/scenario%2Fx/editor", search: {} })).toBe(true);
  });

  test("the sign-in after an ended session passes, a sign-out does not", () => {
    expect(leavesPage(editor, { pathname: "/login", search: { returnTo: "/r/main/editor" } })).toBe(
      false,
    );
    expect(leavesPage(editor, { pathname: "/login", search: { signedOut: true } })).toBe(true);
  });
});

describe("the autosave across refs (useDraftAutosave)", () => {
  const SCENARIO = "scenario/erp-2027";
  const CRM = 'system crm "CRM"\n';
  const MES = 'system mes "MES"\n';

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  interface Props {
    readonly user?: string;
    readonly store: WorkingCopyStore | undefined;
    readonly enabled: boolean;
  }

  function autosave(first: Props) {
    const adapter = memoryDraftAdapter();
    const drafts = guardDrafts(() => adapter);
    const hook = renderHook(
      (props: Props) => useDraftAutosave({ drafts, user: props.user ?? "u-dirk", ...props }),
      { initialProps: first },
    );
    return { ...hook, adapter };
  }

  /** Lets the writes started so far finish, well inside the write delay (half a second). */
  async function settle() {
    await act(() => vi.advanceTimersByTimeAsync(10));
  }

  async function changes(
    adapter: ReturnType<typeof memoryDraftAdapter>,
    user: string,
    ref: string,
  ) {
    return (await adapter.list(user, ref)).map(
      (stored) => readStoreChanges(stored.changes)?.upsert,
    );
  }

  const main = editFile(createWorkingCopyStore("main", FILES), "catalog/systems.c4v", CRM);

  test("another ref's working copy while a write is pending writes the first ref's draft at once", async () => {
    const hook = autosave({ store: main, enabled: true });
    await settle();
    expect(await hook.adapter.list("u-dirk", "main")).toEqual([]);

    const scenario = editFile(createWorkingCopyStore(SCENARIO, FILES), "catalog/systems.c4v", MES);
    hook.rerender({ store: scenario, enabled: true });
    await settle();
    expect(await changes(hook.adapter, "u-dirk", "main")).toEqual([[["catalog/systems.c4v", CRM]]]);
    expect(await hook.adapter.list("u-dirk", SCENARIO)).toEqual([]);

    // The scenario's own write follows after the delay, and main's draft stays.
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(await changes(hook.adapter, "u-dirk", SCENARIO)).toEqual([
      [["catalog/systems.c4v", MES]],
    ]);
    expect(await changes(hook.adapter, "u-dirk", "main")).toEqual([[["catalog/systems.c4v", CRM]]]);
  });

  test("a clean working copy of another ref removes nothing of the first ref's draft", async () => {
    const hook = autosave({ store: main, enabled: true });
    hook.rerender({ store: createWorkingCopyStore(SCENARIO, FILES), enabled: true });
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(await changes(hook.adapter, "u-dirk", "main")).toEqual([[["catalog/systems.c4v", CRM]]]);
    expect(await hook.adapter.list("u-dirk", SCENARIO)).toEqual([]);
  });

  test("turned off while a write is pending (the next ref's drafts looked up), it writes at once", async () => {
    const hook = autosave({ store: main, enabled: true });
    hook.rerender({ store: undefined, enabled: false });
    await settle();
    expect(await changes(hook.adapter, "u-dirk", "main")).toEqual([[["catalog/systems.c4v", CRM]]]);
  });

  test("another user's working copy while a write is pending writes the first user's draft", async () => {
    const hook = autosave({ store: main, enabled: true });
    hook.rerender({
      user: "u-sabine",
      store: createWorkingCopyStore("main", FILES),
      enabled: true,
    });
    await settle();
    expect(await changes(hook.adapter, "u-dirk", "main")).toEqual([[["catalog/systems.c4v", CRM]]]);
    expect(await hook.adapter.list("u-sabine", "main")).toEqual([]);
  });

  test("the same ref's next edits share the one pending write", async () => {
    const hook = autosave({ store: main, enabled: true });
    const more = editFile(main, "catalog/systems.c4v", MES);
    hook.rerender({ store: more, enabled: true });
    await settle();
    expect(await hook.adapter.list("u-dirk", "main")).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(await changes(hook.adapter, "u-dirk", "main")).toEqual([[["catalog/systems.c4v", MES]]]);
  });

  test("stopped (a sign-out), a pending write is dropped also across a ref switch", async () => {
    const hook = autosave({ store: main, enabled: true });
    act(() => hook.result.current.stop());
    hook.rerender({ store: undefined, enabled: false });
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(await hook.adapter.list("u-dirk", "main")).toEqual([]);
  });
});

describe("the draft signal between tabs", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Lets the channels deliver what was posted. */
  async function delivered() {
    await vi.advanceTimersByTimeAsync(1);
  }

  test("a post of one tab is heard by the others on that user and ref, never by itself", async () => {
    const channels = fakeChannels();
    const first = channelDraftSignal(channels.open);
    const second = channelDraftSignal(channels.open);
    const heard: string[] = [];
    first.watch("u-dirk", "main", () => heard.push("first"));
    second.watch("u-dirk", "main", () => heard.push("second"));
    second.watch("u-dirk", "scenario/erp-2027", () => heard.push("second scenario"));
    second.watch("u-mia", "main", () => heard.push("second mia"));

    first.post("u-dirk", "main");
    await delivered();
    expect(heard).toEqual(["second"]);
    expect(channels.posted).toEqual([
      { name: `${DRAFT_CHANNEL} ["u-dirk","main"]`, message: { type: "replaced" } },
    ]);
  });

  test("a post nobody here watches opens a channel for it; the last watch stopped closes it", async () => {
    const channels = fakeChannels();
    const first = channelDraftSignal(channels.open);
    const second = channelDraftSignal(channels.open);
    const heard: string[] = [];
    const stopOne = second.watch("u-dirk", "main", () => heard.push("one"));
    const stopTwo = second.watch("u-dirk", "main", () => heard.push("two"));
    expect(channels.openNames()).toEqual([`${DRAFT_CHANNEL} ["u-dirk","main"]`]);

    first.post("u-dirk", "main");
    expect(channels.openNames()).toEqual([`${DRAFT_CHANNEL} ["u-dirk","main"]`]);
    await delivered();
    expect(heard).toEqual(["one", "two"]);

    stopOne();
    first.post("u-dirk", "main");
    await delivered();
    expect(heard).toEqual(["one", "two", "two"]);
    stopTwo();
    stopTwo();
    expect(channels.openNames()).toEqual([]);
    first.post("u-dirk", "main");
    await delivered();
    expect(heard).toEqual(["one", "two", "two"]);
  });

  test("without channels nothing is posted or heard, and nothing throws", () => {
    const signal = channelDraftSignal(() => {
      throw new Error("no BroadcastChannel");
    });
    expect(() => signal.post("u-dirk", "main")).not.toThrow();
    const stop = signal.watch("u-dirk", "main", () => {});
    expect(() => stop()).not.toThrow();
  });

  test("the guard posts a write that worked, a removal too, and nothing for a failed one", async () => {
    const channels = fakeChannels();
    const adapter = memoryDraftAdapter();
    const tab = guardDrafts(() => adapter, channelDraftSignal(channels.open));
    const other = guardDrafts(() => adapter, channelDraftSignal(channels.open));
    let heard = 0;
    other.watch("u-dirk", "main", () => {
      heard += 1;
    });

    await tab.replace("u-dirk", "main", draft());
    await tab.replace("u-dirk", "main", undefined);
    await delivered();
    expect(heard).toBe(2);

    const failing = guardDrafts(
      () => ({ ...adapter, replace: () => Promise.reject(new Error("QuotaExceededError")) }),
      channelDraftSignal(channels.open),
    );
    await failing.replace("u-dirk", "main", draft());
    await tab.forget("u-dirk");
    await delivered();
    expect(heard).toBe(2);
  });

  test("the autosave: another tab's write marks the draft replaced, this tab's next write ends it", async () => {
    const channels = fakeChannels();
    const adapter = memoryDraftAdapter();
    const tab = (store: WorkingCopyStore) => {
      const drafts = guardDrafts(() => adapter, channelDraftSignal(channels.open));
      return renderHook(
        (props: { readonly store: WorkingCopyStore }) =>
          useDraftAutosave({ drafts, user: "u-dirk", store: props.store, enabled: true }),
        { initialProps: { store } },
      );
    };
    const crm = editFile(createWorkingCopyStore("main", FILES), "catalog/systems.c4v", TAB_CRM);
    const mes = editFile(createWorkingCopyStore("main", FILES), "catalog/systems.c4v", TAB_MES);
    const first = tab(crm);
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(first.result.current.replaced).toBe(false);

    // The second tab's write replaces the first tab's draft.
    const second = tab(mes);
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(first.result.current.replaced).toBe(true);
    expect(second.result.current.replaced).toBe(false);
    expect(await upserts(adapter)).toEqual([[["catalog/systems.c4v", TAB_MES]]]);

    // "Hier behalten": the first tab's work is the draft again, and the second tab hears it.
    await act(async () => {
      first.result.current.keepHere();
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(first.result.current.replaced).toBe(false);
    expect(second.result.current.replaced).toBe(true);
    expect(await upserts(adapter)).toEqual([[["catalog/systems.c4v", TAB_CRM]]]);

    // While a write of this tab is pending, another tab's write is not news: the pending one wins.
    first.rerender({ store: editFile(crm, "catalog/systems.c4v", TAB_CRM + TAB_MES) });
    await act(async () => {
      second.result.current.keepHere();
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(first.result.current.replaced).toBe(false);
    expect(second.result.current.replaced).toBe(false);
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(first.result.current.replaced).toBe(false);
    expect(second.result.current.replaced).toBe(true);

    first.unmount();
    second.unmount();
    expect(channels.openNames()).toEqual([]);
  });
});

const TAB_CRM = 'system crm "CRM"\n';
const TAB_MES = 'system mes "MES"\n';

async function upserts(adapter: DraftAdapter) {
  return (await adapter.list("u-dirk", "main")).map(
    (stored) => readStoreChanges(stored.changes)?.upsert,
  );
}
