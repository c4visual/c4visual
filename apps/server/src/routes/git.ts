import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import type { FileChangesLimits } from "@c4visual/api-contract";
import type { GitService, GitServiceConfig, GitStream, GitWorkspace } from "@c4visual/workspace";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { principalOf, requireTokenScope } from "../auth/access.ts";
import { ApiProblem, apiError } from "../errors.ts";
import type { HookChannel } from "../git/hook-channel.ts";
import {
  type GitHooks,
  hookProgramEnvironment,
  missingHookFiles,
  openPushSession,
  type PushProposalService,
  receivePackConfig,
} from "../git/receive.ts";
import { localeFromAcceptLanguage } from "../locale.ts";
import type { ModelService } from "../model/model-service.ts";
import type { RecordAudit } from "../write/audit.ts";
import { addRoute, ROUTES } from "./descriptors.ts";

/** The path the repository is served at (ADR-0024): `<C4V_PUBLIC_URL>/git/c4visual.git`. */
export const GIT_REPOSITORY_PATH = "/git/c4visual.git";

/**
 * The refs a clone or fetch sees (ADR-0024): `main`, `scenario/*`, `proposal/*` and the
 * `snapshot/*` tags. `transfer.hideRefs` hides every ref under `refs`, then the later `!` entries
 * show the managed ones again (git reads the list from the end); `HEAD` points to `main`.
 * `refs/archive/*` and unmanaged refs stay hidden. Hiding keeps clones tidy; it is not secrecy.
 */
export const ADVERTISED_REFS = [
  "refs",
  "!refs/heads/main",
  "!refs/heads/scenario",
  "!refs/heads/proposal",
  "!refs/tags/snapshot",
] as const;

/**
 * The largest request body a `POST git-upload-pack` may send, counted after a gzip body is
 * inflated: 64 MiB. upload-pack reads only the client's wants and haves (a `have` line is
 * 50 bytes), so a real fetch stays far below it; the cap bounds misuse, it is not a quota.
 * Pushes have their own cap (`receive.maxInputSize`, `C4V_GIT_MAX_PUSH_MB`).
 */
export const MAX_UPLOAD_PACK_REQUEST_BYTES = 64 * 1024 * 1024;

const UPLOAD_PACK_CONFIG: GitServiceConfig = { "transfer.hideRefs": ADVERTISED_REFS };

/** git's media types of the smart HTTP protocol. */
const requestType = (service: GitService) => `application/x-git-${service}-request`;
const advertisementType = (service: GitService) => `application/x-git-${service}-advertisement`;
const resultType = (service: GitService) => `application/x-git-${service}-result`;

/** What `git http-backend` sends: proxies and clients must never cache an answer. */
const NO_CACHE = {
  "cache-control": "no-cache, max-age=0, must-revalidate",
  pragma: "no-cache",
  expires: "Fri, 01 Jan 1980 00:00:00 GMT",
} as const;

function pktLine(text: string): string {
  return (text.length + 4).toString(16).padStart(4, "0") + text;
}

/** Whether the client's `Git-Protocol` header asks for protocol v2 (`version=2`). */
function wantsV2(header: string | string[] | undefined): boolean {
  const value = Array.isArray(header) ? header.join(":") : (header ?? "");
  return value.split(":").some((part) => part.trim() === "version=2");
}

