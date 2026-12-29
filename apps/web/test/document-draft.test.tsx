// The rules that protect a text nobody saved yet (`document-draft.ts`): what is kept in this browser and when, two tabs
// with one document, and on the page a draft that is older than the stored text, throwing it away, and leaving.
import { act, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import {
  type DocumentDraft,
  draftSlot,
  useFoundDraft,
  useKeptDraft,
} from "../src/features/document-editor/document-draft";
import {
  channelDraftSignal,
  type DraftAdapter,
  type Drafts,
  guardDrafts,
  memoryDraftAdapter,
  type StoredDraft,
} from "../src/lib/drafts";
import { fakeChannels } from "./draft-channels";
import { apiCalls, pasteInto } from "./helpers";
import { clickWhenReady } from "./pointer";
import { holds, shown } from "./settle";
import {
  type App,
  editPage,
  KEY,
  markdownField,
  openWriting,
  SCAN,
  save,
  saveButton,
  USER,
  whyNot,
  withoutLayout,
  writingServer,
} from "./write-document-fixtures";

const SLOT = draftSlot("main", ["edit", KEY]);

/** A draft of the document that says `text`, begun when `base` was stored. */
function draft(text: string, base: string | null = "Alt\n"): DocumentDraft {
  const value = {
    name: "Ware scannen",
    place: "org:lager",
    kind: "work_instruction",
    targets: [{ target: "process:annehmen", step: "" }],
  } as const;
  return { seed: value, value, base, text };
}
const stored = (changes: unknown): StoredDraft => ({
  user: USER,
  ref: SLOT,
  base: null,
  savedAt: "2026-11-13T09:00:00.000Z",
  changes,
});
const textIn = async (adapter: DraftAdapter) =>
  (await adapter.list(USER, SLOT)).map(({ changes }) => (changes as DocumentDraft).text);

describe("one tab", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const keep = (drafts: Drafts, start: DocumentDraft | undefined, wasStored = false) =>
    renderHook(
      (now: DocumentDraft | undefined) =>
        useKeptDraft({ drafts, user: USER, slot: SLOT, draft: now, stored: wasStored }),
      { initialProps: start },
    );
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  test("a change is kept half a second after the last one", async () => {
    const adapter = memoryDraftAdapter();
    const replace = vi.spyOn(adapter, "replace");
    const { rerender } = keep(
      guardDrafts(() => adapter),
      draft("a"),
    );
    await pass(499);
    rerender(draft("ab"));
    await pass(499);
    expect(replace).not.toHaveBeenCalled();
    await pass(1);
    expect(await textIn(adapter)).toEqual(["ab"]);
    expect(replace).toHaveBeenCalledTimes(1);
  });

  test("what was typed last is kept at once when the page goes away", async () => {
    const adapter = memoryDraftAdapter();
    const drafts = guardDrafts(() => adapter);
    const { rerender, unmount } = keep(drafts, draft("a"));
    // The tab is closed or put aside.
    await act(async () => void window.dispatchEvent(new Event("pagehide")));
    expect(await textIn(adapter)).toEqual(["a"]);
    rerender(draft("ab"));
    unmount();
    await pass(0);
    expect(await textIn(adapter)).toEqual(["ab"]);
  });

  test("once saved, nothing that still waits brings the draft back", async () => {
    const adapter = memoryDraftAdapter();
    const drafts = guardDrafts(() => adapter);
    const { result, rerender, unmount } = keep(drafts, draft("a"));
    await pass(500);
    expect(await textIn(adapter)).toEqual(["a"]);
    rerender(draft("ab"));
    await act(() => result.current.remove());
    unmount();
    await pass(500);
    expect(await textIn(adapter)).toEqual([]);
  });

  test("a text changed back to the stored one leaves no draft, also of an earlier visit", async () => {
    const adapter = memoryDraftAdapter();
    await adapter.replace(USER, SLOT, stored(draft("früher")));
    keep(
      guardDrafts(() => adapter),
      undefined,
      true,
    );
    await pass(500);
    expect(await textIn(adapter)).toEqual([]);
  });

  test("it says when this browser does not take it, and when it does again", async () => {
    const adapter = memoryDraftAdapter();
    let full = true;
    const { result, rerender } = keep(
      guardDrafts(() => ({
        ...adapter,
        replace: (...args) =>
          full ? Promise.reject(new Error("QuotaExceededError")) : adapter.replace(...args),
      })),
      draft("a"),
    );
    await pass(500);
    expect(result.current.kept).toBe(false);
    full = false;
    rerender(draft("ab"));
    await pass(500);
    expect(result.current.kept).toBe(true);
  });
});

