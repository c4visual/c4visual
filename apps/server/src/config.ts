import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { isIP } from "node:net";
import { isAbsolute, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ROUTES as API,
  AUDIT_RETENTION_DEFAULT_DAYS,
  BRAND_ACCENT_MIN_CONTRAST,
  BRAND_LOGO_MAX_BYTES,
  BRAND_NAME_MAX_LENGTH,
  type BrandLogoType,
  brandAccentProblems,
  KNOWLEDGE_FILES_MAX,
  KNOWLEDGE_TOKEN_MIN_LENGTH,
  KNOWLEDGE_ZIP_FILES_MAX,
  type KnowledgeHost,
  LOCAL_ACCOUNT_SETTINGS,
  type LocalAccountSetting,
  localAccountsEnabled,
  OIDC_PROVIDERS,
  type OidcProvider,
  readKnowledgeHosts,
  SIGNED_OUT_PAGE,
} from "@c4visual/api-contract";
import { checkMirrorProxy, checkMirrorUrl, DEFAULT_MIRROR_USERNAME } from "@c4visual/workspace";
import { z } from "zod";
import { DEFAULT_AI_MODEL } from "./ai/defaults.ts";
import { isPasswordHash } from "./auth/password.ts";
import { logoTypeOf } from "./branding/logo.ts";
import { isLoopbackHost } from "./loopback.ts";
import { defaultCompileWorkers } from "./model/compile-pool.ts";
import { type QuickStartLogin, readQuickStartLogins } from "./quickstart/logins-list.ts";
import { buildInfoProblems } from "./version.ts";

export const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;

export type LogLevel = (typeof LOG_LEVELS)[number];

/** The local bootstrap admin (ADR-0008): first setup and break-glass access. */
export type LocalAdminConfig =
  | { readonly username: string; readonly password: string }
  | { readonly username: string; readonly passwordHash: string };

/** `C4V_LOCAL_ACCOUNTS` (ADR-0038) as the app uses it. */
export interface LocalAccountsConfig {
  readonly setting: LocalAccountSetting;
  /** The setting applied: `auto` is on exactly while no OIDC provider is configured. */
  readonly enabled: boolean;
}

/** `entra-id` derives the issuer from the tenant id; `generic` takes any OIDC issuer (contract). */
export { OIDC_PROVIDERS, type OidcProvider };

/** OpenID Connect login (ADR-0008): Authorization Code + PKCE. */
export interface OidcConfig {
  readonly provider: OidcProvider;
  /** Issuer identifier; discovery reads `<issuer>/.well-known/openid-configuration`. */
  readonly issuer: string;
  readonly clientId: string;
  /** `null` for a public client (PKCE only, no client authentication). */
  readonly clientSecret: string | null;
  /** Registered at the IdP; must reach `GET /api/v1/auth/oidc/callback`. */
  readonly redirectUrl: string;
  /**
   * Registered at the IdP; where it sends the browser after RP-initiated logout. Default: the web
   * app's signed-out page, `<publicUrl>/login?signedOut=true` (no new redirect to the IdP).
   */
  readonly postLogoutRedirectUrl: string;
  readonly scopes: readonly string[];
  /** Claim with the user's groups or app roles; a dotted path reaches into nested objects. */
  readonly groupsClaim: string;
}

/** Server configuration. Holds secrets: never log it, in whole or in part. */
export interface Config {
  readonly host: string;
  readonly port: number;
  /** External base URL; `https:` makes the session cookie `Secure`. */
  readonly publicUrl: string;
  readonly logLevel: LogLevel;
  /**
   * `C4V_TRUST_PROXY`: the addresses and CIDR ranges of the reverse proxies whose
   * `X-Forwarded-For` names the client (Fastify's `trustProxy`); empty (the default): none, the
   * log shows the connecting peer. No hop count: it would trust whatever connects, and Fastify 5
   * ignores one. Read by the request logs (`remoteAddress`, `host`), the local login's failure
   * limit and the public demo's limits (`request.ip`) and the Origin check of cookie requests
   * (`request.host`). No role or right depends on the address, and the audit log stores
   * none.
   */
  readonly trustProxy: readonly string[];
  readonly databaseUrl: string;
  readonly session: {
    /** Signs the session cookie. */
    readonly secret: string;
    readonly ttlHours: number;
  };
  /** `null` when the local admin is disabled (OIDC-only install). */
  readonly localAdmin: LocalAdminConfig | null;
  /** `null` when OIDC login is disabled. */
  readonly oidc: OidcConfig | null;
  /**
   * Local accounts (`C4V_LOCAL_ACCOUNTS`, ADR-0038): people an admin creates in the app, who sign
   * in with a user name and password. `auto` (the default) is on exactly while no OIDC provider
   * is configured. Off in a public demo (ADR-0037), which refuses `true`.
   */
  readonly localAccounts: LocalAccountsConfig;
  /**
   * The company workspace: a bare git repository (ADR-0004, overview §5), created on first use
   * if the directory is missing or empty. A relative path resolves against the working directory.
   */
  readonly repoPath: string;
  readonly upload: UploadConfig;
  readonly pictures: PicturesConfig;
  readonly knowledge: KnowledgeConfig;
  /**
   * Worker threads that compile workspaces (model/compile-pool.ts), so a long compile never holds
   * up other requests. Default: `defaultCompileWorkers()` (the CPUs but one, at most 4).
   */
  readonly compileWorkers: number;
  /**
   * Each compile worker's heap limit in MB (`C4V_COMPILE_WORKER_MEMORY_MB`), so one
   * pathological compile ends its worker instead of starving the server. Null: no limit of its
   * own (the process's heap limit).
   */
  readonly compileWorkerMemoryMb: number | null;
  /**
   * What stays in `compiled_models` (model/compile-cache.ts), pruned at startup and every
   * hour: the newest rows, the rows opened within an age (`last_used_at`), and the results
   * of the commits refs point to.
   */
  readonly compileCache: CompileCacheConfig;
  /**
   * The built web app (`apps/web/dist`: `index.html`, `assets/`), served at `/`. Without its
   * `index.html` the server starts anyway, logs a warning and serves the API only. A relative path
   * resolves against the working directory.
   */
  readonly webDir: string;
  /**
   * The demo layer `examples/demo-company-layer` (its `demo.json`, the patches, and beside it
   * the demo company the manifest names), which "Beispielunternehmen laden" loads onto an empty
   * repository (`demo/load-demo.ts`). Read only when a load runs. A relative path
   * resolves against the working directory.
   */
  readonly demoDir: string;
  /**
   * Git over smart HTTP at `/git/c4visual.git` (ADR-0024): clone and fetch for experts and admins
   * with an API token. `C4V_GIT_HTTP=false` turns the endpoint off (every `/git` path answers 404).
   */
  readonly gitHttp: boolean;
  /**
   * MCP sign-in with the company login (ADR-0034): C4visual as the OAuth 2.1 authorization server
   * of `/mcp` (metadata under `/.well-known/`, client registration, consent, tokens).
   * `C4V_MCP_OAUTH=false` turns it off; API tokens keep working.
   */
  readonly mcpOAuth: boolean;
  /**
   * The largest pack one git push may send, in bytes (`receive.maxInputSize`, ADR-0024): from
   * `C4V_GIT_MAX_PUSH_MB` (default 100). git refuses a larger push before any hook runs.
   */
  readonly gitMaxPushBytes: number;
  /**
   * Days the audit log keeps an event (`C4V_AUDIT_RETENTION_DAYS`, default 365; 0 = forever),
   * pruned at startup and daily (ADR-0021).
   */
  readonly auditRetentionDays: number;
  /** Server-only secret and the first-install model; never log Config. */
  readonly ai: { readonly apiKey: string | null; readonly defaultModel: string };
  /** The optional push mirror (ADR-0031): from the environment only, never stored. */
  readonly mirror: MirrorConfig;
  /** Email notifications (ADR-0036): from the environment only, never stored. */
  readonly mail: MailConfig;
  /** The company branding: from the environment only, checked at startup. */
  readonly branding: BrandingConfig;
  /** Whether the search of the knowledge base also goes by meaning (`C4V_KNOWLEDGE_MEANING`), once a container can compute it (ADR-0053 §10). */
  readonly searchByMeaning: boolean;
  /** The optional knowledge container (ADR-0053 §3): from the environment only, never stored. */
  readonly knowledgeContainer: KnowledgeContainerConfig;
  /**
   * What an error code that a contract route does not declare does (`routeErrorCodes`):
   * `fail` (tests, `pnpm dev`) logs it at error and answers 500 `internal_error` naming it, so a
   * test or a developer sees it before review; `log` (`NODE_ENV=production`, the Docker image)
   * logs it at warn and answers the error as thrown.
   */
  readonly undeclaredErrors: UndeclaredErrors;
  /** The public read-only demo (`C4V_PUBLIC_DEMO`, ADR-0037); `null`: off (the default). */
  readonly publicDemo: PublicDemoConfig | null;
  /**
   * The quick start's logins (`C4V_QUICKSTART_LOGINS`, ADR-0038 amendment of 2026-11-27):
   * the list `logins.tsv` and each login's password, read at startup. Only
   * compose.quickstart.yaml sets the variable; the last step of a successful demo load creates
   * the listed accounts that are missing (routes/demo.ts). `null`: unset, the demo load creates no
   * account. Refused in a public demo and while local accounts are off. Holds passwords.
   */
  readonly quickStartLogins: readonly QuickStartLogin[] | null;
}

