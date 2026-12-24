# Configuration, logs, SPA and headers

What the server reads at startup, writes to its log and sends with every answer.

## Configuration

Config comes from environment variables, parsed and validated at startup. Secrets are never
logged. The local bootstrap admin (`C4V_ADMIN_*`) and OIDC (`C4V_OIDC_*`, presets `entra-id`
and `generic`; Entra ID caveats in `.env.example`) come from env; either can be disabled.

## Logs

Logs: structured pino. User id only; no names, emails or model content at info level.

## Client addresses in the log

**Client addresses in the log** (`config.trustProxy`): `C4V_TRUST_PROXY` lists the
reverse proxies (IP addresses and CIDR ranges) whose `X-Forwarded-For` names the client; it
becomes Fastify's `trustProxy`, so `request.ip` (the request log's `remoteAddress`) and
`request.host` follow the header only for a peer in the list. Empty (the default): nobody is
trusted. No hop count and no `true`: both trust whoever connects (Fastify 5 ignores a hop count:
`getTrustProxyFn` fails closed). Readers: the request log, the local login's failure limit and
the public demo's limits (`request.ip`), and the Origin check of cookie requests
(`request.host`, `sameOriginRequest`), see "Sign-in hardening". No role or right
depends on the address and the audit log stores none;
`request.protocol` is read nowhere (links come from `C4V_PUBLIC_URL`). Tests: the parsing in
`test/config.test.ts`, the logged address behind a trusted and an untrusted peer in
`test/logging.test.ts`.

## Web app

**Web app** (`web/spa.ts`, overview §2): `C4V_WEB_DIR` (default `apps/web/dist` of the checkout;
the Docker image sets it) is read at startup. Without its `index.html` the server starts, logs
`web app not built` (warn) and serves only `/api` and `/mcp`; in development Vite serves the SPA
and proxies `/api`. Otherwise:
- `GET /assets/*` (route `webAssets`, public): Vite's hashed files with
  `Cache-Control: public, max-age=31536000, immutable` and an ETag. `@fastify/static` runs with
  `serve: false` (its own routes would carry no role) and only provides `reply.sendFile`, which
  rejects `..`, `\` and non-canonical paths; dotfiles are denied. A missing asset is the JSON 404,
  never the app shell.
- The not-found handler answers GET and HEAD outside `/api`, `/mcp`, `/assets` and
  `/.well-known` (each with or without a sub path) with the top-level file of that name
  (`/favicon.svg`) or else `index.html`, both `Cache-Control: no-cache`. So deep links like
  `/r/scenario%2Ferp-2027/process/o2c` survive a reload. Everything else keeps the JSON 404.
  `/.well-known/` stays JSON so OAuth discovery by MCP clients fails cleanly.
- All public: the shell holds no model data and shows the login itself.

## Response compression

**Response compression** (`app.ts`, `@fastify/compress` 9): registered right after the
web app's routes, so it applies to every route added later (`registerSpa` first: the web app's
files go out as they are). An answer from `COMPRESS_THRESHOLD_BYTES` (1 KiB) on is compressed
with br (quality 4) or gzip when the client accepts one (no zstd: experimental in Node 24) and
its type is JSON (`COMPRESSED_TYPES`: `application/json`, `+json`) or one the plugin's media
type list marks compressible (the import template's CSV, the SVG logo); smaller answers,
`text/event-stream` and identity clients get it as is. The ETag stays the same. Request bodies
are never inflated by it (`globalDecompression: false`): the git routes inflate their own.
Routes opt out with `addRoute`/`addContractRoute`'s `compress: false`: the git routes (git
negotiates its own encodings, pack data is compressed already, the answer streams git's stdout)
and the interview stream (a compressing stream would hold events back). Tests:
`test/compression.test.ts` (probe routes), the model route in `test/model-routes.test.ts`, no
`content-encoding` on `/git` in `test/git-http.test.ts`, none on assets in `test/spa.test.ts`.

## Security headers

**Security headers** (`web/security-headers.ts`, overview §10): one `onSend` hook,
registered before every route, sets `SECURITY_HEADERS` on every answer (shell, `/assets/*`,
API, MCP, errors, 304s): `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`
(URLs name refs and elements, so other sites learn nothing; `no-referrer` would make same-origin
POSTs send `Origin: null`, which `/mcp` refuses) and `CONTENT_SECURITY_POLICY`:
`default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none';
form-action 'self'; connect-src 'self'; worker-src 'self'; img-src 'self' data:;
style-src 'self' 'unsafe-inline'`. Why each exception (checked against a stricter policy in
Chromium with the E2E suite):
- Scripts get none: the shell has no inline script, the view worker is its own `/assets/` file
  (no `blob:`; a worker's policy is the header on its script), and the web build turns off
  zod's `new Function` probe (`apps/web/src/lib/zod-jitless.ts`). Never add `'unsafe-eval'` or
  inline scripts; a library that needs them is the wrong library.
- `style-src 'unsafe-inline'`: Radix's modal dialogs and menus (`react-remove-scroll`) insert a
  `<style>` element with computed content (no hash fits; a nonce needs a per-request shell).
  React Flow, bpmn-js (watermark included) and React `style` props use the CSSOM, which CSP
  does not restrict, so they need nothing.
- `img-src data:`: bpmn-js's stylesheet draws the drill-down breadcrumbs as `data:` SVGs.
- A change to the policy goes through `test/security-headers.test.ts` (pinned literally), the
  E2E suite, whose page fixture fails on any CSP violation, and the table „The
  Content-Security-Policy in words“ in `docs/operate/security.md`, which
  `scripts/docs.test.mjs` compares with `CONTENT_SECURITY_POLICY`.
