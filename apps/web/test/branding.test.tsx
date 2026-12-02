// Company branding: the app reads `GET /api/v1/branding` once at start and shows
// the logo left of "C4visual", the name in the sidebar footer and the browser tab, and the accent
// in place of the blue accent tokens in light and dark. Severity colours never change. The tab
// reads "C4visual · <name>" after the page's name (page-title.test.tsx).
import {
  BRAND_SURFACES,
  type BrandingResponse,
  brandAccentFor,
  brandAccentProblems,
  brandAccentTintFor,
  contrastRatio,
} from "@c4visual/api-contract";
import tokensCss from "@c4visual/diagram-ui/theme/tokens.css?raw";
import { render, screen, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, describe, expect, test } from "vitest";
import { Brand } from "../src/components/shell/brand";
import { createI18n } from "../src/i18n";
import {
  ACCENT_TOKENS,
  accentHoverOf,
  accentOverrideCss,
  brandAccentTokens,
  brandingFrom,
  DEFAULT_BRANDING,
  documentTitle,
  isHexColour,
} from "../src/theme/branding";
import { BrandingValueProvider } from "../src/theme/branding-provider";
import { apiCalls, NO_BRANDING, renderApp } from "./helpers";

const TOKENS = tokensCss.replace(/\r\n/g, "\n");

/** The block of tokens.css that opens with `selector {`, closing brace included. */
function blockOf(selector: string): string {
  const start = TOKENS.indexOf(`\n${selector} {\n`);
  expect(start, selector).toBeGreaterThan(-1);
  return TOKENS.slice(start, TOKENS.indexOf("\n}\n", start) + 3);
}

/** The `--c4v-*` declarations of the block that opens with `selector {`. */
function tokensOf(selector: string): Map<string, string> {
  const block = blockOf(selector);
  return new Map(
    [...block.matchAll(/^\s*--c4v-([a-z0-9-]+):\s*([^;]+);/gm)].map(([, name, value]) => [
      name ?? "",
      (value ?? "").trim(),
    ]),
  );
}

const THEMES = { light: tokensOf(":root"), dark: tokensOf(".dark") };

/** Today's accent, the one `C4V_BRAND_ACCENT` would have to be to look as before. */
const TODAY = THEMES.light.get("accent") ?? "";

/** A green that passes the startup check. */
const GREEN = "#0b6e4f";

const MUSTER: BrandingResponse = {
  name: "Muster Fertigung",
  logoUrl: "/api/v1/branding/logo?v=3f2a",
  accent: GREEN,
};

afterEach(() => {
  document.title = "";
});

function channels(colour: string): number[] {
  return [1, 3, 5].map((start) => Number.parseInt(colour.slice(start, start + 2), 16));
}

function expectNear(actual: string, expected: string, tolerance: number, label: string) {
  const want = channels(expected);
  channels(actual).forEach((channel, index) => {
    expect(
      Math.abs(channel - (want[index] ?? 0)),
      `${label}: ${actual} vs ${expected}`,
    ).toBeLessThanOrEqual(tolerance);
  });
}