/**
 * A public demo (ADR-0037): anonymous visitors read the demo company as one shared viewer. The
 * mode starts only without OIDC, a push mirror, an AI key, email notifications (ADR-0036), git
 * over HTTP and MCP sign-in (both
 * off by default in it), and only on a repository that holds the demo company and nothing else
 * (`demo/public-demo-content.ts`, checked when the server starts).
 */
export interface PublicDemoConfig {
  /**
   * `C4V_PUBLIC_DEMO_ADMIN_LOGIN`: the local admin (`C4V_ADMIN_*`) may sign in, to load the demo
   * company. Off (the default): nobody signs in, `Config.localAdmin` is `null` whatever
   * `C4V_ADMIN_*` says, so the admin's sessions and API tokens end at startup.
   */
  readonly adminLogin: boolean;
  /**
   * `C4V_PUBLIC_DEMO_NOINDEX` (default `true`): the app shell carries
   * `<meta name="robots" content="noindex">`, so search engines leave the demo out.
   */
  readonly noindex: boolean;
  /**
   * `C4V_PUBLIC_DEMO_IMPRINT_URL` and `C4V_PUBLIC_DEMO_PRIVACY_URL` (ADR-0037 amendment
   * 2026-12-20): the operator's Impressum and privacy notice, linked from the demo's banner on every
   * page. An absolute http(s) URL or a path on the install's own address; `null`: not set.
   */
  readonly imprintUrl: string | null;
  readonly privacyUrl: string | null;
  /** `C4V_PUBLIC_DEMO_OTHER_LANGUAGE_URL` (ADR-0037 update 2026-12-31): where the demo runs in the other language, linked from the banner; `null`: not set. */
  readonly otherLanguageUrl: string | null;
}

/**
 * A legal page's address for the public demo's banner: an absolute http(s) URL, or a path on the
 * install's own address (`/impressum`), never a protocol-relative `//host` or another scheme.
 */
export function isLegalPageUrl(value: string): boolean {
  if (value.startsWith("/")) return !value.startsWith("//") && !value.startsWith("/\\");
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      url.username === "" &&
      url.password === ""
    );
  } catch {
    return false;
  }
}

/** See {@link Config.undeclaredErrors}. */
export type UndeclaredErrors = "fail" | "log";

/**
 * The company's name, logo and accent colour: `C4V_BRAND_*`, read and checked at
 * startup, answered by `GET /api/v1/branding` (no session). `null`: the variable is unset, the app
 * shows C4visual's own. Severity colours are never part of it.
 */
export interface BrandingConfig {
  /** `C4V_BRAND_NAME`: one line, at most `BRAND_NAME_MAX_LENGTH` characters, trimmed. */
  readonly name: string | null;
  /** `C4V_BRAND_LOGO_FILE`'s content, read at startup. */
  readonly logo: BrandLogo | null;
  /** `C4V_BRAND_ACCENT` as `#rrggbb` in lower case, readable on the light and dark surfaces. */
  readonly accent: string | null;
}

export interface BrandLogo {
  /** By the file's content: `image/svg+xml` or `image/png`. */
  readonly contentType: BrandLogoType;
  /** At most `BRAND_LOGO_MAX_BYTES`. */
  readonly bytes: Buffer;
  /** The first 16 hex digits of the file's SHA-256: the logo URL's version and its ETag. */
  readonly version: string;
}

/** The branding when no `C4V_BRAND_*` variable is set (tests, tools): C4visual's own. */
export const BRANDING_OFF: BrandingConfig = { name: null, logo: null, accent: null };

/**
 * The push mirror's settings (ADR-0031: environment only). The mirror runs only with both a
 * URL and a token; with one of them alone it stays off and its status names the missing variable.
 * Holds the token: never log it.
 */
export interface MirrorConfig {
  /** `C4V_MIRROR_URL`: an `https://` URL with a host and without user info; `null`: unset. */
  readonly url: string | null;
  /** `C4V_MIRROR_TOKEN`, or the content of `C4V_MIRROR_TOKEN_FILE` read at startup. */
  readonly token: string | null;
  /** `C4V_MIRROR_USERNAME`, default `x-access-token` (HTTP Basic). */
  readonly username: string;
  /** `C4V_MIRROR_CA_FILE` as an absolute path: an extra CA (PEM) for the git host. */
  readonly caFile: string | null;
  /**
   * `C4V_MIRROR_PROXY`: an outbound `http://` proxy, possibly with credentials; `null`:
   * none (an inherited `HTTPS_PROXY` never reaches the push). A secret: never log or show it.
   */
  readonly proxy: string | null;
}

/** The mirror's settings when no `C4V_MIRROR_*` variable is set (tests, tools). */
export const MIRROR_OFF: MirrorConfig = {
  url: null,
  token: null,
  username: DEFAULT_MIRROR_USERNAME,
  caFile: null,
  proxy: null,
};

/**
 * The SMTP server of the notifications (ADR-0036): from `C4V_SMTP_URL` (or its `_FILE`). Holds
 * the password: never log it.
 */
export interface SmtpConfig {
  readonly host: string;
  readonly port: number;
  /** `smtps://`: TLS from the first byte. `smtp://`: plain, upgraded with STARTTLS. */
  readonly secure: boolean;
  /**
   * STARTTLS is required (`smtp://` with credentials to a host other than this machine): the
   * password never crosses the network in the clear.
   */
  readonly requireTls: boolean;
  /** The URL's user name and password; `null`: the server takes mail without a login. */
  readonly auth: { readonly user: string; readonly pass: string } | null;
}

/**
 * Email notifications (ADR-0036: environment only, off by default). Mails are sent only with both
 * an SMTP URL and a sender; with one of them alone mail stays off and the status names the
 * missing variable.
 */
export interface MailConfig {
  /** `C4V_SMTP_URL`, or the content of `C4V_SMTP_URL_FILE` read at startup; `null`: unset. */
  readonly smtp: SmtpConfig | null;
  /** `C4V_MAIL_FROM`: `name@example.com` or `Name <name@example.com>`; `null`: unset. */
  readonly from: string | null;
}

/** Mail when no `C4V_SMTP_*` or `C4V_MAIL_*` variable is set (tests, tools). */
export const MAIL_OFF: MailConfig = { smtp: null, from: null };

/** What the server knows about the knowledge container. Holds the credential: never log it. */
export interface KnowledgeContainerConfig {
  /** `C4V_KNOWLEDGE_TOKEN`, or the content of `C4V_KNOWLEDGE_TOKEN_FILE`; `null`: there is no container. */
  readonly token: string | null;
  /** `C4V_KNOWLEDGE_HOSTS`: what the container may read on the internet. It checks its own copy; the server names them and refuses others. */
  readonly hosts: readonly KnowledgeHost[];
}

/** Without a knowledge container (tests, tools). */
export const KNOWLEDGE_CONTAINER_OFF: KnowledgeContainerConfig = { token: null, hosts: [] };

/** Limits of one upload (overview §7 and §10). */
export interface UploadConfig {
  /** Uncompressed bytes of the workspace files of one upload. */
  readonly maxBytes: number;
  /** Entries of one upload: files, or zip entries without directories. */
  readonly maxFiles: number;
}

