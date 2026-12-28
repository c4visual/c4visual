// The writing page when something is in the way (#568): the document goes away while somebody writes, a text is too
// long or none the editor can hold, the stored text is taken instead of one's own; and which documents that are there
// nobody may open to write.
import { MAX_DOCUMENT_BYTES } from "@c4visual/model";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { pasteInto } from "./helpers";
import { shown } from "./settle";
import {
  askAgain,
  editPage,
  KEY,
  markdownField,
  openWriting,
  SCAN,
  save,
  saveButton,
  whyNot,
  withoutLayout,
  writingServer,
} from "./write-document-fixtures";

let restore: () => void;
beforeAll(() => {
  restore = withoutLayout();
});
afterAll(() => restore());

describe("while somebody writes", () => {
  test("the document is deleted: the text stays to be copied, and nothing can be saved", async () => {
    const server = writingServer("Alt\n");
    const app = await openWriting(editPage(KEY), server);
    const field = await markdownField(app);
    await app.user.clear(field);
    await pasteInto(app.user, field, "Eine Stunde Arbeit\n");
    await waitFor(() => expect(whyNot()).toBeUndefined());
    server.at.deleted = true;
    await askAgain(app);
    expect(await screen.findByText("Dieses Dokument gibt es nicht mehr.")).toBeDefined();
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Markdown" }).value).toBe(
      "Eine Stunde Arbeit\n",
    );
    expect(whyNot()).toBe("Nicht mehr in main");
    // There is nothing left to delete.
    expect(screen.queryByRole("button", { name: "Dokument löschen" })).toBeNull();
    expect(server.sent).toEqual([]);
  });

  test("the text of another person is taken: it is in the editor, and there is nothing to save", async () => {
    const server = writingServer("Alt\n");
    const app = await openWriting(editPage(KEY), server);
    const field = await markdownField(app);
    await app.user.clear(field);
    await pasteInto(app.user, field, "Meins\n");
    server.at.text = "* Deren Text\n";
    await askAgain(app);
    await app.user.click(await screen.findByRole("button", { name: "Texte vergleichen" }));
    const both = within(await screen.findByRole("dialog", { name: "Welcher Text gilt?" }));
    await app.user.click(both.getByRole("button", { name: "Gespeicherten Text übernehmen" }));
    const editor = await screen.findByRole("textbox", { name: "Text des Dokuments" });
    expect(within(editor).getByRole("listitem").textContent).toBe("Deren Text");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Der Text wurde inzwischen geändert.")).toBeNull();
    await waitFor(() => expect(whyNot()).toBe("Noch nichts geändert"));
  });

  test("another form of the same Markdown is no change: „Speichern“ says so, and what is written then is one", async () => {
    const server = writingServer("- eins\n");
    const app = await openWriting(editPage(KEY), server);
    const field = await markdownField(app);
    fireEvent.change(field, { target: { value: "* eins\n" } });
    await waitFor(() => expect(whyNot()).toBeUndefined());
    await app.user.click(saveButton());
    await waitFor(() => expect(whyNot()).toBe("Noch nichts geändert"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(field.value).toBe("* eins\n");
    fireEvent.change(field, { target: { value: "* zwei\n" } });
    await save(app);
    expect(server.sent.map(({ body }) => body)).toMatchObject([
      { changes: { upsert: [{ path: SCAN, content: "- zwei\n" }] } },
    ]);
  });

  test("the same words are a change again once another text is stored", async () => {
    const server = writingServer("- eins\n");
    const app = await openWriting(editPage(KEY), server);
    const field = await markdownField(app);
    fireEvent.change(field, { target: { value: "* eins\n" } });
    await waitFor(() => expect(whyNot()).toBeUndefined());
    await app.user.click(saveButton());
    await waitFor(() => expect(whyNot()).toBe("Noch nichts geändert"));
    server.at.text = "Deren Text\n";
    await askAgain(app);
    await app.user.click(await screen.findByRole("button", { name: "Texte vergleichen" }));
    const both = within(await screen.findByRole("dialog", { name: "Welcher Text gilt?" }));
    await app.user.click(both.getByRole("button", { name: "Meinen Text behalten" }));
    await waitFor(() => expect(whyNot()).toBeUndefined());
  });

  test("a text may have 1 MB as it is stored, not one byte more", async () => {
    const app = await openWriting(editPage(KEY), writingServer("Alt\n"));
    const field = await markdownField(app);
    // Two bytes each: counted as characters it would be half as long.
    const most = "ä".repeat(MAX_DOCUMENT_BYTES / 2);
    fireEvent.change(field, { target: { value: most } });
    await waitFor(() => expect(whyNot()).toBeUndefined());
    fireEvent.change(field, { target: { value: `${most}x` } });
    await waitFor(() => expect(whyNot()).toBe("Der Text ist zu lang (höchstens 1 MB)"));
  });
});

/** The worker that reads a text for the editor, and finds that the editor cannot hold it (or runs out of time). */
class CannotHold extends EventTarget {
  constructor(url: URL) {
    super();
    if (!url.pathname.includes("settle.worker")) throw new Error(`no worker for ${url.pathname}`);
    this.answer("ready");
  }
  private answer(data: unknown) {
    queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", { data })));
  }
  postMessage() {
    this.answer(null);
  }
  terminate() {}
}

test("a text the editor cannot hold is edited as Markdown and saved byte for byte", async () => {
  vi.stubGlobal("Worker", CannotHold);
  // The app would write each of these lines in another form.
  const text = "Maße\n====\n\n* __eins__\n\n\n|A|B|\n|:-:|-|\n|1|";
  const changed = `${text}\n\n* neu  \n\n`;
  const server = writingServer(text);
  const app = await openWriting(editPage(KEY), server);
  const field = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Markdown" });
  expect(field.value).toBe(text);
  expect(
    screen.getByText(/kann der Editor nicht aufbereiten, ohne etwas zu verändern/),
  ).toBeDefined();
  expect(whyNot()).toBe("Noch nichts geändert");
  fireEvent.change(field, { target: { value: changed } });
  // Asked for the other view, it stays in this one.
  await app.user.click(screen.getByRole("button", { name: "Text" }));
  await waitFor(() => expect(whyNot()).toBeUndefined());
  expect(screen.queryByRole("textbox", { name: "Text des Dokuments" })).toBeNull();
  await save(app);
  expect(server.sent.map(({ body }) => body)).toMatchObject([
    { changes: { upsert: [{ path: SCAN, content: changed }], delete: [] } },
  ]);
});

test("a document with only an address has no text to write; its address can be changed", async () => {
  const server = writingServer("Alt\n");
  const app = await openWriting(editPage("document:lager.regeln"), server);
  const address = await screen.findByRole<HTMLInputElement>("textbox", { name: /Adresse/ });
  expect(address.value).toBe("https://a.example/regeln");
  expect(screen.queryByRole("region", { name: "Text des Dokuments" })).toBeNull();
  expect(screen.queryByText(/keinen lesbaren Text/)).toBeNull();
  // Nobody asks for a text that is not there.
  expect(server.read).toEqual([]);
  expect(whyNot()).toBe("Noch nichts geändert");
  await app.user.clear(address);
  await pasteInto(app.user, address, "javascript:alert(1)");
  expect(whyNot()).toBe("Die Adresse stimmt noch nicht");
  await app.user.clear(address);
  await pasteInto(app.user, address, "https://a.example/neu");
  await save(app);
  expect(server.sent.map(({ body }) => body)).toMatchObject([
    {
      operations: [
        {
          op: "setDocumentField",
          document: "document:lager.regeln",
          url: "https://a.example/neu",
        },
      ],
    },
  ]);
});

describe("nobody gets a page to write on", () => {
  const GUIDE = "document:neustart";
  test.each([
    ["another department's Key-User", KEY, { role: "keyuser", departments: ["org:zoll"] }],
    ["a viewer", KEY, { role: "viewer" }],
    ["a Key-User for a guide of IT", GUIDE, { role: "keyuser", departments: ["org:lager"] }],
  ] as const)("%s", async (_name, key, { role, ...scope }) => {
    const departments = "departments" in scope ? [...scope.departments] : [];
    await openWriting(editPage(key), writingServer("Alt\n"), { who: { role, departments } });
    expect(await screen.findByText(/Sie können hier keine Dokumente schreiben/)).toBeDefined();
    expect(document.querySelector("[data-writer], textarea")).toBeNull();
  });

  test("in a snapshot", async () => {
    await openWriting(editPage(KEY, "snapshot/alt"), writingServer("Alt\n"));
    expect(await screen.findByText(/Sie können hier keine Dokumente schreiben/)).toBeDefined();
  });

  test.each([
    ["a key nobody has", "document:lager.weg"],
    ["the key of something else", "element:erp"],
    ["no key at all", "weg"],
  ])("with %s", async (_name, key) => {
    const server = writingServer("Alt\n");
    await openWriting(editPage(key), server);
    await shown(() => screen.queryByText("Dieses Element gibt es in diesem Stand nicht."));
    expect(document.querySelector("[data-writer], textarea")).toBeNull();
    expect(server.read).toEqual([]);
  });
});
