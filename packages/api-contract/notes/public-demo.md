# Public demo (ADR-0037)

`AuthMethods.publicDemo` (optional boolean, `true` only in a public demo, `C4V_PUBLIC_DEMO`):
without a session the app asks for a visitor session instead of opening the sign-in.
`Session.publicDemo` (optional boolean) is `true` for every session of a public demo, the local
admin's too: the banner hangs on it and on the methods' flag. `Session.visitor` (optional
boolean) marks the shared visitor's session: no account pages, no sign-out, no preferences stored
on the server. The branding answer stays the branding (no field for the mode). The
route `publicDemoSession` (`POST /api/v1/auth/demo-session`) is public (`tokenScope: none`), no
input, answers `Session`; errors `not_found` (the install is no public demo) and `rate_limited`
(429, appended to `API_ERROR_CODES`). What a visitor may call is the server's rule
(`visitorMayCall` in `apps/server/src/auth/public-demo.ts`), not a descriptor field.

- `PublicDemoLinks` (ADR-0037 amendment 2026-12-20): `imprint` and `privacy`, each optional, on
  `Session.publicDemoLinks` and `AuthMethods.publicDemoLinks`; absent when the operator set neither.