/** How much documentation from outside may come in (ADR-0053 §11). */
export interface KnowledgeConfig {
  /** Pages of one state of a source (`C4V_KNOWLEDGE_MAX_PAGES`). */
  readonly pages: number;
  /** Bytes of the texts of all sources together (`C4V_KNOWLEDGE_TEXT_MAX_MB`). */
  readonly textBytes: number;
  /** Bytes of the pictures of one state (`C4V_KNOWLEDGE_SOURCE_PICTURES_MAX_MB`). */
  readonly pictureBytes: number;
  /** Bytes of the pictures of all sources together (`C4V_KNOWLEDGE_PICTURES_MAX_MB`). */
  readonly allPictureBytes: number;
  /** Bytes of the file of a dictionary (`C4V_KNOWLEDGE_DICTIONARY_MAX_MB`). */
  readonly dictionaryBytes: number;
  /** Columns of one dictionary (`C4V_KNOWLEDGE_DICTIONARY_MAX_COLUMNS`). */
  readonly dictionaryColumns: number;
  /** Bytes of one file (`C4V_KNOWLEDGE_FILE_MAX_MB`). */
  readonly fileBytes: number;
  /** Files of one upload (`C4V_KNOWLEDGE_FILES_MAX`). */
  readonly files: number;
  /** What a zip may hold, before anything is unpacked (`C4V_KNOWLEDGE_ZIP_MAX_FILES`, `C4V_KNOWLEDGE_ZIP_MAX_MB`). */
  readonly zip: { readonly files: number; readonly unpackedBytes: number };
}

/**
 * The highest value of each limit of {@link KnowledgeConfig}, pages and MB, and its default but for the file: more is not measured (#658). A file
 * has to fit into the memory of the process that reads it, which is a part of the container's.
 */
export const KNOWLEDGE_MAX = {
  pages: 20_000,
  textMb: 250,
  sourcePicturesMb: 1000,
  picturesMb: 3000,
  dictionaryMb: 250,
  dictionaryColumns: 3_000_000,
  fileMb: 200,
  files: KNOWLEDGE_FILES_MAX,
  zipFiles: KNOWLEDGE_ZIP_FILES_MAX,
  zipMb: 4096,
} as const;

/** Limits of the picture store (ADR-0049 §6). */
export interface PicturesConfig {
  /** Bytes of one uploaded file (`C4V_PICTURE_MAX_MB`). */
  readonly maxBytes: number;
  /** Bytes of all pictures of documents together (`C4V_DOCUMENT_PICTURES_MAX_MB`). */
  readonly maxTotalBytes: number;
}

/** The prune policy of the compile cache's table (`CompileCachePrunePolicy`). */
export interface CompileCacheConfig {
  /** Rows kept by recency (`C4V_COMPILE_CACHE_KEEP`); 0 = only the age rule and the refs. */
  readonly keepNewest: number;
  /**
   * Rows used (`last_used_at`, marked at most once a day) within this many days are kept
   * (`C4V_COMPILE_CACHE_MAX_AGE_DAYS`); 0 = no age rule.
   */
  readonly maxAgeDays: number;
}

/** Thrown by {@link loadConfig}. The message names the variables, never their values. */
export class ConfigError extends Error {
  /** Each begins with the name of one variable and a colon: the support file shows that name (ADR-0056). */
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid configuration:\n${issues.map((issue) => `  ${issue}`).join("\n")}`);
    this.name = "ConfigError";
    this.issues = issues;
  }
}

/**
 * What `main.ts` writes to stderr when the server refuses to start: the problems, then
 * where to fix them. A Docker admin edits `.env` next to `compose.yaml` (explained in
 * `.env.example` and the installation guide), a developer `apps/server/.env`; a `C4V_BRAND_*`
 * problem also names the branding section of the customisation guide.
 */
export function configErrorReport(error: ConfigError): string {
  const lines = [
    error.message,
    "Docker (compose.yaml): fix .env next to compose.yaml; .env.example explains every variable, " +
      "docs/operate/install.md the installation.",
    "Local development: fix apps/server/.env; apps/server/.env.example explains every variable.",
  ];
  if (error.issues.some((issue) => issue.startsWith("C4V_BRAND_"))) {
    lines.push(
      "Branding (C4V_BRAND_*): see docs/operate/customization.md, section Company branding.",
    );
  }
  return `${lines.join("\n")}\n`;
}

const MIN_ADMIN_PASSWORD_LENGTH = 12;
const DEFAULT_OIDC_SCOPES = ["openid", "profile", "email"] as const;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Git-ignored (`.data/`) local runtime data; the Docker image sets `/data/repo`. */
const DEFAULT_REPO_PATH = ".data/repo";
/** `apps/web/dist` of this checkout; a bundled build (the Docker image) sets `C4V_WEB_DIR`. */
const DEFAULT_WEB_DIR = fileURLToPath(new URL("../../web/dist", import.meta.url));
/**
 * `examples/demo-company-layer` of this checkout; the Docker image sets `C4V_DEMO_DIR` to its
 * copy below `/app/demo`.
 */
const DEFAULT_DEMO_DIR = fileURLToPath(
  new URL("../../../examples/demo-company-layer", import.meta.url),
);
const MEGABYTE = 1024 * 1024;

/**
 * The largest `C4V_UPLOAD_MAX_MB`. The write routes accept request bodies of twice the upload
 * size plus 1 MiB (`BODY_OVERHEAD`), which Fastify buffers and decodes into one string before it
 * parses the JSON: the cap keeps that body well below the longest string Node can hold
 * (about 512 MiB) and the memory one request holds bounded.
 */
export const UPLOAD_MAX_MB_LIMIT = 200;

/** The largest `C4V_PICTURE_MAX_MB`: a picture is held in memory while it is stored and sent. */
export const PICTURE_MAX_MB_LIMIT = 50;

/**
 * The largest `C4V_DOCUMENT_PICTURES_MAX_MB`: with the texts, all of them still fit into one archive
 * (`pictures/zip.ts` writes at most 4 GB).
 */
export const DOCUMENT_PICTURES_MAX_MB_LIMIT = 3500;

/** Error message for a required variable: "is required" if unset, else `invalid`. */
const required = (invalid?: string) => ({
  error: (issue: { input?: unknown }) => (issue.input === undefined ? "is required" : invalid),
});

const httpUrl = () => z.url({ protocol: /^https?$/, error: "must be an http(s) URL" });

/** Whether an http(s) URL is an origin alone: no path but `/`, no query, fragment or user info. */
function isOriginUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return true; // reported by `httpUrl`
  }
  return url.pathname === "/" && !/[?#]/.test(value) && url.username === "" && url.password === "";
}

/**
 * C4V_PUBLIC_URL: the address users open. Every consumer appends its own path (OIDC, OAuth, mail
 * links, push messages, MCP) and the SPA and API are served at the origin only, so a path, query
 * or fragment is refused, not carried into each of them; the value is normalized to the origin.
 */
const publicUrlSchema = () =>
  httpUrl()
    .refine(isOriginUrl, "must be the address users open, without a path, query or fragment")
    .transform((value) => new URL(value).origin);

/** What `GitWorkspace.pushMirror` accepts: https, a host, no user info, query or fragment. */
function isMirrorUrl(value: string): boolean {
  try {
    checkMirrorUrl(value);
    return true;
  } catch {
    return false;
  }
}

function isMirrorProxy(value: string): boolean {
  try {
    checkMirrorProxy(value);
    return true;
  } catch {
    return false;
  }
}

/** `name@example.com` or `Name <name@example.com>`, one line. */
const MAIL_FROM = /^(?:[^<>"\r\n]{1,128} <[^\s<>@"]+@[^\s<>@"]+>|[^\s<>@"]+@[^\s<>@"]+)$/;

/**
 * An SMTP URL as the notifications take it: `smtp://` or `smtps://`, a host, an optional port,
 * user name and password, no path, query or fragment. `null` when it is none of that.
 */
export function parseSmtpUrl(value: string): SmtpConfig | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "smtp:" && url.protocol !== "smtps:") return null;
  if (url.hostname === "" || (url.pathname !== "" && url.pathname !== "/")) return null;
  if (url.search !== "" || url.hash !== "") return null;
  const secure = url.protocol === "smtps:";
  let auth: SmtpConfig["auth"] = null;
  if (url.username !== "" || url.password !== "") {
    try {
      auth = { user: decodeURIComponent(url.username), pass: decodeURIComponent(url.password) };
    } catch {
      return null;
    }
    if (auth.user === "") return null;
  }
  const host = url.hostname.replace(/^\[(.*)\]$/, "$1");
  return {
    host,
    port: url.port === "" ? (secure ? 465 : 587) : Number(url.port),
    secure,
    requireTls: !secure && auth !== null && !isLoopbackHost(host),
    auth,
  };
}

