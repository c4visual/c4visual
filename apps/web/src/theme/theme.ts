import { THEME_PREFERENCES, type ThemePreference } from "@c4visual/api-contract";
import { readPreference, writePreference } from "../preferences/storage";

/** What the user picked (the contract's list). `system` follows `prefers-color-scheme`. */
export { THEME_PREFERENCES, type ThemePreference };

/** The theme actually shown. */
export type Theme = "light" | "dark";

const STORAGE_KEY = "theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

export function isThemePreference(value: unknown): value is ThemePreference {
  return typeof value === "string" && (THEME_PREFERENCES as readonly string[]).includes(value);
}

/** The stored preference of this browser; `system` if none. */
export function loadThemePreference(): ThemePreference {
  const stored = readPreference(STORAGE_KEY);
  return isThemePreference(stored) ? stored : "system";
}

export function saveThemePreference(preference: ThemePreference): void {
  writePreference(STORAGE_KEY, preference);
}

/** True if the operating system asks for a dark theme. */
export function systemPrefersDark(): boolean {
  return globalThis.matchMedia?.(DARK_QUERY).matches ?? false;
}

/** Calls `listener` when the system theme changes; returns the unsubscribe function. */
export function watchSystemTheme(listener: () => void): () => void {
  const query = globalThis.matchMedia?.(DARK_QUERY);
  if (query === undefined) return () => {};
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

export function resolveTheme(preference: ThemePreference, prefersDark: boolean): Theme {
  if (preference === "system") return prefersDark ? "dark" : "light";
  return preference;
}

/** Shows `theme`: the `.dark` class on <html> switches every token (tokens.css). */
export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  root.classList.toggle("dark", theme === "dark");
}

/**
 * Where VitePress keeps the help's theme (`vitepress-theme-appearance`: `light`, `dark` or
 * `auto`). The help is served on the app's origin (/help), so writing the user's preference
 * here makes it open in the app's theme.
 */
export const HELP_APPEARANCE_KEY = "vitepress-theme-appearance";

/** Shares `preference` with the help; storage may be unavailable, then the help follows the system. */
export function shareThemeWithHelp(preference: ThemePreference): void {
  try {
    globalThis.localStorage?.setItem(
      HELP_APPEARANCE_KEY,
      preference === "system" ? "auto" : preference,
    );
  } catch {
    // Storage unavailable: the help follows the system theme.
  }
}
