import { describe, expect, test } from "vitest";
import {
  BRAND_ACCENT_MIN_CONTRAST,
  BRAND_LOGO_PATH,
  BRAND_SURFACES,
  BrandingResponse,
  brandAccentFor,
  brandAccentProblems,
  brandAccentTintFor,
  contrastRatio,
  ROUTES,
} from "../src/index";

// Company branding: the contract of `GET /api/v1/branding` and the accent's
// contrast check. The surfaces the check measures are pinned to the design tokens by
// apps/web/test/branding-surfaces.test.ts (the web app depends on both packages; this package's
// tests run in the browser's world too).

describe("the dark theme's accent", () => {
  test("is today's accent mixed half with white when that reads well, the light one as is", () => {
    expect(brandAccentFor("light", "#1f4aae")).toBe("#1f4aae");
    // The hand-picked dark token is #8fb0f5.
    expect(brandAccentFor("dark", "#1f4aae")).toBe("#8fa5d7");
    expect(brandAccentProblems("#1f4aae")).toEqual([]);
  });
});

describe("the accent's tint", () => {
  test("is the accent mixed into white (light) or the dark surface (dark), near today's tokens", () => {
    // Today's hand-picked tints are #e9effc (light) and #1f2a44 (dark).
    expect(brandAccentTintFor("light", "#1f4aae")).toBe("#e9edf7");
    expect(brandAccentTintFor("dark", "#1f4aae")).toBe("#1d2a44");
  });

  test("is a surface of the check: an accent that passes the page can fail on its own tint", () => {
    // #0077aa is 4.56:1 on the light page, but 4.33:1 on its tint #e6f1f7.
    expect(contrastRatio("#0077aa", BRAND_SURFACES.light.page)).toBeGreaterThanOrEqual(4.5);
    expect(brandAccentTintFor("light", "#0077aa")).toBe("#e6f1f7");
    const [problem, ...rest] = brandAccentProblems("#0077aa");
    expect(rest).toEqual([]);
    expect(problem).toMatchObject({
      theme: "light",
      surface: "accent-tint",
      background: "#e6f1f7",
      shown: "#0077aa",
    });
    expect(problem?.contrast).toBeLessThan(BRAND_ACCENT_MIN_CONTRAST);
  });
});

describe("contrastRatio (WCAG 2.2)", () => {
  test("black on white is 21:1, a colour on itself 1:1, in either order", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrastRatio("#1f4aae", "#1f4aae")).toBe(1);
    // A known value: #767676 on white is the classic 4.54:1.
    expect(contrastRatio("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
  });
});

describe("brandAccentProblems", () => {
  test("a light accent fails on the light surfaces, naming the worst one", () => {
    const [problem, ...rest] = brandAccentProblems("#ffcc00");
    expect(rest).toEqual([]);
    expect(problem).toMatchObject({
      theme: "light",
      surface: "page",
      background: "#f5f5f2",
      shown: "#ffcc00",
    });
    expect(problem?.contrast).toBeLessThan(BRAND_ACCENT_MIN_CONTRAST);
  });

  test("the dark theme's variant reaches 4.5:1 on every dark surface, so dark never fails", () => {
    // No colour reaches 4.5:1 against both #ffffff and #1c1d1b, so the dark theme shows the accent
    // mixed with white: half at least, more where the colour needs it.
    expect(brandAccentFor("dark", "#c00000")).toBe("#e38c8c");
    expect(brandAccentFor("dark", "#000080")).toBe("#a6a6d3");
    expect(brandAccentFor("dark", "#000000")).toBe("#a6a6a6");
    const levels = [0x00, 0x33, 0x66, 0x99, 0xcc, 0xff];
    for (const r of levels) {
      for (const g of levels) {
        for (const b of levels) {
          const accent = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
          const shown = brandAccentFor("dark", accent);
          const tint = brandAccentTintFor("dark", accent);
          for (const surface of [...Object.values(BRAND_SURFACES.dark), tint]) {
            expect(contrastRatio(shown, surface), `${accent} → ${shown}`).toBeGreaterThanOrEqual(
              BRAND_ACCENT_MIN_CONTRAST,
            );
          }
          expect(brandAccentProblems(accent).map(({ theme }) => theme)).not.toContain("dark");
        }
      }
    }
  });

  test("the boundary is 4.5:1: just above passes, just below fails", () => {
    // #767676 is 4.54:1 on white, but the light page (#f5f5f2) is darker: 4.2:1.
    expect(brandAccentProblems("#767676").map(({ theme }) => theme)).toEqual(["light"]);
    expect(brandAccentProblems("#6b6b6b")).toEqual([]);
    expect(contrastRatio("#6b6b6b", BRAND_SURFACES.light.page)).toBeGreaterThanOrEqual(4.5);
    // On the grey's own tint (#f1f1f1): #6e6e6e reaches 4.51:1, #707070 only 4.38:1, though it
    // still reaches 4.53:1 on the page.
    expect(brandAccentProblems("#6e6e6e")).toEqual([]);
    expect(brandAccentProblems("#707070").map(({ surface }) => surface)).toEqual(["accent-tint"]);
  });

  test("typical company colours pass", () => {
    for (const accent of ["#c00000", "#000080", "#005a9c", "#00643c", "#5c2d91", "#000000"]) {
      expect(brandAccentProblems(accent), accent).toEqual([]);
    }
  });
});

describe("the branding route", () => {
  test("is public, takes no input and answers name, logo URL and accent", () => {
    expect(ROUTES.branding).toMatchObject({
      method: "GET",
      path: "/api/v1/branding",
      role: "public",
      tokenScope: "none",
      status: 200,
      response: BrandingResponse,
      errors: [],
    });
    expect("request" in ROUTES.branding).toBe(false);
  });

  test("each field is nullable; there is no other field (no severity colours)", () => {
    const none = { name: null, logoUrl: null, accent: null };
    expect(BrandingResponse.parse(none)).toEqual(none);
    const set = {
      name: "Muster Fertigung GmbH",
      logoUrl: `${BRAND_LOGO_PATH}?v=0123456789abcdef`,
      accent: "#005a9c",
    };
    expect(BrandingResponse.parse(set)).toEqual(set);
    expect(Object.keys(BrandingResponse.shape).sort()).toEqual(["accent", "logoUrl", "name"]);
    expect(BrandingResponse.safeParse({ ...none, errorColour: "#ff0000" }).success).toBe(false);
  });

  test("refuses a logo on another origin and a colour that is not #rrggbb", () => {
    const none = { name: null, logoUrl: null, accent: null };
    for (const logoUrl of ["https://cdn.example.com/logo.svg", "//cdn.example.com/logo.svg"]) {
      expect(BrandingResponse.safeParse({ ...none, logoUrl }).success, logoUrl).toBe(false);
    }
    for (const accent of ["#FFF", "005a9c", "red", "#005A9C", "#005a9c80"]) {
      expect(BrandingResponse.safeParse({ ...none, accent }).success, accent).toBe(false);
    }
    expect(BrandingResponse.safeParse({ ...none, name: "" }).success).toBe(false);
  });
});
