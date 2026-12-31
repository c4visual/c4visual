import { z } from "zod";
import { CompilePoolStats } from "./compile-pool";
import { DemoLanguage } from "./demo";
import { NoContent } from "./descriptor";
import { UiLocale } from "./preferences";
import { OrgKeySchema } from "./primitives";
import { UserRole } from "./roles";

/** What this install's AI may be asked for now: main switch, key and the use's own switch are on. */
export const AiUses = z.object({ documentDrafts: z.boolean(), processDrafts: z.boolean() });
export type AiUses = z.infer<typeof AiUses>;

/**
 * Body of the user name and password login: the local bootstrap admin (`C4V_ADMIN_*`) or a local
 * account (ADR-0038). OIDC login is a redirect flow.
 */
export const LoginRequest = z.strictObject({
  username: z.string().min(1).max(256),
  password: z.string().min(1).max(1024),
});

export type LoginRequest = z.infer<typeof LoginRequest>;

/**
 * The local login's limits, per client address as the server sees it (`C4V_TRUST_PROXY`):
 * after `LOGIN_MAX_FAILURES` failed attempts within `LOGIN_FAILURE_WINDOW_SECONDS` the address is
 * refused with 429 `too_many_attempts` until the window ends. The window is fixed from the first
 * failure and a successful login does not reset it: the count is the address's, not one
 * account's, so a correct password never clears the guesses at another account.
 */
export const LOGIN_MAX_FAILURES = 10;

/** The window of {@link LOGIN_MAX_FAILURES}: ten minutes, counted from the first failure. */
export const LOGIN_FAILURE_WINDOW_SECONDS = 600;

/**
 * `details` of the 429 `too_many_attempts` of `login`: after how many seconds the same
 * request may be tried again, the answer's `Retry-After`.
 */
export const TooManyAttemptsDetails = z.strictObject({
  retryAfterSeconds: z.int().min(1),
});

export type TooManyAttemptsDetails = z.infer<typeof TooManyAttemptsDetails>;

export const SessionUser = z.object({
  /** Opaque, stable user id of the install. Logs carry this id only. */
  id: z.string().min(1),
  displayName: z.string().nullable(),
});

export type SessionUser = z.infer<typeof SessionUser>;

/** Public build identity: no machine, user or workspace metadata. */
export const BuildInfo = z.strictObject({
  version: z.string().min(1).max(128),
  commit: z
    .string()
    .regex(/^[0-9a-f]{40}$/)
    .nullable(),
});

export type BuildInfo = z.infer<typeof BuildInfo>;

/** The caller: answer of `GET /api/v1/session` and of a successful login. */
/**
 * The legal pages of a public demo (`C4V_PUBLIC_DEMO_IMPRINT_URL`, `C4V_PUBLIC_DEMO_PRIVACY_URL`,
 * ADR-0037 amendment 2026-12-20): the operator's Impressum and privacy notice, which the demo's
 * banner links on every page. Each is an absolute http(s) URL or a path on the install's own
 * address. Absent: the operator set none.
 */
export const PublicDemoLinks = z.object({
  imprint: z.string().optional(),
  privacy: z.string().optional(),
  /**
   * The demo in the other language, at an address of its own (`C4V_PUBLIC_DEMO_OTHER_LANGUAGE_URL`, ADR-0037 update 2026-12-31): a public demo holds one language.
   * An absolute http(s) URL and the language that demo is in.
   */
  other: z.object({ url: z.string(), language: DemoLanguage }).optional(),
});

export type PublicDemoLinks = z.infer<typeof PublicDemoLinks>;

export const Session = z.object({
  /** Missing on older servers; the same build identity exposed by public health. */
  build: BuildInfo.optional(),
  user: SessionUser,
  /**
   * The highest assigned role; it decides which routes the user may call (`roleAllows`). `null`:
   * logged in, but no role assigned yet (no access; role routes answer 403).
   */
  role: UserRole.nullable(),
  /**
   * Department scopes from the user's `keyuser` grants, as org keys (`org:einkauf`), sorted. A
   * KeyUser may propose changes to the files under `departments/<id>/` of these.
   */
  departments: z.array(OrgKeySchema),
  /** Enabled installation and configured key; never a permission grant. Old responses default off. */
  aiAvailable: z.boolean().default(false),
  /**
   * The AI uses with a switch of their own that are on (#577, #579), only while `aiAvailable`;
   * pages offer a use only then. Never a permission grant. Left out by an older server.
   */
  aiUses: AiUses.optional(),
  /**
   * Git over HTTP is on (`C4V_GIT_HTTP`, ADR-0024): the shown-once token dialog shows its git
   * setup lines only then. An installation setting, never a permission grant: who may clone
   * or push is the role's. Old responses default off, so the page shows no git line that cannot
   * work.
   */
  gitHttp: z.boolean().default(false),
  /** MCP OAuth sign-in is enabled; presentation only, absent on older servers means unknown/off. */
  mcpOAuth: z.boolean().optional(),
  /**
   * Email notifications are configured (`C4V_SMTP_URL` and `C4V_MAIL_FROM`, ADR-0036): the
   * account menu shows "Benachrichtigungen" only then. An installation setting, never a
   * permission grant. Left out while mail is off.
   */
  mail: z.boolean().optional(),
  /**
   * The workspace language: `defaultLocale` of `c4visual.json` on `main` (ADR-0011), the UI's
   * language after the user's choice and the browser's. Absent when `main` sets none (no commit,
   * no supported value), for a caller without a role (it is workspace content) and in the login
   * answer (a login reads nothing from git).
   */
  defaultLocale: UiLocale.optional(),
  /**
   * The address people open the app at (`C4V_PUBLIC_URL`), without a slash at its end, for what is printed: a sheet hangs
   * in the hall longer than the address somebody happened to use lasts. Absent for an address that only this server can
   * open (localhost), for a caller without a role and from a server before 0.6.2.
   */
  publicUrl: z.url().optional(),
  /**
   * `true` for the shared visitor of a public demo (`C4V_PUBLIC_DEMO`, ADR-0037): a viewer who
   * reads and nothing else. The app then offers no account pages, no sign-out and stores no
   * preferences on the server (the account is everyone's). Absent for every other session.
   */
  visitor: z.boolean().optional(),
  /**
   * `true` for every session of a public demo, the local admin's too: the app shows the banner
   * „Öffentliche Demo: Beispielunternehmen, nur lesen“ on every page. Absent otherwise.
   */
  publicDemo: z.boolean().optional(),
  /** The public demo's legal pages for its banner ({@link PublicDemoLinks}). Absent: none set. */
  publicDemoLinks: PublicDemoLinks.optional(),
  /**
   * The caller signed in as a local account (ADR-0038): Konto shows "Passwort ändern". Never for
   * the bootstrap admin (its password is the environment's) or a company login. Absent:
   * no.
   */
  localAccount: z.boolean().optional(),
  /**
   * The areas an admin switched off for everybody (ADR-0055): the app hides them. Presentation, never a permission. Absent: none, as from an older
   * server. Texts and not {@link Area}, so that a page which is still open after an upgrade reads the answer of a server with one more area.
   */
  areasOff: z.array(z.string()).optional(),
});

