/**
 * Typed client for the REST API of `apps/server`, built on the route descriptors of
 * `@c4visual/api-contract`. Server state goes through TanStack Query only: components use the
 * query options and hooks below, never `fetch` directly.
 */
import {
  AnsweredDetails,
  ApiError,
  type ApiErrorCode,
  REPEAT_HEADER,
  ROUTES,
  type RouteDescriptor,
  type RouteInput,
  type RouteResponse,
  routeUrl,
} from "@c4visual/api-contract";
import { type QueryClient, queryOptions, useQuery } from "@tanstack/react-query";
import { newUuid } from "./uuid";

/**
 * Why a call failed: an API error code, no answer at all, an answer that breaks the contract, or a save (`once` route)
 * of which nobody could say whether it came in.
 */
export type ApiFailure = ApiErrorCode | "network_error" | "invalid_response" | "outcome_unknown";

export class ApiRequestError extends Error {
  override readonly name = "ApiRequestError";

  constructor(
    readonly code: ApiFailure,
    /** HTTP status; 0 without an answer. */
    readonly status: number,
    message: string,
    /** Code-specific details of the API error, e.g. the validation issues of `bad_request`. */
    readonly details?: unknown,
    /**
     * When the request was sent ({@link requestStamp}), for `callApi`'s errors: a 401 of a request
     * sent before the session was last confirmed says nothing about that session.
     */
    readonly sentAt?: number,
    /** The request may have arrived all the same: the connection broke, or a proxy answered in the server's place. */
    readonly answerLost: boolean = false,
  ) {
    super(message);
  }
}

let stamps = 0;

/**
 * A number that grows with every call: the order in which requests were sent and session reads
 * started, without a clock (a 401 is compared with the session it may have outlived).
 */
export function requestStamp(): number {
  stamps += 1;
  return stamps;
}

/** The stamp at which the newest session read started (`sessionQuery`). */
let sessionReadStarted = 0;
/**
 * The stamp from which requests carry the session the cache holds: the start of the read that
 * confirmed it, or the moment a visitor session was started. A request sent before it may have
 * carried an older cookie.
 */
let sessionConfirmed = 0;

/** The session reads' stamps (`lib/query-client.ts` compares a 401's `sentAt` with them). */
export function sessionStamps(): { readonly readStarted: number; readonly confirmed: number } {
  return { readStarted: sessionReadStarted, confirmed: sessionConfirmed };
}

type CallInput<R extends RouteDescriptor> = RouteInput<R> & {
  readonly signal?: AbortSignal;
  /** For a route that takes the bytes of a file instead of a JSON body. */
  readonly file?: Blob;
};

// `routeUrl` types its input per route; `callApi` has already typed it as `RouteInput<R>`.
const urlOf = routeUrl as (route: RouteDescriptor, input?: unknown) => string;

type CallArgs<R extends RouteDescriptor> =
  Record<never, never> extends CallInput<R> ? [input?: CallInput<R>] : [input: CallInput<R>];

/**
 * The pauses before the page asks again how a save ended, while the asking fails as well: some 20 seconds, and as long
 * as the asking takes.
 */
export const ASK_PAUSES_MS: readonly number[] = [500, 1000, 2000, 3000, 5000, 5000, 5000];

/**
 * How often the server may answer that the save still runs. It waits 5 seconds before it does, so the page gives up after
 * some 5 minutes: no limit of the server ends every save that hangs.
 */
export const MOST_RUNNING = 60;

/**
 * Calls a route and validates the answer against the route's response schema. A save (`once` route) whose answer gets
 * lost is never sent again: the page asks the server how it ended (#939). Lost is also a success this page cannot use
 * (#1004): a proxy may have answered, or a server that was updated since the page was opened.
 *
 * @throws ApiRequestError with the API's error code, `network_error`, `invalid_response` or, for a save,
 *   `outcome_unknown`.
 */
export async function callApi<R extends RouteDescriptor>(
  route: R,
  ...[input]: CallArgs<R>
): Promise<RouteResponse<R>> {
  if (route.once !== true) return send(route, input);
  const id = newUuid();
  try {
    return await send(route, input, id);
  } catch (error) {
    // The browser sent it twice by itself, and the server has no answer any more for the second (#1022): it came in, and nothing more can be asked.
    if (isAnswered(error))
      throw new ApiRequestError("outcome_unknown", 0, error.message, undefined, error.sentAt);
    if (!(error instanceof ApiRequestError && error.answerLost)) throw error;
    const { message, sentAt } = error;
    const end = await endOfSave(id, input?.signal);
    if (end !== undefined) {
      try {
        return answerOf(route, end.status, end.body, message, sentAt);
      } catch (told) {
        // The save's own refusal. Anything else says no more than the first answer did: it came in and its answer was too
        // large to keep, or it stands there in a form this page does not know.
        if (!(told instanceof ApiRequestError && told.code === "invalid_response")) throw told;
      }
    }
    throw new ApiRequestError("outcome_unknown", 0, message, undefined, sentAt);
  }
}

