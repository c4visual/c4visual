# apps/docs

The documentation site: the user docs below `docs/` as one VitePress 1.x site in five parts
(Getting started, Use, Model, Operate, Reference; German pages below `docs/de/`). Published on
GitHub Pages (`.github/workflows/docs.yml`, the public repository only) and shipped in the Docker
image as the in-app help under `/help` (ADR-0011, amendment 2026-12-01). VitePress is a build tool
here (dev dependency); the browser bundle it emits is listed in the image's third-party notices.

## Run

- `pnpm --filter c4visual-docs dev`: the dev server on port 5174 (base `/help/`, which `apps/web`'s dev server proxies, so the app's help links work under `pnpm dev`).
- `pnpm --filter c4visual-docs build`: `dist/site` (the site and its `manifest.json`) and
  `dist/modules.json` (the browser bundle's modules for `pnpm third-party-notices --modules`).
  The base comes from `C4V_DOCS_BASE`: `/` by default (Pages), `/help/` in the image.
  VitePress fails the build on a link to a page that does not exist (CI's verify job builds it).

## Rules

- **Dependencies:** `@c4visual/diagram-ui` for the theme CSS only. At build time the site also reads dsl's
  generated TextMate grammar, apps/web's two font guards and favicon, and apps/server's rule for the
  help's file names (`web/help.ts`).
- The pages are written for GitHub too: keep relative `.md` links and GitHub's heading anchors.
  The site uses the same slug rule (`markdown.ts` `slugify`, also scripts/docs.test.mjs's), so the
  app's help links (`apps/web/src/lib/help.ts`) work on both.
- `docs/README.md` (GitHub's docs index) and the internal records (`adr/`, `architecture/`,
  `design/`, `process/`, `product/`) are not site pages; a link to them, or to any file outside
  `docs/`, opens it on GitHub (`markdown.ts` `repositoryLink`).
- Every user page is in `structure.ts` once, with its labels and whether a German page exists;
  scripts/docs.test.mjs checks it against `docs/`. A new page goes into its part's folder and the
  structure in the same change.
- Getting started, Use, Model and Operate are German and English; Reference is English
  (ADR-0011). The German site never switches to English: a Reference page is also served under
  `de/<path>` in the German frame (`docs/de/[part]/[page].md` and its `.paths.ts`, with an „Nur auf
  Englisch“ note), the German sidebar and nav link there, and `markdown.ts` `siteLink` keeps a
  German page's links in the German site, with the German section of a translated page
  (`germanAnchor`: a German page has its English page's headings, one for one).
- VitePress indexes only pages that are files, so `search.ts` gives the German search the sections of
  the German-frame pages (their English text); the build fails when the German index lacks one.
- A German page links German pages at their German anchors; a change to an English page's
  headings changes the German page's in the same change.
- The look is the approved sketch (docs/design/README.md, "Documentation site"): VitePress's
  default theme without its fonts, IBM Plex and the colour tokens from `@c4visual/diagram-ui`
  (never copied values, never a CDN), the wordmark and the app's favicon. Change it only with an
  approved design.
- The home pages (`docs/index.md`, `docs/de/index.md`) use relative links, so they work under `/`
  and `/help/`.
- The CSP of the help allows inline scripts by hash only: the build lists them in
  `manifest.json` (`build.ts`). Keep `metaChunk: true`, so the page data is no inline script.
- The Changelog page (`operate/changelog.md`, German `Änderungen`) shows the root `CHANGELOG.md`,
  never a copy: VitePress includes it below the marker `<!-- c4v:changelog -->`, and `markdown.ts`
  (`changelogTokens`, `changelogLink`) keeps its release sections (no title, introduction, empty
  section or template comment) and rebases its repository-root links. `CHANGELOG.md` is a build
  input (turbo, docs.yml's `paths`).
- A code block in a language the docs have not used before: add it to `code-languages.ts` (scripts/docs.test.mjs names it).
- `<word>` placeholders and `{{` in a page's text stay text (`markdown.ts`), as on GitHub.
- The reader guides of Getting started and Use (German and English, same headings) follow the
  approved sketch's form: task-style headings without numbers, a `<p class="lead">`, tables,
  `::: tip`/`info`/`warning` callouts, captioned images (`![alt](src "Caption")`), a "Where next"
  section; no section numbers, issue numbers or history. App labels are in bold and every bold text
  is a label of the i18n resources; terms and lead-ins are in italics; no quotation marks
  (scripts/docs-labels.test.mjs, scripts/guides.test.mjs).

## Map

```
.vitepress/config.mts   site config: base, locales, nav and sidebar from structure.ts, search
.vitepress/structure.ts the five parts and their pages (en/de labels)
.vitepress/code-languages.ts  the languages of the code blocks, loaded before the first page
.vitepress/markdown.ts  slugs, site and repository links, German anchors, placeholders, figures
.vitepress/search.ts    the German search's sections of the English-only pages, and its build check
.vitepress/development-note.ts  the note of the public site: it describes the version in development
.vitepress/build.ts     manifest (files, inline-script hashes), favicon, bundle modules
.vitepress/theme/       the theme: fonts and tokens from diagram-ui, c4v.css (the approved look)
```
