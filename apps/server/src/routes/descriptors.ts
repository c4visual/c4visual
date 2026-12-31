import { finished } from "node:stream";
import {
  type ApiErrorCode,
  type RouteDescriptor as ContractRoute,
  EDIT_LIMITS,
  type FileChangesLimits,
  fileListsTooLarge,
  hasFileLists,
  KNOWLEDGE_JOBS_PATHS,
  type ParsedRequest,
  parseRequest,
  type RouteResponse,
  type RouteTokenScope,
  routeErrorCodes,
  WriteDepartmentTextSchema,
} from "@c4visual/api-contract";
import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  LogLevel,
  RouteHandlerMethod,
} from "fastify";
import type { Transport } from "../auth/permissions.ts";
import type { RouteRole } from "../auth/roles.ts";
import type { UndeclaredErrors } from "../config.ts";
import { type ApiError, ApiProblem, apiError } from "../errors.ts";
import { type CacheRule, repeatKeyOf } from "./request-memory.ts";

declare module "fastify" {
  interface FastifyContextConfig {
    /**
     * The error codes a contract route may answer (`routeErrorCodes` of its descriptor), set by
     * {@link addContractRoute}; absent on server-only routes. The app's error handler checks a
     * thrown `ApiProblem` against it ({@link undeclaredProblem}).
     */
    declaredErrors?: readonly ApiErrorCode[];
    /** Who calls the route stands in no log line ({@link ContractRouteOptions.anonymous}). */
    anonymous?: true;
  }
}

/**
 * Method, URL and required role of a server-only route, one that `@c4visual/api-contract` does
 * not describe (the MCP endpoint, git over smart HTTP, the OAuth endpoints, the web app's assets).
 * Register it with {@link addRoute}; contract routes use {@link addContractRoute}. Access control
 * (auth/access.ts) refuses routes without a role or a token scope at startup.
 */
export interface RouteDescriptor {
  readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly url: string;
  readonly role: RouteRole;
  /**
   * The scope an API token needs here (ADR-0024), or `none`: session only (403
   * `session_required` for a token). Public routes declare `none`.
   */
  readonly tokenScope: RouteTokenScope;
  /** How requests reach the route (ADR-0021); `rest` if absent. The principal's transport. */
  readonly transport?: Transport;
  /**
   * Admit callers without a role who hold a grant bound to the route's transport (ADR-0021); the
   * handler must call `authorizeChange`. Every other route answers them 403.
   */
  readonly grantAware?: boolean;
  /**
   * A public route that other sites call by design (the OAuth token, registration and revocation
   * endpoints, ADR-0034): its writes skip the `Origin` check every other public write gets
   * (auth/access.ts). It reads and sets no session cookie.
   */
  readonly crossOrigin?: true;
  /**
   * Only the knowledge container's credential opens the route (ADR-0053 §3): no session, no API token and no OAuth
   * token is looked at. Exactly the routes below `KNOWLEDGE_JOBS_PREFIX` have it.
   */
  readonly credential?: "knowledge";
}

/**
 * A route of the knowledge container. Its credential is checked in place of `role` and `tokenScope`; were that ever lost,
 * they would leave the route to an admin's session instead of opening it to everybody.
 */
const knowledgeJobRoute = <const P extends string, const M extends "GET" | "POST" = "POST">(
  url: P,
  method: M = "POST" as M,
) =>
  ({
    method,
    url,
    role: "admin",
    tokenScope: "none",
    credential: "knowledge",
  }) as const;

