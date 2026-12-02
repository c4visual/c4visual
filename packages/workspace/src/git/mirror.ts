import { WorkspaceError } from "../errors";
import { minimalGitEnvironment } from "./run-git";

/**
 * The refspecs of every mirror push (ADR-0031): `main`, the scenarios and the snapshots, nothing
 * else. Never `proposal/*` (unreviewed) and never `refs/archive/*`. With `--prune`, git removes
 * only remote refs that match one of these destinations and have no local counterpart.
 */
export const MIRROR_REFSPECS = [
  "refs/heads/main:refs/heads/main",
  "refs/heads/scenario/*:refs/heads/scenario/*",
  "refs/tags/snapshot/*:refs/tags/snapshot/*",
] as const;

/** The local refs a mirror push sends (`for-each-ref` patterns of {@link MIRROR_REFSPECS}). */
export const MIRROR_REF_PATTERNS = [
  "refs/heads/main",
  "refs/heads/scenario/",
  "refs/tags/snapshot/",
] as const;

/** HTTP Basic user name when none is configured; GitHub, GitLab and Azure DevOps accept it. */
export const DEFAULT_MIRROR_USERNAME = "x-access-token";

/** A push that runs longer is killed and counts as failed (ADR-0031). */
export const MIRROR_PUSH_TIMEOUT_MS = 5 * 60_000;

/** The first characters of a failed push's sanitised stderr that a result keeps. */
const MESSAGE_LIMIT = 4096;

/** What `GitWorkspace.pushMirror` pushes to, and how it authenticates. */
export interface MirrorPushRequest {
  /** The remote's `https://` URL, with a host and without user name or password. */
  readonly url: string;
  /** The access token; reaches git only as an `http.extraHeader` in the child's environment. */
  readonly token: string;
  /** HTTP Basic user name. Default: {@link DEFAULT_MIRROR_USERNAME}. */
  readonly username?: string;
  /** A PEM file of the CA that signed the remote's certificate (`http.sslCAInfo`). */
  readonly caFile?: string | null;
  /**
   * An outbound HTTP proxy (`http.proxy`): `http://[user[:password]@]host[:port]`, checked
   * by {@link checkMirrorProxy}. The push tunnels through it with `CONNECT`, so TLS to the remote
   * stays end to end. May hold credentials: it reaches git only through the child's environment.
   * `null` or absent: no proxy, whatever `HTTPS_PROXY` the server has.
   */
  readonly proxy?: string | null;
  /** Default: {@link MIRROR_PUSH_TIMEOUT_MS}. */
  readonly timeoutMs?: number;
  /** Ends the push (killed, `reason: "aborted"`), e.g. when the server shuts down. */
  readonly signal?: AbortSignal;
}

/** One mirrored ref as the push sent it. */
export interface MirroredRef {
  /** Short name: `main`, `scenario/erp-2027`, `snapshot/ist-2026`. */
  readonly name: string;
  /** Full ref name, e.g. `refs/tags/snapshot/ist-2026`. */
  readonly ref: string;
  /** The commit (a snapshot's tag peeled). */
  readonly commit: string;
}

/**
 * How a mirror push ended. A failure is a result, not an error: the remote being down is an
 * expected outcome the caller logs and retries.
 */
export type MirrorPushResult =
  | {
      readonly status: "pushed";
      /** The local refs the push sent, read just before it, sorted by full name. */
      readonly refs: readonly MirroredRef[];
    }
  /** The repository has no `main` (a new install): no push ran, the mirror stays as it is. */
  | { readonly status: "empty" }
  | {
      readonly status: "failed";
      /** `exit`: git exited non-zero; `timeout`: killed after `timeoutMs`; `aborted`: `signal`. */
      readonly reason: "exit" | "timeout" | "aborted";
      readonly exitCode: number | null;
      /**
       * git's stderr, sanitised ({@link sanitizeMirrorText}): URLs cut to their origin, no
       * `Authorization` header, token or base64 form of it. At most 4 KiB.
       */
      readonly message: string;
    };

