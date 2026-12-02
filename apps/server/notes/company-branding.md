# Company branding

`config.ts` reads `C4V_BRAND_NAME`, `C4V_BRAND_LOGO_FILE` and `C4V_BRAND_ACCENT` into
`config.branding` (`BrandingConfig`; `BRANDING_OFF` for tests and tools), the mirror's pattern:
environment only, no admin page, checked at startup, and a `ConfigError` names the variable, never
the logo's path. Every problem of the three is listed at once.

- **Name:** trimmed, one line (no control characters), at most `BRAND_NAME_MAX_LENGTH` (80).
- **Logo:** an absolute path; `statSync` first, so an oversized file is never read; at most
  `BRAND_LOGO_MAX_BYTES` (200 KB, the message gives both sizes). Its type by content
  (`branding/logo.ts`, `logoTypeOf`): a PNG by signature and `IHDR`, an SVG as UTF-8 whose root
  after the prolog (BOM, XML declaration, comments, doctype) is a closed `<svg>` in the SVG
  namespace. Kept in memory with `version`, the first 16 hex digits of its SHA-256.
- **Accent:** `#rrggbb` (any case; kept in lower case), then `brandAccentProblems`
  (`@c4visual/api-contract`): at least 4.5:1 against every light surface and its own light tint
  (`brandAccentTintFor`: accent text sits on it, as in the active sidebar item), and its
  dark-theme variant (`brandAccentFor("dark", …)`) against every dark one and the dark tint. The surfaces are pinned to
  `packages/diagram-ui/src/theme/tokens.css` by `apps/web/test/branding-surfaces.test.ts` (web
  depends on both packages, so a token change reruns it). No single colour reaches 4.5:1
  against both `#ffffff` and `#1c1d1b` (about 4.1:1 at most), so the dark theme shows the accent
  mixed with white until it does; only the light check can refuse an accent in practice. In a
  `.env` the value is quoted (`"#005a9c"`): node's `--env-file` reads an unquoted `#` as a comment.
- **Routes** (`routes/branding.ts`): `branding` (`GET /api/v1/branding`, public) answers
  `brandingResponse(config.branding)`, `{ name, logoUrl, accent }`, each `null` when unset;
  `logoUrl` is `BRAND_LOGO_PATH?v=<version>`. The server-only `brandLogo`
  (`GET /api/v1/branding/logo`, public) sends the bytes with the type the content showed,
  `cache-control: no-cache` and the version as ETag (304 on `if-none-match`), and
  `IMAGE_CONTENT_SECURITY_POLICY` (`default-src 'none'; img-src data:; style-src 'unsafe-inline';
  frame-ancestors 'none'; sandbox`), which `registerSecurityHeaders` keeps instead of the app's;
  `nosniff` as everywhere. 404 `not_found` without a logo. No severity colour is ever part of it.
- Tests: `test/branding-config.test.ts` (each variable, the limits, every refusal and its
  message, `logoTypeOf`), `test/branding-routes.test.ts` (with and without the settings, the logo's
  headers and its 304). For the web side (sidebar, tab, accent tokens) see apps/web's
  CLAUDE.md "Branding".