const SMTP_URL_PROBLEM =
  "must be an smtp:// or smtps:// URL with a host and an optional port, user name and " +
  "password, without a path, query or fragment";

/** A token of a git host: printable ASCII without spaces (also the content of a token file). */
const MIRROR_TOKEN = /^[!-~]{1,1024}$/;
/** The credential of the knowledge container: long enough that nobody guesses it. */
const KNOWLEDGE_TOKEN = new RegExp(`^[!-~]{${KNOWLEDGE_TOKEN_MIN_LENGTH},1024}$`);
const KNOWLEDGE_TOKEN_PROBLEM = `must be at least ${KNOWLEDGE_TOKEN_MIN_LENGTH} characters without spaces`;
/** A file path: no control characters (it ends up in git's config through the environment). */
// biome-ignore lint/suspicious/noControlCharactersInRegex: refusing control characters is the point
const FILE_PATH = /^[^\u0000-\u001f\u007f]+$/;

/** Control characters, line breaks included: a company name is one line of text. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: refusing control characters is the point
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;

/** https, or http for a local IdP (development, tests); no query or fragment. */
function isIssuerUrl(value: string): boolean {
  // zod runs refinements even after the URL format check failed.
  if (!URL.canParse(value)) return true;
  const url = new URL(value);
  if (url.search !== "" || url.hash !== "") return false;
  return url.protocol === "https:" || isLoopbackHost(url.hostname);
}

/** An IPv4 or IPv6 address, optionally with a prefix length (CIDR). */
function isAddressOrRange(value: string): boolean {
  const slash = value.indexOf("/");
  const address = slash === -1 ? value : value.slice(0, slash);
  const version = isIP(address);
  if (version === 0) return false;
  if (slash === -1) return true;
  const prefix = value.slice(slash + 1);
  return /^\d{1,3}$/.test(prefix) && Number(prefix) <= (version === 4 ? 32 : 128);
}

/** `C4V_TRUST_PROXY`: addresses and CIDR ranges separated by commas; `null` if one is neither. */
function parseTrustProxy(value: string): readonly string[] | null {
  const entries = value.split(",").map((entry) => entry.trim());
  return entries.every(isAddressOrRange) ? entries : null;
}