describe("branding in the app", () => {
  test("without branding: the C4visual mark and name, no footer, no override, the tab ends 'C4visual'", async () => {
    const { fetchMock } = await renderApp();

    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    expect(within(nav).getByText("C4visual")).toBeTruthy();
    expect(within(nav).queryByRole("img")).toBeNull();
    expect(nav.querySelector("p")).toBeNull();
    expect(document.querySelector("style[data-c4v-branding]")).toBeNull();
    expect(document.title).toBe("Unternehmenslandschaft · C4visual");
    expect(apiCalls(fetchMock).filter((call) => call === "GET /api/v1/branding")).toHaveLength(1);
    expect(DEFAULT_BRANDING).toEqual({ name: null, logo: null, accent: null });
  });

  test("with branding: the logo left of 'C4visual', the name in the footer and the tab", async () => {
    await renderApp({ branding: MUSTER });

    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    const logo = await within(nav).findByRole("img", { name: "Muster Fertigung" });
    expect(logo.getAttribute("src")).toBe("/api/v1/branding/logo?v=3f2a");
    expect(logo.className).toContain("h-6");
    // The logo, then "C4visual", in the header; the mark is gone.
    const header = logo.parentElement as HTMLElement;
    expect(header.textContent).toBe("C4visual");
    expect(header.querySelector("svg")).toBeNull();
    expect(logo.nextElementSibling?.textContent).toBe("C4visual");
    // The company name is the sidebar's last line, above only the menu's collapse button.
    const footer = nav.querySelector(":scope > div > p") as HTMLElement;
    expect(
      footer.parentElement?.nextElementSibling?.querySelector("button")?.getAttribute("aria-label"),
    ).toBe("Menü einklappen");
    expect(footer.tagName).toBe("P");
    expect(footer.textContent).toBe("Muster Fertigung");
    expect(document.title).toBe("Unternehmenslandschaft · C4visual · Muster Fertigung");
    expect(document.querySelector("style[data-c4v-branding]")?.textContent).toBe(
      accentOverrideCss(brandAccentTokens(GREEN)),
    );
  });

  test("a logo without a name is the 'Firmenlogo'; no footer, the tab still ends 'C4visual'", async () => {
    await renderApp({ branding: { ...NO_BRANDING, logoUrl: "/api/v1/branding/logo?v=1" } });

    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    expect(await within(nav).findByRole("img", { name: "Firmenlogo" })).toBeTruthy();
    expect(nav.querySelector("p")).toBeNull();
    expect(document.title).toBe("Unternehmenslandschaft · C4visual");
    expect(document.querySelector("style[data-c4v-branding]")).toBeNull();
  });

  test("a failing branding route leaves the app as it is", async () => {
    await renderApp({ branding: 500 });

    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    expect(within(nav).getByText("C4visual")).toBeTruthy();
    expect(within(nav).queryByRole("img")).toBeNull();
    expect(document.querySelector("style[data-c4v-branding]")).toBeNull();
    expect(document.title).toBe("Unternehmenslandschaft · C4visual");
  });

  test("the sign-in page shows the logo left of 'C4visual'", async () => {
    await renderApp({ session: null, branding: MUSTER });

    expect(await screen.findByRole("heading", { level: 1, name: "Anmelden" })).toBeTruthy();
    const logo = await screen.findByRole("img", { name: "Muster Fertigung" });
    expect(logo.getAttribute("src")).toBe("/api/v1/branding/logo?v=3f2a");
    expect(logo.nextElementSibling?.textContent).toBe("C4visual");
    expect(document.title).toBe("Anmelden · C4visual · Muster Fertigung");
  });

  test("the compact rail shows the logo only, 'C4visual' for screen readers", () => {
    render(
      <I18nextProvider i18n={createI18n("de")}>
        <BrandingValueProvider branding={brandingFrom(MUSTER)}>
          <Brand compact />
        </BrandingValueProvider>
      </I18nextProvider>,
    );

    const logo = screen.getByRole("img", { name: "Muster Fertigung" });
    expect(logo.className).toContain("h-7");
    expect(screen.getByText("C4visual").className).toContain("sr-only");
  });

  test("the compact rail names the company in the logo's tooltip, as its entries do", () => {
    const rail = (branding: BrandingResponse) =>
      render(
        <I18nextProvider i18n={createI18n("de")}>
          <BrandingValueProvider branding={brandingFrom(branding)}>
            <Brand compact />
          </BrandingValueProvider>
        </I18nextProvider>,
      );

    const named = rail(MUSTER);
    const logo = screen.getByRole("img", { name: "Muster Fertigung" });
    expect((logo.parentElement as HTMLElement).getAttribute("title")).toBe("Muster Fertigung");
    // No new visual element: the logo and the screen-reader "C4visual" only.
    expect((logo.parentElement as HTMLElement).children).toHaveLength(2);
    named.unmount();

    // The mark gets the name too; without a name there is no tooltip.
    const markOnly = rail({ ...MUSTER, logoUrl: null });
    expect(markOnly.container.querySelector("svg")).toBeTruthy();
    expect(markOnly.container.querySelector("[title]")?.getAttribute("title")).toBe(
      "Muster Fertigung",
    );
    markOnly.unmount();
    const unnamed = rail({ ...NO_BRANDING, logoUrl: "/api/v1/branding/logo?v=1" });
    expect(screen.getByRole("img", { name: "Firmenlogo" })).toBeTruthy();
    expect(unnamed.container.querySelector("[title]")).toBeNull();
  });
});

