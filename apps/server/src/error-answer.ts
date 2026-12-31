import { WorkspaceError } from "@c4visual/workspace";
import { DrizzleQueryError } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import type { UndeclaredErrors } from "./config.ts";
import { isDatabaseUnavailableError } from "./db/errors.ts";
import {
  type ApiError,
  ApiProblem,
  apiError,
  codeForStatus,
  KeptAnswer,
  unreadableFileDetails,
} from "./errors.ts";
import { CompilePoolError } from "./model/compile-pool.ts";
import { compilePoolProblem } from "./model/compile-pool-problem.ts";
import type { SupportMessage } from "./support/messages.ts";

/** Has a route in it, so it stands in no list: the support file shows the code and the route beside it. */
type UndeclaredCode =
  `${string} answered the error code ${string}, which its contract does not declare`;

/** What a request is answered whose handler threw, and what the log says of it. */
export interface ErrorAnswer {
  readonly status: number;
  readonly body: ApiError;
  /** Absent: a deliberate answer; whoever threw a 5xx one has logged its cause. */
  readonly log?: {
    readonly level: "warn" | "error";
    readonly fields: Readonly<Record<string, unknown>>;
    /** Of the list, or the support file would only say that there was an error (ADR-0056). */
    readonly message: SupportMessage | UndeclaredCode;
  };
  /** `body.message` is the text of an error that is not the server's own: told once, never kept. */
  readonly isForeign?: true;
}

const INTERVIEWS = [
  "/api/v1/interviews",
  "/api/v1/interview-invitations",
  "/api/v1/interview-proposals",
];

/**
 * What each kind of error becomes: the one place for the error handler, which sends and logs it, and for the memory of
 * saves, which tells it a second time (#1011). It logs nothing itself.
 */
export function errorAnswerOf(
  error: unknown,
  request: FastifyRequest,
  undeclaredErrors: UndeclaredErrors,
): ErrorAnswer {
  if (error instanceof KeptAnswer) return { status: error.status, body: error.body };
  if (error instanceof ApiProblem) return declared(error, request, undeclaredErrors);
  if (error instanceof CompilePoolError) return { status: 503, body: compilePoolProblem(error) };
  const { url } = request.routeOptions;
  if (
    error instanceof DrizzleQueryError &&
    INTERVIEWS.some((prefix) => url === prefix || url?.startsWith(`${prefix}/`))
  ) {
    // Management/cancellation helpers also touch retained sessions outside the store facade.
    // Never attach the original SQL error: its parameters or constraint detail can be private.
    const dependency = "interview_storage";
    return {
      ...unavailable("Interview state storage is unavailable", { dependency }),
      log: { level: "error", fields: { dependency }, message: "Interview SQL operation failed" },
    };
  }
  const failed = (message: SupportMessage) => ({
    log: { level: "error" as const, fields: { err: error }, message },
  });
  const status = statusOf(error);
  // A request error of Fastify itself (4xx) is the client's, whatever code it carries: a client
  // that hangs up inside its body is `ECONNRESET` "aborted" with status 400, not a database.
  const isRequestError = status >= 400 && status < 500;
  // A database that does not answer: refused, lost or timed-out connections, a
  // statement cancelled for its timeout. "Unavailable, retry", not an internal error.
  if (!isRequestError && isDatabaseUnavailableError(error)) {
    return {
      ...unavailable("Database unavailable", { dependency: "database" }),
      ...failed("database unavailable"),
    };
  }
  if (error instanceof WorkspaceError && error.code === "git-failed") {
    return { ...unavailable("Repository unavailable"), ...failed("git failed") };
  }
  if (!isRequestError || !(error instanceof Error)) {
    // A workspace file the server cannot read (#354): the answer names it, for whoever passed
    // a route's role check and may read the ref. Never for a public route or the public
    // demo's visitor. No retry helps: the file is renamed in the repository itself.
    const mayRead = request.auth !== null && request.auth.visitor !== true;
    const unreadable = mayRead ? unreadableFileDetails(error) : null;
    return {
      status: 500,
      body: apiError("internal_error", "Internal server error", unreadable ?? undefined),
      ...failed("request failed"),
    };
  }
  // 4xx errors raised by Fastify itself, e.g. an unparsable JSON body.
  return { status, body: apiError(codeForStatus(status), error.message), isForeign: true };
}

const unavailable = (message: string, details?: unknown) => ({
  status: 503,
  body: apiError("service_unavailable", message, details),
});

function statusOf(error: unknown): number {
  if (typeof error === "object" && error !== null && "statusCode" in error) {
    const { statusCode } = error;
    if (typeof statusCode === "number") return statusCode;
  }
  return 500;
}

/**
 * A deliberate answer. Its code may be one the contract route does not declare (never on a server-only route): `fail`, in
 * tests and `pnpm dev`, answers 500 naming the code and the route; `log` lets it through. Logged either way.
 */
function declared(
  problem: ApiProblem,
  request: FastifyRequest,
  mode: UndeclaredErrors,
): ErrorAnswer {
  const answer = { status: problem.statusCode, body: problem.body };
  const { declaredErrors } = request.routeOptions.config;
  if (declaredErrors === undefined || declaredErrors.includes(problem.code)) return answer;
  const route = `${request.method} ${request.routeOptions.url ?? request.url}`;
  const message: UndeclaredCode = `${route} answered the error code ${problem.code}, which its contract does not declare`;
  const fields = { code: problem.code, route };
  if (mode === "log") return { ...answer, log: { level: "warn", fields, message } };
  return {
    status: 500,
    body: apiError("internal_error", message, { undeclared: problem.code }),
    log: { level: "error", fields: { ...fields, err: problem }, message },
  };
}
