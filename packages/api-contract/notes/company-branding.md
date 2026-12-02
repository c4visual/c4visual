# Company branding

`branding.ts`: `BRANDING_VARIABLES` (`C4V_BRAND_NAME`, `C4V_BRAND_LOGO_FILE`, `C4V_BRAND_ACCENT`),
the limits `BRAND_NAME_MAX_LENGTH` (80), `BRAND_LOGO_MAX_BYTES` (200 KB), `BRAND_LOGO_TYPES` /
`BrandLogoType` (`image/svg+xml`, `image/png`) and `BRAND_ACCENT_MIN_CONTRAST` (4.5),
`BRAND_LOGO_PATH` (`/api/v1/branding/logo`, served by the server itself), `BrandColour`
(`#rrggbb`, lower case) and `BrandingResponse` (strict `{ name, logoUrl, accent }`, each nullable;
`logoUrl` only on `BRAND_LOGO_PATH`; no field for severity colours). The route `branding`
(`GET /api/v1/branding`) is public (`tokenScope: none`), no input, no errors: the sign-in page
reads it.

The contrast check, shared so the server validates what the web app shows:
`relativeLuminance` / `contrastRatio` (WCAG 2.2), `BRAND_THEMES`, `BRAND_SURFACES` (per theme
`page`, `sidebar`, `surface`, `surface-active`, `surface-subtle`; pinned to
`packages/diagram-ui/src/theme/tokens.css` by `apps/web/test/branding-surfaces.test.ts`: the web
app depends on both packages, so a token change reruns it under `turbo --affected`), `brandAccentFor(theme, accent)` (light: the colour itself; dark: mixed with white,
half at least and in 5% steps until 4.5:1 against every dark surface and the dark tint, since no
single colour reaches 4.5:1 against both `#ffffff` and `#1c1d1b`), `brandAccentTintFor(theme,
accent)` (the `accent-tint`: the colour mixed into white at `BRAND_TINT_BASE_SHARE.light` 0.9, or
into the dark `surface` at `.dark` 0.72; within 5 per channel of today's hand-picked tints, pinned
by the same web test) and `brandAccentProblems(accent)` (per theme the lowest-contrast surface
below the minimum, the tint included as `accent-tint`: `{ theme, surface, background, shown,
contrast }`). The web app's accent tokens (`brandAccentTokens` in apps/web) take
`brandAccentFor(theme, accent)` for `accent` and `brandAccentTintFor(theme, accent)` for
`accent-tint`, so the server checks what the app shows.
