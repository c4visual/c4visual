import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { GitCommandError, WorkspaceError } from "../errors";

export interface GitStartOptions {
  /** Extra environment variables (author and committer identity). */
  readonly env?: Readonly<Record<string, string>>;
  /** Working directory of the process; default: the parent's. Relative paths git reads resolve here. */
  readonly cwd?: string;
}

export interface GitRunOptions extends GitStartOptions {
  /** Bytes or UTF-8 text written to stdin, which is then closed. */
  readonly input?: string | Uint8Array;
  /** Resolve with the result on any exit status instead of throwing `GitCommandError`. */
  readonly allowFailure?: boolean;
}

export interface GitRunResult {
  readonly stdout: Buffer;
  readonly stderr: string;
  readonly exitCode: number;
}

/**
 * A running git process fed in steps: write a request to stdin, read its answer from stdout, repeat
 * (e.g. `git mktree --batch`, where each tree needs the ids of the trees written before it).
 */
export interface GitProcess {
  /** Writes bytes or UTF-8 text to stdin. */
  write(input: string | Uint8Array): void;
  /**
   * The next line of stdout without its `\n`. Rejects with the process's error (`GitCommandError`
   * for a non-zero exit) if git exits before writing one.
   */
  readLine(): Promise<string>;
  /**
   * Closes stdin and waits for git to exit; rejects with `GitCommandError` on a non-zero exit.
   * Safe to call more than once, also after a failure.
   */
  close(): Promise<GitRunResult>;
}

/**
 * Starts the git processes of a `GitWorkspace`. The default runs child processes; a wrapper can
 * observe or count them (tests). `run` and `start` follow `runGit` and `startGit`.
 */
export interface GitRunner {
  run(
    binary: string,
    gitDir: string | undefined,
    args: readonly string[],
    options?: GitRunOptions,
  ): Promise<GitRunResult>;
  start(
    binary: string,
    gitDir: string | undefined,
    args: readonly string[],
    options?: GitStartOptions,
  ): GitProcess;
}

/** `GIT_*` variables passed through: they locate git's helpers and don't change repository state. */
const INHERITED_GIT_VARIABLES = new Set(["GIT_EXEC_PATH"]);

/**
 * The only parent variables a git service process (`upload-pack`, `receive-pack` and the hooks
 * it runs) gets: where programs and temp files are, and what Windows needs to start a process.
 * Compared case-insensitively (Windows spells `Path`).
 */
const SERVICE_VARIABLES = new Set([
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "WINDIR",
  "COMSPEC",
  "TEMP",
  "TMP",
  "TMPDIR",
  "GIT_EXEC_PATH",
]);

/**
 * Set for every git process: system and global config disabled, no prompts, untranslated
 * messages. `GIT_CONFIG_GLOBAL` (git ≥ 2.32) is `/dev/null` on every platform: Git for Windows
 * maps that name to its null device but rejects Node's `os.devNull` (`\\.\nul`).
 */
const FIXED_GIT_VARIABLES: Readonly<Record<string, string>> = {
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_TERMINAL_PROMPT: "0",
  LC_ALL: "C",
};

/** The parent's variables whose upper-cased name passes `keep`. */
function parentVariables(keep: (upper: string) => boolean): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && keep(key.toUpperCase())) env[key] = value;
  }
  return env;
}

/**
 * Environment of every git process of a `GitWorkspace`: the parent's environment without `GIT_*`
 * variables (no ambient `GIT_DIR`, `GIT_INDEX_FILE`, author, config, … e.g. when running inside
 * a git hook), plus `FIXED_GIT_VARIABLES` and `extra`.
 */
export function gitEnvironment(
  extra: Readonly<Record<string, string>> = {},
): Record<string, string> {
  const env = parentVariables(
    (upper) => !upper.startsWith("GIT_") || INHERITED_GIT_VARIABLES.has(upper),
  );
  return { ...env, ...FIXED_GIT_VARIABLES, ...extra };
}

/**
 * Environment of a git service process (`GitWorkspace.service`): only `SERVICE_VARIABLES` of the
 * parent, so the hooks never see `DATABASE_URL`, OIDC secrets or anything else the server holds,
 * plus `FIXED_GIT_VARIABLES` and `extra`.
 */
export function minimalGitEnvironment(
  extra: Readonly<Record<string, string>> = {},
): Record<string, string> {
  return {
    ...parentVariables((upper) => SERVICE_VARIABLES.has(upper)),
    ...FIXED_GIT_VARIABLES,
    ...extra,
  };
}

/** Spawns `git [--git-dir=<gitDir>] <args…>` with an argument array: no shell, no command string. */
function spawnGit(
  binary: string,
  gitDir: string | undefined,
  args: readonly string[],
  options: GitStartOptions,
  env: Record<string, string> = gitEnvironment(options.env),
  detached = false,
): ChildProcessWithoutNullStreams {
  const argv = gitDir === undefined ? [...args] : [`--git-dir=${gitDir}`, ...args];
  const child = spawn(binary, argv, {
    env,
    shell: false,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    ...(detached ? { detached: true } : {}),
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
  });
  // git may exit before reading all of stdin (EPIPE); its exit status reports the real problem.
  child.stdin.on("error", () => {});
  return child;
}

