import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The per-push local socket between the server and its git hooks (ADR-0024 "Push mechanism"):
// git-hook.mjs connects, sends one line of JSON and waits for one line back. The hook never
// reaches the database or the server's secrets; it only knows this socket and its secret.

/** The hooks that call back. */
export const HOOK_NAMES = ["pre-receive", "post-receive"] as const;
export type HookName = (typeof HOOK_NAMES)[number];

/** What a hook sent (git-hook.mjs), after the secret was checked. */
export interface HookCall {
  readonly hook: HookName;
  /** git's `<old> <new> <ref>` lines from the hook's stdin, unparsed. */
  readonly updates: string;
  /** `GIT_OBJECT_DIRECTORY` of the hook: the quarantine during `pre-receive`. */
  readonly objectDirectory: string | null;
  /** `GIT_ALTERNATE_OBJECT_DIRECTORIES` of the hook, unsplit. */
  readonly alternates: string | null;
  /**
   * The push options git received (`git push -o <option>`: `GIT_PUSH_OPTION_<i>`), in order;
   * empty without any; `null` when the hook sent no list (git set no `GIT_PUSH_OPTION_COUNT`).
   */
  readonly pushOptions: readonly string[] | null;
}

/** The answer to a hook: `accept` lets `pre-receive` pass; `messages` become `remote:` lines. */
export interface HookAnswer {
  readonly accept: boolean;
  readonly messages: readonly string[];
}

export type HookHandler = (call: HookCall) => Promise<HookAnswer>;

export interface HookChannelOptions {
  /** Answers each hook call; a throw refuses (the caller logs it). */
  readonly handle: HookHandler;
  /** How long the hook waits for an answer (`C4V_GIT_HOOK_TIMEOUT_MS`); default 5 minutes. */
  readonly timeoutMs?: number;
  /**
   * What the hook prints when it gets no answer, in the push's language: `refused` from
   * `pre-receive` (the push is refused), `unconfirmed` from `post-receive` (it landed).
   */
  readonly texts?: { readonly refused: string; readonly unconfirmed: string };
  /** Called with what went wrong on the channel (a bad request, a handler that threw). */
  readonly onError?: (error: unknown) => void;
}

/** An open channel: the hook's variables and the way to close it. */
export interface HookChannel {
  /**
   * The `C4V_GIT_*` variables of the receive-pack process (`GitServiceRequest.env`):
   * `C4V_GIT_HOOK_SOCKET`, `C4V_GIT_HOOK_SECRET`, `C4V_GIT_HOOK_TIMEOUT_MS` and, with `texts`,
   * `C4V_GIT_HOOK_REFUSED` and `C4V_GIT_HOOK_UNCONFIRMED`.
   */
  readonly env: Readonly<Record<string, string>>;
  /** Stops listening and removes the socket; later calls are refused. Idempotent. */
  close(): Promise<void>;
}

export const DEFAULT_HOOK_TIMEOUT_MS = 300_000;
/** Longest request line a hook may send (ref updates, two paths and the push options). */
const MAX_REQUEST = 4 * 1024 * 1024;
/** A connection that sends no complete request in this time is dropped. */
const REQUEST_TIMEOUT_MS = 30_000;

const REFUSED: HookAnswer = { accept: false, messages: [] };

function digest(text: string): Buffer {
  return createHash("sha256").update(text, "utf8").digest();
}

/** Where to listen: a named pipe on Windows, else a socket in a new private directory. */
async function socketPath(): Promise<{ path: string; dir: string | null }> {
  const name = `c4visual-git-${randomBytes(16).toString("hex")}`;
  if (process.platform === "win32") return { path: `\\\\.\\pipe\\${name}`, dir: null };
  // mkdtemp creates the directory with mode 0700: only the server's user reaches the socket.
  const dir = await mkdtemp(join(tmpdir(), "c4v-push-"));
  return { path: join(dir, "hook.sock"), dir };
}