describe("the branding accent", () => {
  test("replaces the accent tokens in light and dark; the severity tokens keep their values", () => {
    const style = document.createElement("style");
    // The token blocks only: jsdom does not parse Tailwind's `@theme` after them.
    style.textContent = blockOf(":root") + blockOf(".dark");
    const branding = document.createElement("style");
    branding.textContent = accentOverrideCss(brandAccentTokens(GREEN));
    document.head.append(style, branding);
    const root = document.documentElement;
    const token = (name: string) => getComputedStyle(root).getPropertyValue(`--c4v-${name}`).trim();
    const tokens = brandAccentTokens(GREEN);
    const severity = [...THEMES.light.keys()].filter((name) =>
      /^(error|warning|info|ok)-/.test(name),
    );
    expect(severity.length).toBeGreaterThan(10);
    try {
      for (const theme of ["light", "dark"] as const) {
        root.classList.toggle("dark", theme === "dark");
        for (const name of ACCENT_TOKENS) {
          expect(token(name), `${theme} ${name}`).toBe(tokens[theme][name]);
        }
        for (const name of severity) {
          expect(token(name), `${theme} ${name}`).toBe(THEMES[theme].get(name));
        }
        expect(token("on-accent")).toBe(THEMES[theme].get("on-accent"));
      }
    } finally {
      style.remove();
      branding.remove();
      root.classList.remove("dark");
    }
  });

  test("the tokens are what the server checked: the hex, brandAccentFor and the tints", () => {
    const { light, dark } = brandAccentTokens(GREEN);
    expect(brandAccentProblems(GREEN)).toEqual([]);
    expect(light.accent).toBe(GREEN);
    expect(light["accent-fill"]).toBe(GREEN);
    expect(light["accent-line"]).toBe(GREEN);
    expect(dark["accent-fill"]).toBe(GREEN);
    expect(dark.accent).toBe(brandAccentFor("dark", GREEN));
    expect(light["accent-tint"]).toBe(brandAccentTintFor("light", GREEN));
    expect(dark["accent-tint"]).toBe(brandAccentTintFor("dark", GREEN));
    // Only accent tokens: the override CSS never names another token.
    const declared = [
      ...accentOverrideCss(brandAccentTokens(GREEN)).matchAll(/--c4v-([a-z-]+):/g),
    ].map(([, name]) => name);
    expect(new Set(declared)).toEqual(new Set(ACCENT_TOKENS));
  });

  test("today's accent derives today's hover, line and tints, within a few per channel", () => {
    const { light, dark } = brandAccentTokens(TODAY);
    expect(light.accent).toBe(TODAY);
    expectNear(light["accent-hover"], THEMES.light.get("accent-hover") ?? "", 5, "light hover");
    expect(light["accent-line"]).toBe(THEMES.light.get("accent-line"));
    expectNear(light["accent-tint"], THEMES.light.get("accent-tint") ?? "", 5, "light tint");
    expectNear(dark["accent-tint"], THEMES.dark.get("accent-tint") ?? "", 5, "dark tint");
    // The dark hover follows the dark accent (brandAccentFor, a little greyer than today's
    // hand-picked #8fb0f5) as today's dark hover follows today's dark accent.
    expect(dark.accent).toBe(brandAccentFor("dark", TODAY));
    expect(dark["accent-hover"]).toBe(accentHoverOf("dark", dark.accent));
    const darkAccent = THEMES.dark.get("accent") ?? "";
    expectNear(
      accentHoverOf("dark", darkAccent),
      THEMES.dark.get("accent-hover") ?? "",
      5,
      "dark hover",
    );
  });

  test("hover reads at least as well as the accent, the dark line reaches 3:1 (non-text)", () => {
    for (const accent of [TODAY, GREEN, "#8a1538", "#5b2a86", "#00576b", "#7a4a00"]) {
      expect(brandAccentProblems(accent), accent).toEqual([]);
      const tokens = brandAccentTokens(accent);
      for (const theme of ["light", "dark"] as const) {
        for (const [surface, background] of Object.entries(BRAND_SURFACES[theme])) {
          const label = `${accent} ${theme} ${surface}`;
          expect(
            contrastRatio(tokens[theme]["accent-hover"], background),
            label,
          ).toBeGreaterThanOrEqual(contrastRatio(tokens[theme].accent, background));
          expect(
            contrastRatio(tokens[theme]["accent-line"], background),
            label,
          ).toBeGreaterThanOrEqual(3);
        }
      }
    }
  });
});

describe("branding helpers", () => {
  test("the tab title and the answer as the app shows it", () => {
    expect(documentTitle(null)).toBe("C4visual");
    expect(documentTitle("Muster Fertigung")).toBe("C4visual · Muster Fertigung");
    expect(brandingFrom(NO_BRANDING)).toEqual(DEFAULT_BRANDING);
    expect(brandingFrom(MUSTER)).toEqual({
      name: "Muster Fertigung",
      logo: { src: "/api/v1/branding/logo?v=3f2a", alt: "Muster Fertigung" },
      accent: brandAccentTokens(GREEN),
    });
  });

  test("accent overrides accept #rrggbb only", () => {
    expect(accentOverrideCss(null)).toBe("");
    expect(accentOverrideCss({})).toBe("");
    expect(
      accentOverrideCss({
        light: {
          accent: "#1F4AAE",
          "accent-hover": "red; } body { display: none",
          "accent-tint": "#fff",
        },
      }),
    ).toBe(":root:not(.dark) { --c4v-accent: #1F4AAE; }");
    expect(
      accentOverrideCss({ dark: { "accent-fill": "#3a66d4", "accent-line": "#6f93e8" } }),
    ).toBe(":root.dark { --c4v-accent-fill: #3a66d4; --c4v-accent-line: #6f93e8; }");
    expect(["#a1b2c3", "#A1B2C3", "#abc", "a1b2c3", "#a1b2c3d4"].map(isHexColour)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });
});