export const ROUTES = {
  // MCP over Streamable HTTP (ADR-0013), stateless: POST carries the JSON-RPC messages; GET (a
  // server-to-client stream) and DELETE (end a session) answer 405. Viewer and up, like REST
  // reads; a `read` token runs the read tools, and each tool checks `authorizeChange` on top.
  mcp: { method: "POST", url: "/mcp", role: "viewer", tokenScope: "read", transport: "mcp" },
  mcpStream: { method: "GET", url: "/mcp", role: "viewer", tokenScope: "read", transport: "mcp" },
  mcpSession: {
    method: "DELETE",
    url: "/mcp",
    role: "viewer",
    tokenScope: "read",
    transport: "mcp",
  },
  // Git over smart HTTP (ADR-0024, routes/git.ts): HTTP Basic with an API token only (the git
  // transport ignores cookies). Clone and fetch: experts and admins with a `read` token. Pushes
  // need `propose` at least (`commit` for main and scenarios, checked by the push rules in
  // git/push-policy.ts); `info/refs?service=git-receive-pack` asks for `propose` in its handler.
  gitInfoRefs: {
    method: "GET",
    url: "/git/c4visual.git/info/refs",
    role: "expert",
    tokenScope: "read",
    transport: "git",
  },
  gitUploadPack: {
    method: "POST",
    url: "/git/c4visual.git/git-upload-pack",
    role: "expert",
    tokenScope: "read",
    transport: "git",
  },
  gitReceivePack: {
    method: "POST",
    url: "/git/c4visual.git/git-receive-pack",
    role: "expert",
    tokenScope: "propose",
    transport: "git",
  },
  // MCP sign-in (ADR-0034, routes/oauth.ts): C4visual as the OAuth 2.1 authorization server of
  // `/mcp`. Public: the metadata (RFC 9728, RFC 8414), the authorization endpoint (it checks the
  // request and hands it to the web app's consent page), client registration (RFC 7591), the
  // token endpoint and revocation (RFC 7009) authenticate no user; the consent page's API routes
  // are in the contract (session only).
  oauthProtectedResource: {
    method: "GET",
    url: "/.well-known/oauth-protected-resource",
    role: "public",
    tokenScope: "none",
  },
  oauthProtectedResourceMcp: {
    method: "GET",
    url: "/.well-known/oauth-protected-resource/mcp",
    role: "public",
    tokenScope: "none",
  },
  oauthAuthorizationServer: {
    method: "GET",
    url: "/.well-known/oauth-authorization-server",
    role: "public",
    tokenScope: "none",
  },
  oauthAuthorize: { method: "GET", url: "/oauth/authorize", role: "public", tokenScope: "none" },
  // MCP clients post these from anywhere: no `Origin` check (`crossOrigin`).
  oauthRegister: {
    method: "POST",
    url: "/oauth/register",
    role: "public",
    tokenScope: "none",
    crossOrigin: true,
  },
  oauthToken: {
    method: "POST",
    url: "/oauth/token",
    role: "public",
    tokenScope: "none",
    crossOrigin: true,
  },
  oauthRevoke: {
    method: "POST",
    url: "/oauth/revoke",
    role: "public",
    tokenScope: "none",
    crossOrigin: true,
  },
  // The jobs of the knowledge container (ADR-0053 §3, routes/knowledge-jobs.ts).
  knowledgeJobWait: knowledgeJobRoute(KNOWLEDGE_JOBS_PATHS.wait),
  knowledgeJobRenew: knowledgeJobRoute(KNOWLEDGE_JOBS_PATHS.renew),
  knowledgeJobNext: knowledgeJobRoute(KNOWLEDGE_JOBS_PATHS.next),
  knowledgeJobInput: knowledgeJobRoute(KNOWLEDGE_JOBS_PATHS.input, "GET"),
  knowledgeJobPicture: knowledgeJobRoute(KNOWLEDGE_JOBS_PATHS.picture),
  knowledgeJobBatch: knowledgeJobRoute(KNOWLEDGE_JOBS_PATHS.batch),
  knowledgeJobEnd: knowledgeJobRoute(KNOWLEDGE_JOBS_PATHS.end),
  knowledgeTexts: knowledgeJobRoute(KNOWLEDGE_JOBS_PATHS.texts),
  // The web app's hashed build output; the app shell itself needs no session (it shows the login).
  webAssets: { method: "GET", url: "/assets/*", role: "public", tokenScope: "none" },
  // The company logo (`BRAND_LOGO_PATH`): public like the branding, for the sign-in page.
  brandLogo: { method: "GET", url: "/api/v1/branding/logo", role: "public", tokenScope: "none" },
} as const satisfies Record<string, RouteDescriptor>;

/**
 * Room around a write's content limit in its `bodyLimit` (1 MiB): JSON escaping of a change set
 * (`commitChanges`, proposals, a refresh's resolutions), base64 of an upload or an import file,
 * and the fields beside them. The routes add it to their multiple of `maxBytes`.
 */
export const BODY_OVERHEAD = 1024 * 1024;

export interface RouteOptions {
  /** Request body limit in bytes (Fastify's default: 1 MiB); larger bodies get 413. */
  readonly bodyLimit?: number;
  /** Level of the route's own logs, request logs included (Fastify's default: the server's). */
  readonly logLevel?: LogLevel;
  /** `false`: answers are never compressed (`@fastify/compress`; the git routes). */
  readonly compress?: false;
}

/**
 * The access settings of a route (auth/access.ts): role, token scope, transport, grantAware,
 * crossOrigin, credential.
 */
function accessConfig(access: {
  readonly role: RouteRole;
  readonly tokenScope: RouteTokenScope;
  readonly transport?: Transport | undefined;
  readonly grantAware?: boolean | undefined;
  readonly crossOrigin?: true | undefined;
  readonly credential?: "knowledge" | undefined;
}) {
  return {
    role: access.role,
    tokenScope: access.tokenScope,
    ...(access.transport === undefined ? {} : { transport: access.transport }),
    ...(access.grantAware === true ? { grantAware: true } : {}),
    ...(access.crossOrigin === true ? { crossOrigin: true } : {}),
    ...(access.credential === undefined ? {} : { credential: access.credential }),
  };
}

