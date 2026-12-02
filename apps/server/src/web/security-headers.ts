import type { FastifyInstance } from "fastify";

/**
 * The Content-Security-Policy of every response (overview §10): the built web app
 * loads only its own files, cannot be framed and talks only to its own origin. The app shell has
 * no inline script (Vite emits `<script type="module" src="/assets/…">`) and nothing evaluates
 * strings (zod's `new Function` probe is off in the web build, apps/web/src/lib/zod-jitless.ts),
 * so scripts get no exception.
 *
 * - `default-src 'self'`: scripts, frames and everything not named below.
 * - `connect-src 'self'`: the same-origin API (`/api`); no other host is ever fetched.
 * - `worker-src 'self'`: the view worker is its own file in `/assets/` (Vite's
 *   `new Worker(new URL(…), import.meta.url)`), so no `blob:`. A worker's policy is the one sent
 *   with its own script, which carries this one too.
 * - `font-src 'self'`: the bundled IBM Plex woff2 files in `/assets/` (ADR-0019), never a font
 *   CDN or a `data:` font. Named although `default-src` covers it, so the policy states it; the
 *   web build rejects other font URLs too (apps/web/vite-plugins/same-origin-fonts.ts).
 * - `img-src 'self' data:`: bpmn-js's stylesheet draws the breadcrumb separators of a subprocess
 *   drill-down as `data:image/svg+xml` URLs.
 * - `style-src 'self' 'unsafe-inline'`: Radix's modal dialogs and menus (`react-remove-scroll`)
 *   insert a `<style>` element while open (the upload dialog, the command palette). Its content is
 *   computed (the scroll bar width), so no hash fits, and a nonce would need a shell rendered per
 *   request. React Flow, bpmn-js (the bpmn.io watermark included) and React's `style` props set
 *   styles through the CSSOM, which the policy does not restrict. A separate `style-src-attr`
 *   would gain nothing while `<style>` elements are allowed. Styles cannot run code.
 * - `frame-ancestors 'none'` (clickjacking; supersedes `X-Frame-Options`), `base-uri 'self'`,
 *   `object-src 'none'`, `form-action 'self'`: not covered by `default-src`.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "font-src 'self'",
  "img-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
].join("; ");

/**
 * The Content-Security-Policy of the company logo: an image needs nothing, so nothing
 * is allowed. An SVG opened on its own (not through `<img>`, where scripts never run) loads no
 * resource, runs no script and cannot be framed; `sandbox` gives it an opaque origin besides.
 * Inline styles and `data:` images stay, so a logo exported with them still draws.
 */
export const IMAGE_CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "img-src data:",
  "style-src 'unsafe-inline'",
  "frame-ancestors 'none'",
  "sandbox",
].join("; ");

/** A CSP hash source of one inline script: `'sha256-…'`, the base64 of 32 bytes. */
const SCRIPT_HASH = /^'sha256-[A-Za-z0-9+/]{43}='$/;

/**
 * The Content-Security-Policy of the help pages (`/help/*`, the documentation site of apps/docs):
 * the app's policy, plus `script-src` with the hashes of VitePress's two inline scripts (the
 * page's light or dark theme before it draws, and the platform class), which the build lists in
 * its manifest. Never `'unsafe-inline'`: any other inline script stays blocked.
 *
 * @throws Error for a hash source that is not `'sha256-…'`
 */
export function helpContentSecurityPolicy(scriptHashes: readonly string[]): string {
  for (const hash of scriptHashes)
    if (!SCRIPT_HASH.test(hash)) throw new Error("Not a script hash source");
  return [CONTENT_SECURITY_POLICY, ["script-src 'self'", ...scriptHashes].join(" ")].join("; ");
}

/** Whether `policy` is a help page's ({@link helpContentSecurityPolicy}). */
function isHelpContentSecurityPolicy(policy: unknown): policy is string {
  if (typeof policy !== "string") return false;
  const prefix = `${CONTENT_SECURITY_POLICY}; script-src 'self'`;
  if (!policy.startsWith(prefix)) return false;
  const hashes = policy.slice(prefix.length).split(" ").slice(1);
  return policy === prefix || (hashes.length > 0 && hashes.every((hash) => SCRIPT_HASH.test(hash)));
}

/**
 * Sent with every response: the app shell, `/assets/*`, the other build files, the API and the
 * MCP endpoint (one hook, so no answer can miss them, error and 404 answers included).
 *
 * - `X-Content-Type-Options: nosniff`: a file is only what its `Content-Type` says.
 * - `Referrer-Policy: same-origin`: URLs name refs, processes and elements of the architecture
 *   map, so no other site learns them, not even the origin (the bpmn.io link, the IdP).
 *   Same-origin requests keep their referrer and their real `Origin` header: under `no-referrer`
 *   a same-origin `POST` would send `Origin: null`, which the MCP endpoint refuses.
 */
export const SECURITY_HEADERS = {
  "content-security-policy": CONTENT_SECURITY_POLICY,
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
} as const;

/**
 * Adds {@link SECURITY_HEADERS} to every response of `app`. Register it before the routes. A
 * route may set the stricter {@link IMAGE_CONTENT_SECURITY_POLICY} instead (the logo), or a help
 * page's {@link helpContentSecurityPolicy}; any other policy a route sets is replaced by the app's.
 */
export function registerSecurityHeaders(app: FastifyInstance): void {
  app.addHook("onSend", (_request, reply, payload, done) => {
    const own = reply.getHeader("content-security-policy");
    const kept = own === IMAGE_CONTENT_SECURITY_POLICY || isHelpContentSecurityPolicy(own);
    reply.headers(SECURITY_HEADERS);
    if (kept) reply.header("content-security-policy", own);
    done(null, payload);
  });
}
