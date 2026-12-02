# ADR-0019: OFL-1.1 for unmodified font files bundled with the SPA

- **Status:** Accepted
- **Date:** 2026-11-05
- **Amends:** [ADR-0014](0014-mit-license-dependency-policy.md); follows the named-exception
  pattern of [ADR-0016](0016-mpl-build-time-tools.md) and [ADR-0018](0018-more-permissive-licenses.md)
- **Updated:** 2026-11-05, the font source (see [Update 2026-11-05](#update-2026-11-05));
  2026-11-12, the VS Code extension (see [Update 2026-11-12](#update-2026-11-12)); 2026-11-14, the
  BPMN icon font in bpmn-js (see [Update 2026-11-14](#update-2026-11-14))

## Context

The approved design ([docs/design/README.md](../design/README.md), ADR-0012) sets the UI in IBM
Plex Sans and the technical ids in IBM Plex Mono. The web app names both in its font stacks but
ships no font files, so Plex shows only where it is installed locally; everyone else gets
`system-ui`.

C4visual is self-hosted (ADR-0001): the browser loads nothing from a CDN or any other origin, and
the Content-Security-Policy (`apps/server/src/web/security-headers.ts`) allows the app's own
origin only. A font service such as Google Fonts is therefore out, and the font files have to ship
with the SPA.

IBM Plex is licensed under the SIL Open Font License 1.1, which ADR-0014 does not list. The
`@fontsource/ibm-plex-sans` and `@fontsource/ibm-plex-mono` packages carry the woff2 files under
that license. OFL-1.1 is written for fonts:

- Fonts may be used, bundled and redistributed with any software, including MIT software, as long
  as each copy contains the copyright notice and the license text.
- It does not reach the software bundled with the fonts, nor the documents or screens rendered
  with them.
- The fonts may not be sold by themselves, and they stay under OFL-1.1 (they cannot be
  relicensed as MIT).
- A modified version (for example, a font we subset, convert or edit ourselves) must not use a
  reserved font name, so it would need a new name. We never make one.

## Decision

- OFL-1.1 is allowed for **unmodified font files bundled with the SPA**: the woff2 files exactly as
  the font package publishes them, imported by `apps/web` and served from the app's own origin.
- Only for font files, not for code: an OFL-licensed package that brings scripts, styles beyond
  its `@font-face` rules, or anything else still needs its own decision.
- The packages are named in the exception list of the license check (`scripts/check-licenses.mjs`,
  run as `pnpm check-licenses` in CI). Currently: `@fontsource/ibm-plex-*`. Another typeface
  needs a reviewed entry there, even under OFL-1.1.
- Fonts load from the app's own origin only, never from a CDN.

## Consequences

- The UI renders in IBM Plex everywhere, as designed, without any external request.
- The third-party notices file of the Docker image (ADR-0014) lists the font packages with their
  copyright notice and the OFL-1.1 text, which is the condition for bundling them.
- The font files stay under OFL-1.1 inside the MIT-licensed project; nobody may sell them on their
  own.
- We do not subset, convert or edit the font files; the weights and subsets we need are picked
  from the package's published files. A self-made subset would be a modified version and need a
  renamed font.
- The web build rejects `@font-face` and `@import` URLs that point to another origin, so a CDN
  font cannot slip in.

## Alternatives considered

- **Keep the system font fallback:** no license question, but the UI does not look as approved on
  machines without Plex, which is most of them.
- **Load Plex from Google Fonts or another CDN:** violates the self-hosted promise and the CSP, and
  tells a third party who uses the app.
- **Switch to a typeface under an already allowed license:** almost every comparable open typeface
  is OFL-licensed too, and the approved design would change.

## Update 2026-11-05

Update 2026-11-05: the fonts come from IBM's own packages `@ibm/plex-sans` and
`@ibm/plex-mono`, unmodified split woff2 files from the copyright holder. We never subset, convert
or edit the font files, nor rename the fonts, ourselves; the build only adds a content hash to the
file names.

- Why: the `@fontsource/ibm-plex-*` packages carry Google Fonts' subsets of Plex.
  OFL-1.1 counts a subset as a Modified Version, and "Plex" is a Reserved Font Name, so shipping a
  third party's subset under that name is a grey area. IBM's split files come from the copyright
  holder.
- How: `packages/diagram-ui/src/theme/fonts.css` (served through
  `@c4visual/diagram-ui/theme/fonts.css`; IBM's packages are diagram-ui's dependencies)
  points at IBM's pre-split files (`fonts/split/woff2/`) of the subsets Latin1 and Latin2, each
  with the `unicode-range` IBM's own stylesheet declares for that file. The exception in
  `scripts/check-licenses.mjs` names exactly `@ibm/plex-sans` and `@ibm/plex-mono`; the third-party
  notices carry their `LICENSE.txt`.
- Telemetry: the packages also declare a `postinstall`
  script that runs IBM's install telemetry (`ibmtelemetry`, from their dependency
  `@ibm/telemetry-js`, Apache-2.0). It is not part of the font files, and we drop it: an override
  in `pnpm-workspace.yaml` (`'@ibm/telemetry-js': '-'`) removes `@ibm/telemetry-js` from the
  dependency tree, so it is neither installed nor listed in the third-party notices. pnpm still
  asks for a decision on the packages' `postinstall`, so `allowBuilds: false` for both stays; the
  script could not run anyway without the package.

## Update 2026-11-12

Update 2026-11-12: the same
unmodified font files may also ship in the VS Code extension's `.vsix` (`apps/vscode`), for the
preview webview.

- What: the files of `@ibm/plex-sans` and `@ibm/plex-mono` that
  `@c4visual/diagram-ui/theme/fonts.css` already names, IBM's split woff2 files exactly as IBM
  publishes them. We do not subset, convert, edit or rename them; the extension's build copies
  them next to the webview's style sheet (`apps/vscode/packaging/build.ts`).
- How they load: from the extension's own files only, under the webview's Content-Security-Policy
  (`font-src` is the webview's `cspSource`, nothing remote; `apps/vscode/src/preview-html.ts`).
  The webview bundle test fails on a font URL that is not one of the extension's own files.
- The condition of OFL-1.1: the `.vsix` carries `THIRD-PARTY-NOTICES.txt` with both packages, their
  copyright notice and the OFL-1.1 text (tested in `apps/vscode/test/vsix.test.ts`).
- Why: the preview has the Editor design's look through
  `@c4visual/diagram-ui/theme.css` (tokens and fonts); without the files the webview would
  fall back to VS Code's UI font. The decision above otherwise stands: font files only, never code,
  and the exception in `scripts/check-licenses.mjs` still names exactly these two packages.

## Update 2026-11-14

Update 2026-11-14 (following this ADR's decision for unmodified OFL-1.1
font files and the named-file pattern of [ADR-0027](0027-codicon-font-file.md); for the maintainer's
review): the web build's new font license guard (`apps/web/vite-plugins/font-license-guard.ts`)
found a second typeface the SPA already shipped, the BPMN icon font of the process modeler.

- What: `bpmn-js` copies the font of [bpmn-io/bpmn-font](https://github.com/bpmn-io/bpmn-font)
  (`bpmn-font` on npm, `"license": "SIL"`; its LICENSE: Copyright (c) 2014-present, Camunda
  Services GmbH, under OFL-1.1) into `dist/assets/bpmn-font/font/`: `bpmn.eot`, `bpmn.svg`,
  `bpmn.ttf`, `bpmn.woff` and `bpmn.woff2`. bpmn-js's own LICENSE (the bpmn.io license) does not
  name the font. The modeler's stylesheet (`bpmn-js/dist/assets/bpmn-font/css/bpmn.css`, imported by
  `packages/diagram-ui`) makes Vite emit all five files as same-origin assets.
- How: the five files are named entries of `scripts/embedded-licenses.mjs` (license OFL-1.1),
  unmodified, served from the app's own origin. `pnpm check-licenses` fails when a bpmn-js upgrade
  moves them, and the third-party notices print, under `bpmn-js`, one attribution for the five
  files with the source, that they are unmodified, the copyright notice and the OFL-1.1 text: the
  condition of bundling them.
- The stylesheet (this ADR's exception for styles beyond `@font-face` rules): `bpmn.css` holds,
  besides its `@font-face` rule, the fontello-generated `.bpmn-icon-*:before` classes that map icon
  names to the font's code points; the modeler's palette and context pad need them. It comes from
  the same bpmn-font release and is covered by the same license: the OFL's "Font Software"
  includes the source files the copyright holder releases with the font. So the same attribution
  covers it, and the attribution names it. We do not edit it; the build treats it as every
  stylesheet (its `url()`s point at the hashed font files, and it is minified into the app's
  stylesheet). It stays under OFL-1.1. It is no code: no script, only selectors and glyph
  mappings. The other two stylesheets of the release (`bpmn-codes.css`, `bpmn-embedded.css`) are
  not imported and do not ship.
- The rest of this ADR stands: font files only, never code; the exception in
  `scripts/check-licenses.mjs` still names exactly IBM's two packages; another typeface needs a
  reviewed entry. The guard fails the web build on any other font file.

## Update 2026-12-02

The web app and the VS Code preview also ship IBM's unmodified Pi woff2 subsets
with IBM's declared Unicode ranges. Pi covers the arrows used in the interface,
so their glyphs come from the same font across platforms.