function routeOptions(options: RouteOptions) {
  return {
    ...(options.bodyLimit === undefined ? {} : { bodyLimit: options.bodyLimit }),
    ...(options.logLevel === undefined ? {} : { logLevel: options.logLevel }),
    ...(options.compress === false ? { compress: false as const } : {}),
  };
}

export function addRoute(
  app: FastifyInstance,
  route: RouteDescriptor,
  handler: RouteHandlerMethod,
  options: RouteOptions = {},
): void {
  app.route({
    method: route.method,
    url: route.url,
    config: accessConfig(route),
    ...routeOptions(options),
    handler,
  });
}

/** What a contract handler returns: the success body, or the reply it already sent (e.g. 304). */
/**
 * What a handler returns once it started the response itself (a stream it sent): never the
 * reply. A reply is thenable, and since Fastify 5.12.9 it resolves only once the response was
 * sent, so a handler returning it after the client went away mid-stream would never settle.
 */
export const RESPONSE_STARTED: unique symbol = Symbol("response started");

/**
 * Resolves to `undefined` once the response ended or its connection closed, whichever comes
 * first: what awaiting the reply did before Fastify 5.12.9, without waiting for `sent`.
 */
function responseDone(reply: FastifyReply): Promise<undefined> {
  const raw = reply.raw;
  if (raw.writableFinished || raw.destroyed) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    finished(raw, () => resolve(undefined));
  });
}

export type ContractAnswer<R extends ContractRoute> =
  RouteResponse<R> | FastifyReply | typeof RESPONSE_STARTED;

export type ContractHandler<R extends ContractRoute> = (
  input: ParsedRequest<R>,
  request: FastifyRequest,
  reply: FastifyReply,
) => Promise<ContractAnswer<R>>;

export interface ContractRouteOptions extends RouteOptions {
  /** The route's transport (ADR-0021); contract routes are `rest` unless they say otherwise. */
  readonly transport?: Transport;
  /**
   * The configured file limits of a route that takes a change set or an upload (`hasFileLists`):
   * more entries than `maxFiles` in the lists the route's schema defines (upserts plus deletes, or
   * an upload's files) answer 413 `payload_too_large` with them before the schemas and the value
   * budget run (`fileListsTooLarge`, read from the lists' lengths alone), never `bad_request`.
   */
  readonly fileLimits?: FileChangesLimits;
  /**
   * Who calls the route is written nowhere (ADR-0052): `request.log` is silent, so there is no request line and none with the user
   * id. The app logs a refusal or failure by route and status alone (`anonymous-routes.ts`). The handler logs nothing itself.
   */
  readonly anonymous?: true;
  /** Every answer of the route says `Cache-Control: no-store`, also a refusal before its handler runs. */
  readonly noStore?: true;
}

/**
 * Registers a route of `@c4visual/api-contract` (`ROUTES` there): its path, its role, token
 * scope and `grantAware` flag (enforced by access control), its request schemas (`parseRequest`:
 * one `bad_request` with every issue before the handler runs) and its success status. The
 * handler gets the parsed params, query and body and returns the typed success body; errors are
 * thrown as `ApiProblem`.
 */
/** Classify a forbidden fallback only if replacing it with an ordinary operation makes the
 * entire original request valid. Unknown flags/malformed operations/params retain normal400.
 * A list longer than a batch (`EDIT_LIMITS.operations`) could never become valid, so its entries
 * are never looked at: the error path does no per-entry work on an oversized request. */
function forbiddenFallback<R extends ContractRoute>(
  route: R,
  request: { params: unknown; query: unknown; body: unknown },
): number | undefined {
  const body = request.body;
  if (typeof body !== "object" || body === null || !Object.hasOwn(body, "operations"))
    return undefined;
  const operations = Reflect.get(body, "operations");
  if (!Array.isArray(operations) || operations.length > EDIT_LIMITS.operations) return undefined;
  let first: number | undefined;
  const ordinary: unknown[] = [];
  for (const [index, operation] of operations.entries()) {
    if (
      typeof operation === "object" &&
      operation !== null &&
      Reflect.get(operation, "op") === "writeDepartmentText"
    ) {
      if (!WriteDepartmentTextSchema.safeParse(operation).success) return undefined;
      first ??= index;
      ordinary.push({
        op: "ensureDepartment",
        department: "org:_forbidden_interview",
        name: "Forbidden interview fallback",
      });
    } else ordinary.push(operation);
  }
  return first !== undefined &&
    parseRequest(route, { ...request, body: { ...body, operations: ordinary } }).success
    ? first
    : undefined;
}

