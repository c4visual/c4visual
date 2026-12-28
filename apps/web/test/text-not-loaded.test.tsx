// The part of the app that reads a text did not load, as in a page that was open while the app was upgraded (#635, D57): the page says so and
// offers another try, and never says that the text itself cannot be shown.
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DocumentMarkdown } from "../src/features/documents/document-markdown";
import { readMarkdown } from "../src/features/documents/markdown-tree";
import { TextDifference } from "../src/features/documents/text-difference-view";
import { createI18n } from "../src/i18n";

/** A worker whose file is there only while `loads`. */
class FakeWorker extends EventTarget {
  static loads = false;
  static made = 0;
  constructor() {
    super();
    FakeWorker.made += 1;
    const event = FakeWorker.loads
      ? new MessageEvent("message", { data: "ready" })
      : new Event("error");
    queueMicrotask(() => this.dispatchEvent(event));
  }
  postMessage(text: string) {
    this.dispatchEvent(new MessageEvent("message", { data: { tree: readMarkdown(text) } }));
  }
  terminate() {}
}

beforeEach(() => {
  FakeWorker.loads = false;
  FakeWorker.made = 0;
  vi.stubGlobal("Worker", FakeWorker);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const NOT_LOADED = /Ein Teil von C4visual wurde nicht geladen/;
const shown = (children: React.ReactNode) =>
  render(<I18nextProvider i18n={createI18n("de")}>{children}</I18nextProvider>);
const retry = () => screen.getAllByRole("button", { name: "Erneut versuchen" })[0] as HTMLElement;

test("the text stands there as it is written, and is drawn once another try gets through", async () => {
  shown(<DocumentMarkdown text={"# Bestellen\n"} pictures={[]} />);
  expect((await screen.findByRole("alert")).textContent).toMatch(NOT_LOADED);
  expect(screen.getByText("# Bestellen")).toBeDefined();
  expect(screen.queryByText(/ließ sich nicht aufbereiten/)).toBeNull();
  await userEvent.click(retry());
  await waitFor(() => expect(FakeWorker.made).toBe(2));
  // Failed again: the notice is still there, and the focus where it was.
  await waitFor(() => expect(document.activeElement).toBe(retry()));
  expect(screen.getByRole("alert")).toBeDefined();
  FakeWorker.loads = true;
  await userEvent.click(retry());
  expect(await screen.findByRole("heading", { name: "Bestellen" })).toBeDefined();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a comparison says nothing about the texts either, and one click tries both", async () => {
  const side = (title: string, text: string) => ({ title, text, pictures: [] });
  shown(<TextDifference before={side("Bisher", "Alt")} after={side("Neu", "Anders")} />);
  await screen.findAllByRole("alert");
  expect(screen.queryByText(/nicht Wort für Wort vergleichen/)).toBeNull();
  FakeWorker.loads = true;
  await userEvent.click(retry());
  expect(await screen.findByRole("button", { name: "Ganzer Text" })).toBeDefined();
});