function startFailure(binary: string, args: readonly string[], error: Error): WorkspaceError {
  return new WorkspaceError(
    "git-failed",
    `Could not run ${binary}: ${error.message}`,
    { command: args[0] ?? "" },
    { cause: error },
  );
}

/**
 * Runs `git [--git-dir=<gitDir>] <args…>` as a child process with an argument array: no shell,
 * no command string. `args` must not come from unvalidated input in option positions.
 */
export function runGit(
  binary: string,
  gitDir: string | undefined,
  args: readonly string[],
  options: GitRunOptions = {},
): Promise<GitRunResult> {
  return new Promise((resolve, reject) => {
    const child = spawnGit(binary, gitDir, args, options);
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", (error) => reject(startFailure(binary, args, error)));
    child.on("close", (code) => {
      const result: GitRunResult = {
        stdout: Buffer.concat(stdout),
        stderr: Buffer.concat(stderr).toString("utf8"),
        exitCode: code ?? -1,
      };
      if (result.exitCode === 0 || options.allowFailure) resolve(result);
      else reject(new GitCommandError(args, code, result.stderr));
    });
    child.stdin.end(options.input ?? "");
  });
}

/**
 * Starts `git [--git-dir=<gitDir>] <args…>` like `runGit`, but keeps stdin open: the caller writes
 * requests and reads answers line by line, then calls `close`. Lines are UTF-8 and end at `\n`.
 */
export function startGit(
  binary: string,
  gitDir: string | undefined,
  args: readonly string[],
  options: GitStartOptions = {},
): GitProcess {
  const child = spawnGit(binary, gitDir, args, options);
  let stdout = Buffer.alloc(0);
  const stderr: Buffer[] = [];
  const readers: { resolve: (line: string) => void; reject: (error: Error) => void }[] = [];
  /** Why no further line will arrive; set once the process has exited or failed to start. */
  let ended: Error | null = null;

  const deliver = (): void => {
    for (let newline = stdout.indexOf(0x0a); newline !== -1 && readers.length > 0; ) {
      readers.shift()?.resolve(stdout.toString("utf8", 0, newline));
      stdout = stdout.subarray(newline + 1);
      newline = stdout.indexOf(0x0a);
    }
    if (ended) for (const reader of readers.splice(0)) reader.reject(ended);
  };

  const exit = new Promise<GitRunResult>((resolve, reject) => {
    child.on("error", (error) => {
      ended = startFailure(binary, args, error);
      deliver();
      reject(ended);
    });
    child.on("close", (code) => {
      const result: GitRunResult = {
        stdout,
        stderr: Buffer.concat(stderr).toString("utf8"),
        exitCode: code ?? -1,
      };
      const failure = code === 0 ? null : new GitCommandError(args, code, result.stderr);
      ended ??=
        failure ??
        new WorkspaceError("git-failed", `git ${args[0] ?? ""} exited before answering`, {
          command: args[0] ?? "",
        });
      deliver();
      if (failure) reject(failure);
      else resolve(result);
    });
  });
  // Callers see a failure through `readLine` or `close`; don't report it as unhandled meanwhile.
  exit.catch(() => {});

  child.stdout.on("data", (chunk: Buffer) => {
    stdout = Buffer.concat([stdout, chunk]);
    deliver();
  });
  child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));

  return {
    write(input) {
      if (!child.stdin.writableEnded) child.stdin.write(input);
    },
    readLine() {
      return new Promise((resolve, reject) => {
        readers.push({ resolve, reject });
        deliver();
      });
    },
    close() {
      if (!child.stdin.writableEnded) child.stdin.end();
      return exit;
    },
  };
}

/** How a streamed git process ended. */
export interface GitStreamExit {
  /** Exit status, `null` if a signal ended the process (e.g. `kill`). */
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  /** The first 64 KiB of stderr, UTF-8. */
  readonly stderr: string;
}

/** A git process whose stdin and stdout the caller pipes (e.g. to and from an HTTP exchange). */
export interface GitStream {
  /** Bytes for git; end it when the input is complete. Write errors (git exited) are ignored. */
  readonly stdin: Writable;
  /** Git's output, unbuffered. */
  readonly stdout: Readable;
  /**
   * Resolves once git has exited and its output is drained, also on a non-zero exit (the caller
   * decides what that means mid-stream). Rejects with `git-failed` only if git could not start.
   */
  readonly exited: Promise<GitStreamExit>;
  /** Ends the process (e.g. when the client went away). Safe to call after it exited. */
  kill(): void;
}