/** A v0 advertisement starts with `# service=git-<service>` and a flush; v2 has none. */
async function* withServiceLine(service: GitService, output: Readable): AsyncGenerator<Buffer> {
  yield Buffer.from(`${pktLine(`# service=git-${service}\n`)}0000`);
  for await (const chunk of output) yield chunk as Buffer;
}

/**
 * How long the rest of a refused body is read and dropped after the 413 went out, by default
 * (`GitRouteDependencies.fetchLingerMs`): closing a socket with unread input resets it, and a
 * reset can lose the 413 before the client read it. A client stops sending once it sees the
 * answer (curl: "HTTP error before end of send"); one that keeps sending loses the connection
 * after this.
 */
export const LINGER_MS = 2_000;

/** Fails the body's pipeline once a request body passed its cap. */
class RequestBodyTooLarge extends Error {
  readonly maxBytes: number;

  constructor(maxBytes: number) {
    super(`The request body exceeds ${maxBytes} bytes`);
    this.name = "RequestBodyTooLarge";
    this.maxBytes = maxBytes;
  }
}

/**
 * The answer to an upload-pack body past the cap, called as the counting limit trips, before git
 * gets more. git stops; before git answered, the reply becomes a 413 `payload_too_large` (the
 * output stream's error reaches the error handler); after that, the connection goes.
 */
function refuseTooLarge(
  request: FastifyRequest,
  reply: FastifyReply,
  git: GitStream,
  output: Readable,
  maxBytes: number,
  lingerMs: number,
): void {
  const body = request.raw;
  body.unpipe();
  git.kill();
  if (reply.raw.headersSent) {
    reply.raw.destroy();
    return;
  }
  // The rest of the body is read and dropped, never buffered. Once the 413 went out, a client
  // still sending gets `lingerMs` to see it and stop, then the connection goes; one that finished
  // its body keeps the connection (the next request on it starts where this body ended).
  body.on("data", () => {});
  body.resume();
  reply.raw.once("finish", () => {
    if (body.complete) return;
    const timer = setTimeout(() => body.destroy(), lingerMs);
    timer.unref();
    body.once("close", () => clearTimeout(timer));
  });
  // Fastify put git's media type on the raw response already; the error handler's JSON brings
  // its own.
  reply.raw.removeHeader("content-type");
  output.destroy(new ApiProblem("payload_too_large", `The request body exceeds ${maxBytes} bytes`));
}

/**
 * A pass-through that counts the bytes it hands on. The chunk that passes `maxBytes` calls
 * `onExceeded` (synchronously, before git gets anything more) and fails the stream with
 * {@link RequestBodyTooLarge}; nothing is held back or buffered.
 */
function countingLimit(maxBytes: number, onExceeded: () => void): Transform {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      seen += chunk.length;
      if (seen <= maxBytes) {
        callback(null, chunk);
        return;
      }
      onExceeded();
      callback(new RequestBodyTooLarge(maxBytes));
    },
  });
}

function notFound(reply: FastifyReply, message: string) {
  return reply.code(404).send(apiError("not_found", message));
}

function pushUnavailable(reply: FastifyReply) {
  return reply
    .code(503)
    .send(apiError("service_unavailable", "Pushing is not set up on this server"));
}

export interface GitRouteDependencies {
  readonly workspace: () => Promise<GitWorkspace>;
  readonly models: ModelService;
  /** The writer of proposals: pushes to `proposal/*` go through it (ADR-0023). */
  readonly proposals: PushProposalService;
  /** C4visual's hooks for receive-pack (`defaultGitHooks()`). */
  readonly hooks: GitHooks;
  /** `receive.maxInputSize` in bytes (`C4V_GIT_MAX_PUSH_MB`). */
  readonly maxPushBytes: number;
  /** The change-set limits a push's change obeys too (`C4V_UPLOAD_*`). */
  readonly limits: FileChangesLimits;
  readonly recordAudit: RecordAudit;
  /** `C4V_PUBLIC_URL`, for the links an accepted push prints. */
  readonly publicUrl: string;
  /** How long a hook waits for the server's answer; default 5 minutes. */
  readonly hookTimeoutMs?: number;
  /** The cap of a `POST git-upload-pack` body; default {@link MAX_UPLOAD_PACK_REQUEST_BYTES}. */
  readonly maxFetchRequestBytes?: number;
  /**
   * How long a client still sending a refused upload-pack body keeps the connection after the
   * 413; default {@link LINGER_MS}.
   */
  readonly fetchLingerMs?: number;
}

/**
 * No response compression on `/git`: git negotiates its own encodings, pack data is
 * compressed already, and the answers stream git's stdout as it comes.
 */
const UNCOMPRESSED = { compress: false } as const;