/** The rule for caches of this answer: read once the save's handler has said it, said when the memory answers. */
function cacheRuleOf(reply: FastifyReply): CacheRule {
  return {
    said: () => {
      const rule = reply.getHeader("cache-control");
      return rule === undefined ? undefined : String(rule);
    },
    say: (rule) => void reply.header("cache-control", rule),
  };
}

export function addContractRoute<R extends ContractRoute>(
  app: FastifyInstance,
  route: R,
  handler: ContractHandler<R>,
  options: ContractRouteOptions = {},
): void {
  const { fileLimits } = options;
  if (fileLimits !== undefined && !hasFileLists(route)) {
    throw new Error(`${route.method} ${route.path} takes no file lists to limit`);
  }
  app.route({
    method: route.method,
    url: route.path,
    config: {
      ...accessConfig({
        role: route.role,
        tokenScope: route.tokenScope,
        transport: options.transport,
        grantAware: route.grantAware,
      }),
      declaredErrors: routeErrorCodes(route),
      ...(options.anonymous === true ? { anonymous: true } : {}),
    },
    ...routeOptions(options.anonymous === true ? { ...options, logLevel: "silent" } : options),
    ...(options.noStore === true
      ? {
          onSend: async (_request: FastifyRequest, reply: FastifyReply) => {
            reply.header("cache-control", "no-store");
          },
        }
      : {}),
    handler: async (request, reply) => {
      const tooLarge =
        fileLimits === undefined ? undefined : fileListsTooLarge(route, request.body, fileLimits);
      if (tooLarge !== undefined) {
        throw new ApiProblem(tooLarge.code, tooLarge.message, tooLarge.details);
      }
      const parsed = parseRequest(route, {
        params: request.params,
        query: request.query,
        body: request.body,
      });
      if (!parsed.success) {
        // A request refused for its size alone gets no second look at its entries.
        const index = parsed.oversized
          ? undefined
          : forbiddenFallback(route, {
              params: request.params,
              query: request.query,
              body: request.body,
            });
        // Thrown, so the error handler checks it against the route's errors like any other.
        if (index !== undefined)
          throw new ApiProblem(
            "invalid_edit",
            "writeDepartmentText is restricted to the interview agent's draft tools",
            {
              index,
              reason: "unsupported_operation",
              params: { op: "writeDepartmentText" },
            },
          );
        return reply.code(400).send(parsed.error);
      }
      const run = () => handler(parsed.data, request, reply);
      // A save whose request names its id runs once, however often the request arrives (#939).
      const memory = route.once === true ? request.server.requestMemory : undefined;
      const key = memory === undefined ? undefined : repeatKeyOf(request);
      const answer =
        memory === undefined || key === undefined
          ? await run()
          : await memory.run(key, route.status, run, cacheRuleOf(reply));
      // A started response is answered: a stream whose client went away mid-response never
      // ended (`sent` stays false), yet its headers and frames are already on the wire. Answered
      // with `undefined`, which Fastify sends nothing for once the reply was sent, its headers
      // went out or the client went away; never with the reply, which since Fastify 5.12.9
      // resolves only once sent and so would leave this handler pending after a disconnect.
      if (answer === RESPONSE_STARTED || reply.sent || reply.raw.headersSent || reply.raw.destroyed)
        return responseDone(reply);
      // A returned reply resolves to `undefined` (a reply is thenable): `sent` tells it apart.
      if (answer === reply) return reply;
      // A route whose answer may be empty (logout: `NoContent` or a body) answers 204 for none.
      if (route.status === 204 || answer === undefined) return reply.code(204).send();
      reply.code(route.status);
      return answer;
    },
  });
}

/**
 * The answer to an `ApiProblem` whose code the request's contract route does not declare,
 * or `null` when the route declares it (or is no contract route). Logged either way; `fail`
 * answers 500 `internal_error` naming the code and the route, `log` lets the problem through.
 */
export function undeclaredProblem(
  request: FastifyRequest,
  problem: ApiProblem,
  mode: UndeclaredErrors,
): ApiError | null {
  const declared = request.routeOptions.config.declaredErrors;
  if (declared === undefined || declared.includes(problem.code)) return null;
  const route = `${request.method} ${request.routeOptions.url ?? request.url}`;
  const message = `${route} answered the error code ${problem.code}, which its contract does not declare`;
  if (mode === "log") {
    request.log.warn({ code: problem.code, route }, message);
    return null;
  }
  request.log.error({ code: problem.code, route, err: problem }, message);
  return apiError("internal_error", message, { undeclared: problem.code });
}
