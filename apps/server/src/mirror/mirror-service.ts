import { MIRROR_VARIABLES, type MirrorState } from "@c4visual/api-contract";
import {
  type GitWorkspace,
  type MirroredRef,
  type MirrorPushRequest,
  type MirrorPushResult,
  mirrorSecrets,
  sanitizeMirrorText,
} from "@c4visual/workspace";
import type { MirrorConfig } from "../config.ts";
import type { RecordAudit } from "../write/audit.ts";

/**
 * The push mirror's state (ADR-0031), the contract's: `off` (not configured), `running`
 * (a push runs, or the startup push has not ended yet), `ok` (the last push succeeded, or there
 * was nothing to push yet: then `lastSuccessAt` is `null`), `failing` (it failed).
 */
export type { MirrorState };

/** The environment variables of the mirror, for a status that names what is missing (the contract's). */
export { MIRROR_VARIABLES };

/** What `MirrorService.status` reports (Administration → "Spiegelung"). Never a token. */
export interface MirrorStatus {
  readonly state: MirrorState;
  /** Whether `C4V_MIRROR_URL` and a token (`C4V_MIRROR_TOKEN` or its `_FILE`) are set. */
  readonly configured: { readonly url: boolean; readonly token: boolean };
  /** The target URL as configured (no secret: user info is refused at startup); `null`: unset. */
  readonly url: string | null;
  /** When the last push started; `null` before the first. */
  readonly lastAttemptAt: Date | null;
  /** When the last successful push ended; `null` before the first since the start. */
  readonly lastSuccessAt: Date | null;
  /** The last failure's sanitised message and when the current run of failures began. */
  readonly lastError: { readonly message: string; readonly since: Date } | null;
  /** The refs and commits the last successful push sent. */
  readonly refs: readonly MirroredRef[];
}

/** Starts one mirror push; default `GitWorkspace.pushMirror`. Tests count or fail pushes. */
export type MirrorPush = (
  workspace: GitWorkspace,
  request: MirrorPushRequest,
) => Promise<MirrorPushResult>;

interface MirrorLog {
  info(object: object, message: string): void;
  warn(object: object, message: string): void;
  debug(object: object, message: string): void;
}

export interface MirrorServiceOptions {
  readonly config: MirrorConfig;
  readonly workspace: () => Promise<GitWorkspace>;
  readonly log: MirrorLog;
  readonly push?: MirrorPush;
  readonly now?: () => Date;
  /** The sweep, and the longest backoff. Default: {@link MIRROR_SWEEP_INTERVAL_MS}. */
  readonly sweepIntervalMs?: number;
  /** The wait after the first failure, doubled per failure. Default: {@link MIRROR_BACKOFF_MS}. */
  readonly backoffMs?: number;
  /** Passed to the push; default the workspace's (5 minutes). */
  readonly timeoutMs?: number;
}

/** The sweep that catches failed pushes and anything a trigger missed (ADR-0031). */
export const MIRROR_SWEEP_INTERVAL_MS = 10 * 60_000;
/** The wait after a first failure; it doubles per failure, up to the sweep interval. */
export const MIRROR_BACKOFF_MS = 30_000;

/** `main`, `scenario/*` and `snapshot/*`: the refs whose updates a mirror push follows. */
export function isMirroredRef(ref: string): boolean {
  return ref === "main" || ref.startsWith("scenario/") || ref.startsWith("snapshot/");
}

/**
 * The audit port, telling the mirror about every ref update first. Every ref update of every
 * channel reaches the audit port once, after its compare-and-swap (ADR-0021): commits and
 * merges, scenario and snapshot creation, archives, and git pushes (`post-receive`). So the
 * mirror follows `main`, `scenario/*` and `snapshot/*` from there (ADR-0031) without a call
 * in each channel. The notice returns at once; the push runs later and never fails the write.
 */
export function mirroredAudit(
  recordAudit: RecordAudit,
  mirror: Pick<MirrorService, "notifyRefUpdate">,
): RecordAudit {
  return (event, tx) => {
    if (event.type === "ref-update") mirror.notifyRefUpdate(event.ref);
    return recordAudit(event, tx);
  };
}

