# Design tokens

The tokens and the fonts are diagram-ui's (`packages/diagram-ui/src/theme/`), so the VS
Code preview shares the look and no app imports another. `main.tsx` imports
`@c4visual/diagram-ui/theme/fonts.css` first and `src/theme/index.css` imports
`@c4visual/diagram-ui/theme/tokens.css` after `@import "tailwindcss"`, so the built stylesheet
keeps its order: the font faces before Tailwind's layers, the tokens after them.
`@c4visual/diagram-ui/theme.css` imports both, for a consumer that takes the whole look.
diagram-ui's `tokens.css` is the only file with raw colour values (tests enforce it for this app's
`src/`, which has none, and for diagram-ui's; they skip comments, so a comment may mention a colour).
Every token is a CSS custom property `--c4v-<name>`: light on `:root`, dark on `.dark` (a class on
`<html>`, set by `ThemeProvider`). `@theme inline` maps each to a Tailwind colour
`--color-<name>`, so `bg-surface`, `text-text-muted`, `border-border-control`, `stroke-connector`
work in both themes. Tailwind's default palette is removed: `bg-red-500` does not exist.

**Input borders.** `border-border-input` (3:1 against
every surface, `test/tokens.test.ts`) goes only on boxes you type into or pick from: `input`,
`select`, `textarea`, a `DropdownMenuTrigger` button that shows its value like a select, the
conflict editor's text box. Buttons (also secondary ones), choice buttons, segmented controls,
cards, dialogs and menus keep `border-border-control`. `test/input-border.test.ts` lists every
file that uses `border-input` with its count: a new field adds its line there, and a button, card
or menu with it fails.

| Group | Names |
|---|---|
| Surfaces | `page`, `sidebar`, `surface`, `surface-active` (active segment), `surface-subtle`, `track`, `border`, `border-control` (buttons, cards, dialogs, menus), `border-input` (fields, selects, text areas, value pickers only) |
| Text | `text`, `text-2`, `text-3`, `text-muted`, `emphasis` (1.5px border of leading elements) |
| Accent | `accent` (text, links), `accent-hover`, `accent-fill` (primary fill), `accent-line`, `accent-tint`, `on-accent` |
| Product logo | `brand-mark`: the transparent logo's colour, a deeper cyan `#0891a3` in light (3.4:1 on `page`), the logo's own cyan `#01eef2` in dark; used only by `BrandMark` (the favicon and `docs/assets/c4visual-logo.svg` switch the same two colours with `prefers-color-scheme`) |
| Diagrams, code | `connector`, `code-keyword`, `code-string`, `lane`, `lane-ot`, `lane-external`, `lane-capability`, `card-ot-border`, `card-external`, `card-external-border`, `card-overlap-border` (capability tile with several systems), `local-bg`, `local-border` |
| Severity | `error-text`/`-line`/`-bg`, `warning-text`/`-line`/`-bg`/`-card`/`-card-border`, `info-text`/`-line`/`-bg`/`-card`/`-card-border`, `ok-text`, `ok-bg` |
| Elevation | `shadow`, `overlay` |

Touch icon: Safari's Favourites, Start Page and Home Screen tiles ignore the SVG favicon and show a
letter unless `index.html` names a PNG `apple-touch-icon`. `public/apple-touch-icon.png` is the
favicon's paths in the light `brand-mark` `#0891a3` on white, the favicon's viewBox widened by
150 units on every side (`26 18 1202 1202`), drawn at 180 × 180 in Chromium and kept as opaque
8-bit RGB: iOS fills transparent pixels with black and rounds the corners itself, and a PNG cannot
follow dark mode. `test/touch-icon.test.ts` holds the size, the colour type and the link. A logo
change redraws it the same way.

Fonts: `--c4v-font-sans` (`"IBM Plex Sans", system-ui, sans-serif`) and `--c4v-font-mono`
(`"IBM Plex Mono", ui-monospace, monospace`) as Tailwind `font-sans`/`font-mono`. The font files
are bundled ([ADR-0019](../../../docs/adr/0019-ofl-font-files.md), OFL-1.1): `main.tsx` imports
diagram-ui's `theme/fonts.css`, whose `@font-face` rules point at IBM's own pre-split woff2 files
(`@ibm/plex-sans`/`@ibm/plex-mono`, dependencies of diagram-ui, `fonts/split/woff2/`,
unmodified; relative `url()`s into diagram-ui's `node_modules`) for the weights the design uses
(Sans 400/500/600/700, Mono 400, and Mono 600 and 400 italic for the editor's declared ids and
comments) and the Latin1, Latin2 and Pi subsets. Each uses the
`unicode-range` IBM declares for it. Vite emits 21 woff2 files to `/assets/`,
and browsers load each subset as needed. Pi covers symbols including the process list's `→`.
The rules specify only woff2 files. A new
weight or subset is a new rule there and in `test/fonts.test.ts`, which compares every range with
IBM's. Nothing loads from a CDN. The packages' install telemetry is dropped (root
`pnpm-workspace.yaml`: `@ibm/telemetry-js` overridden to `-`, `allowBuilds: false`). The dark
error values are approved and listed in the design README's dark table.

`index.css` also `@source`s `packages/diagram-ui/src`, so classes used there are generated. In SVG
use the classes (`stroke-connector`) or `var(--c4v-…)`, never hex values.

Branding (`theme/branding.ts`): `{ name, logo, accent }`, default
`DEFAULT_BRANDING` (all `null`: the C4visual mark, the token accent, no footer, tab "C4visual").
`brandingQuery` (`lib/api.ts`, public `GET /api/v1/branding`, staleTime and gcTime infinite) is
read once at start: `main.tsx` prefetches it beside the router's first load, and
`BrandingProvider` (`theme/branding-provider.tsx`) observes it, with `DEFAULT_BRANDING` until it
answers and when it fails (the app never waits for it), so the sign-in page has it too.
`brandingFrom(response)` makes the answer a `Branding`; `BrandingValueProvider` provides one
(component tests pass their own), writes the accent override as `<style data-c4v-branding>` and
sets `document.title`: `documentTitle(name)` ("C4visual · <name>", plain `PRODUCT_NAME`
"C4visual" without one) after the page's name (see Rules, "Page titles"). `Brand` (`components/shell/brand.tsx`) shows the logo 24px high (at
most 112px wide) left of "C4visual" in place of the mark (alt: the name, else
`shell.brand.logo` "Firmenlogo"); the 64px rail as before (the 28px mark or logo, "C4visual"
for screen readers), with the company name as the mark's or logo's `title` tooltip, as the rail's
entries carry their names (following that approved part; no tooltip
without a name, no new visual element). `BrandFooter` puts the company name at the foot of the
wide sidebar (`mt-auto`, 13px `text-3`); the rail has none. `brandAccentTokens(accent)` derives
the five `ACCENT_TOKENS` per theme from the one `C4V_BRAND_ACCENT`, as the server checked it:
light `accent` and `accent-line` and both themes' `accent-fill` are the colour; the dark
`accent` is `brandAccentFor("dark", accent)`; `accent-hover` is `accentHoverOf(theme, shown)` (a
quarter toward black in light, toward white in dark, `DERIVED_SHARES`); the dark `accent-line` the
dark accent a fifth toward the dark `surface`; both `accent-tint`s `brandAccentTintFor`.
`accentOverrideCss` writes only `ACCENT_TOKENS` and only `#rrggbb` values, so severity colours
(`error-*`, `warning-*`, `info-*`, `ok-*`) and `on-accent` never change (`test/branding.test.tsx`
reads them computed in light and dark).