/**
 * Git over smart HTTP at `/git/c4visual.git` (ADR-0024): `GET info/refs?service=git-upload-pack`
 * and `POST git-upload-pack` serve clone and fetch with protocol v0 and v2 (the `Git-Protocol`
 * header); `GET info/refs?service=git-receive-pack` and `POST git-receive-pack` take pushes (v0,
 * all git has for push). Access control has checked the caller before a handler runs: HTTP Basic
 * with an API token as the password (the `git` transport ignores cookies and bearer tokens), role
 * expert or admin, scope `read` (clone, fetch) or `propose` (push: enough for `proposal/*`;
 * `main` and `scenario/*` need `commit`, which the push rules check).
 *
 * The server spawns `git upload-pack|receive-pack --stateless-rpc` itself
 * (`GitWorkspace.service`, config from its allow-list, a minimal environment) and streams in both
 * directions: the request body (gzip bodies inflated) goes to git's stdin and git's stdout is the
 * response; nothing is buffered whole. An upload-pack body that passes
 * {@link MAX_UPLOAD_PACK_REQUEST_BYTES} (inflated) stops git and answers 413 `payload_too_large`.
 * Only managed refs are advertised to fetches ({@link ADVERTISED_REFS}); pushes see every ref, so
 * the hook names the rule a refused ref breaks.
 * A push runs with C4visual's hooks (`receivePackConfig`) and its own hook channel
 * (`openPushSession`); without the hook files it answers 503 and never starts receive-pack. Every
 * other path under `/git` answers a JSON 404 (web/spa.ts keeps the app shell off it), and so does
 * every `/git` path when `C4V_GIT_HTTP=false` (these routes are then not registered).
 */
