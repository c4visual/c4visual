import { z } from "zod";
import { type ApiError, type ApiErrorCode, apiError } from "./errors";
import type { RouteRole } from "./roles";
import type { RouteTokenScope } from "./scopes";

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

export type HttpMethod = (typeof HTTP_METHODS)[number];

/** Status of a successful answer: 302 for a browser navigation answered with a redirect. */
export type SuccessStatus = 200 | 201 | 204 | 302;

/** The response schema of a 204 route: no body. */
export const NoContent = z.undefined();

/**
 * The response schema of a 302 route: a browser navigation (the OIDC login), answered with a
 * redirect (`Location`) and no body; its login failures redirect, too (the route says where).
 * Web code navigates there (`routeUrl`); it never calls such a route with `fetch`.
 */
export const Redirect = z.undefined();

/** Request schemas of a route. Params are the decoded path segments, query the parsed query string. */
export interface RouteRequest {
  readonly params?: z.ZodType;
  readonly query?: z.ZodType;
  readonly body?: z.ZodType;
}

/**
 * One route of the API. The server registers a handler per descriptor and enforces `role` and
 * `tokenScope` centrally; the web app builds URLs with `routeUrl` and hides actions `roleAllows`
 * refuses.
 */
export interface RouteDescriptor {
  readonly method: HttpMethod;
  /** Path with `:name` params (Fastify syntax), each declared in `request.params`. */
  readonly path: `/api/v1/${string}`;
  /** At least this role, or `public` for no session (ADR-0008). */
  readonly role: RouteRole;
  /**
   * The scope an API token needs for this route (ADR-0024), or `none`: session only, a token gets
   * 403 `session_required`. A token without the scope gets 403 `forbidden` with
   * `details.scope`. Sessions carry every scope. Public routes declare `none` (nobody is
   * authenticated there).
   */
  readonly tokenScope: RouteTokenScope;
  /**
   * Also admits a principal without the role that holds a grant bound to the route's transport
   * (ADR-0021: an ADR-0017 interview invitee); the handler then decides with `authorizeChange`.
   */
  readonly grantAware?: boolean;
  readonly status: SuccessStatus;
  readonly request?: RouteRequest;
  /**
   * Body of the success answer (`NoContent` for 204, `Redirect` for 302). Errors always use
   * `ApiError`.
   */
  readonly response: z.ZodType;
  /**
   * Error codes specific to this route. Not listed, possible on every route: `bad_request`,
   * `request_failed`, `internal_error`, and on role routes `unauthenticated` and `forbidden`
   * (on `tokenScope: none` routes also `session_required`); on public routes other than `GET`
   * `forbidden` (a request from another origin, which the server refuses); on routes with a body also
   * `payload_too_large` and `unsupported_media_type` (`routeErrorCodes` lists them all). The
   * server answers a thrown code a route does not list as 500 in tests and development.
   * An infrastructure failure the server maps itself (the compiler, git, the interview storage)
   * may answer 503 `service_unavailable` on any route.
   */
  readonly errors: readonly ApiErrorCode[];
}

/** Error codes possible on every route (see {@link RouteDescriptor.errors}). */
const COMMON_ERRORS = ["bad_request", "request_failed", "internal_error"] as const;

/**
 * Every error code a route may answer: its own `errors` and the ones its kind of route may answer
 * anyway (see {@link RouteDescriptor.errors}), each once. The server checks the errors its
 * handlers throw against it.
 */
export function routeErrorCodes(route: RouteDescriptor): readonly ApiErrorCode[] {
  const codes = new Set<ApiErrorCode>(COMMON_ERRORS);
  if (route.role !== "public") {
    codes.add("unauthenticated");
    codes.add("forbidden");
    if (route.tokenScope === "none") codes.add("session_required");
  } else if (route.method !== "GET") {
    // The server's `Origin` check of a public write (the sign-in routes set the session cookie).
    codes.add("forbidden");
  }
  if (route.request?.body !== undefined) {
    codes.add("payload_too_large");
    codes.add("unsupported_media_type");
  }
  for (const code of route.errors) codes.add(code);
  return [...codes];
}

type ParamsSchema<R> = R extends {
  readonly request: { readonly params: infer S extends z.ZodType };
}
  ? S
  : undefined;
type QuerySchema<R> = R extends { readonly request: { readonly query: infer S extends z.ZodType } }
  ? S
  : undefined;
