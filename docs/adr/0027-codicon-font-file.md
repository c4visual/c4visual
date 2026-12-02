# ADR-0027: CC-BY-4.0 for Monaco's unmodified codicon font file

- **Status:** Accepted
- **Date:** 2026-11-05
- **Amends:** [ADR-0014](0014-mit-license-dependency-policy.md) and
  [ADR-0018](0018-more-permissive-licenses.md) (CC-BY-4.0 only for `caniuse-lite`); follows the
  font-file reasoning of [ADR-0019](0019-ofl-font-files.md)

## Context

The browser editor for Experts ([ADR-0007](0007-editing-dsl-and-guided-forms.md)) is Monaco
([ADR-0010](0010-typescript-monorepo-stack.md)), integrated as the standalone `monaco-editor`
package with our own thin LSP client ([ADR-0028](0028-monaco-without-monaco-languageclient.md)).
`monaco-editor` is declared MIT. The spike found one file in it under another license:

- `monaco-editor` 0.57.0 ships the icon font `codicon.ttf`
  (`esm/vs/base/browser/ui/codicons/codicon/codicon.ttf`, 153,228 bytes, font version 1.15). Its
  name table carries no license, and the package's `ThirdPartyNotices.txt` does not list it.
- The font is the build output of [microsoft/vscode-codicons](https://github.com/microsoft/vscode-codicons)
  (`@vscode/codicons`). That package is `"license": "CC-BY-4.0"`: Microsoft licenses the content
  of the repository (the icons and the font) under the Creative Commons Attribution 4.0
  International Public License and only its code under MIT (`LICENSE-CODE`).
- Monaco's editor UI (find widget, suggestions, folding, the command list) draws its icons with
  this font. The SPA build emits it as a same-origin `/assets/codicon-*.ttf` file, which loads when
  the first icon shows (74 KiB gzip); no `data:` URL, so the `same-origin-fonts` guard passes.

`pnpm licenses list` reports one license per package, so `pnpm check-licenses` sees only MIT for
`monaco-editor` and cannot see the font at all. ADR-0018 allows CC-BY-4.0 for `caniuse-lite` only,
as build-time data that is not shipped; any other CC-BY material needs its own decision.

CC-BY-4.0 is a permissive content license:

- The material may be used, shared and adapted for any purpose, also commercially and bundled with
  MIT software. It is not copyleft (unlike CC-BY-SA) and does not reach the software it ships with
  or what is rendered with it.
- The condition is attribution (Section 3(a)): name the creator with the copyright notice, refer
  to the license with its text or a link to it, keep the warranty disclaimer, link to the material
  where reasonably practicable, and say whether it was modified.
- No additional terms or technical measures may restrict others from using the material as the
  license allows.

0, allow the font by
ADR and keep Monaco. Replacing the icons and switching editors were rejected.

## Decision

- CC-BY-4.0 is allowed for **Monaco's codicon font file, unmodified**: `codicon.ttf` exactly as
  `monaco-editor` publishes it, bundled by `apps/web` and served from the app's own origin. The
  build only adds a content hash to its file name.
- Only this file. It does not open CC-BY-4.0 for other packages or files, nor for the
  `@vscode/codicons` package (which also brings CSS, SVG and code). If Monaco starts to pull the
  font in as a separate package, that package needs a reviewed entry, even under CC-BY-4.0.
- The file is a **named exception of the license check**. Files under another license inside a
  package are listed in `scripts/embedded-licenses.mjs` (package, path in the package, license,
  reason, attribution), which `scripts/check-licenses.mjs` applies: it reports the file as allowed
  by exception, and fails when an installed `monaco-editor` no longer has the file at that path (an
  upgrade moved or dropped it, so the entry and the attribution need a review).
- The **third-party notices** (ADR-0014) carry the attribution: `scripts/third-party-notices.mjs`
  prints it under `monaco-editor`, with the creator and copyright notice (Microsoft Corporation and
  contributors), a link to the source repository, the license name and a link to its legal code,
  the warranty disclaimer, and that the file is unmodified.
- Monaco stays the editor (ADR-0007, ADR-0010 as amended by ADR-0028). With this ADR accepted,
  the editor stories may add `monaco-editor` as a dependency of `apps/web`.

## Consequences

- The editor shows Monaco's own icons, as designed upstream, without an external request.
- The Docker image's `THIRD-PARTY-NOTICES.txt` names the font and its license once `monaco-editor`
  is a production dependency of `apps/web`; the index shows it as
  `monaco-editor <version> (MIT; codicon.ttf: CC-BY-4.0)`.
- We do not subset, convert or edit the font, nor drop glyphs from it. A changed font would be an
  adaptation, which CC-BY-4.0 allows only with a note that it was modified; that needs a new
  decision and a changed attribution.
- A Monaco upgrade re-runs `pnpm check-licenses`: if the font moved, the check fails until the
  path in `scripts/embedded-licenses.mjs` is updated. The reviewer of the upgrade also checks that
  the font's upstream license is unchanged.
- The license check still cannot find an unknown file under another license inside an MIT
  package; `scripts/embedded-licenses.mjs` records the ones we know of. A reviewer who finds
  another one adds an entry with its own decision.

## Alternatives considered

- **Replace the icons** (our own icon font, or Monaco's icons drawn from a permissive set
  such as Lucide): Monaco references codicons by name throughout its UI; replacing them is a patch of a
  dependency we do not own, to be redone on every upgrade. Rejected by the maintainer.
- **Switch editors** (CodeMirror 6): a different editor from the one ADR-0007 and the roadmap name,
  for one font file. Rejected by the maintainer.
- **Treat the font as covered by `monaco-editor`'s MIT license:** the package's license field does
  not relicense a file whose copyright holder publishes it under CC-BY-4.0; the missing entry in
  `ThirdPartyNotices.txt` is an omission, not a grant.
- **Allow CC-BY-4.0 in general:** too broad. It is a content license with an attribution duty per
  work, and code or data under it would then pass the check without anyone deciding about it.