export function registerGitRoutes(app: FastifyInstance, deps: GitRouteDependencies): void {
  // An encapsulated context, so git's request media types are accepted here only. Their parser
  // leaves the body unread: the handler streams `request.raw` into git, so Fastify's body limit
  // does not apply. upload-pack bodies pass a counting limit instead
  // (`MAX_UPLOAD_PACK_REQUEST_BYTES`, 413 beyond it); receive-pack stops at
  // `receive.maxInputSize`. Not awaited: the plugin loads with the app (`ready`) and so inherits
  // every hook the app adds before that.
  void app.register(async (scope) => {
    scope.addContentTypeParser(
      [requestType("upload-pack"), requestType("receive-pack")],
      (_request, _payload, done) => done(null),
    );

    const serve = async (
      request: FastifyRequest,
      reply: FastifyReply,
      service: GitService,
      advertise: boolean,
    ) => {
      const encoding = String(request.headers["content-encoding"] ?? "identity").toLowerCase();
      if (!advertise) {
        const type = String(request.headers["content-type"] ?? "")
          .split(";")[0]
          ?.trim();
        if (type?.toLowerCase() !== requestType(service)) {
          return reply
            .code(415)
            .send(apiError("unsupported_media_type", `Expected ${requestType(service)}`));
        }
        if (encoding !== "identity" && encoding !== "gzip") {
          return reply
            .code(415)
            .send(apiError("unsupported_media_type", "Only gzip request bodies are accepted"));
        }
      }
      const protocolV2 = wantsV2(request.headers["git-protocol"]);
      const workspace = await deps.workspace();
      let config = UPLOAD_PACK_CONFIG;
      let env: Record<string, string> = {};
      let channel: HookChannel | null = null;
      if (service === "receive-pack") {
        // Fail closed: receive-pack without C4visual's hooks would take any push.
        const missing = await missingHookFiles(deps.hooks);
        if (missing.length > 0) {
          request.log.error({ missing }, "git push: hooks missing");
          return pushUnavailable(reply);
        }
        config = receivePackConfig(deps.hooks, deps.maxPushBytes);
        if (!advertise) {
          channel = await openPushSession({
            workspace,
            models: deps.models,
            proposals: deps.proposals,
            principal: principalOf(request),
            locale: localeFromAcceptLanguage(request.headers["accept-language"]),
            publicUrl: deps.publicUrl,
            limits: deps.limits,
            recordAudit: deps.recordAudit,
            log: request.log,
            ...(deps.hookTimeoutMs === undefined ? {} : { hookTimeoutMs: deps.hookTimeoutMs }),
          });
          env = { ...hookProgramEnvironment(deps.hooks), ...channel.env };
        }
      }
      let git: GitStream;
      try {
        git = workspace.service({ service, advertise, protocolV2, config, env });
      } catch (error) {
        await channel?.close();
        throw error;
      }
      if (channel !== null) {
        // The hooks run inside receive-pack: once it exited, nobody may call back any more.
        const open = channel;
        const close = () => {
          open.close().catch((error: unknown) => {
            request.log.warn({ err: error }, "git push: hook channel did not close");
          });
        };
        void git.exited.then(close, close);
      }
      // The client went away (or the answer is complete): git must not keep running.
      reply.raw.on("close", () => git.kill());
      void git.exited.then(
        (exit) => {
          if (exit.exitCode === 0 || exit.signal !== null) return;
          request.log.warn(
            { service, exitCode: exit.exitCode, stderr: exit.stderr.slice(0, 2048) },
            "git service failed",
          );
        },
        (error: unknown) => request.log.error({ err: error, service }, "git service did not start"),
      );
      const output =
        advertise && !protocolV2 ? Readable.from(withServiceLine(service, git.stdout)) : git.stdout;
      if (advertise) {
        git.stdin.end();
      } else {
        const body: Readable = request.raw;
        const stages: Transform[] = encoding === "gzip" ? [createGunzip()] : [];
        if (service === "upload-pack") {
          const maxBytes = deps.maxFetchRequestBytes ?? MAX_UPLOAD_PACK_REQUEST_BYTES;
          const lingerMs = deps.fetchLingerMs ?? LINGER_MS;
          stages.push(
            countingLimit(maxBytes, () =>
              refuseTooLarge(request, reply, git, output, maxBytes, lingerMs),
            ),
          );
        }
        const first = stages[0];
        if (first === undefined) {
          pipeline(body, git.stdin).catch((error: unknown) => {
            // A client that went away mid-request: git gets no more input.
            request.log.warn({ err: error, service }, "git request body failed");
            git.kill();
          });
        } else {
          // Piped by hand: a pipeline would destroy the request, and with it the socket the 413
          // still has to go out on. A broken request still ends the pipeline.
          body.on("error", (error) => first.destroy(error));
          body.pipe(first);
          pipeline([...stages, git.stdin]).catch((error: unknown) => {
            if (error instanceof RequestBodyTooLarge) {
              request.log.warn({ service, maxBytes: error.maxBytes }, "git request body too large");
              return;
            }
            // A broken gzip body or a client that went away mid-request: git gets no more input,
            // and the request goes too (as a pipeline from it would end it).
            request.log.warn({ err: error, service }, "git request body failed");
            body.unpipe();
            body.destroy();
            git.kill();
          });
        }
      }
      return reply
        .code(200)
        .headers(NO_CACHE)
        .type(advertise ? advertisementType(service) : resultType(service))
        .send(output);
    };

    addRoute(
      scope,
      ROUTES.gitInfoRefs,
      async (request, reply) => {
        const { service } = (request.query ?? {}) as { service?: unknown };
        if (service === "git-receive-pack") {
          // The route's scope is `read` (clone and fetch); a push needs `propose` at least, so git
          // stops at the advertisement instead of sending a pack that is refused anyway.
          requireTokenScope(request, "propose");
          return serve(request, reply, "receive-pack", true);
        }
        if (service !== "git-upload-pack") {
          // Without `service`, a client speaks the dumb protocol, which is not served.
          return notFound(reply, "Only git's smart HTTP protocol is served");
        }
        return serve(request, reply, "upload-pack", true);
      },
      UNCOMPRESSED,
    );
    addRoute(
      scope,
      ROUTES.gitUploadPack,
      (request, reply) => serve(request, reply, "upload-pack", false),
      UNCOMPRESSED,
    );
    addRoute(
      scope,
      ROUTES.gitReceivePack,
      (request, reply) => serve(request, reply, "receive-pack", false),
      UNCOMPRESSED,
    );
  });
}
