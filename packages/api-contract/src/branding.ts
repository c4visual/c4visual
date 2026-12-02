import { z } from "zod";

// Company branding: the company name, a logo and one accent colour, set by
// the server's environment only (no admin page). The server validates them at startup and hands
// them to the web app through `GET /api/v1/branding`, which needs no session (the sign-in page
// shows the brand too). Severity colours are never part of the branding: the answer has no field
// for them.

/** The environment variables of the branding, for docs and messages that name what to set. */
export const BRANDING_VARIABLES = {
  name: "C4V_BRAND_NAME",
  logoFile: "C4V_BRAND_LOGO_FILE",
  accent: "C4V_BRAND_ACCENT",
} as const;

/** The longest company name, in characters (one line, no control characters). */
export const BRAND_NAME_MAX_LENGTH = 80;

/** The largest logo file: 200 KB. */
export const BRAND_LOGO_MAX_BYTES = 200 * 1024;

/** The logo's types, recognised by the file's content (not its extension). */
export const BRAND_LOGO_TYPES = ["image/svg+xml", "image/png"] as const;

export type BrandLogoType = (typeof BRAND_LOGO_TYPES)[number];

/** Where the server serves the logo: the app's own origin, so the app makes no other request. */
export const BRAND_LOGO_PATH = "/api/v1/branding/logo";

/** The least contrast the accent must have against every surface it is shown on (WCAG AA text). */
export const BRAND_ACCENT_MIN_CONTRAST = 4.5;

const HEX_COLOUR = /^#[0-9a-f]{6}$/;

/** A colour as the branding accepts and answers it: `#rrggbb`, lower case. */
export const BrandColour = z.string().regex(HEX_COLOUR, "must be a colour #rrggbb");

export type BrandColour = z.infer<typeof BrandColour>;

export const BRAND_THEMES = ["light", "dark"] as const;

export type BrandTheme = (typeof BRAND_THEMES)[number];

/**
 * The surface tokens the accent (text, links, focus ring) is shown on, per theme. Pinned to
 * `packages/diagram-ui/src/theme/tokens.css` by `apps/web/test/branding-surfaces.test.ts`: a
 * change there must change these values too, so the startup check measures the surfaces the app draws.
 */
export const BRAND_SURFACES = {
  light: {
    page: "#f5f5f2",
    sidebar: "#fbfbf9",
    surface: "#ffffff",
    "surface-active": "#ffffff",
    "surface-subtle": "#f7f7f5",
  },
  dark: {
    page: "#121312",
    sidebar: "#171816",
    surface: "#1c1d1b",
    "surface-active": "#363733",
    "surface-subtle": "#232422",
  },
} as const satisfies Record<BrandTheme, Record<string, BrandColour>>;

/**
 * A surface the accent is shown on: the theme's surface tokens and the accent's own tint
 * (`accent-tint`: the active sidebar item, chips, toggles draw accent text on it), which follows the
 * accent ({@link brandAccentTintFor}).
 */
export type BrandSurface = keyof (typeof BRAND_SURFACES)["light"] | "accent-tint";

/**
 * How much of the tint is the theme's base: light, white (`#1f4aae` gives `#e9edf7`, today's token
 * `#e9effc`); dark, the dark `surface` (`#1d2a44`, today's token `#1f2a44`).
 */
export const BRAND_TINT_BASE_SHARE = { light: 0.9, dark: 0.72 } as const satisfies Record<
  BrandTheme,
  number
>;