export type Session = z.infer<typeof Session>;

/** `GET /api/v1/health` when the database and writable repository answer; otherwise 503 `service_unavailable`. */
export const HealthResponse = z.object({
  status: z.literal("ok"),
  ...BuildInfo.shape,
  /** Absent on older servers. A read-only readiness probe, never a test write. */
  repository: z.object({ status: z.literal("ok"), writable: z.literal(true) }).optional(),
  /** Present when the server uses its compile pool; aggregate counters only. */
  compilePool: CompilePoolStats.optional(),
});

export type HealthResponse = z.infer<typeof HealthResponse>;

/**
 * OIDC presets of the server (`C4V_OIDC_PROVIDER`): `generic` takes any issuer, `entra-id` a
 * tenant.
 */
export const OIDC_PROVIDERS = ["generic", "entra-id"] as const;

export type OidcProvider = (typeof OIDC_PROVIDERS)[number];

/** The login methods of this install: the answer of `GET /api/v1/auth/methods`. */
export const AuthMethods = z.object({
  /** The local bootstrap admin is configured (`C4V_ADMIN_*`). */
  local: z.boolean(),
  /**
   * Local accounts are on (`C4V_LOCAL_ACCOUNTS`, ADR-0038): the sign-in page shows the user name
   * and password form, beside the company sign-in button when OIDC is configured too.
   * Absent (an older server): off.
   */
  localAccounts: z.boolean().optional(),
  /** OIDC, or `null` when it is not configured. */
  oidc: z
    .object({
      /** Unknown presets (from a newer server) read as `generic`. */
      provider: z
        .string()
        .transform((value): OidcProvider => (value === "entra-id" ? value : "generic")),
      /** Path of the route that starts the redirect flow (`ROUTES.oidcLogin`). */
      loginUrl: z.string(),
    })
    .nullable(),
  /**
   * `true` when the install is a public demo (`C4V_PUBLIC_DEMO`, ADR-0037): without a session
   * the app asks for a visitor session (`publicDemoSession`) instead of opening the sign-in, and
   * the sign-in page shows the demo's banner. Absent otherwise.
   */
  publicDemo: z.boolean().optional(),
  /** The public demo's legal pages for its banner ({@link PublicDemoLinks}). Absent: none set. */
  publicDemoLinks: PublicDemoLinks.optional(),
});

export type AuthMethods = z.infer<typeof AuthMethods>;

/** `http://` at a loopback host (with an optional port), the start of a local IdP's URL. */
const LOOPBACK_HTTP = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?(?:[/?#]|$)/i;

/**
 * The IdP's end-session page (RP-initiated logout): https, or http for a loopback IdP only
 * (development, tests), the server's rule for the issuer.
 */
export const EndSessionUrl = z
  .url({ protocol: /^https?$/ })
  .refine(
    (value) => /^https:\/\//i.test(value) || LOOPBACK_HTTP.test(value),
    "must be https (http only for a loopback IdP)",
  );

/**
 * The answer of logout: nothing (204: a local session, no session, or an IdP without an
 * end-session endpoint), or 200 with the IdP page that ends its session, for the browser to open.
 */
export const LogoutResponse = z.union([NoContent, z.object({ endSessionUrl: EndSessionUrl })]);

export type LogoutResponse = z.infer<typeof LogoutResponse>;

/**
 * Query of `GET /api/v1/auth/oidc/login`: where to land after the login. A browser navigation
 * never fails on it: a missing or unusable value reads as `undefined`, and the server passes it
 * through `safeReturnTo` (so `/`).
 */
export const OidcLoginQuery = z.object({
  returnTo: z.string().optional().catch(undefined),
});

export type OidcLoginQuery = z.infer<typeof OidcLoginQuery>;
