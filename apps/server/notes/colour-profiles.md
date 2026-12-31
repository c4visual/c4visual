# Colour profiles (ADR-0039)

`routes/colour-profiles.ts` registers `listColourProfiles` (`GET /api/v1/colour-profiles`: every
reading role, token scope `read`, so the public demo's visitor reads it by rule) and the admin
writes `createColourProfile`, `updateColourProfile`, `deleteColourProfile` and
`setDefaultColourProfile` (role `admin`, `tokenScope: none`). One `colour_profiles` row per saved
profile (migration `0037_colour_profiles`): `name` (unique without case, index on
`lower(name)`), `colours` (`jsonb`, property key → value → palette colour; the contract's
`ProfileColours` refuses any other colour), `is_default` (a partial unique index allows one;
none means „Standard“), timestamps. „Standard“ has no row: `standard` as `:id` is `conflict`, as
is a name „Standard“ or one another profile has (create: `on conflict do nothing`; update: a
check, then the unique index as the last word, `23505` → `conflict`). An update says in `seen` what the admin saw, and under the lock on the row only what they changed is written, the name and each value's colour for itself
(`write/seen.ts`, #1047): a new name takes back no colour. `changed_meanwhile` when both changed the same, or when both together are more than a profile may have; without `seen` (a page of
0.6.6) all of it is replaced. Such a request may be twice as large, so the largest profile still fits. It takes the table (`row exclusive`) before the row, as the switch of the default does, or the two could wait for each other. The default switch clears
and sets in one transaction that first takes `lock table colour_profiles in share row exclusive
mode`, so two admins' switches run one after the other instead of one ending in the unique
index's 500 (`test/postgres.test.ts`, real PostgreSQL); deleting the default leaves none, so „Standard“ applies. Every
write records one `colour-profile` audit event (`recordAuditSafely`) with `action`, `profileId`
and `name`, never the colours; audit kind `colour-profiles`. `user_preferences.colour_profile`
holds the user's pick (`standard` or a profile id, no foreign key: a deleted profile falls back
in the client); `preferences.ts` answers it only when it is a `ColourProfileId`. Presentation
only (invariant 1), never a permission. Tests: `test/colour-profiles.test.ts`;
`test/public-demo.test.ts` lists the read among the visitor's.