describe("two tabs with one document", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  /** Two tabs of one browser: one storage, and channels that tell each of the other's writes. */
  function tabs() {
    const adapter = memoryDraftAdapter();
    const { open } = fakeChannels();
    const tab = () => {
      const drafts = guardDrafts(() => adapter, channelDraftSignal(open));
      return renderHook(
        (now: DocumentDraft | undefined) =>
          useKeptDraft({ drafts, user: USER, slot: SLOT, draft: now, stored: false }),
        { initialProps: undefined as DocumentDraft | undefined },
      );
    };
    return { adapter, tab };
  }

  test("a tab where nothing was written takes nothing away from the other", async () => {
    const { adapter, tab } = tabs();
    const one = tab();
    one.rerender(draft("eins"));
    await pass(500);
    // Opened only to read: neither the time that passes there nor its end is a change.
    const two = tab();
    await pass(500);
    two.unmount();
    await pass(0);
    expect(await textIn(adapter)).toEqual(["eins"]);
    expect(two.result.current.replaced).toBe(false);
  });

  test("who wrote first is told that the other's is the draft now, until they go on", async () => {
    const { adapter, tab } = tabs();
    const [one, two] = [tab(), tab()];
    one.rerender(draft("eins"));
    await pass(500);
    two.rerender(draft("zwei"));
    await pass(501);
    expect([one.result.current.replaced, two.result.current.replaced]).toEqual([true, false]);
    expect(await textIn(adapter)).toEqual(["zwei"]);
    one.rerender(draft("eins, weiter"));
    await pass(501);
    expect([one.result.current.replaced, two.result.current.replaced]).toEqual([false, true]);
    expect(await textIn(adapter)).toEqual(["eins, weiter"]);
  });
});

describe("what a page finds", () => {
  const find = (drafts: Drafts) => renderHook(() => useFoundDraft(drafts, USER, SLOT)).result;

  test("the draft with its time; until then nobody knows", async () => {
    const adapter = memoryDraftAdapter();
    await adapter.replace(USER, SLOT, stored(draft("Meins\n")));
    const found = find(guardDrafts(() => adapter));
    expect(found.current).toBeUndefined();
    await holds(() => found.current !== undefined);
    expect(found.current).toEqual({
      draft: draft("Meins\n"),
      savedAt: "2026-11-13T09:00:00.000Z",
    });
  });

  const whole = draft("Meins\n");
  test.each<[string, unknown]>([
    ["the Expert editor's changes", { files: { "a.c4v": "x" }, moves: [] }],
    ["a draft without its base", { seed: whole.seed, value: whole.value, text: whole.text }],
    ["a text that is none", { ...whole, text: 7 }],
    ["a kind this version does not know", { ...whole, value: { ...whole.value, kind: "video" } }],
    ["nothing", null],
  ])("%s is no draft", async (_name, changes) => {
    const adapter = memoryDraftAdapter();
    await adapter.replace(USER, SLOT, stored(changes));
    const found = find(guardDrafts(() => adapter));
    await holds(() => found.current !== undefined);
    expect(found.current).toBeNull();
  });

  test("a browser that keeps nothing has none, and the page goes on", async () => {
    const found = find(
      guardDrafts(() => {
        throw new Error("no IndexedDB");
      }),
    );
    await holds(() => found.current !== undefined);
    expect(found.current).toBeNull();
  });
});