const defaultPush: MirrorPush = (workspace, request) => workspace.pushMirror(request);

interface Deferred {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
}

function deferred(): Deferred {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/**
 * The push mirror of the company repository (ADR-0031): pushes after each ref update of `main`,
 * `scenario/*` or `snapshot/*` (`notifyRefUpdate`), at startup and in a 10-minute sweep (`start`).
 *
 * - **Single-flight:** at most one push runs. A trigger while one runs schedules exactly one
 *   follow-up push; further triggers coalesce into it. Every push sends the current state of all
 *   mirrored refs, so nothing is lost.
 * - **Backoff:** after a failure the next push waits 30 seconds, doubling per failure up to the
 *   sweep interval, and then retries by itself; a success resets it. A ref update does not
 *   shorten the wait; `syncNow` ("Jetzt spiegeln") does, but still waits for a running push.
 * - **Never undoes a write:** triggers return at once; the push runs outside the request that
 *   moved the ref. A failure is logged as a warning with a sanitised message.
 * - **Status in memory** (`status`), gone with a restart; the startup push fills it again.
 */
export class MirrorService {
  private readonly config: MirrorConfig;
  private readonly workspace: () => Promise<GitWorkspace>;
  private readonly log: MirrorLog;
  private readonly push: MirrorPush;
  private readonly now: () => Date;
  private readonly sweepIntervalMs: number;
  private readonly backoffMs: number;
  private readonly timeoutMs: number | undefined;

  private running: Promise<void> | null = null;
  /** A trigger arrived while a push ran: push once more right after it. */
  private followUp = false;
  /** The follow-up was asked for by `syncNow`: it runs even after a failure, without backoff. */
  private followUpForced = false;
  /** Waiters for the next push to start (`syncNow`). */
  private nextPush: Deferred | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private sweepTimer: NodeJS.Timeout | null = null;
  private failures = 0;
  private stopped = false;
  private started = false;
  private readonly abort = new AbortController();

  private lastAttemptAt: Date | null = null;
  private lastSuccessAt: Date | null = null;
  private lastError: { message: string; since: Date } | null = null;
  private refs: readonly MirroredRef[] = [];

  constructor(options: MirrorServiceOptions) {
    this.config = options.config;
    this.workspace = options.workspace;
    this.log = options.log;
    this.push = options.push ?? defaultPush;
    this.now = options.now ?? (() => new Date());
    this.sweepIntervalMs = options.sweepIntervalMs ?? MIRROR_SWEEP_INTERVAL_MS;
    this.backoffMs = options.backoffMs ?? MIRROR_BACKOFF_MS;
    this.timeoutMs = options.timeoutMs;
  }

  /** Whether the mirror runs: both a URL and a token are configured. */
  get enabled(): boolean {
    return this.config.url !== null && this.config.token !== null;
  }

  /** The startup push and the sweep. Logs once whether the mirror runs, or which variable is missing. */
  start(): void {
    if (this.started || this.stopped) return;
    this.started = true;
    const { url, token } = this.config;
    if (!this.enabled) {
      if (url !== null || token !== null) {
        const missing = url === null ? MIRROR_VARIABLES.url : MIRROR_VARIABLES.token;
        this.log.warn({ missing }, "mirror off: a variable is missing");
      }
      return;
    }
    // Whether a proxy is used, never which: its URL may carry a password.
    this.log.info(
      { host: new URL(url as string).host, proxy: this.config.proxy !== null },
      "mirror on",
    );
    this.sweepTimer = setInterval(() => this.trigger(), this.sweepIntervalMs);
    this.sweepTimer.unref();
    this.trigger();
  }

  /**
   * A ref moved (the audit port's `ref-update`, every channel): pushes when it is `main`, a
   * scenario or a snapshot. Returns at once.
   */
  notifyRefUpdate(ref: string): void {
    if (isMirroredRef(ref)) this.trigger();
  }

  /** Pushes now, or once the running push ended, unless a backoff waits. Returns at once. */
  trigger(): void {
    if (!this.enabled || this.stopped || !this.started) return;
    if (this.running !== null) {
      this.followUp = true;
      return;
    }
    if (this.retryTimer !== null) return;
    this.run();
  }

  /**
   * "Jetzt spiegeln": cancels a backoff wait and pushes; while a push runs, the push right after
   * it. Resolves when that push ended (successful or not) with the status, at once when the
   * mirror is off.
   */
  async syncNow(): Promise<MirrorStatus> {
    if (!this.enabled || this.stopped) return this.status();
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.nextPush ??= deferred();
    const waiting = this.nextPush.promise;
    if (this.running !== null) {
      this.followUp = true;
      this.followUpForced = true;
    } else {
      this.run();
    }
    await waiting;
    return this.status();
  }

  status(): MirrorStatus {
    const configured = { url: this.config.url !== null, token: this.config.token !== null };
    let state: MirrorState;
    if (!this.enabled) state = "off";
    else if (this.running !== null || this.lastAttemptAt === null) state = "running";
    else if (this.lastError !== null) state = "failing";
    else state = "ok";
    return {
      state,
      configured,
      url: this.config.url,
      lastAttemptAt: this.lastAttemptAt,
      lastSuccessAt: this.lastSuccessAt,
      lastError: this.lastError,
      refs: this.refs,
    };
  }

  /** Resolves once no push runs or is due right away (tests). A backoff wait counts as idle. */
  async idle(): Promise<void> {
    while (this.running !== null) await this.running;
  }

  /** Stops the sweep and any wait, and kills a running push. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.sweepTimer !== null) clearInterval(this.sweepTimer);
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.sweepTimer = null;
    this.retryTimer = null;
    this.abort.abort();
    await this.idle();
    this.nextPush?.resolve();
    this.nextPush = null;
  }

  private run(): void {
    const waiters = this.nextPush;
    this.nextPush = null;
    this.followUp = false;
    this.followUpForced = false;
    this.running = this.attempt().finally(() => {
      this.running = null;
      waiters?.resolve();
      this.afterPush();
    });
  }

  private afterPush(): void {
    if (this.stopped) {
      this.nextPush?.resolve();
      this.nextPush = null;
      return;
    }
    if (this.failures > 0 && !this.followUpForced) {
      // The retry pushes the current state, so it absorbs any follow-up.
      const delay = Math.min(this.backoffMs * 2 ** (this.failures - 1), this.sweepIntervalMs);
      this.followUp = false;
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        if (!this.stopped) this.run();
      }, delay);
      this.retryTimer.unref();
      return;
    }
    if (this.followUp) this.run();
  }

  private async attempt(): Promise<void> {
    const { url, token, username, caFile, proxy } = this.config;
    if (url === null || token === null) return;
    const at = this.now();
    this.lastAttemptAt = at;
    let result: MirrorPushResult;
    try {
      result = await this.push(await this.workspace(), {
        url,
        token,
        username,
        caFile,
        proxy,
        signal: this.abort.signal,
        ...(this.timeoutMs === undefined ? {} : { timeoutMs: this.timeoutMs }),
      });
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      result = {
        status: "failed",
        reason: "exit",
        exitCode: null,
        message: sanitizeMirrorText(text, mirrorSecrets(username, token, proxy)),
      };
    }
    if (result.status === "failed") {
      if (this.stopped && result.reason === "aborted") return;
      this.failures += 1;
      this.lastError = { message: result.message, since: this.lastError?.since ?? at };
      const retryInMs = Math.min(this.backoffMs * 2 ** (this.failures - 1), this.sweepIntervalMs);
      this.log.warn(
        {
          reason: result.reason,
          exitCode: result.exitCode,
          error: result.message,
          failures: this.failures,
          retryInMs,
        },
        "mirror push failed",
      );
      return;
    }
    const recovered = this.failures > 0;
    this.failures = 0;
    this.lastError = null;
    // A repository without `main` has nothing to push: the other server was not reached (#1076).
    if (result.status === "pushed") {
      this.lastSuccessAt = this.now();
      this.refs = result.refs;
    }
    if (recovered) this.log.info({ refs: this.refs.length }, "mirror push recovered");
    else this.log.debug({ refs: this.refs.length }, "mirror push done");
  }
}
