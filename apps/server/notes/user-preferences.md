# User preferences

`routes/preferences.ts` registers `userPreferences` (`GET /api/v1/me/preferences`) and
`updateUserPreferences` (`PUT`): every signed-in user (`authenticated`, also without a role) reads
and replaces their own, from a login session only (a token gets 403 `session_required`). One
`user_preferences` row per user (migration `0027_user_preferences`): `audience`, `locale`,
`theme`, each `null` when not chosen and checked against `AUDIENCES`, `UI_LOCALES` and
`THEME_PREFERENCES`, `updated_at`, deleted with the user (`on delete cascade`). `PUT` writes the
whole set (`insert … on conflict do update`; a field left out becomes `null`) and answers it as
stored; a `null` column is left out of the answer. App data (invariant 1), never a permission
(ADR-0008), so nothing is audited. The web app keeps the audience mode there (apps/web's
CLAUDE.md "Rules"); the role default stays the client's. Since ADR-0039 the row also holds
`colour_profile`, the colour profile picked beside „Einfärben nach“ ([Colour profiles](colour-profiles.md)). Tests: `test/preferences.test.ts`.