function invalid(message: string, reason: string): WorkspaceError {
  return new WorkspaceError("invalid-option", message, { reason });
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: refusing control characters is the point
const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * Checks a mirror URL (ADR-0031): `https:` only, with a host, without user name, password,
 * query, fragment or control characters. Throws `invalid-option` with `reason` `url`,
 * `url-scheme`, `url-host` or `url-userinfo`; the message never repeats the URL.
 */
export function checkMirrorUrl(url: string): URL {
  if (CONTROL.test(url) || !URL.canParse(url)) throw invalid("The mirror URL is not a URL", "url");
  const parsed = new URL(url);
  if (parsed.protocol !== "https:") throw invalid("The mirror URL must be https", "url-scheme");
  if (parsed.hostname === "") throw invalid("The mirror URL has no host", "url-host");
  if (parsed.username !== "" || parsed.password !== "") {
    throw invalid("The mirror URL must not contain a user name or password", "url-userinfo");
  }
  if (parsed.search !== "" || parsed.hash !== "") {
    throw invalid("The mirror URL must not have a query or fragment", "url");
  }
  return parsed;
}

/**
 * Checks a mirror proxy URL (ADR-0031): `http:` only, with a host and an optional port,
 * user name and password (percent-encoded), without a path, query, fragment, spaces or control
 * characters. Throws `invalid-option` with `reason` `proxy`, `proxy-scheme` or `proxy-host`; the
 * message never repeats the URL, which may carry the proxy's password.
 */
export function checkMirrorProxy(proxy: string): URL {
  if (!/^[!-~]+$/.test(proxy) || !URL.canParse(proxy)) {
    throw invalid("The mirror proxy is not a URL", "proxy");
  }
  const parsed = new URL(proxy);
  if (parsed.protocol !== "http:") throw invalid("The mirror proxy must be http", "proxy-scheme");
  if (parsed.hostname === "") throw invalid("The mirror proxy has no host", "proxy-host");
  if (parsed.pathname !== "/" || parsed.search !== "" || parsed.hash !== "") {
    throw invalid("The mirror proxy must not have a path, query or fragment", "proxy");
  }
  return parsed;
}

/** `token` and the user name: printable ASCII, the user name without `:` (HTTP Basic). */
function checkCredentials(username: string, token: string): void {
  if (!/^[!-~]{1,1024}$/.test(token)) {
    throw invalid("The mirror token must be printable ASCII without spaces", "token");
  }
  if (!/^[!-9;-~]{1,256}$/.test(username)) {
    throw invalid("The mirror user name must be printable ASCII without spaces or :", "username");
  }
}

/** The `Authorization` header value of the push. */
export function mirrorAuthorization(username: string, token: string): string {
  return `Basic ${Buffer.from(`${username}:${token}`, "utf8").toString("base64")}`;
}

/**
 * The environment of the mirror push: the minimal base of the service processes (no inherited
 * `GIT_*`, none of the server's secrets, no proxy variables such as `HTTPS_PROXY` or `NO_PROXY`),
 * and git's configuration through `GIT_CONFIG_COUNT` / `GIT_CONFIG_KEY_<n>` /
 * `GIT_CONFIG_VALUE_<n>`, so neither the header nor the proxy becomes an argument: https only, no
 * redirects, no credential helper, TLS verified, the optional CA file and the optional proxy.
 */
export function mirrorEnvironment(request: {
  readonly username: string;
  readonly token: string;
  readonly caFile?: string | null | undefined;
  readonly proxy?: string | null | undefined;
}): Record<string, string> {
  checkCredentials(request.username, request.token);
  const config: [string, string][] = [
    // Git for Windows' installer sets OpenSSL in the system config, which GIT_CONFIG_NOSYSTEM
    // drops; without it curl falls back to Schannel, which ignores the semantics of a CA file
    // (Windows store, revocation lookups). Elsewhere git's curl has one backend: leave it.
    ...(process.platform === "win32" ? [["http.sslBackend", "openssl"] as [string, string]] : []),
    ["protocol.allow", "never"],
    ["protocol.https.allow", "always"],
    ["http.followRedirects", "false"],
    ["http.sslVerify", "true"],
    ["credential.helper", ""],
    // A stalled transfer ends within the push timeout also in a helper git started
    // (`git-remote-https`). On POSIX a killed push takes its helpers with it (process group); on
    // Windows the helper outlives the kill, and this bound ends it.
    ["http.lowSpeedLimit", "1"],
    ["http.lowSpeedTime", String(MIRROR_PUSH_TIMEOUT_MS / 1000)],
    ["http.extraHeader", `Authorization: ${mirrorAuthorization(request.username, request.token)}`],
  ];
  if (request.caFile !== undefined && request.caFile !== null) {
    if (request.caFile === "" || CONTROL.test(request.caFile)) {
      throw invalid("The mirror CA file path is not a path", "ca-file");
    }
    config.push(["http.sslCAInfo", request.caFile]);
  }
  if (request.proxy !== undefined && request.proxy !== null) {
    checkMirrorProxy(request.proxy);
    config.push(["http.proxy", request.proxy]);
  }
  const extra: Record<string, string> = { GIT_CONFIG_COUNT: String(config.length) };
  config.forEach(([key, value], index) => {
    extra[`GIT_CONFIG_KEY_${index}`] = key;
    extra[`GIT_CONFIG_VALUE_${index}`] = value;
  });
  return minimalGitEnvironment(extra);
}

/**
 * The argument array of `git --git-dir=<gitDir> push --force --prune --no-verify --quiet -- <url>
 * <refspecs…>`. No secret: the token lives in the environment only.
 */
export function mirrorPushArgs(gitDir: string, url: string, refspecs: readonly string[]): string[] {
  checkMirrorUrl(url);
  return [
    `--git-dir=${gitDir}`,
    "push",
    "--force",
    "--prune",
    "--no-verify",
    "--quiet",
    "--",
    url,
    ...refspecs,
  ];
}

const URL_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/[^\s'"<>]+/gi;

/** The scheme and host of a URL found in git's output, without user info, path or query. */
function urlOrigin(text: string): string {
  if (!URL.canParse(text)) return "[url]";
  const url = new URL(text);
  return url.host === "" ? "[url]" : `${url.protocol}//${url.host}`;
}

/**
 * A mirror push's output as it may be logged and shown (ADR-0031): every URL cut to its scheme
 * and host, any `Authorization` header value removed, and the token, the base64 of
 * `username:token` and of the token alone replaced by `[redacted]`.
 */
export function sanitizeMirrorText(text: string, secrets: readonly string[]): string {
  // Longest first, so a secret inside another (the token in `username:token`) never leaves the
  // rest of the longer one behind.
  const forms = secrets
    .filter((secret) => secret !== "")
    .flatMap((secret) => [secret, Buffer.from(secret, "utf8").toString("base64")])
    .sort((a, b) => b.length - a.length);
  let result = text;
  for (const form of forms) result = result.split(form).join("[redacted]");
  result = result.replace(/authorization:[^\r\n]*/gi, "Authorization: [redacted]");
  return result.replace(URL_IN_TEXT, urlOrigin);
}

/** `decodeURIComponent`, or the text itself when it is no valid percent-encoding. */
function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * The secrets of a proxy URL: the URL itself and, when it has a password, the password and
 * `user:password` (percent-encoded and decoded; {@link sanitizeMirrorText} adds their base64, the
 * `Proxy-Authorization` form). The user name alone is no secret. None for an invalid URL.
 */
function proxySecrets(proxy: string): string[] {
  if (!URL.canParse(proxy)) return [proxy];
  const { username, password } = new URL(proxy);
  if (password === "") return [proxy];
  return [
    proxy,
    password,
    decoded(password),
    `${username}:${password}`,
    `${decoded(username)}:${decoded(password)}`,
  ];
}

/** The secrets {@link sanitizeMirrorText} removes for one request: token, header and proxy. */
export function mirrorSecrets(
  username: string,
  token: string,
  proxy: string | null = null,
): string[] {
  return [
    token,
    `${username}:${token}`,
    mirrorAuthorization(username, token),
    ...(proxy === null ? [] : proxySecrets(proxy)),
  ];
}

/** At most {@link MESSAGE_LIMIT} characters of trimmed text. */
export function limitMirrorMessage(text: string): string {
  const trimmed = text.trim();
  return trimmed.length <= MESSAGE_LIMIT ? trimmed : `${trimmed.slice(0, MESSAGE_LIMIT)}…`;
}