function parseCall(line: string): (HookCall & { readonly secret: string }) | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { secret, hook, updates, objectDirectory, alternates, pushOptions } = value as Record<
    string,
    unknown
  >;
  const optional = (field: unknown) => field === null || typeof field === "string";
  // Absent or null: no push options; else a list of strings.
  const options =
    pushOptions === undefined || pushOptions === null
      ? null
      : Array.isArray(pushOptions) && pushOptions.every((option) => typeof option === "string")
        ? (pushOptions as string[])
        : undefined;
  if (
    typeof secret !== "string" ||
    !(HOOK_NAMES as readonly unknown[]).includes(hook) ||
    typeof updates !== "string" ||
    !optional(objectDirectory) ||
    !optional(alternates) ||
    options === undefined
  ) {
    return null;
  }
  return {
    secret,
    hook: hook as HookName,
    updates,
    objectDirectory: (objectDirectory as string | null) || null,
    alternates: (alternates as string | null) || null,
    pushOptions: options,
  };
}

/**
 * Opens the local socket of one push (ADR-0024): a Unix socket in a new 0700 directory, or a
 * Windows named pipe, with a random name and a one-time secret. Each hook may call once, in
 * git's order: `pre-receive`, then `post-receive` only after `pre-receive` was accepted. A wrong
 * secret, a second call, a malformed request or a handler that throws gets a refusal; the hook
 * then exits 1. Close it when receive-pack has exited.
 */
export async function openHookChannel(options: HookChannelOptions): Promise<HookChannel> {
  const secret = randomBytes(32).toString("hex");
  const expected = digest(secret);
  const { path, dir } = await socketPath();
  const called = new Set<HookName>();
  let accepted = false;
  let closed = false;
  const sockets = new Set<Socket>();

  const answer = async (call: HookCall & { readonly secret: string }): Promise<HookAnswer> => {
    if (closed || !timingSafeEqual(digest(call.secret), expected)) return REFUSED;
    if (called.has(call.hook)) return REFUSED;
    if (call.hook === "post-receive" && !accepted) return REFUSED;
    called.add(call.hook);
    const result = await options.handle({
      hook: call.hook,
      updates: call.updates,
      objectDirectory: call.objectDirectory,
      alternates: call.alternates,
      pushOptions: call.pushOptions,
    });
    if (call.hook === "pre-receive" && result.accept) accepted = true;
    return result;
  };

  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.setTimeout(REQUEST_TIMEOUT_MS, () => socket.destroy());
    socket.on("error", () => socket.destroy());
    let buffer = "";
    let handled = false;
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      if (handled) return;
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline === -1) {
        if (buffer.length > MAX_REQUEST) socket.destroy();
        return;
      }
      handled = true;
      // The answer may take long (the gate compiles); the hook has its own timeout.
      socket.setTimeout(0);
      const call = parseCall(buffer.slice(0, newline));
      const reply = (result: HookAnswer) => {
        if (!socket.destroyed) socket.end(`${JSON.stringify(result)}\n`);
      };
      if (call === null) {
        options.onError?.(new Error("malformed hook request"));
        reply(REFUSED);
        return;
      }
      answer(call).then(reply, (error: unknown) => {
        options.onError?.(error);
        reply(REFUSED);
      });
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const timeoutMs = options.timeoutMs ?? DEFAULT_HOOK_TIMEOUT_MS;
  return {
    env: {
      C4V_GIT_HOOK_SOCKET: path,
      C4V_GIT_HOOK_SECRET: secret,
      C4V_GIT_HOOK_TIMEOUT_MS: String(timeoutMs),
      ...(options.texts
        ? {
            C4V_GIT_HOOK_REFUSED: options.texts.refused,
            C4V_GIT_HOOK_UNCONFIRMED: options.texts.unconfirmed,
          }
        : {}),
    },
    close: async () => {
      if (closed) return;
      closed = true;
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        for (const socket of sockets) socket.destroy();
      });
      if (dir !== null) await rm(dir, { recursive: true, force: true });
    },
  };
}
