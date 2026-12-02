// The interview conversation follows its newest content unless the person scrolled up to read
// (useFollowLog in a real scroll container; jsdom has no layout, so the sizes are set by hand).
import { act, fireEvent, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ConversationLog } from "../src/features/interviews/conversation-log";
import { createI18n } from "../src/i18n";

let scrollHeight = 1000;
const CLIENT = 300;
beforeEach(() => {
  scrollHeight = 1000;
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => scrollHeight);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => CLIENT);
});
afterEach(() => vi.restoreAllMocks());

async function setup(locale: "de" | "en" = "en") {
  const i18n = await createI18n(locale);
  const ui = (change: number, sent = false) => (
    <I18nextProvider i18n={i18n}>
      <ConversationLog label="Conversation" change={change} sent={sent}>
        <p>message {change}</p>
      </ConversationLog>
    </I18nextProvider>
  );
  const result = render(ui(1));
  const log = screen.getByRole("log", { name: "Conversation" });
  return {
    ...result,
    log,
    update: (change: number, sent = false) => result.rerender(ui(change, sent)),
  };
}
const scrollTo = (log: HTMLElement, top: number) => {
  log.scrollTop = top;
  fireEvent.scroll(log);
};

test("the log opens at its end and follows new content while at the end", async () => {
  const { log, update } = await setup();
  expect(log.scrollTop).toBe(1000);
  expect(log.getAttribute("aria-live")).toBe("off");
  scrollHeight = 1400;
  update(2);
  expect(log.scrollTop).toBe(1400);
  expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
});

test("a log scrolled up to read stays and offers to jump to the latest content", async () => {
  const { log, update } = await setup();
  scrollTo(log, 200);
  scrollHeight = 1600;
  update(2);
  expect(log.scrollTop).toBe(200);
  const jump = screen.getByRole("button", { name: "Jump to latest" });
  act(() => jump.click());
  expect(log.scrollTop).toBe(1600);
  expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
  scrollHeight = 1800;
  update(3);
  expect(log.scrollTop).toBe(1800);
});

test("scrolling back to the end follows again", async () => {
  const { log, update } = await setup();
  scrollTo(log, 100);
  update(2);
  expect(screen.getByRole("button", { name: "Jump to latest" })).toBeTruthy();
  scrollTo(log, scrollHeight - CLIENT - 10);
  expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
  scrollHeight = 1300;
  update(3);
  expect(log.scrollTop).toBe(1300);
});

test("sending an answer follows to the end from wherever the log was", async () => {
  const { log, update } = await setup();
  scrollTo(log, 50);
  scrollHeight = 1200;
  update(2, true);
  expect(log.scrollTop).toBe(1200);
  expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
});

test("with reduced motion the jump is instant; otherwise it scrolls smoothly", async () => {
  const smooth = vi.fn();
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value: smooth,
  });
  const motion = vi.fn(() => ({ matches: true }) as MediaQueryList);
  vi.stubGlobal("matchMedia", motion);
  try {
    const { log, update } = await setup("de");
    scrollTo(log, 0);
    scrollHeight = 1500;
    update(2);
    act(() => screen.getByRole("button", { name: "Zu neuen Nachrichten" }).click());
    expect(smooth).not.toHaveBeenCalled();
    expect(log.scrollTop).toBe(1500);
    motion.mockReturnValue({ matches: false } as MediaQueryList);
    scrollTo(log, 0);
    update(3);
    act(() => screen.getByRole("button", { name: "Zu neuen Nachrichten" }).click());
    expect(smooth).toHaveBeenCalledWith({ top: 1500, behavior: "smooth" });
  } finally {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
  }
});
