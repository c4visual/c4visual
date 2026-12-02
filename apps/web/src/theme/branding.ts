/**
 * Company branding (ADR-0012): the company's name, logo and accent colour, which the admin
 * sets in the server's environment (`C4V_BRAND_*`). The app reads
 * `GET /api/v1/branding` once at start (`brandingQuery`, also on the sign-in page) and shows it:
 * the logo left of "C4visual" in the sidebar header, the name in the sidebar footer
 * and the browser tab, the accent in place of the blue accent tokens. Severity colours never
 * change: only the `ACCENT_TOKENS` can be overridden. Without branding the app looks as before
 * (`DEFAULT_BRANDING`).
 */
import {
  BRAND_SURFACES,
  type BrandColour,
  type BrandingResponse,
  type BrandTheme,
  brandAccentFor,
  brandAccentTintFor,
} from "@c4visual/api-contract";

/** The product's name: the sidebar header and the browser tab always show it. */
export const PRODUCT_NAME = "C4visual";

/** Accent tokens a company may override, per theme. Values are `#rrggbb`. */
export const ACCENT_TOKENS = [
  "accent",
  "accent-hover",
  "accent-fill",
  "accent-line",
  "accent-tint",
] as const;

export type AccentToken = (typeof ACCENT_TOKENS)[number];

export type AccentColors = Readonly<Partial<Record<AccentToken, string>>>;

/** Every accent token of one theme. */
export type AccentTokens = Readonly<Record<AccentToken, string>>;

export interface AccentOverride {
  readonly light?: AccentColors;
  readonly dark?: AccentColors;
}

export interface BrandingLogo {
  /** Image URL (same origin; the app makes no external requests). */
  readonly src: string;
  /** Alternative text: the company name; `null` without one (the UI then says "Firmenlogo"). */
  readonly alt: string | null;
}

export interface Branding {
  /** The company name, in the sidebar footer and the browser tab; `null` without one. */
  readonly name: string | null;
  /** Company logo, left of "C4visual"; `null` shows the C4visual mark. */
  readonly logo: BrandingLogo | null;
  /** Accent colours; `null` keeps the design tokens. */
  readonly accent: AccentOverride | null;
}

export const DEFAULT_BRANDING: Branding = {
  name: null,
  logo: null,
  accent: null,
};

const HEX_COLOUR = /^#[0-9a-f]{6}$/i;

/** True for the colour format branding accepts: `#rrggbb`. */
export function isHexColour(value: string): boolean {
  return HEX_COLOUR.test(value);
}

function channels(colour: string): readonly [number, number, number] {
  const value = Number.parseInt(colour.slice(1), 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

/** Black and white as channels (no raw colour in the source, `test/tokens.test.ts`). */
const BLACK = [0, 0, 0] as const;
const WHITE = [255, 255, 255] as const;

/** `colour` mixed with `base`; `share` 0 keeps the colour, 1 is the base. */
function mix(colour: string, base: string | readonly number[], share: number): string {
  const toward = typeof base === "string" ? channels(base) : base;
  return `#${channels(colour)
    .map((channel, index) =>
      Math.round(channel + ((toward[index] ?? channel) - channel) * share)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/**
 * How the derived tokens follow the accent: the hover a quarter darker in light and a quarter
 * lighter in dark, as today's hover tokens follow today's accents (within a few per channel,
 * `test/branding.test.tsx`), so it reads better on its surfaces than the accent; the dark line a
 * fifth toward the dark surface (at least 3:1 on every dark surface, as a focus ring needs).
 */
export const DERIVED_SHARES = { hover: 0.25, darkLine: 0.2 } as const;

/** The hover of an accent as the theme shows it (`shown`): darker in light, lighter in dark. */
export function accentHoverOf(theme: BrandTheme, shown: string): string {
  return mix(shown, theme === "light" ? BLACK : WHITE, DERIVED_SHARES.hover);
}

/**
 * The accent tokens of a configured accent, per theme, as the server checked them: the
 * light `accent` and `accent-line` and both themes' `accent-fill` (the fill under white text) are
 * the colour itself. The dark `accent` is `brandAccentFor("dark", …)`, and the dark hover and line
 * derive from that lighter variant, not from the raw colour. Both tints are `brandAccentTintFor`,
 * the tint the startup check measures accent text on.
 */
export function brandAccentTokens(accent: BrandColour): Readonly<Record<BrandTheme, AccentTokens>> {
  const tokens = (theme: BrandTheme): AccentTokens => {
    const shown = brandAccentFor(theme, accent);
    return {
      accent: shown,
      "accent-hover": accentHoverOf(theme, shown),
      "accent-fill": accent,
      "accent-line":
        theme === "light"
          ? shown
          : mix(shown, BRAND_SURFACES.dark.surface, DERIVED_SHARES.darkLine),
      "accent-tint": brandAccentTintFor(theme, accent),
    };
  };
  return { light: tokens("light"), dark: tokens("dark") };
}

/** The branding the server answers, as the app shows it; unset fields keep the defaults. */
export function brandingFrom(response: BrandingResponse): Branding {
  return {
    name: response.name,
    logo: response.logoUrl === null ? null : { src: response.logoUrl, alt: response.name },
    accent: response.accent === null ? null : brandAccentTokens(response.accent),
  };
}

/** The browser tab's title: "C4visual · <name>", plain "C4visual" without a name. */
export function documentTitle(name: string | null): string {
  return name === null ? PRODUCT_NAME : `${PRODUCT_NAME} · ${name}`;
}

function declarations(colours: AccentColors | undefined): string {
  if (colours === undefined) return "";
  return ACCENT_TOKENS.flatMap((token) => {
    const value = colours[token];
    return value !== undefined && isHexColour(value) ? [`--c4v-${token}: ${value};`] : [];
  }).join(" ");
}

/**
 * CSS that overrides the accent tokens: light values on `:root:not(.dark)`, dark values on
 * `:root.dark`, so a light-only override keeps the dark tokens. Values that are not `#rrggbb` are
 * dropped, so settings can never inject other CSS, and only `ACCENT_TOKENS` are declared, so the
 * severity colours never change. Empty without an override.
 */
export function accentOverrideCss(accent: AccentOverride | null): string {
  if (accent === null) return "";
  const rules: string[] = [];
  const light = declarations(accent.light);
  const dark = declarations(accent.dark);
  if (light !== "") rules.push(`:root:not(.dark) { ${light} }`);
  if (dark !== "") rules.push(`:root.dark { ${dark} }`);
  return rules.join("\n");
}