// Every variable is documented in apps/server/.env.example; keep both in sync.
const envSchema = z
  .object({
    C4V_AI_MODEL: z
      .string()
      .regex(/^[a-zA-Z][a-zA-Z0-9._:-]{0,127}$/, "must be a model identifier")
      .default(DEFAULT_AI_MODEL),
    C4V_HOST: z.string().default("127.0.0.1"),
    C4V_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    C4V_PUBLIC_URL: publicUrlSchema().optional(),
    C4V_LOG_LEVEL: z.enum(LOG_LEVELS).default("info"),
    // Not a C4V_ variable: the Docker image sets `production` (Config.undeclaredErrors).
    NODE_ENV: z.string().optional(),
    C4V_TRUST_PROXY: z
      .string()
      .refine(
        (value) => parseTrustProxy(value) !== null,
        "must be IP addresses or CIDR ranges, separated by commas",
      )
      .transform((value) => parseTrustProxy(value) ?? [])
      .optional(),
    DATABASE_URL: z.url({
      protocol: /^postgres(ql)?$/,
      ...required("must be a postgres:// connection URL"),
    }),
    C4V_SESSION_SECRET: z.string(required()).min(32, "must be at least 32 characters"),
    C4V_SESSION_TTL_HOURS: z.coerce.number().positive().max(720).default(12),
    C4V_REPO_PATH: z.string().default(DEFAULT_REPO_PATH),
    C4V_WEB_DIR: z.string().default(DEFAULT_WEB_DIR),
    C4V_DEMO_DIR: z.string().default(DEFAULT_DEMO_DIR),
    C4V_QUICKSTART_LOGINS: z
      .string()
      .transform((value) => value.trim())
      .refine(
        (value) => FILE_PATH.test(value) && isAbsolute(value),
        "must be an absolute file path",
      )
      .optional(),
    C4V_UPLOAD_MAX_MB: z.coerce
      .number()
      .int("must be a whole number")
      .min(1, `must be between 1 and ${UPLOAD_MAX_MB_LIMIT}`)
      .max(UPLOAD_MAX_MB_LIMIT, `must be between 1 and ${UPLOAD_MAX_MB_LIMIT}`)
      .default(20),
    C4V_UPLOAD_MAX_FILES: z.coerce
      .number()
      .int("must be a whole number")
      .min(1, "must be between 1 and 100000")
      .max(100_000, "must be between 1 and 100000")
      .default(2000),
    C4V_PICTURE_MAX_MB: z.coerce
      .number({ error: "must be a whole number" })
      .int("must be a whole number")
      .min(1, `must be between 1 and ${PICTURE_MAX_MB_LIMIT}`)
      .max(PICTURE_MAX_MB_LIMIT, `must be between 1 and ${PICTURE_MAX_MB_LIMIT}`)
      .default(10),
    C4V_DOCUMENT_PICTURES_MAX_MB: z.coerce
      .number({ error: "must be a whole number" })
      .int("must be a whole number")
      .min(1, `must be between 1 and ${DOCUMENT_PICTURES_MAX_MB_LIMIT}`)
      .max(
        DOCUMENT_PICTURES_MAX_MB_LIMIT,
        `must be between 1 and ${DOCUMENT_PICTURES_MAX_MB_LIMIT}`,
      )
      .default(2000),
    C4V_KNOWLEDGE_MAX_PAGES: z.coerce
      .number({ error: "must be a whole number" })
      .int("must be a whole number")
      .min(1, `must be between 1 and ${KNOWLEDGE_MAX.pages}`)
      .max(KNOWLEDGE_MAX.pages, `must be between 1 and ${KNOWLEDGE_MAX.pages}`)
      .default(20_000),
    C4V_KNOWLEDGE_TEXT_MAX_MB: z.coerce
      .number({ error: "must be a whole number" })
      .int("must be a whole number")
      .min(1, `must be between 1 and ${KNOWLEDGE_MAX.textMb}`)
      .max(KNOWLEDGE_MAX.textMb, `must be between 1 and ${KNOWLEDGE_MAX.textMb}`)
      .default(250),
    C4V_KNOWLEDGE_SOURCE_PICTURES_MAX_MB: z.coerce
      .number({ error: "must be a whole number" })
      .int("must be a whole number")
      .min(1, `must be between 1 and ${KNOWLEDGE_MAX.sourcePicturesMb}`)
      .max(
        KNOWLEDGE_MAX.sourcePicturesMb,
        `must be between 1 and ${KNOWLEDGE_MAX.sourcePicturesMb}`,
      )
      .default(1000),
    C4V_KNOWLEDGE_PICTURES_MAX_MB: z.coerce
      .number({ error: "must be a whole number" })
      .int("must be a whole number")
      .min(1, `must be between 1 and ${KNOWLEDGE_MAX.picturesMb}`)
      .max(KNOWLEDGE_MAX.picturesMb, `must be between 1 and ${KNOWLEDGE_MAX.picturesMb}`)
      .default(3000),
    C4V_KNOWLEDGE_DICTIONARY_MAX_MB: z.coerce
      .number({ error: "must be a whole number" })
      .int("must be a whole number")
      .min(1, `must be between 1 and ${KNOWLEDGE_MAX.dictionaryMb}`)
      .max(KNOWLEDGE_MAX.dictionaryMb, `must be between 1 and ${KNOWLEDGE_MAX.dictionaryMb}`)
      .default(100),
    C4V_KNOWLEDGE_DICTIONARY_MAX_COLUMNS: z.coerce
      .number({ error: "must be a whole number" })
      .int("must be a whole number")
      .min(1, `must be between 1 and ${KNOWLEDGE_MAX.dictionaryColumns}`)
      .max(
        KNOWLEDGE_MAX.dictionaryColumns,
        `must be between 1 and ${KNOWLEDGE_MAX.dictionaryColumns}`,
      )
      .default(1_000_000),
    C4V_KNOWLEDGE_FILES_MAX: z.coerce
      .number()
      .int()
      .min(1, `must be between 1 and ${KNOWLEDGE_MAX.files}`)
      .max(KNOWLEDGE_MAX.files, `must be between 1 and ${KNOWLEDGE_MAX.files}`)
      .default(200),
    C4V_KNOWLEDGE_FILE_MAX_MB: z.coerce
      .number({ error: "must be a whole number" })
      .int("must be a whole number")
      .min(1, `must be between 1 and ${KNOWLEDGE_MAX.fileMb}`)
      .max(KNOWLEDGE_MAX.fileMb, `must be between 1 and ${KNOWLEDGE_MAX.fileMb}`)
      .default(100),
    C4V_KNOWLEDGE_ZIP_MAX_FILES: z.coerce
      .number({ error: "must be a whole number" })
      .int("must be a whole number")
      .min(1, `must be between 1 and ${KNOWLEDGE_MAX.zipFiles}`)
      .max(KNOWLEDGE_MAX.zipFiles, `must be between 1 and ${KNOWLEDGE_MAX.zipFiles}`)
      .default(50_000),
    C4V_KNOWLEDGE_ZIP_MAX_MB: z.coerce
      .number({ error: "must be a whole number" })
      .int("must be a whole number")
      .min(1, `must be between 1 and ${KNOWLEDGE_MAX.zipMb}`)
      .max(KNOWLEDGE_MAX.zipMb, `must be between 1 and ${KNOWLEDGE_MAX.zipMb}`)
      .default(1024),
    C4V_COMPILE_WORKERS: z.coerce
      .number({ error: "must be a whole number" })
      .int("must be a whole number")
      .min(1, "must be between 1 and 32")
      .max(32, "must be between 1 and 32")
      .optional(),
    C4V_COMPILE_WORKER_MEMORY_MB: z.coerce
      .number({ error: "must be a whole number" })
      .int("must be a whole number")
      .min(64, "must be between 64 and 65536")
      .max(65_536, "must be between 64 and 65536")
      .optional(),
    C4V_COMPILE_CACHE_KEEP: z.coerce
      .number({ error: "must be a whole number" })
      .int("must be a whole number")
      .min(0, "must be between 0 and 100000")
      .max(100_000, "must be between 0 and 100000")
      .default(100),
    C4V_COMPILE_CACHE_MAX_AGE_DAYS: z.coerce
      .number({ error: "must be a whole number" })
      .int("must be a whole number")
      .min(0, "must be between 0 and 3650")
      .max(3650, "must be between 0 and 3650")
      .default(7),
    C4V_KNOWLEDGE_MEANING: z
      .enum(["true", "false"], { error: "must be true or false" })
      .default("true")
      .transform((value) => value === "true"),
    // Both default to on, and to off in a public demo (ADR-0037), which refuses them on.
    C4V_GIT_HTTP: z
      .enum(["true", "false"], { error: "must be true or false" })
      .transform((value) => value === "true")
      .optional(),
    C4V_MCP_OAUTH: z
      .enum(["true", "false"], { error: "must be true or false" })
      .transform((value) => value === "true")
      .optional(),
    C4V_PUBLIC_DEMO: z
      .enum(["true", "false"], { error: "must be true or false" })
      .transform((value) => value === "true")
      .default(false),
    C4V_PUBLIC_DEMO_ADMIN_LOGIN: z
      .enum(["true", "false"], { error: "must be true or false" })
      .transform((value) => value === "true")
      .default(false),
    C4V_PUBLIC_DEMO_NOINDEX: z
      .enum(["true", "false"], { error: "must be true or false" })
      .transform((value) => value === "true")
      .default(true),
    C4V_PUBLIC_DEMO_IMPRINT_URL: z
      .string()
      .max(2048, "must be at most 2048 characters")
      .refine(isLegalPageUrl, "must be an http(s) URL or a path starting with /")
      .optional(),
    C4V_PUBLIC_DEMO_PRIVACY_URL: z
      .string()
      .max(2048, "must be at most 2048 characters")
      .refine(isLegalPageUrl, "must be an http(s) URL or a path starting with /")
      .optional(),
    // An install of its own, so no path on this one.
    C4V_PUBLIC_DEMO_OTHER_LANGUAGE_URL: z
      .string()
      .max(2048, "must be at most 2048 characters")
      .refine((value) => isLegalPageUrl(value) && !value.startsWith("/"), "must be an http(s) URL")
      .optional(),
    C4V_GIT_MAX_PUSH_MB: z.coerce
      .number({ error: "must be a whole number" })
      .int("must be a whole number")
      .min(1, "must be between 1 and 10240")
      .max(10_240, "must be between 1 and 10240")
      .default(100),
    C4V_AUDIT_RETENTION_DAYS: z.coerce
      .number({ error: "must be a whole number" })
      .int("must be a whole number")
      .min(0, "must be between 0 and 3650")
      .max(3650, "must be between 0 and 3650")
      .default(AUDIT_RETENTION_DEFAULT_DAYS),
    C4V_ADMIN_USERNAME: z
      .string()
      .regex(/^[A-Za-z0-9._@-]{1,64}$/, "must be 1-64 characters of A-Z a-z 0-9 . _ @ -")
      .optional(),
    C4V_ADMIN_PASSWORD: z
      .string()
      .min(MIN_ADMIN_PASSWORD_LENGTH, `must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters`)
      .optional(),
    C4V_ADMIN_PASSWORD_HASH: z
      .string()
      .refine(
        isPasswordHash,
        "must be a hash from `docker compose run --rm --no-deps c4visual node hash-password.mjs` (source checkout: `pnpm --filter @c4visual/server hash-password`)",
      )
      .optional(),
    C4V_LOCAL_ACCOUNTS: z
      .enum(LOCAL_ACCOUNT_SETTINGS, {
        error: `must be one of ${LOCAL_ACCOUNT_SETTINGS.join(", ")}`,
      })
      .default("auto"),
    C4V_OIDC_PROVIDER: z
      .enum(OIDC_PROVIDERS, { error: `must be one of ${OIDC_PROVIDERS.join(", ")}` })
      .optional(),
    C4V_OIDC_ISSUER: httpUrl()
      .refine(isIssuerUrl, "must be https (http only for localhost), without query or fragment")
      .optional(),
    C4V_OIDC_ENTRA_TENANT_ID: z
      .string()
      .regex(GUID, "must be the directory (tenant) ID, a GUID")
      .optional(),
    C4V_OIDC_CLIENT_ID: z.string().max(256, "must be at most 256 characters").optional(),
    C4V_OIDC_CLIENT_SECRET: z.string().optional(),
    C4V_OIDC_REDIRECT_URL: httpUrl().optional(),
    C4V_OIDC_POST_LOGOUT_REDIRECT_URL: httpUrl().optional(),
    C4V_OIDC_SCOPES: z
      .string()
      .transform((value) => [...new Set(value.split(/[\s,]+/).filter((scope) => scope !== ""))])
      .refine((scopes) => scopes.includes("openid"), "must include openid")
      .optional(),
    C4V_OIDC_GROUPS_CLAIM: z
      .string()
      .regex(/^\S{1,128}$/, "must be a claim name or dotted path without spaces")
      .optional(),
    C4V_MIRROR_URL: z
      .string()
      .refine(
        isMirrorUrl,
        "must be an https:// URL with a host, without user name, password, query or fragment",
      )
      .optional(),
    C4V_MIRROR_TOKEN: z
      .string()
      .regex(MIRROR_TOKEN, "must be a single token without spaces")
      .optional(),
    C4V_MIRROR_TOKEN_FILE: z.string().regex(FILE_PATH, "must be a file path").optional(),
    C4V_MIRROR_USERNAME: z
      .string()
      .regex(/^[!-9;-~]{1,256}$/, "must be 1-256 characters without spaces or :")
      .optional(),
    C4V_MIRROR_CA_FILE: z.string().regex(FILE_PATH, "must be a file path").optional(),
    C4V_MIRROR_PROXY: z
      .string()
      .transform((value) => value.trim())
      .refine(
        isMirrorProxy,
        "must be an http:// URL with a host and an optional port, user name and password, " +
          "without a path, query or fragment",
      )
      .optional(),
    C4V_SMTP_URL: z
      .string()
      .transform((value) => value.trim())
      .refine((value) => parseSmtpUrl(value) !== null, SMTP_URL_PROBLEM)
      .optional(),
    C4V_SMTP_URL_FILE: z.string().regex(FILE_PATH, "must be a file path").optional(),
    C4V_KNOWLEDGE_HOSTS: z
      .string()
      .default("")
      .transform((value, context) => {
        const { hosts, problems } = readKnowledgeHosts(value);
        for (const message of problems) context.addIssue({ code: "custom", message });
        return { hosts };
      }),
    C4V_KNOWLEDGE_TOKEN: z.string().regex(KNOWLEDGE_TOKEN, KNOWLEDGE_TOKEN_PROBLEM).optional(),
    C4V_KNOWLEDGE_TOKEN_FILE: z.string().regex(FILE_PATH, "must be a file path").optional(),
    C4V_MAIL_FROM: z
      .string()
      .transform((value) => value.trim())
      .refine(
        (value) => MAIL_FROM.test(value),
        "must be an address (name@example.com) or a name and an address (Name <name@example.com>)",
      )
      .optional(),
    C4V_BRAND_NAME: z
      .string()
      .transform((value) => value.trim())
      .refine((value) => !CONTROL_CHARACTERS.test(value), "must be one line of text")
      .refine(
        (value) => value.length <= BRAND_NAME_MAX_LENGTH,
        `must be at most ${BRAND_NAME_MAX_LENGTH} characters`,
      )
      .optional(),
    C4V_BRAND_LOGO_FILE: z
      .string()
      .transform((value) => value.trim())
      .refine(
        (value) => FILE_PATH.test(value) && isAbsolute(value),
        "must be an absolute file path",
      )
      .optional(),
    C4V_BRAND_ACCENT: z
      .string()
      .transform((value) => value.trim())
      .refine((value) => /^#[0-9a-fA-F]{6}$/.test(value), "must be a colour as #rrggbb")
      .transform((value) => value.toLowerCase())
      .optional(),
  })
  .superRefine((env, context) => {
    const issue = (variable: string, message: string) =>
      context.addIssue({ code: "custom", path: [variable], message });

    if (env.C4V_MIRROR_TOKEN !== undefined && env.C4V_MIRROR_TOKEN_FILE !== undefined) {
      issue(
        "C4V_MIRROR_TOKEN_FILE",
        "configure only one of C4V_MIRROR_TOKEN and C4V_MIRROR_TOKEN_FILE",
      );
    }

    if (env.C4V_SMTP_URL !== undefined && env.C4V_SMTP_URL_FILE !== undefined) {
      issue("C4V_SMTP_URL_FILE", "configure only one of C4V_SMTP_URL and C4V_SMTP_URL_FILE");
    }
    if (env.C4V_KNOWLEDGE_TOKEN !== undefined && env.C4V_KNOWLEDGE_TOKEN_FILE !== undefined) {
      issue(
        "C4V_KNOWLEDGE_TOKEN_FILE",
        "configure only one of C4V_KNOWLEDGE_TOKEN and C4V_KNOWLEDGE_TOKEN_FILE",
      );
    }
    const hasSmtp = env.C4V_SMTP_URL !== undefined || env.C4V_SMTP_URL_FILE !== undefined;
    if (hasSmtp && env.C4V_MAIL_FROM !== undefined && env.C4V_PUBLIC_URL === undefined) {
      issue(
        "C4V_PUBLIC_URL",
        "is required when C4V_SMTP_URL and C4V_MAIL_FROM are set: the links in the mails start with it",
      );
    }

    const hasPassword = env.C4V_ADMIN_PASSWORD !== undefined;
    const hasHash = env.C4V_ADMIN_PASSWORD_HASH !== undefined;
    if (env.C4V_ADMIN_USERNAME === undefined) {
      if (hasPassword || hasHash) {
        issue("C4V_ADMIN_USERNAME", "is required when an admin password or hash is set");
      }
    } else if (hasPassword === hasHash) {
      issue(
        "C4V_ADMIN_PASSWORD",
        "set exactly one of C4V_ADMIN_PASSWORD and C4V_ADMIN_PASSWORD_HASH",
      );
    }

    if (env.C4V_PUBLIC_DEMO) {
      // ADR-0037: a public demo has no way in besides the visitor (and, if allowed, the local
      // admin) and no way out of the install. The AI key is checked in loadConfig (it is read
      // from the raw environment).
      const refuse = (variable: string, what: string) =>
        issue(variable, `${what} cannot run in a public demo (C4V_PUBLIC_DEMO=true); unset it`);
      for (const [name, value] of Object.entries(env)) {
        if (value === undefined) continue;
        if (name.startsWith("C4V_OIDC_")) refuse(name, "OIDC sign-in");
        if (name.startsWith("C4V_MIRROR_")) refuse(name, "the push mirror");
        // ADR-0036: mail is one more way out, and nobody in a public demo has an address.
        if (name.startsWith("C4V_SMTP_") || name === "C4V_MAIL_FROM") {
          refuse(name, "email notifications");
        }
        // ADR-0053: nobody may bring anything in there, and the container has a way out of its own.
        if (name.startsWith("C4V_KNOWLEDGE_TOKEN")) refuse(name, "the knowledge container");
      }
      if (env.C4V_GIT_HTTP === true) refuse("C4V_GIT_HTTP", "git over HTTP");
      if (env.C4V_MCP_OAUTH === true) refuse("C4V_MCP_OAUTH", "MCP sign-in");
      // ADR-0038: `auto` is off in a public demo; accounts on purpose are refused.
      if (env.C4V_LOCAL_ACCOUNTS === "true") refuse("C4V_LOCAL_ACCOUNTS", "local accounts");
      // ADR-0038 amendment: the quick start's logins are local accounts too.
      if (env.C4V_QUICKSTART_LOGINS !== undefined) {
        refuse("C4V_QUICKSTART_LOGINS", "the quick start's logins");
      }
      if (env.C4V_PUBLIC_DEMO_ADMIN_LOGIN && env.C4V_ADMIN_USERNAME === undefined) {
        issue(
          "C4V_PUBLIC_DEMO_ADMIN_LOGIN",
          "needs the local admin: set C4V_ADMIN_USERNAME and its password or hash",
        );
      }
    } else {
      // ADR-0037 amendment 2026-12-20: only the public demo's banner shows these links.
      for (const name of [
        "C4V_PUBLIC_DEMO_IMPRINT_URL",
        "C4V_PUBLIC_DEMO_PRIVACY_URL",
        "C4V_PUBLIC_DEMO_OTHER_LANGUAGE_URL",
      ] as const) {
        if (env[name] !== undefined)
          issue(name, "applies only to a public demo (C4V_PUBLIC_DEMO=true)");
      }
    }

    const provider = env.C4V_OIDC_PROVIDER;
    const hasIssuer = env.C4V_OIDC_ISSUER !== undefined;
    const hasTenant = env.C4V_OIDC_ENTRA_TENANT_ID !== undefined;
    if (provider === undefined) {
      const others = Object.entries(env).some(
        ([name, value]) => name.startsWith("C4V_OIDC_") && value !== undefined,
      );
      if (others) issue("C4V_OIDC_PROVIDER", "is required when other C4V_OIDC_* variables are set");
      return;
    }
    if (env.C4V_OIDC_CLIENT_ID === undefined) {
      issue("C4V_OIDC_CLIENT_ID", "is required when C4V_OIDC_PROVIDER is set");
    }
    if (provider === "generic") {
      if (!hasIssuer) issue("C4V_OIDC_ISSUER", "is required for C4V_OIDC_PROVIDER=generic");
      if (hasTenant) {
        issue("C4V_OIDC_ENTRA_TENANT_ID", "only applies to C4V_OIDC_PROVIDER=entra-id");
      }
    } else if (hasIssuer === hasTenant) {
      issue(
        "C4V_OIDC_ENTRA_TENANT_ID",
        "set exactly one of C4V_OIDC_ENTRA_TENANT_ID and C4V_OIDC_ISSUER for entra-id",
      );
    }
  });

type Env = z.output<typeof envSchema>;

/** Every variable the server reads, for the support file, which names those that are set (ADR-0056). */
export const CONFIG_VARIABLES: readonly string[] = [
  ...Object.keys(envSchema.shape).filter((name) => name !== "NODE_ENV"),
  ...["ANTHROPIC_API_KEY", "ANTHROPIC_API_KEY_FILE", "C4V_VERSION", "C4V_COMMIT"],
];

function oidcConfig(env: Env, publicUrl: string): OidcConfig | null {
  const provider = env.C4V_OIDC_PROVIDER;
  if (provider === undefined) return null;
  const base = publicUrl.replace(/\/+$/, "");
  const tenant = env.C4V_OIDC_ENTRA_TENANT_ID?.toLowerCase();
  return {
    provider,
    issuer: env.C4V_OIDC_ISSUER ?? `https://login.microsoftonline.com/${tenant}/v2.0`,
    clientId: env.C4V_OIDC_CLIENT_ID ?? "",
    clientSecret: env.C4V_OIDC_CLIENT_SECRET ?? null,
    redirectUrl: env.C4V_OIDC_REDIRECT_URL ?? `${base}${API.oidcCallback.path}`,
    postLogoutRedirectUrl: env.C4V_OIDC_POST_LOGOUT_REDIRECT_URL ?? `${base}${SIGNED_OUT_PAGE}`,
    scopes: env.C4V_OIDC_SCOPES ?? [...DEFAULT_OIDC_SCOPES],
    groupsClaim: env.C4V_OIDC_GROUPS_CLAIM ?? "groups",
  };
}

/**
 * Parses and validates the server configuration from environment variables. Empty values count
 * as unset. Throws a {@link ConfigError} listing every problem.
 */
export function loadConfig(env: Readonly<Record<string, string | undefined>>): Config {
  const present = Object.fromEntries(
    Object.entries(env).filter(([, value]) => value !== undefined && value.trim() !== ""),
  );
  const result = envSchema.safeParse(present);
  // The image's build stamps: read by `buildInfo()` on first use, checked here so a
  // conflicting one is a line of this report and not a crash when the app starts.
  const build = buildInfoProblems(env);
  if (!result.success) {
    const issues = result.error.issues.map(
      (issue) => `${issue.path.join(".") || "environment"}: ${issue.message}`,
    );
    throw new ConfigError([...issues, ...build].sort());
  }
  if (build.length > 0) throw new ConfigError([...build].sort());
  const parsed = result.data;
  const apiKey = anthropicKey(env);
  const publicDemo: PublicDemoConfig | null = parsed.C4V_PUBLIC_DEMO
    ? {
        adminLogin: parsed.C4V_PUBLIC_DEMO_ADMIN_LOGIN,
        noindex: parsed.C4V_PUBLIC_DEMO_NOINDEX,
        imprintUrl: parsed.C4V_PUBLIC_DEMO_IMPRINT_URL ?? null,
        privacyUrl: parsed.C4V_PUBLIC_DEMO_PRIVACY_URL ?? null,
        otherLanguageUrl: parsed.C4V_PUBLIC_DEMO_OTHER_LANGUAGE_URL ?? null,
      }
    : null;
  if (publicDemo !== null && apiKey !== null) {
    throw new ConfigError([
      "ANTHROPIC_API_KEY: the interview AI cannot run in a public demo (C4V_PUBLIC_DEMO=true); unset it",
    ]);
  }
  const username = parsed.C4V_ADMIN_USERNAME;
  let localAdmin: LocalAdminConfig | null = null;
  // A public demo without C4V_PUBLIC_DEMO_ADMIN_LOGIN has no local admin, whatever C4V_ADMIN_* says.
  if (username !== undefined && (publicDemo === null || publicDemo.adminLogin)) {
    localAdmin =
      parsed.C4V_ADMIN_PASSWORD_HASH !== undefined
        ? { username, passwordHash: parsed.C4V_ADMIN_PASSWORD_HASH }
        : { username, password: parsed.C4V_ADMIN_PASSWORD ?? "" };
  }
  const publicUrl = parsed.C4V_PUBLIC_URL ?? `http://localhost:${parsed.C4V_PORT}`;
  const oidc = oidcConfig(parsed, publicUrl);
  const localAccounts: LocalAccountsConfig = {
    setting: parsed.C4V_LOCAL_ACCOUNTS,
    // Never in a public demo (ADR-0037): its only ways in are the visitor and the local admin.
    enabled: publicDemo === null && localAccountsEnabled(parsed.C4V_LOCAL_ACCOUNTS, oidc !== null),
  };
  return {
    host: parsed.C4V_HOST,
    port: parsed.C4V_PORT,
    publicUrl,
    logLevel: parsed.C4V_LOG_LEVEL,
    trustProxy: parsed.C4V_TRUST_PROXY ?? [],
    databaseUrl: parsed.DATABASE_URL,
    session: { secret: parsed.C4V_SESSION_SECRET, ttlHours: parsed.C4V_SESSION_TTL_HOURS },
    localAdmin,
    oidc,
    localAccounts,
    repoPath: parsed.C4V_REPO_PATH,
    upload: {
      maxBytes: parsed.C4V_UPLOAD_MAX_MB * MEGABYTE,
      maxFiles: parsed.C4V_UPLOAD_MAX_FILES,
    },
    pictures: {
      maxBytes: parsed.C4V_PICTURE_MAX_MB * MEGABYTE,
      maxTotalBytes: parsed.C4V_DOCUMENT_PICTURES_MAX_MB * MEGABYTE,
    },
    knowledge: {
      pages: parsed.C4V_KNOWLEDGE_MAX_PAGES,
      textBytes: parsed.C4V_KNOWLEDGE_TEXT_MAX_MB * MEGABYTE,
      pictureBytes: parsed.C4V_KNOWLEDGE_SOURCE_PICTURES_MAX_MB * MEGABYTE,
      allPictureBytes: parsed.C4V_KNOWLEDGE_PICTURES_MAX_MB * MEGABYTE,
      dictionaryBytes: parsed.C4V_KNOWLEDGE_DICTIONARY_MAX_MB * MEGABYTE,
      dictionaryColumns: parsed.C4V_KNOWLEDGE_DICTIONARY_MAX_COLUMNS,
      fileBytes: parsed.C4V_KNOWLEDGE_FILE_MAX_MB * MEGABYTE,
      files: parsed.C4V_KNOWLEDGE_FILES_MAX,
      zip: {
        files: parsed.C4V_KNOWLEDGE_ZIP_MAX_FILES,
        unpackedBytes: parsed.C4V_KNOWLEDGE_ZIP_MAX_MB * MEGABYTE,
      },
    },
    compileWorkers: parsed.C4V_COMPILE_WORKERS ?? defaultCompileWorkers(),
    compileWorkerMemoryMb: parsed.C4V_COMPILE_WORKER_MEMORY_MB ?? null,
    compileCache: {
      keepNewest: parsed.C4V_COMPILE_CACHE_KEEP,
      maxAgeDays: parsed.C4V_COMPILE_CACHE_MAX_AGE_DAYS,
    },
    webDir: parsed.C4V_WEB_DIR,
    demoDir: parsed.C4V_DEMO_DIR,
    gitHttp: parsed.C4V_GIT_HTTP ?? publicDemo === null,
    mcpOAuth: parsed.C4V_MCP_OAUTH ?? publicDemo === null,
    gitMaxPushBytes: parsed.C4V_GIT_MAX_PUSH_MB * MEGABYTE,
    auditRetentionDays: parsed.C4V_AUDIT_RETENTION_DAYS,
    ai: { apiKey, defaultModel: parsed.C4V_AI_MODEL },
    mirror: mirrorConfig(parsed),
    mail: mailConfig(parsed),
    branding: brandingConfig(parsed),
    searchByMeaning: parsed.C4V_KNOWLEDGE_MEANING,
    knowledgeContainer: knowledgeContainerConfig(parsed),
    undeclaredErrors: parsed.NODE_ENV === "production" ? "log" : "fail",
    publicDemo,
    quickStartLogins: quickStartLogins(parsed, localAccounts, username ?? null),
  };
}

/**
 * The quick start's logins of `C4V_QUICKSTART_LOGINS`, read at startup: `null` when
 * unset. Refused while local accounts are off, and for a list or a password that cannot be read or
 * breaks a rule. Failures name the variable, never the path or a password.
 */
function quickStartLogins(
  env: Env,
  localAccounts: LocalAccountsConfig,
  adminUsername: string | null,
): readonly QuickStartLogin[] | null {
  const file = env.C4V_QUICKSTART_LOGINS;
  if (file === undefined) return null;
  if (!localAccounts.enabled) {
    throw new ConfigError([
      "C4V_QUICKSTART_LOGINS: needs local accounts (C4V_LOCAL_ACCOUNTS on, no OIDC); unset it",
    ]);
  }
  try {
    return readQuickStartLogins(file, adminUsername);
  } catch (error) {
    throw new ConfigError([`C4V_QUICKSTART_LOGINS: ${(error as Error).message}`]);
  }
}

/**
 * The branding's settings. Reads the logo at startup: at most `BRAND_LOGO_MAX_BYTES`, an SVG or a
 * PNG by its content. Refuses an accent below `BRAND_ACCENT_MIN_CONTRAST` against a surface it is
 * shown on, its own tint included (`brandAccentProblems`), naming the surface. Failures name the variable, never the path.
 */
function brandingConfig(env: Env): BrandingConfig {
  const issues: string[] = [];
  let logo: BrandLogo | null = null;
  const file = env.C4V_BRAND_LOGO_FILE;
  if (file !== undefined) {
    const kilobytes = (bytes: number) => Math.ceil(bytes / 1024);
    const tooLarge = (bytes: number) =>
      `C4V_BRAND_LOGO_FILE: must be at most ${kilobytes(BRAND_LOGO_MAX_BYTES)} KB (the file has ${kilobytes(bytes)} KB)`;
    let bytes: Buffer | null = null;
    try {
      const size = statSync(file).size;
      if (size > BRAND_LOGO_MAX_BYTES) issues.push(tooLarge(size));
      else bytes = readFileSync(file);
    } catch {
      issues.push("C4V_BRAND_LOGO_FILE: cannot read the logo file");
    }
    if (bytes !== null && bytes.length > BRAND_LOGO_MAX_BYTES) {
      // The file grew between the two calls.
      issues.push(tooLarge(bytes.length));
    } else if (bytes !== null) {
      const contentType = logoTypeOf(bytes);
      if (contentType === null) {
        issues.push("C4V_BRAND_LOGO_FILE: must be an SVG or PNG image (checked by its content)");
      } else {
        const version = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
        logo = { contentType, bytes, version };
      }
    }
  }
  const accent = env.C4V_BRAND_ACCENT ?? null;
  if (accent !== null) {
    for (const problem of brandAccentProblems(accent)) {
      const shown = problem.shown === accent ? "" : ` (shown there as ${problem.shown})`;
      // Rounded down, so 4.497 never reads as "4.50:1 is below 4.5:1".
      const contrast = (Math.floor(problem.contrast * 100) / 100).toFixed(2);
      issues.push(
        `C4V_BRAND_ACCENT: contrast ${contrast}:1 against the ${problem.theme} ` +
          `surface ${problem.surface} (${problem.background})${shown} is below ` +
          `${BRAND_ACCENT_MIN_CONTRAST}:1; choose a ${problem.theme === "light" ? "darker" : "lighter"} colour`,
      );
    }
  }
  if (issues.length > 0) throw new ConfigError(issues);
  return { name: env.C4V_BRAND_NAME || null, logo, accent };
}

/**
 * The mirror's settings. Read at startup: the token file (as the AI key's) and the CA file, which
 * must hold a PEM certificate. Failures name the variable, never a path, a URL or file contents.
 */
function mirrorConfig(env: Env): MirrorConfig {
  let token = env.C4V_MIRROR_TOKEN ?? null;
  if (env.C4V_MIRROR_TOKEN_FILE !== undefined) {
    let content: string;
    try {
      content = readFileSync(env.C4V_MIRROR_TOKEN_FILE.trim(), "utf8").trim();
    } catch {
      throw new ConfigError(["C4V_MIRROR_TOKEN_FILE: cannot read the token file"]);
    }
    if (!MIRROR_TOKEN.test(content)) {
      throw new ConfigError(["C4V_MIRROR_TOKEN_FILE: must hold a single token without spaces"]);
    }
    token = content;
  }
  let caFile: string | null = null;
  if (env.C4V_MIRROR_CA_FILE !== undefined) {
    caFile = resolvePath(env.C4V_MIRROR_CA_FILE.trim());
    let pem: string;
    try {
      pem = readFileSync(caFile, "utf8");
    } catch {
      throw new ConfigError(["C4V_MIRROR_CA_FILE: cannot read the CA file"]);
    }
    if (!pem.includes("-----BEGIN CERTIFICATE-----")) {
      throw new ConfigError(["C4V_MIRROR_CA_FILE: must be a PEM file with a CA certificate"]);
    }
  }
  return {
    url: env.C4V_MIRROR_URL ?? null,
    token,
    username: env.C4V_MIRROR_USERNAME ?? DEFAULT_MIRROR_USERNAME,
    caFile,
    proxy: env.C4V_MIRROR_PROXY ?? null,
  };
}

/**
 * The notifications' settings. Reads the URL file at startup (as the mirror's token file).
 * Failures name the variable, never a path, the URL or file contents.
 */
function mailConfig(env: Env): MailConfig {
  let smtp = env.C4V_SMTP_URL === undefined ? null : parseSmtpUrl(env.C4V_SMTP_URL);
  if (env.C4V_SMTP_URL_FILE !== undefined) {
    let content: string;
    try {
      content = readFileSync(env.C4V_SMTP_URL_FILE.trim(), "utf8").trim();
    } catch {
      throw new ConfigError(["C4V_SMTP_URL_FILE: cannot read the URL file"]);
    }
    smtp = parseSmtpUrl(content);
    if (smtp === null)
      throw new ConfigError([`C4V_SMTP_URL_FILE: its content ${SMTP_URL_PROBLEM}`]);
  }
  return { smtp, from: env.C4V_MAIL_FROM ?? null };
}

/** The knowledge container's credential, from the variable or the file. */
function knowledgeContainerConfig(env: Env): KnowledgeContainerConfig {
  const { hosts } = env.C4V_KNOWLEDGE_HOSTS;
  if (env.C4V_KNOWLEDGE_TOKEN_FILE === undefined)
    return { token: env.C4V_KNOWLEDGE_TOKEN ?? null, hosts };
  let content: string;
  try {
    content = readFileSync(env.C4V_KNOWLEDGE_TOKEN_FILE.trim(), "utf8").trim();
  } catch {
    throw new ConfigError(["C4V_KNOWLEDGE_TOKEN_FILE: cannot read the token file"]);
  }
  if (!KNOWLEDGE_TOKEN.test(content)) {
    throw new ConfigError([`C4V_KNOWLEDGE_TOKEN_FILE: its content ${KNOWLEDGE_TOKEN_PROBLEM}`]);
  }
  return { token: content, hosts };
}

/** Key sources are exclusive; failures reveal only variable names, never paths or file contents. */
function anthropicKey(env: Readonly<Record<string, string | undefined>>): string | null {
  const direct = env.ANTHROPIC_API_KEY?.trim() || undefined;
  const file = env.ANTHROPIC_API_KEY_FILE?.trim() || undefined;
  if (direct !== undefined && file !== undefined) {
    throw new ConfigError([
      "ANTHROPIC_API_KEY_FILE: configure only one of ANTHROPIC_API_KEY and ANTHROPIC_API_KEY_FILE",
    ]);
  }
  let key = direct;
  if (file !== undefined) {
    try {
      key = readFileSync(file, "utf8").trim();
    } catch {
      throw new ConfigError(["ANTHROPIC_API_KEY_FILE: cannot read the key file"]);
    }
  }
  if (key === undefined) return null;
  if (!/^[!-~]{1,1024}$/.test(key)) {
    if (file !== undefined)
      throw new ConfigError(["ANTHROPIC_API_KEY_FILE: must hold a nonempty single key"]);
    throw new ConfigError(["ANTHROPIC_API_KEY: must be a nonempty single key"]);
  }
  return key;
}
