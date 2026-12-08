import { WorkspaceError } from "../errors";
import { minimalGitEnvironment } from "./run-git";

/** The pack protocols git's smart HTTP serves: fetch and clone, and push. */
export const GIT_SERVICES = ["upload-pack", "receive-pack"] as const;
export type GitService = (typeof GIT_SERVICES)[number];

/**
 * Config keys a service process may get with `-c` (ADR-0024). Anything else is refused: keys such
 * as `uploadpack.packObjectsHook`, `core.sshCommand` or `core.fsmonitor` run programs.
 */
export const GIT_SERVICE_CONFIG_KEYS = [
  "core.hooksPath",
  "receive.advertiseAtomic",
  "receive.advertisePushOptions",
  "receive.denyDeletes",
  "receive.denyNonFastForwards",
  "receive.fsckObjects",
  "receive.hideRefs",
  "receive.maxInputSize",
  "transfer.hideRefs",
  "uploadpack.allowFilter",
  "uploadpack.hideRefs",
] as const;
export type GitServiceConfigKey = (typeof GIT_SERVICE_CONFIG_KEYS)[number];

export type GitConfigValue = string | number | boolean;

/** `-c` options of a service process: allow-listed key → value, or values of a multi-valued key. */
export type GitServiceConfig = Readonly<Record<string, GitConfigValue | readonly GitConfigValue[]>>;

/** What `GitWorkspace.service` starts. */
export interface GitServiceRequest {
  readonly service: GitService;
  /**
   * `true`: only advertise refs and capabilities (`--advertise-refs`), the answer to
   * `GET info/refs?service=git-<service>`. `false` (default): serve one request
   * (`POST git-<service>`).
   */
  readonly advertise?: boolean;
  /**
   * Speak protocol v2 (`GIT_PROTOCOL=version=2`), when the client's `Git-Protocol` header asks for
   * it. Only `upload-pack` has a v2; `receive-pack` answers v0 either way.
   */
  readonly protocolV2?: boolean;
  /**
   * `-c <key>=<value>` options, keys from `GIT_SERVICE_CONFIG_KEYS` (compared case-insensitively).
   * An array gives a multi-valued key (`transfer.hideRefs`) one option per value, in order.
   */
  readonly config?: GitServiceConfig;
  /**
   * Variables for the process and its hooks, names `C4V_GIT_[A-Z0-9_]+` only (e.g. the per-push
   * socket of server-git-push). Nothing else of the server's environment reaches git.
   */
  readonly env?: Readonly<Record<string, string>>;
}

const ENV_NAME = /^C4V_GIT_[A-Z0-9_]+$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: refusing NUL is the point
const UNSAFE_VALUE = /[\r\n\u0000]/;
const CONFIG_KEYS = new Map<string, GitServiceConfigKey>(
  GIT_SERVICE_CONFIG_KEYS.map((key) => [key.toLowerCase(), key]),
);

function invalidOption(message: string, details: Record<string, string>): WorkspaceError {
  return new WorkspaceError("invalid-option", message, details);
}

function configValue(key: string, value: GitConfigValue): string {
  if (typeof value === "boolean") return String(value);
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw invalidOption(`${key} must be a non-negative integer`, { key, reason: "value" });
    }
    return String(value);
  }
  if (UNSAFE_VALUE.test(value)) {
    throw invalidOption(`${key} has a newline or NUL`, { key, reason: "value" });
  }
  return value;
}

/** The `-c` options of `config`, sorted by key; the values of one key keep their order. */
function configArgs(config: GitServiceConfig = {}): string[] {
  const byKey = new Map<GitServiceConfigKey, string[]>();
  for (const [raw, value] of Object.entries(config)) {
    const key = CONFIG_KEYS.get(raw.toLowerCase());
    if (key === undefined) {
      throw invalidOption(`git config key ${raw} is not allowed for a service`, {
        key: raw,
        reason: "config-key",
      });
    }
    if (byKey.has(key)) {
      throw invalidOption(`git config key ${key} is given twice`, { key, reason: "duplicate" });
    }
    const values: readonly GitConfigValue[] = Array.isArray(value) ? value : [value];
    byKey.set(
      key,
      values.map((item) => configValue(key, item)),
    );
  }
  return [...byKey.keys()]
    .sort()
    .flatMap((key) => (byKey.get(key) ?? []).flatMap((value) => ["-c", `${key}=${value}`]));
}

/**
 * The environment of a service process: the minimal base of `minimalGitEnvironment`, the caller's
 * `C4V_GIT_*` variables and `GIT_PROTOCOL` for v2.
 */
export function serviceEnvironment(request: GitServiceRequest): Record<string, string> {
  const extra: Record<string, string> = {};
  for (const [name, value] of Object.entries(request.env ?? {})) {
    if (!ENV_NAME.test(name)) {
      throw invalidOption(`Environment variable ${name} is not allowed for a service`, {
        name,
        reason: "env-name",
      });
    }
    if (value.includes("\u0000")) {
      throw invalidOption(`Environment variable ${name} has a NUL`, { name, reason: "value" });
    }
    extra[name] = value;
  }
  if (request.protocolV2) extra.GIT_PROTOCOL = "version=2";
  return minimalGitEnvironment(extra);
}

/**
 * The argument array of `git -c safe.directory=<gitDir> [-c …] <service> --stateless-rpc
 * [--advertise-refs] -- <gitDir>`. Throws `invalid-option` for an unknown service or a config key
 * off the allow-list.
 *
 * `safe.directory` (#378): a pack service is the one git process that cannot take `--git-dir`. It
 * enters the directory it is given and runs git's ownership check, which refuses a repository
 * whose directory belongs to another user ("detected dubious ownership"): the root of an NFS
 * volume owned by `nobody`, for example. Every other process of a `GitWorkspace` names the
 * repository with `--git-dir`, which has no such check. The check exists so that git does not
 * read the config and run the hooks of a repository someone else prepared. This repository is the
 * one the caller opened and already reads and writes with `--git-dir`, so the setting trusts
 * nothing new. It is not on the callers' allow-list: the value is always exactly the directory of
 * this process (the same string as its last argument, never `*`), it reaches only this process
 * and the ones it starts (`GIT_CONFIG_PARAMETERS`), and system and global config stay off, so no
 * operator setting and no inherited `GIT_*` variable can widen it. git compares the value with
 * the path it was given or, from 2.46 on, with both resolved, so a linked path matches too.
 */
export function serviceArgs(gitDir: string, request: GitServiceRequest): string[] {
  if (!(GIT_SERVICES as readonly string[]).includes(request.service)) {
    throw invalidOption(`Unknown git service ${String(request.service)}`, {
      service: String(request.service),
      reason: "service",
    });
  }
  return [
    "-c",
    `safe.directory=${gitDir}`,
    ...configArgs(request.config),
    request.service,
    "--stateless-rpc",
    ...(request.advertise ? ["--advertise-refs"] : []),
    "--",
    gitDir,
  ];
}
