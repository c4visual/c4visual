# Betrieb und Portfolio

`src/features/portfolio/` holds what the web app does with the well-known properties (spec §5):

- `portfolio.ts` (no React): `portfolioText` (a field in plain words: `enums:<key>.<value>`,
  `formatIsoDate`, `formatCost` with `currencyOf(model)`), `portfolioWord` (a value as its word,
  the company's own scale as written), `portfolioOverview` (cataloged systems by lifecycle, the
  cost sum) and `portfolioOptions` (the filter selects' values).
- `today.tsx`: `useToday()` is the one place that reads the current day for the date-relative
  findings (`portfolioDateFindings`); `<App today>` fixes it. `renderApp` passes `TEST_TODAY`
  unless a test names another day, so no test depends on the day it runs.
- The element panel (`PortfolioSection` in `element-panel.tsx`) shows `facts.portfolio` between
  the kind's details and the free properties (`freeDetails`), and its "Befunde" add the element's
  date-relative findings. `PortfolioOverviewSection` is the Architektur overview's section. The
  landscape's filter bar has "Lebenszyklus" and "Kritikalität" (`lifecycle`, `criticality` in the
  URL). A new filter param goes into `FILTER_PARAMS` (`filters.ts`): a filter change replaces the
  filters as a whole through `withoutFilters`, so "Alle …" and "Filter zurücksetzen" clear every
  param of that list. The date-relative findings are deliberately not merged into `useCompiled`: Diagnosen,
  the counts and the KPIs show the commit's compile.
- The capability heatmap's property options leave out the well-known keys that hold a date, a
  number or an owner's name (`propertyKeys` in `capabilities-page.tsx`).
- `test/portfolio.test.tsx` covers all of it on the golden example.