const isAnswered = (error: unknown): error is ApiRequestError =>
  error instanceof ApiRequestError &&
  error.code === "conflict" &&
  AnsweredDetails.safeParse(error.details).success;

/** How the save `id` ended; `undefined` when the server does not know it or cannot be asked. */
async function endOfSave(id: string, signal: AbortSignal | undefined) {
  let running = 0;
  for (const pause of ASK_PAUSES_MS) {
    await new Promise((resolve) => setTimeout(resolve, pause));
    signal?.throwIfAborted();
    try {
      while (running < MOST_RUNNING) {
        const outcome = await send(ROUTES.requestOutcome, { params: { id }, signal });
        if (outcome.state === "ended") return outcome;
        running++;
      }
      return undefined;
    } catch (error) {
      if (!(error instanceof ApiRequestError)) throw error;
      if (!error.answerLost) return undefined;
    }
  }
  return undefined;
}

async function send<R extends RouteDescriptor>(
  route: R,
  input: CallInput<R> | undefined,
  id?: string,
): Promise<RouteResponse<R>> {
  const url = urlOf(route, input);
  const body = input?.body;
  const file = input?.file;
  const type = file === undefined ? "application/json" : "application/octet-stream";
  const sentAt = requestStamp();
  const call = `${route.method} ${url}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: route.method,
      credentials: "same-origin",
      headers: {
        accept: "application/json",
        ...(body === undefined && file === undefined ? {} : { "content-type": type }),
        ...(id === undefined ? {} : { [REPEAT_HEADER]: id }),
      },
      body: file ?? (body === undefined ? undefined : JSON.stringify(body)),
      signal: input?.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiRequestError("network_error", 0, `${call} failed`, undefined, sentAt, true);
  }

  let unreadable = false;
  const payload: unknown =
    response.status === 204
      ? undefined
      : await response.json().catch(() => {
          unreadable = true;
          return undefined;
        });
  // Broken off in the middle of a success, or a proxy's own page instead of the server's answer.
  const lost = response.ok
    ? unreadable
    : response.status >= 500 && !ApiError.safeParse(payload).success;
  return answerOf(route, response.status, payload, call, sentAt, lost);
}

/** The success body of an answer; its refusal is thrown. */
function answerOf<R extends RouteDescriptor>(
  route: R,
  status: number,
  payload: unknown,
  call: string,
  sentAt: number | undefined,
  lost = false,
): RouteResponse<R> {
  if (status < 200 || status > 299) {
    const error = ApiError.safeParse(payload);
    if (error.success) {
      const { code, message, details } = error.data;
      throw new ApiRequestError(code, status, message, details, sentAt);
    }
    throw new ApiRequestError("invalid_response", status, call, undefined, sentAt, lost);
  }
  const parsed = route.response.safeParse(payload);
  if (!parsed.success) {
    // Of a save, or of the question how it ended, it says nothing: neither that it came in nor that it failed.
    const saysNothing = route.method !== "GET" || route.path === ROUTES.requestOutcome.path;
    const isLost = lost || saysNothing;
    throw new ApiRequestError("invalid_response", status, call, undefined, sentAt, isLost);
  }
  return parsed.data as RouteResponse<R>;
}

/**
 * Nobody could say whether the save came in: `outcome_unknown`, or for a route that is not `once` an answer that got lost.
 * Say that, never that it failed, keep what was typed, and name the place to look (`shell.unknown.*`).
 */
export function isOutcomeUnknown(error: unknown): boolean {
  return error instanceof ApiRequestError && (error.code === "outcome_unknown" || error.answerLost);
}

/**
 * The text for a save that did not end well: `failed`, or that nobody knows and what to do then. `again`: doing it twice is as good as once; `list` and
 * `page`: look there first. Not for something that is only read: `isOutcomeUnknown` is true for that as well.
 */
export function orUnknown<K extends string, T extends "again" | "list" | "page" = "again">(
  error: unknown,
  failed: K,
  then?: T,
): K | `shell.unknown.${T}` {
  return isOutcomeUnknown(error) ? `shell.unknown.${then ?? ("again" as T)}` : failed;
}

/** True for answers that will not change on retry (4xx), so queries do not repeat them. */
export function isClientError(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status >= 400 && error.status < 500;
}

/** The login methods of this install (public): the sign-in page's, and whether it is a public demo. */
export const authMethodsQuery = queryOptions({
  queryKey: ["auth", "methods"],
  queryFn: ({ signal }) => callApi(ROUTES.authMethods, { signal }),
  staleTime: 5 * 60_000,
});

/**
 * How many visitor sessions of a public demo this page may ask for within
 * {@link VISITOR_SESSION_WINDOW_MS}: a browser that keeps no cookie would otherwise ask for one
 * after every request.
 */
export const VISITOR_SESSIONS_PER_WINDOW = 3;
export const VISITOR_SESSION_WINDOW_MS = 60_000;

let visitorSessions: number[] = [];

type VisitorSession = RouteResponse<typeof ROUTES.publicDemoSession>;

/** The visitor session being asked for now: concurrent callers share it (one request, one slot). */
let pendingVisitorSession: Promise<VisitorSession | undefined> | undefined;

/** Forgets the visitor sessions counted so far (tests). */
export function resetVisitorSessions(): void {
  visitorSessions = [];
  pendingVisitorSession = undefined;
}

/**
 * The session of the shared visitor of a public demo (`C4V_PUBLIC_DEMO`, ADR-0037), when the
 * install is one: the login methods say so (public, kept five minutes). `undefined` in every
 * other install, when the methods cannot be read, and beyond
 * {@link VISITOR_SESSIONS_PER_WINDOW}: the caller then reports the missing session as it is.
 * After a session that ended while the page was open, the queries that failed for it load again.
 * Callers that ask while a request is under way share it: a burst of 401s (several queries of a
 * page, session fetches that TanStack cancelled but that still finish) asks once.
 */
function visitorSession(client: QueryClient): Promise<VisitorSession | undefined> {
  pendingVisitorSession ??= askForVisitorSession(client).finally(() => {
    pendingVisitorSession = undefined;
  });
  return pendingVisitorSession;
}

async function askForVisitorSession(client: QueryClient): Promise<VisitorSession | undefined> {
  const methods = await client.ensureQueryData(authMethodsQuery).catch(() => undefined);
  if (methods?.publicDemo !== true) return undefined;
  const now = Date.now();
  visitorSessions = visitorSessions.filter((at) => now - at < VISITOR_SESSION_WINDOW_MS);
  if (visitorSessions.length >= VISITOR_SESSIONS_PER_WINDOW) return undefined;
  visitorSessions.push(now);
  const session = await callApi(ROUTES.publicDemoSession);
  // Requests sent from now on carry the new cookie; the ones before it may still answer 401.
  sessionConfirmed = Math.max(sessionConfirmed, requestStamp());
  void client.invalidateQueries({
    predicate: (query) => query.state.status === "error" && query.queryKey[0] !== "session",
  });
  return session;
}

/**
 * Session-only identity, nullable role and department scopes. Fails with `unauthenticated` (401). The page
 * guard awaits it in `beforeLoad` (`requireSession`) while components observe it, so it takes no
 * abort signal: with one, TanStack Query cancels the request when the last observer unmounts
 * (React StrictMode does that on mount), and the guard would fail with a `CancelledError`.
 *
 * In a public demo a missing session is no reason to sign in: the app asks for a visitor session
 * ({@link visitorSession}) and goes on with it, also when one ends while the page is open.
 */
export const sessionQuery = queryOptions({
  queryKey: ["session"],
  queryFn: async ({ client }) => {
    const started = requestStamp();
    sessionReadStarted = started;
    try {
      const identity = await callApi(ROUTES.identitySession);
      sessionConfirmed = Math.max(sessionConfirmed, started);
      return identity;
    } catch (error) {
      if (!(error instanceof ApiRequestError) || error.code !== "unauthenticated") throw error;
      const visitor = await visitorSession(client);
      if (visitor === undefined) throw error;
      return visitor;
    }
  },
  staleTime: 5 * 60_000,
});

/** Branches and tags for the ref switcher, sorted as the API returns them (`compareRefs`). */
export const refsQuery = queryOptions({
  queryKey: ["refs"],
  queryFn: ({ signal }) => callApi(ROUTES.refs, { signal }),
  staleTime: 30_000,
});

/**
 * The company branding: public, so the sign-in page has it too. Read once at
 * start (`main.tsx` asks for it beside the router's first load) and kept: the server reads it
 * from its environment at startup, so it changes only with a restart. No abort signal, as
 * `sessionQuery`: StrictMode's remount must not cancel the one request.
 */
export const brandingQuery = queryOptions({
  queryKey: ["branding"],
  queryFn: () => callApi(ROUTES.branding),
  staleTime: Number.POSITIVE_INFINITY,
  gcTime: Number.POSITIVE_INFINITY,
});

/**
 * Prefix of every query about what is compiled at a ref (the compiled model of the views, the
 * diagnostics list): `["ref", ref, …]`. Invalidate it when the ref moves, e.g. after an upload
 * commits to it.
 */
export function refQueryKey(ref: string) {
  return ["ref", ref] as const;
}

export function useSession() {
  return useQuery(sessionQuery);
}

export function useRefs() {
  return useQuery(refsQuery);
}
