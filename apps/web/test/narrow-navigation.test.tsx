import { act, screen, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { renderApp } from "./helpers";
import { shown } from "./settle";

/** Only the navigation breakpoint changes; theme and reduced motion retain their real test ports. */
function viewport(initial: boolean) {
  const original = window.matchMedia;
  let narrow = initial;
  const media = new EventTarget() as MediaQueryList;
  Object.defineProperties(media, {
    matches: { get: () => narrow },
    media: { value: "(max-width: 779px)" },
  });
  window.matchMedia = (query) => (query === "(max-width: 779px)" ? media : original(query));
  return (next: boolean) => {
    narrow = next;
    act(() => {
      media.dispatchEvent(new Event("change"));
    });
  };
}

describe("navigation below 780px", () => {
  test.each([
    [
      "de",
      "Hauptnavigation",
      "Navigation öffnen",
      "Navigation schließen",
      "Prozesse",
      "Wertströme",
    ],
    ["en", "Main navigation", "Open navigation", "Close navigation", "Processes", "Value streams"],
  ] as const)(
    "%s: navigation starts closed, opens with names and closes after navigating",
    async (locale, label, open, close, processes, title) => {
      viewport(true);
      const { user } = await renderApp({ locale });
      expect(screen.queryByRole("navigation", { name: label })).toBeNull();
      // Content is present immediately; physical viewport/overflow is covered in real browser CI.
      expect(screen.getByRole("heading", { level: 1 })).toBeTruthy();
      const menu = screen.getByRole("button", { name: open });
      await user.click(menu);
      const dialog = screen.getByRole("dialog", { name: label });
      expect(within(dialog).getByRole("button", { name: close })).toBeTruthy();
      const nav = within(dialog).getByRole("navigation", { name: label });
      const link = within(nav).getByRole("link", { name: processes });
      expect(link.getAttribute("href")).toBe("/r/main/process");
      // The wide sidebar's labelled entries, not the icon rail: touch shows no tooltip.
      expect(link.textContent).toBe(processes);
      expect(link.getAttribute("title")).toBeNull();
      expect(dialog.className).toContain("w-[220px]");
      await user.click(link);
      // The Processes page's title is its leading view, the value streams (#265).
      await shown(() => screen.queryByRole("heading", { name: title, level: 1 }));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByRole("navigation", { name: label })).toBeNull();
      expect(document.activeElement).toBe(menu);
      // Escape also closes the sheet and returns to its trigger, without navigating.
      await user.click(menu);
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.activeElement).toBe(menu);
    },
  );

  test("expanding a window closes the sheet and moves focus to the current desktop entry", async () => {
    const resize = viewport(true);
    const { user } = await renderApp();
    await user.click(screen.getByRole("button", { name: "Navigation öffnen" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    resize(false);
    const nav = await shown(() => screen.queryByRole("navigation", { name: "Hauptnavigation" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Navigation öffnen" })).toBeNull();
    expect(document.activeElement).toBe(nav.querySelector("[aria-current='page']"));
    resize(true);
    expect(screen.queryByRole("navigation", { name: "Hauptnavigation" })).toBeNull();
    expect(screen.getByRole("button", { name: "Navigation öffnen" })).toBeTruthy();
  });

  test("the global palette shortcut replaces the sheet and keeps its return focus", async () => {
    viewport(true);
    const { user } = await renderApp();
    const menu = screen.getByRole("button", { name: "Navigation öffnen" });
    await user.click(menu);
    await user.keyboard("{Control>}k{/Control}");
    expect(screen.queryByRole("dialog", { name: "Hauptnavigation" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Befehlspalette" })).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(menu);
  });

  test("a history-style route change also closes navigation", async () => {
    viewport(true);
    const { user, router } = await renderApp();
    const menu = screen.getByRole("button", { name: "Navigation öffnen" });
    await user.click(menu);
    await act(async () => {
      await router.navigate({ to: "/r/$ref/process", params: { ref: "main" } });
    });
    await shown(() => screen.queryByRole("heading", { level: 1, name: "Wertströme" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await shown(() => (document.activeElement === menu ? menu : null));
  });

  test("without matchMedia the existing desktop navigation remains available", async () => {
    vi.stubGlobal("matchMedia", undefined);
    await renderApp();
    expect(screen.getByRole("navigation", { name: "Hauptnavigation" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Navigation öffnen" })).toBeNull();
  });
});
