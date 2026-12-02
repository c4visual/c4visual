import { chmod, mkdir, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo, Socket } from "node:net";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { createGunzip } from "node:zlib";
import type {
  GitService,
  GitServiceConfig,
  GitServiceRequest,
  GitWorkspace,
} from "@c4visual/workspace";

/** What a test's `pre-receive` hook script posts to `/hook` (see `writeHooks`). */
export interface HookCall {
  /** `<old> <new> <ref>` lines from the hook's stdin. */
  readonly updates: string;
  readonly objectDirectory: string;
  readonly alternates: string;
  /** Names of the hook's environment variables. */
  readonly envNames: readonly string[];
}

export interface RelayOptions {
  /** Service config, e.g. `core.hooksPath` for `receive-pack`. */
  readonly config?: (service: GitService) => GitServiceConfig;
  /** `C4V_GIT_*` variables for the service; `C4V_GIT_TEST_HOOK_URL` is added. */
  readonly env?: Readonly<Record<string, string>>;
  /** Answers the hook: `null` accepts, a string refuses with that message. */
  readonly onHook?: (call: HookCall) => Promise<string | null>;
  /** Serve https with this key and certificate (PEM) instead of plain http (the mirror tests). */
  readonly tls?: { readonly key: string; readonly cert: string };
  /** Answer 401 to every git request whose `Authorization` header is not exactly this. */
  readonly requireAuthorization?: string;
  /** Answer every git request with a 301 to this base URL plus the request's path. */
  readonly redirectTo?: string;
  /** Never answer a git request (a remote that hangs). */
  readonly hang?: boolean;
}

export interface Relay {
  /** Clone URL of the repository. */
  readonly url: string;
  /** Services started, in order: `<service> advertise|rpc v0|v2`. */
  readonly started: string[];
  /** Errors of the relay itself (a git that exited non-zero, a broken pipe). */
  readonly failures: string[];
  /** The `Authorization` header of every git request, in order (`null`: none). */
  readonly authorizations: (string | null)[];
  close(): Promise<void>;
}

const SERVICE_PATH = /^\/repo\.git\/(?:info\/refs\?service=git-([a-z-]+)|git-([a-z-]+))$/;

