// The surfaces the server's accent check measures: `BRAND_SURFACES` in
// @c4visual/api-contract, pinned to the design tokens in packages/diagram-ui, so a token change
// cannot leave the startup check measuring old colours. Here, because this app depends on both
// packages: a change to tokens.css reruns it (turbo --affected).
import {
  BRAND_SURFACES,
  brandAccentFor,
  brandAccentProblems,
  brandAccentTintFor,
  contrastRatio,
} from "@c4visual/api-contract";
import tokensCss from "@c4visual/diagram-ui/theme/tokens.css?raw";
import { describe, expect, test } from "vitest";

const TOKENS = tokensCss.replace(/\r\n/g, "\n");

/** The `--c4v-*` declarations of the block that opens with `selector {`. */
function tokensOf(selector: string): Map<string, string> {
  const start = TOKENS.indexOf(`\n${selector} {\n`);
  expect(start, selector).toBeGreaterThan(-1);
  const block = TOKENS.slice(start, TOKENS.indexOf("\n}\n", start));
  return new Map(
    [...block.matchAll(/^\s*--c4v-([a-z0-9-]+):\s*([^;]+);/gm)].map(([, name, value]) => [
      name ?? "",
      (value ?? "").trim(),
    ]),
  );
}

const themes = { light: tokensOf(":root"), dark: tokensOf(".dark") };

describe("the surfaces of the branding accent's contrast check", () => {
  test("are the light and dark surface tokens of tokens.css", () => {
    for (const [theme, surfaces] of Object.entries(BRAND_SURFACES)) {
      for (const [name, value] of Object.entries(surfaces)) {
        expect(themes[theme as keyof typeof themes].get(name), `${theme} ${name}`).toBe(value);
      }
    }
    // The text on an accent fill is white in both themes, the light theme's surface colour: the
    // light check covers it.
    expect(themes.light.get("on-accent")).toBe(BRAND_SURFACES.light.surface);
    expect(themes.dark.get("on-accent")).toBe(BRAND_SURFACES.light.surface);
  });

  test("today's accent passes; the dark theme shows it lighter, as today's dark token does", () => {
    const light = themes.light.get("accent") ?? "";
    const dark = themes.dark.get("accent") ?? "";
    expect(brandAccentProblems(light)).toEqual([]);
    expect(brandAccentFor("light", light)).toBe(light);
    expect(brandAccentFor("dark", light)).toBe("#8fa5d7");
    for (const surface of Object.values(BRAND_SURFACES.dark)) {
      expect(contrastRatio(dark, surface)).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("today's tints are the helper's tints of today's accent, within 5 per channel", () => {
    // Accent text sits on accent-tint (the active sidebar item, chips): the check measures the
    // tint brandAccentTintFor derives, which the accent tokens draw. The tints are picked by hand, so the
    // pin allows 5 per channel (light #e9effc vs #e9edf7, dark #1f2a44 vs #1d2a44).
    const accent = themes.light.get("accent") ?? "";
    const channels = (colour: string) =>
      [1, 3, 5].map((start) => Number.parseInt(colour.slice(start, start + 2), 16));
    for (const theme of ["light", "dark"] as const) {
      const token = themes[theme].get("accent-tint") ?? "";
      const derived = brandAccentTintFor(theme, accent);
      const tokenChannels = channels(token);
      channels(derived).forEach((channel, index) => {
        expect(
          Math.abs(channel - (tokenChannels[index] ?? 0)),
          `${theme} ${token} vs ${derived}`,
        ).toBeLessThanOrEqual(5);
      });
      expect(contrastRatio(themes[theme].get("accent") ?? "", token)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
