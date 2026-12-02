# User preferences

`preferences.ts`: `UI_LOCALES` / `UiLocale` (`de`, `en`), `THEME_PREFERENCES` / `ThemePreference`
(`light`, `dark`, `system`; the web app's theme module re-exports them), `UserPreferences`
(`{ audience?, locale?, theme?, mailReview?, mailActivity? }`, a field missing when nothing is
stored; the two mail switches are ADR-0036's, missing means on) and the strict
`UpdateUserPreferencesRequest` (same fields; an unknown field or `null` is `bad_request`).
`userPreferences` (`GET /api/v1/me/preferences`) and `updateUserPreferences` (`PUT`, replaces
the whole set: a field left out is cleared, `{}` clears all) are `authenticated` (also a user
without a role yet) and session only (`tokenScope: none`); both answer the stored
`UserPreferences`. Presentation only, never a permission (ADR-0008): the role default of the
audience mode stays the client's. Tests: `test/preferences.test.ts`.
