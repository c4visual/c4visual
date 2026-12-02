import { screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { isApplePlatform } from "../src/lib/platform";
import { renderApp } from "./helpers";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("isApplePlatform", () => {
  test.each([
    [{ userAgentData: { platform: "macOS" } }, true],
    [{ userAgentData: { platform: "Windows" }, platform: "MacIntel" }, false],
    [{ userAgentData: { platform: "" }, platform: "MacIntel" }, true],
    [{ platform: "MacIntel" }, true],
    [{ platform: "iPad" }, true],
    [{ platform: "iPhone" }, true],
    [{ platform: "Win32" }, false],
    [{ platform: "Linux x86_64" }, false],
    [{ userAgentData: { platform: "Linux" } }, false],
    [{}, false],
    [undefined, false],
  ])("%j → %s", (source, expected) => {
    expect(isApplePlatform(source)).toBe(expected);
  });
});

/** The search field's keyboard hint, the last part of its accessible name. */
async function searchHint(locale: "de" | "en"): Promise<string | null | undefined> {
  await renderApp({ locale });
  const search = screen.getByRole("button", {
    name:
      locale === "de"
        ? /^Suchen: System, Prozess, Stammdaten …/
        : /^Search: system, process, master data …/,
  });
  return search.querySelector("kbd")?.textContent;
}

describe("the search field's shortcut hint", () => {
  test.each([
    ["de", "Strg K"],
    ["en", "Ctrl K"],
  ] as const)("Windows and Linux, %s: %s", async (locale, hint) => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");

    expect(await searchHint(locale)).toBe(hint);
  });

  test.each(["de", "en"] as const)("macOS, %s: ⌘ K", async (locale) => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");

    expect(await searchHint(locale)).toBe("⌘ K");
  });
});
