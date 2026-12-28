// The part of the app that reads a text for the visual editor did not load, as in a page that was open while the app was
// upgraded (#635, D57): the page says so and offers another try, never blames the text, and nobody loses a word.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { type DocumentDraft, draftSlot } from "../src/features/document-editor/document-draft";
import { guardDrafts, memoryDraftAdapter } from "../src/lib/drafts";
import { pasteInto } from "./helpers";
import { previewSettled } from "./settle";
import { TextWorker } from "./text-worker";
import {
  type App,
  askAgain,
  editPage,
  KEY,
  markdownField,
  openWriting,
  SCAN,
  saveButton,
  USER,
  whyNot,
  withoutLayout,
  writingServer,
} from "./write-document-fixtures";

let restore: () => void;
beforeAll(() => {
  restore = withoutLayout();
});
afterAll(() => restore());
beforeEach(() => {
  TextWorker.reset();
  vi.stubGlobal("Worker", TextWorker);
});
afterEach(() => vi.unstubAllGlobals());

const field = () => screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Markdown" });
const editor = () => screen.findByRole("textbox", { name: "Text des Dokuments" });
const notice = () => screen.findByText(/Ein Teil von C4visual wurde nicht geladen/);
const retry = () => screen.getByRole("button", { name: "Erneut versuchen" });
const blamed = () => screen.queryByText(/kann der Editor nicht aufbereiten/);
/** A browser that kept `text`, begun when `base` was stored. */
async function draftStore(base: string, text: string) {
  const slot = draftSlot("main", ["edit", KEY]);
  const value = {
    name: "Ware scannen",
    place: "org:lager",
    kind: "work_instruction",
    targets: [{ target: "process:annehmen", step: "" }],
  } as const;
  const changes: DocumentDraft = { seed: value, value, base, text };
  const adapter = memoryDraftAdapter();
  const savedAt = "2026-11-13T09:00:00.000Z";
  await adapter.replace(USER, slot, { user: USER, ref: slot, base: null, savedAt, changes });
  return adapter;
}
async function keptDraft(base: string, text: string) {
  const adapter = await draftStore(base, text);
  return guardDrafts(() => adapter);
}
/** Opens the save dialog. */
async function saving({ user }: App) {
  await waitFor(() => expect(saveButton().disabled).toBe(false));
  await user.click(saveButton());
  const dialog = within(await screen.findByRole("dialog", { name: "Dokument speichern" }));
  await previewSettled();
  return dialog;
}

test("a page that opens so shows the text as it is written, and goes on where it was once another try gets through", async () => {
  // The app would write this list with another sign: that is no change, before and after.
  const app = await openWriting(editPage(KEY), writingServer("* eins\n"));
  expect((await field()).value).toBe("* eins\n");
  expect((await notice()).closest("[role=alert]")).not.toBeNull();
  expect(blamed()).toBeNull();
  expect(whyNot()).toBe("Noch nichts geändert");
  await app.user.click(retry());
  // Failed again: notice, text and focus are still there.
  await waitFor(() => expect(retry().getAttribute("aria-disabled")).toBe("false"));
  expect(document.activeElement).toBe(retry());
  expect((await field()).value).toBe("* eins\n");
  TextWorker.loads = true;
  await app.user.click(retry());
  const text = await editor();
  expect(within(text).getByRole("listitem").textContent).toBe("eins");
  expect(document.activeElement).toBe(text);
  expect(screen.queryByRole("alert")).toBeNull();
  await waitFor(() => expect(whyNot()).toBe("Noch nichts geändert"));
});

test("what was typed meanwhile is in the editor after another try", async () => {
  const app = await openWriting(editPage(KEY), writingServer("Alt\n"));
  fireEvent.change(await field(), { target: { value: "Eine Stunde Arbeit\n" } });
  TextWorker.loads = true;
  await app.user.click(retry());
  expect((await editor()).textContent).toBe("Eine Stunde Arbeit");
  await waitFor(() => expect(whyNot()).toBeUndefined());
});

test("from Markdown the text stays where it is, and is saved as it is written", async () => {
  TextWorker.loads = true;
  const server = writingServer("- eins\n");
  const app = await openWriting(editPage(KEY), server);
  const written = "* eins\n* zwei  \n";
  fireEvent.change(await markdownField(app), { target: { value: written } });
  TextWorker.loads = false;
  await app.user.click(screen.getByRole("button", { name: "Text" }));
  await notice();
  expect(blamed()).toBeNull();
  expect((await field()).value).toBe(written);
  const dialog = await saving(app);
  expect(dialog.getByText(/Der Text wird so gespeichert, wie er hier steht/)).toBeDefined();
  await app.user.click(dialog.getByRole("button", { name: "Speichern" }));
  await dialog.findByText("Gespeichert");
  expect(server.sent.map(({ body }) => body)).toMatchObject([
    { changes: { upsert: [{ path: SCAN, content: written }] } },
  ]);
});