type BodySchema<R> = R extends { readonly request: { readonly body: infer S extends z.ZodType } }
  ? S
  : undefined;

type Part<K extends string, S> = S extends z.ZodType
  ? { readonly [P in K]: z.input<S> }
  : { readonly [P in K]?: undefined };

type Parsed<S> = S extends z.ZodType ? z.output<S> : undefined;

/** What a client sends: params, query and body as the schemas accept them. */
export type RouteInput<R extends RouteDescriptor> = Part<"params", ParamsSchema<R>> &
  Part<"query", QuerySchema<R>> &
  Part<"body", BodySchema<R>>;

/** What the server works with after `parseRequest`. */
export interface ParsedRequest<R extends RouteDescriptor> {
  readonly params: Parsed<ParamsSchema<R>>;
  readonly query: Parsed<QuerySchema<R>>;
  readonly body: Parsed<BodySchema<R>>;
}

/** The success answer of a route. */
export type RouteResponse<R extends RouteDescriptor> = z.output<R["response"]>;

/** The `:name` params of a path, in order. */
export function pathParams(path: string): string[] {
  return [...path.matchAll(/:([A-Za-z][A-Za-z0-9_]*)/g)].map((match) => match[1] as string);
}

type UrlInput<R extends RouteDescriptor> = Omit<RouteInput<R>, "body">;

/**
 * The URL of a route: params URL-encoded into the path (`scenario/erp-2027` →
 * `scenario%2Ferp-2027`; an integer such as a proposal number as its decimal text), query keys
 * sorted and lists repeated, so equal input gives an equal URL. Input is not validated here; the
 * server does that.
 *
 * @throws TypeError if a path param is missing, empty, or a number that is not a safe integer.
 */
export function routeUrl<R extends RouteDescriptor>(
  route: R,
  ...[input]: Record<never, never> extends UrlInput<R>
    ? [input?: UrlInput<R>]
    : [input: UrlInput<R>]
): string {
  const params = (input?.params ?? {}) as Readonly<Record<string, unknown>>;
  const path = route.path.replace(/:([A-Za-z][A-Za-z0-9_]*)/g, (_, name: string) => {
    const value = params[name];
    if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
    if (typeof value !== "string" || value === "") {
      throw new TypeError(`Missing path param "${name}" for ${route.method} ${route.path}`);
    }
    return encodeURIComponent(value);
  });
  const query = (input?.query ?? {}) as Readonly<Record<string, unknown>>;
  const pairs: string[] = [];
  for (const key of Object.keys(query).sort()) {
    const value = query[key];
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      pairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(item))}`);
    }
  }
  return pairs.length === 0 ? path : `${path}?${pairs.join("&")}`;
}

/** One validation problem, in the `details.issues` of a `bad_request` error. */
export const ValidationIssue = z.object({
  part: z.enum(["params", "query", "body"]),
  path: z.array(z.union([z.string(), z.number()])),
  message: z.string(),
});

export type ValidationIssue = z.infer<typeof ValidationIssue>;

export type ParseResult<R extends RouteDescriptor> =
  | { readonly success: true; readonly data: ParsedRequest<R> }
  | { readonly success: false; readonly error: ApiError };

const PARTS = ["params", "query", "body"] as const;

/**
 * Validates a request against the route's schemas. On failure the error is the `bad_request`
 * body, with every issue of every part in `details.issues`. Parts without a schema are
 * `undefined` in the result, whatever was sent.
 */
export function parseRequest<R extends RouteDescriptor>(
  route: R,
  raw: { readonly params?: unknown; readonly query?: unknown; readonly body?: unknown },
): ParseResult<R> {
  const data: Record<string, unknown> = {};
  const issues: ValidationIssue[] = [];
  for (const part of PARTS) {
    const schema = route.request?.[part];
    if (schema === undefined) {
      data[part] = undefined;
      continue;
    }
    const result = schema.safeParse(raw[part]);
    if (result.success) {
      data[part] = result.data;
      continue;
    }
    for (const issue of result.error.issues) {
      issues.push({
        part,
        path: issue.path.map((key) => (typeof key === "number" ? key : String(key))),
        message: issue.message,
      });
    }
  }
  if (issues.length > 0) {
    return { success: false, error: apiError("bad_request", "Invalid request", { issues }) };
  }
  return { success: true, data: data as unknown as ParsedRequest<R> };
}