function pktLine(text: string): string {
  return (text.length + 4).toString(16).padStart(4, "0") + text;
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * A minimal smart-HTTP relay on `127.0.0.1` around `GitWorkspace.service`, the way the server will
 * use it (no auth): `GET info/refs?service=…` advertises, `POST git-<service>` serves one request,
 * gzip bodies are inflated, nothing is buffered. `POST /hook` answers the test hook. `workspace`
 * may be a function, read at each request: one relay per file serves the repository a test set
 * (`apps/server/test/mirror.test.ts` gives each test its own remote).
 */
export async function startRelay(
  workspace: GitWorkspace | (() => GitWorkspace),
  options: RelayOptions = {},
): Promise<Relay> {
  const target = typeof workspace === "function" ? workspace : () => workspace;
  const started: string[] = [];
  const failures: string[] = [];
  const authorizations: (string | null)[] = [];
  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const url = request.url ?? "";
    if (request.method === "POST" && url === "/hook") {
      const call = JSON.parse(await readBody(request)) as HookCall;
      const refusal = await (options.onHook?.(call) ?? Promise.resolve(null));
      response.writeHead(refusal === null ? 200 : 403, { "content-type": "text/plain" });
      response.end(refusal ?? "");
      return;
    }
    authorizations.push(request.headers.authorization ?? null);
    if (options.hang) return;
    if (options.redirectTo !== undefined) {
      response.writeHead(301, { location: `${options.redirectTo}${url}` }).end();
      return;
    }
    if (
      options.requireAuthorization !== undefined &&
      request.headers.authorization !== options.requireAuthorization
    ) {
      response.writeHead(401, { "www-authenticate": 'Basic realm="test"' }).end();
      return;
    }
    const match = SERVICE_PATH.exec(url);
    const service = (match?.[1] ?? match?.[2]) as GitService | undefined;
    const advertise = match?.[1] !== undefined;
    if (!service || request.method !== (advertise ? "GET" : "POST")) {
      response.writeHead(404).end();
      return;
    }
    const protocolV2 = /(?:^|:)version=2(?:$|:)/.test(
      String(request.headers["git-protocol"] ?? ""),
    );
    const serviceRequest: GitServiceRequest = {
      service,
      advertise,
      protocolV2,
      config: options.config?.(service) ?? {},
      env: { ...options.env, C4V_GIT_TEST_HOOK_URL: `${base}/hook` },
    };
    const git = target().service(serviceRequest);
    started.push(`${service} ${advertise ? "advertise" : "rpc"} ${protocolV2 ? "v2" : "v0"}`);
    response.on("close", () => git.kill());
    response.writeHead(200, {
      "content-type": `application/x-git-${service}-${advertise ? "advertisement" : "result"}`,
      "cache-control": "no-cache",
    });
    if (advertise && !protocolV2) response.write(`${pktLine(`# service=git-${service}\n`)}0000`);
    const body =
      request.headers["content-encoding"] === "gzip" ? request.pipe(createGunzip()) : request;
    await Promise.all([pipeline(body, git.stdin), pipeline(git.stdout, response)]);
    const exit = await git.exited;
    if (exit.exitCode !== 0)
      throw new Error(`git ${service} exited ${exit.exitCode}: ${exit.stderr}`);
  };
  const listener = (request: IncomingMessage, response: ServerResponse) => {
    handle(request, response).catch((error: unknown) => {
      failures.push(String(error));
      if (!response.headersSent) response.writeHead(500);
      response.end(String(error));
    });
  };
  const server = options.tls ? createHttpsServer(options.tls, listener) : createServer(listener);
  // Every raw socket, also one still in its TLS handshake: `closeAllConnections` only sees the
  // ones that reached HTTP, and a killed push's orphaned git-remote-https may still be connecting
  // (or wait on a hanging answer), which would keep `server.close` waiting.
  const sockets = new Set<Socket>();
  server.on("connection", (socket: Socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const scheme = options.tls ? "https" : "http";
  const base = `${scheme}://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: `${base}/repo.git`,
    started,
    failures,
    authorizations,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
        for (const socket of sockets) socket.destroy();
      }),
  };
}

/** The hook script `writeHooks` points `pre-receive` to (Node built-ins only). */
const HOOK_SCRIPT = fileURLToPath(new URL("./fixtures/pre-receive.mjs", import.meta.url));

/**
 * Writes a hooks directory (for `core.hooksPath`) whose `pre-receive` runs `fixtures/
 * pre-receive.mjs`: it posts its ref updates, quarantine variables and environment names to the
 * relay's `/hook` and exits 0 on 200. That is the shape of server-git-push's hook, with HTTP
 * instead of its per-push socket. Returns the directory and the `C4V_GIT_*` variables it needs.
 */
export async function writeHooks(
  dir: string,
): Promise<{ hooksPath: string; env: Record<string, string> }> {
  const hooksPath = join(dir, "hooks");
  await mkdir(hooksPath, { recursive: true });
  const hook = join(hooksPath, "pre-receive");
  await writeFile(hook, '#!/bin/sh\nexec "$C4V_GIT_TEST_NODE" "$C4V_GIT_TEST_HOOK"\n');
  await chmod(hook, 0o755);
  // Git for Windows runs hooks with its sh, which takes forward slashes.
  const posix = (path: string) => path.replaceAll("\\", "/");
  return {
    hooksPath: posix(hooksPath),
    env: { C4V_GIT_TEST_NODE: posix(process.execPath), C4V_GIT_TEST_HOOK: posix(HOOK_SCRIPT) },
  };
}