/** The channels of a `#rrggbb` colour, 0–255. */
function channels(colour: string): readonly [number, number, number] {
  const value = Number.parseInt(colour.slice(1), 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

function hex(channel: number): string {
  return Math.round(channel).toString(16).padStart(2, "0");
}

/** The relative luminance of a `#rrggbb` colour (WCAG 2.2). */
export function relativeLuminance(colour: string): number {
  const [r, g, b] = channels(colour).map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast ratio of two `#rrggbb` colours (WCAG 2.2), from 1 to 21. */
export function contrastRatio(first: string, second: string): number {
  const a = relativeLuminance(first);
  const b = relativeLuminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** `colour` mixed with `base`; `share` 0 keeps the colour, 1 is the base. */
function mixed(colour: string, base: string, share: number): BrandColour {
  const toward = channels(base);
  return `#${channels(colour)
    .map((channel, index) => hex(channel + ((toward[index] ?? channel) - channel) * share))
    .join("")}`;
}

/**
 * The accent's tint as the theme shows it (`accent-tint`, the "Neu" tint and the background of
 * accent text such as the active sidebar item): the configured colour mixed with the theme's base,
 * {@link BRAND_TINT_BASE_SHARE}. The web app's `accent-tint` tokens take this value, so the
 * startup check measures the tint the app draws.
 */
export function brandAccentTintFor(theme: BrandTheme, accent: BrandColour): BrandColour {
  const base = theme === "light" ? "#ffffff" : BRAND_SURFACES.dark.surface;
  return mixed(accent, base, BRAND_TINT_BASE_SHARE[theme]);
}

/** The surfaces the accent is checked against in a theme: the surface tokens and its tint. */
function surfacesOf(theme: BrandTheme, accent: BrandColour): [BrandSurface, BrandColour][] {
  return [
    ...(Object.entries(BRAND_SURFACES[theme]) as [BrandSurface, BrandColour][]),
    ["accent-tint", brandAccentTintFor(theme, accent)],
  ];
}

function lowestContrast(colour: string, surfaces: [BrandSurface, BrandColour][]): number {
  return Math.min(...surfaces.map(([, surface]) => contrastRatio(colour, surface)));
}

/**
 * The accent as the theme shows it. Light: the configured colour itself (text, links, focus ring,
 * and the fill under the white text in both themes). Dark: the colour mixed with white, half at
 * least (today's tokens do the same: `#1f4aae` light, `#8fb0f5` dark), more in steps of 5% until
 * it reaches {@link BRAND_ACCENT_MIN_CONTRAST} against every dark surface and the dark tint (pure
 * white does: the dark tint is at most `#5d5e5c`). No
 * single colour reaches 4.5:1 against both the white and the graphite surfaces (at most about
 * 4.1:1), so the dark theme's text needs a lighter variant of the one configured colour. The web
 * app's accent tokens take this value for the dark theme, so the startup check measures
 * what the app shows.
 */
export function brandAccentFor(theme: BrandTheme, accent: BrandColour): BrandColour {
  if (theme === "light") return accent;
  const surfaces = surfacesOf("dark", accent);
  for (let step = 10; step < 20; step++) {
    const lighter = mixed(accent, "#ffffff", step / 20);
    if (lowestContrast(lighter, surfaces) >= BRAND_ACCENT_MIN_CONTRAST) return lighter;
  }
  return "#ffffff";
}

/** The accent's lowest contrast against a theme's surfaces, below the minimum. */
export interface BrandAccentProblem {
  readonly theme: BrandTheme;
  readonly surface: BrandSurface;
  /** The surface's colour. */
  readonly background: BrandColour;
  /** The accent as the theme shows it ({@link brandAccentFor}). */
  readonly shown: BrandColour;
  readonly contrast: number;
}

/**
 * The themes in which the accent falls below {@link BRAND_ACCENT_MIN_CONTRAST} against one of its
 * surfaces (the surface tokens and its own tint): per theme the surface with the lowest contrast,
 * light first. Empty for a usable accent. Only the light theme can fail: the dark theme shows the
 * lighter variant ({@link brandAccentFor}), which reaches the minimum by construction.
 */
export function brandAccentProblems(accent: BrandColour): readonly BrandAccentProblem[] {
  const problems: BrandAccentProblem[] = [];
  for (const theme of BRAND_THEMES) {
    const shown = brandAccentFor(theme, accent);
    let lowest: BrandAccentProblem | null = null;
    for (const [surface, background] of surfacesOf(theme, accent)) {
      const contrast = contrastRatio(shown, background);
      if (lowest === null || contrast < lowest.contrast) {
        lowest = { theme, surface, background, shown, contrast };
      }
    }
    if (lowest !== null && lowest.contrast < BRAND_ACCENT_MIN_CONTRAST) problems.push(lowest);
  }
  return problems;
}

/**
 * Answer of `GET /api/v1/branding`: each field `null` when its variable is unset. `logoUrl` is a
 * path on the app's own origin (`BRAND_LOGO_PATH` with a version query that changes with the
 * file), never another host.
 */
export const BrandingResponse = z.strictObject({
  name: z.string().min(1).max(BRAND_NAME_MAX_LENGTH).nullable(),
  logoUrl: z
    .string()
    .refine(
      (url) => url === BRAND_LOGO_PATH || url.startsWith(`${BRAND_LOGO_PATH}?`),
      "must be the app's logo path",
    )
    .nullable(),
  accent: BrandColour.nullable(),
});

export type BrandingResponse = z.infer<typeof BrandingResponse>;
