import { act, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import {
  applyTheme,
  isThemePreference,
  loadThemePreference,
  resolveTheme,
  saveThemePreference,
} from "../src/theme/theme";
import { renderApp } from "./helpers";
import { changeSystemTheme, mockSystemTheme } from "./system-theme";

const html = document.documentElement;

describe("theme toggle", () => {
  test("switches to dark: .dark on <html>, remembered in this browser", async () => {
    const { user } = await renderApp();
    expect(html.classList.contains("dark")).toBe(false);

    await user.click(screen.getByRole("button", { name: "Dunkles Design" }));

    expect(html.classList.contains("dark")).toBe(true);
    expect(localStorage.getItem("c4v.theme")).toBe("dark");
    // The button now offers the light theme.
    await user.click(screen.getByRole("button", { name: "Helles Design" }));
    expect(html.classList.contains("dark")).toBe(false);
    expect(localStorage.getItem("c4v.theme")).toBe("light");
  });

  test("the help on the same origin opens in the app's theme", async () => {
    const { user } = await renderApp();
    // No choice yet: the help follows the system, as the app does.
    expect(localStorage.getItem("vitepress-theme-appearance")).toBe("auto");
    await user.click(screen.getByRole("button", { name: "Dunkles Design" }));
    expect(localStorage.getItem("vitepress-theme-appearance")).toBe("dark");
    await user.click(screen.getByRole("button", { name: "Helles Design" }));
    expect(localStorage.getItem("vitepress-theme-appearance")).toBe("light");
  });

  test("a stored choice wins over the system theme", async () => {
    mockSystemTheme("dark");
    saveThemePreference("light");

    await renderApp();

    expect(html.classList.contains("dark")).toBe(false);
  });

  test("without a choice the system theme applies and is followed live", async () => {
    mockSystemTheme("dark");
    await renderApp();
    expect(html.classList.contains("dark")).toBe(true);

    act(() => changeSystemTheme("light"));

    expect(html.classList.contains("dark")).toBe(false);
  });
});

describe("theme functions", () => {
  test("resolveTheme follows the system only for `system`", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  test("loadThemePreference ignores unknown values", () => {
    expect(loadThemePreference()).toBe("system");
    localStorage.setItem("c4v.theme", "sepia");
    expect(loadThemePreference()).toBe("system");
    saveThemePreference("dark");
    expect(loadThemePreference()).toBe("dark");
    expect(["light", "dark", "system", "auto", 1].map(isThemePreference)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
  });

  test("applyTheme toggles the class only", () => {
    html.classList.add("other");
    applyTheme("dark");
    expect([...html.classList].sort()).toEqual(["dark", "other"]);
    applyTheme("light");
    expect([...html.classList]).toEqual(["other"]);
  });
});