describe("on the page", () => {
  let restore: () => void;
  beforeAll(() => {
    restore = withoutLayout();
  });
  afterAll(() => restore());

  /** The page with a draft from an earlier visit. */
  async function withDraft(changes: unknown, text: string) {
    const adapter = memoryDraftAdapter();
    await adapter.replace(USER, SLOT, stored(changes));
    const server = writingServer(text);
    const app = await openWriting(editPage(KEY), server, { drafts: guardDrafts(() => adapter) });
    const editor = await screen.findByRole("textbox", { name: "Text des Dokuments" });
    return { ...server, adapter, app, editor };
  }
  /** What the page still has to write to the drafts is written now. */
  const putAside = () => act(async () => void window.dispatchEvent(new Event("pagehide")));

  test("a draft begun on an older text blocks the save until somebody decides", async () => {
    const { app, editor, sent } = await withDraft(draft("Meins\n", "Alt\n"), "Deren Text\n");
    expect(editor.textContent).toBe("Meins");
    expect(screen.getByText("Entwurf wiederhergestellt.")).toBeDefined();
    expect(screen.getByText("Der Text wurde inzwischen geändert.")).toBeDefined();
    expect(whyNot()).toBe("Erst entscheiden, welcher Text gilt");
    await app.user.click(screen.getByRole("button", { name: "Texte vergleichen" }));
    const both = within(await screen.findByRole("dialog", { name: "Welcher Text gilt?" }));
    expect(await both.findByText("Deren Text")).toBeDefined();
    await app.user.click(both.getByRole("button", { name: "Meinen Text behalten" }));
    await save(app);
    expect(sent.map(({ body }) => body)).toMatchObject([
      { changes: { upsert: [{ path: SCAN, content: "Meins\n" }] } },
    ]);
  });

  test("a draft that is thrown away leaves the document as it is stored now, and no draft", async () => {
    const mine = draft("Meins\n", "Alt\n");
    const { adapter, app } = await withDraft(
      { ...mine, value: { ...mine.value, name: "Mein Name" } },
      "Deren Text\n",
    );
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Name" }).value).toBe("Mein Name");
    await app.user.click(screen.getByRole("button", { name: "Entwurf verwerfen" }));
    await shown(() =>
      [...document.querySelectorAll("[data-writer]")].find(
        ({ textContent }) => textContent === "Deren Text",
      ),
    );
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Name" }).value).toBe(
      "Ware scannen",
    );
    await waitFor(() => expect(whyNot()).toBe("Noch nichts geändert"));
    expect(screen.queryByText("Entwurf wiederhergestellt.")).toBeNull();
    expect(screen.queryByText("Der Text wurde inzwischen geändert.")).toBeNull();
    await putAside();
    await holds(() => adapter.size() === 0);
  });

  test("a new document's draft for a department the person has no more right in asks for another, and keeps the text", async () => {
    const adapter = memoryDraftAdapter();
    const slot = draftSlot("main", ["new", "", "", ""]);
    const begun = draft("Meins\n", null);
    const elsewhere = { ...begun, value: { ...begun.value, place: "org:zoll" } };
    await adapter.replace(USER, slot, { ...stored(elsewhere), ref: slot });
    const server = writingServer("");
    const app = await openWriting("/r/main/instructions/new", server, {
      who: { role: "keyuser", departments: ["org:lager"] },
      drafts: guardDrafts(() => adapter),
    });
    const editor = await screen.findByRole("textbox", { name: "Text des Dokuments" });
    expect(editor.textContent).toBe("Meins");
    expect(whyNot()).toBe("Es fehlt noch die Abteilung");
    const place = screen.getByRole<HTMLSelectElement>("combobox", { name: "Zuständig" });
    expect(place.value).toBe("");
    // Another detail changes; the draft keeps its department until one is chosen, for the day the right is back.
    await pasteInto(app.user, screen.getByRole("textbox", { name: "Name" }), " am Tor");
    await app.user.click(await screen.findByRole("button", { name: "Markdown" }));
    await act(async () => void window.dispatchEvent(new Event("pagehide")));
    const [kept] = await adapter.list(USER, slot);
    expect((kept?.changes as DocumentDraft).value).toEqual({
      ...elsewhere.value,
      name: "Ware scannen am Tor",
    });
    expect(place.value).toBe("");
    // The only one there is can still be chosen.
    await app.user.selectOptions(place, "org:lager");
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Markdown" }).value).toBe(
      "Meins\n",
    );
  });

  test("a stored draft of another shape does not keep the page from opening", async () => {
    const { editor } = await withDraft({ files: {} }, "Alt\n");
    expect(editor.textContent).toBe("Alt");
    expect(screen.queryByText("Entwurf wiederhergestellt.")).toBeNull();
    expect(whyNot()).toBe("Noch nichts geändert");
  });

  /** The page with a text that nobody saved. */
  async function written(drafts: Drafts): Promise<App> {
    const app = await openWriting(editPage(KEY), writingServer("Alt\n"), { drafts });
    const field = await markdownField(app);
    await app.user.clear(field);
    await pasteInto(app.user, field, "Angefangen\n");
    await putAside();
    return app;
  }
  const close = (app: App) =>
    app.user.click(screen.getAllByRole("button", { name: "Schließen" })[0] as HTMLElement);
  const asked = async (name: string) => within(await screen.findByRole("dialog", { name }));

  test("leaving asks and says that the draft stays; it does", async () => {
    const adapter = memoryDraftAdapter();
    const app = await written(guardDrafts(() => adapter));
    const here = app.router.state.location.pathname;
    await close(app);
    const first = await asked("Seite verlassen?");
    expect(first.getByText(/Er bleibt als Entwurf in diesem Browser/)).toBeDefined();
    await clickWhenReady(app.user, first.getByRole("button", { name: "Weiter bearbeiten" }));
    await shown(() => (screen.queryByRole("dialog") === null ? true : undefined));
    expect(app.router.state.location.pathname).toBe(here);
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Markdown" }).value).toBe(
      "Angefangen\n",
    );
    await clickWhenReady(app.user, saveButton().previousElementSibling as HTMLElement);
    await clickWhenReady(
      app.user,
      (await asked("Seite verlassen?")).getByRole("button", { name: "Verlassen" }),
    );
    await holds(() => app.router.state.location.pathname !== here);
    expect(await textIn(adapter)).toEqual(["Angefangen\n"]);
  });

  test("where the browser keeps no draft, leaving says that the text is lost", async () => {
    const app = await written(
      guardDrafts(() => {
        throw new Error("no IndexedDB");
      }),
    );
    await close(app);
    const dialog = await asked("Änderungen verwerfen?");
    expect(dialog.getByText(/Beim Verlassen geht er verloren/)).toBeDefined();
    expect(dialog.getByRole("button", { name: "Verwerfen" })).toBeDefined();
  });

  test("signing out asks first, says that drafts are deleted, and leaves none", async () => {
    const adapter = memoryDraftAdapter();
    const app = await written(guardDrafts(() => adapter));
    expect(adapter.size()).toBe(1);
    // Typed since: this must not come back once the drafts are gone.
    await pasteInto(app.user, screen.getByRole("textbox", { name: "Markdown" }), "Mehr\n");
    screen.getByRole("button", { name: /^\S+ – Angemeldet als / }).focus();
    await app.user.keyboard("{Enter}");
    const menu = await shown(() => screen.queryByRole("menu"));
    await clickWhenReady(app.user, within(menu).getByRole("menuitem", { name: "Abmelden" }));
    const dialog = await asked("Änderungen verwerfen?");
    expect(
      dialog.getByText(/Beim Abmelden werden die Entwürfe in diesem Browser gelöscht/),
    ).toBeDefined();
    expect(apiCalls(app.fetchMock)).not.toContain("POST /api/v1/auth/logout");
    await clickWhenReady(app.user, dialog.getByRole("button", { name: "Verwerfen" }));
    await shown(() => screen.queryByRole("heading", { level: 1, name: "Anmelden" }));
    await holds(() => adapter.size() === 0);
    app.unmount();
    await putAside();
    expect(adapter.size()).toBe(0);
  });
});