test("a text that nobody could read is never called unchanged", async () => {
  TextWorker.loads = true;
  const app = await openWriting(editPage(KEY), writingServer("- eins\n"));
  // Only its form is another one, which nobody can tell now.
  fireEvent.change(await markdownField(app), { target: { value: "* eins\n" } });
  TextWorker.loads = false;
  const dialog = await saving(app);
  await app.user.click(dialog.getByRole("button", { name: "Abbrechen" }));
  expect(whyNot()).toBeUndefined();
  // Read again, it is.
  TextWorker.loads = true;
  await app.user.click(saveButton());
  await waitFor(() => expect(whyNot()).toBe("Noch nichts geändert"));
});

test("while a text is read nothing else takes its place: neither another person's text nor the stored one", async () => {
  const server = writingServer("Alt\n");
  const app = await openWriting(editPage(KEY), server, {
    drafts: await keptDraft("Alt\n", "Meins\n"),
  });
  expect((await field()).value).toBe("Meins\n");
  server.at.text = "Deren\n";
  await askAgain(app);
  const compare = await screen.findByRole<HTMLButtonElement>("button", {
    name: "Texte vergleichen",
  });
  const discard = screen.getByRole<HTMLButtonElement>("button", { name: /Entwurf verwerfen/ });
  TextWorker.loads = true;
  TextWorker.waiting = [];
  await app.user.click(retry());
  expect([compare.disabled, discard.disabled]).toEqual([true, true]);
  act(() => TextWorker.arrive());
  expect((await editor()).textContent).toBe("Meins");
  // The other text is still asked about.
  expect(screen.getByText("Der Text wurde inzwischen geändert.")).toBeDefined();
  expect(compare.disabled).toBe(false);
});

test("what is saved is what stands there: nobody throws the draft away while it is read", async () => {
  TextWorker.loads = true;
  const app = await openWriting(editPage(KEY), writingServer("Alt\n"), {
    drafts: await keptDraft("Alt\n", "Entwurf\n"),
  });
  await markdownField(app);
  TextWorker.waiting = [];
  await waitFor(() => expect(saveButton().disabled).toBe(false));
  await app.user.click(saveButton());
  expect(
    screen.getByRole<HTMLButtonElement>("button", { name: /Entwurf verwerfen/ }).disabled,
  ).toBe(true);
  act(() => TextWorker.arrive());
  await screen.findByRole("dialog", { name: "Dokument speichern" });
});

test.each([
  ["neither of the two texts can be read", []],
  ["only the stored one cannot", [true, false]],
])("a new name alone leaves the text as it is, also when %s", async (_, next) => {
  const app = await openWriting(editPage(KEY), writingServer("* eins\n"));
  await notice();
  await app.user.click(screen.getByRole("button", { name: "Angaben ändern" }));
  const name = await screen.findByRole("textbox", { name: "Name" });
  await app.user.clear(name);
  await pasteInto(app.user, name, "Neu");
  TextWorker.next = [...next];
  const dialog = await saving(app);
  expect(dialog.queryByText(/Text von/)).toBeNull();
  expect(dialog.queryByText(/so gespeichert, wie er hier steht/)).toBeNull();
});

test("another person's text that is taken is there as it is written", async () => {
  TextWorker.loads = true;
  const server = writingServer("Alt\n");
  const app = await openWriting(editPage(KEY), server);
  fireEvent.change(await markdownField(app), { target: { value: "Meins\n" } });
  server.at.text = "* Deren Text\n";
  await askAgain(app);
  await app.user.click(await screen.findByRole("button", { name: "Texte vergleichen" }));
  const both = within(await screen.findByRole("dialog", { name: "Welcher Text gilt?" }));
  TextWorker.loads = false;
  await app.user.click(both.getByRole("button", { name: "Gespeicherten Text übernehmen" }));
  await notice();
  expect((await field()).value).toBe("* Deren Text\n");
  await waitFor(() => expect(whyNot()).toBe("Noch nichts geändert"));
  TextWorker.loads = true;
  await app.user.click(retry());
  expect(within(await editor()).getByRole("listitem").textContent).toBe("Deren Text");
  await waitFor(() => expect(whyNot()).toBe("Noch nichts geändert"));
});

test("a draft comes back as it was left, and stays one", async () => {
  const slot = draftSlot("main", ["edit", KEY]);
  const adapter = await draftStore("* eins\n", "- eins\n- zwei\n");
  const app = await openWriting(editPage(KEY), writingServer("* eins\n"), {
    drafts: guardDrafts(() => adapter),
  });
  expect((await field()).value).toBe("- eins\n- zwei\n");
  await app.user.click(retry());
  await waitFor(() => expect(retry().getAttribute("aria-disabled")).toBe("false"));
  const kept = await adapter.list(USER, slot);
  expect(kept.map(({ changes }) => (changes as DocumentDraft).text)).toEqual(["- eins\n- zwei\n"]);
  TextWorker.loads = true;
  await app.user.click(retry());
  expect(within(await editor()).getAllByRole("listitem")).toHaveLength(2);
  await waitFor(() => expect(whyNot()).toBeUndefined());
});

test("a new document has no text to read: the editor opens", async () => {
  await openWriting("/r/main/instructions/new", writingServer(""));
  await editor();
  expect(screen.queryByText(/nicht geladen/)).toBeNull();
});
