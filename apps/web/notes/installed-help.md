# Installed help

Following ADR-0011: the account menu's Help and
its palette command open the current audience's guide in a new tab; a roleless identity always
gets the interview guide. Management uses the reading guide (`use/read-the-architecture`),
KeyUser mode the KeyUser guide (`use/keep-your-department-current`), Expert mode the site's home
page. The preferred UI locale chooses the German page (`de/…`) where one exists; EN-only
technical guides state the English fallback explicitly. This is presentation, never a role grant.
`lib/help.ts` owns the pure URL/section mapping and rejects anything but a page path of the site.
PageHeader's small secondary icon-link sits outside the h1 and links its page's actual guide
section, without leaving unsaved work. Targets: `kpis/…` opens `use/kpis`, a `…/lineage` page `use/kpis#follow-the-numbers-as-a-diagram`,
`e/data-sources…` `use/kpis#look-up-the-database-tables`, `masterdata/data-model`
`use/kpis#see-what-a-number-can-be-broken-down-by`, every other `masterdata/…` (Datenhoheit,
Bewegungsdaten, an object or record) `use/read-the-architecture#see-who-leads-which-master-data`, the
Expert review the German `review-and-decide` page in German; `help.test.tsx` checks each in both languages. The three existing
admin guide links use the same installed URLs, disclose English when the UI is German, and use
protected new tabs with `hrefLang="en"`. About's Documentation link opens the site's home page in
the UI's language.

The help is the documentation site of `apps/docs` (VitePress), which the Docker image builds with
`C4V_DOCS_BASE=/help/` into `web/help`; the server serves the files its manifest lists, with
clean URLs (`/help/use/faq` is `use/faq.html`, anchors are GitHub's heading slugs). The app
writes the user's theme to `vitepress-theme-appearance` (`light`, `dark`, `auto` for system,
`theme/theme.ts` `shareThemeWithHelp`), so the help opens in the app's theme. Nothing of the
site enters the SPA bundle. In `pnpm dev` the docs dev server (port 5174, base /help/) runs beside it and the web dev server proxies `/help` to it.

Rollout timing is an explicit
planning example with assumptions/checkpoints, never measured throughput or a duration promise.
The actual first import into empty main remains supported; no mandatory init upload is invented.

Tests locate the subtitle as the first paragraph following the h1 (the native suite's existing
`following-sibling::p[1]` relationship), allowing the title chip/help link in between; never assume
`nextElementSibling` or select the eyebrow before the heading. Every editor state/text/deadline
assertion stays intact. Public-demo palette expectations include Help for the public static guide,
while the visitor still has no account actions, role changes or server preferences.

Focused contracts: help.test.tsx for current audience/locale/visible fallback/header;
theme.test.tsx for the shared theme; the root help-assets.test.mjs composes the docs build's
manifest with the server loader; scripts/docs.test.mjs checks every page and anchor literal of
`lib/help.ts` against the page and its headings. Windows runs retain explicit symlink skips; Linux CI must
execute those cases. The CI image smoke checks the actual DE/EN pages, their script-hash CSP, a
shipped guide image and private/unknown 404s. `e2e/help.spec.ts` opens real new tabs in the
app's dark theme, follows the sidebar to the FAQ and decodes a guide image in both languages; its
two named PNGs land in the `review-screenshots` artifact of a failed run.
`scripts/e2e.test.mjs` checks the shoot/finally/helper capture contract while allowing formatter
whitespace in the method chain; exact names/settings and comparison tolerance remain. The
native phone deep-link case keeps the actual whole-fit/palette/watermark assertions and verifies
readable 0.8 against each task's unscaled SVG rect width, not a uniform 100px task assumption or
its measured screen width. Original half-pixel precision remains.
`scripts/demo.test.mjs` checks reader-tour links into the moved technical setup, and
`scripts/guides.test.mjs` retains the bold-label rule (no quotation marks) for the reader pages, and `scripts/docs-labels.test.mjs` checks every bold text against the i18n labels.
Physical reader/header appearance is real-browser CI evidence, not inferred from jsdom. Keep existing bundle/font budgets unchanged.

The ten guide PNGs are refreshed byte-for-byte from the reviewed CI captures, including the
process controls/legend. Native BPMN whole-word
checks trim surrounding whitespace on each individual SVG tspan before the exact member match;
never join split word lines, remove the geometric bounds or change screenshot tolerances.