/** stderr kept per streamed process; the rest is dropped so a chatty process can't grow memory. */
const STDERR_LIMIT = 64 * 1024;

/**
 * Starts `git <args…>` with the environment `env` as it is (no variables added) and hands its
 * stdin and stdout to the caller unbuffered. No shell, no command string.
 */
export function streamGit(
  binary: string,
  args: readonly string[],
  env: Record<string, string>,
): GitStream {
  const child = spawnGit(binary, undefined, args, {}, env);
  const stderr: Buffer[] = [];
  let kept = 0;
  child.stderr.on("data", (chunk: Buffer) => {
    if (kept >= STDERR_LIMIT) return;
    const part = chunk.subarray(0, STDERR_LIMIT - kept);
    stderr.push(part);
    kept += part.length;
  });
  const exited = new Promise<GitStreamExit>((resolve, reject) => {
    child.on("error", (error) => reject(startFailure(binary, args, error)));
    child.on("close", (code, signal) => {
      resolve({ exitCode: code, signal, stderr: Buffer.concat(stderr).toString("utf8") });
    });
  });
  // A start failure also surfaces through the streams; don't report it as unhandled meanwhile.
  exited.catch(() => {});
  return {
    stdin: child.stdin,
    stdout: child.stdout,
    exited,
    kill() {
      if (child.exitCode === null && child.signalCode === null) child.kill();
    },
  };
}

/** How {@link runGitWithDeadline} ended. */
export interface GitDeadlineExit extends GitStreamExit {
  /** `timeout` or `aborted` when the process was killed; `null` when it ended by itself. */
  readonly stopped: "timeout" | "aborted" | null;
}

/**
 * Whether {@link runGitWithDeadline} runs git in a process group of its own and kills the whole
 * group. Windows has no process groups: there a helper git started outlives the kill and
 * ends through its own bound (the mirror's `http.lowSpeedTime`).
 */
export const KILLS_PROCESS_GROUP = process.platform !== "win32";

/**
 * Runs `git <args…>` with the environment `env` as it is, stdin closed, stdout dropped and the
 * first 64 KiB of stderr kept, and kills it after `timeoutMs` or when `signal` aborts. On POSIX
 * git leads a process group of its own (`detached`), and the kill (`SIGKILL`) goes to the whole
 * group, so the helpers it started (`git-remote-https`) end with it ({@link KILLS_PROCESS_GROUP}).
 * A killed process resolves as soon as git itself exited, without waiting for a helper (on
 * Windows) to release the pipes. No shell, no command string.
 */
export function runGitWithDeadline(
  binary: string,
  args: readonly string[],
  env: Record<string, string>,
  options: { readonly timeoutMs: number; readonly signal?: AbortSignal | undefined },
): Promise<GitDeadlineExit> {
  return new Promise((resolve, reject) => {
    const child = spawnGit(binary, undefined, args, {}, env, KILLS_PROCESS_GROUP);
    child.stdin.end();
    child.stdout.resume();
    const stderr: Buffer[] = [];
    let kept = 0;
    child.stderr.on("data", (chunk: Buffer) => {
      if (kept >= STDERR_LIMIT) return;
      const part = chunk.subarray(0, STDERR_LIMIT - kept);
      stderr.push(part);
      kept += part.length;
    });
    const state: { stopped: "timeout" | "aborted" | null; settled: boolean } = {
      stopped: null,
      settled: false,
    };
    const settle = (): boolean => {
      if (state.settled) return false;
      state.settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      return true;
    };
    const finish = (exitCode: number | null, signal: NodeJS.Signals | null) => {
      if (!settle()) return;
      const text = Buffer.concat(stderr).toString("utf8");
      resolve({ exitCode, signal, stderr: text, stopped: state.stopped });
    };
    const stop = (why: "timeout" | "aborted") => {
      if (state.stopped !== null || state.settled) return;
      state.stopped = why;
      if (KILLS_PROCESS_GROUP && child.pid !== undefined) {
        try {
          // A negative pid names the process group git leads: git and every helper it started.
          process.kill(-child.pid, "SIGKILL");
          return;
        } catch {
          // The group is gone already (ESRCH): kill git itself, as on Windows.
        }
      }
      child.kill("SIGKILL");
    };
    const onAbort = () => stop("aborted");
    const timer = setTimeout(() => stop("timeout"), options.timeoutMs);
    child.on("error", (error) => {
      if (settle()) reject(startFailure(binary, args, error));
    });
    child.on("exit", (code, signal) => {
      if (state.stopped === null) return;
      // A helper may still hold the pipes: drop our ends instead of waiting for it.
      child.stdout.destroy();
      child.stderr.destroy();
      finish(code, signal);
    });
    child.on("close", (code, signal) => finish(code, signal));
    if (options.signal?.aborted) onAbort();
    else options.signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** The default `GitRunner`: one child process per call. */
export const processGitRunner: GitRunner = { run: runGit, start: startGit };
