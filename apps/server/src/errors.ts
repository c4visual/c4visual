import { API_ERROR_STATUS, type ApiErrorCode } from "@c4visual/api-contract";
import { WorkspaceError } from "@c4visual/workspace";

/**
 * API error body: the shape of `ApiError` in `@c4visual/api-contract`, with its codes.
 */
export interface ApiError {
  readonly code: string;
  readonly message: string;
  readonly details?: unknown;
}

export function apiError(code: string, message: string, details?: unknown): ApiError {
  return details === undefined ? { code, message } : { code, message, details };
}

/**
 * An error answer of a contract route: thrown by handlers and services, sent by the app's error
 * handler with the code's status (`API_ERROR_STATUS`). `message` is English developer text;
 * `details` is code-specific data for the client.
 */
export class ApiProblem extends Error {
  readonly code: ApiErrorCode;
  readonly statusCode: number;
  readonly details: unknown;

  constructor(code: ApiErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "ApiProblem";
    this.code = code;
    this.statusCode = API_ERROR_STATUS[code];
    this.details = details;
  }

  get body(): ApiError {
    return apiError(this.code, this.message, this.details);
  }
}

/** How a save has failed, told a second time from the memory of saves (`routes/request-memory.ts`): nothing new to log. */
export class KeptAnswer extends Error {
  override readonly name = "KeptAnswer";
  readonly status: number;
  readonly body: ApiError;

  constructor(status: number, body: ApiError) {
    super(body.message);
    this.status = status;
    this.body = body;
  }
}

/** `details` of a 500 `internal_error` whose cause is one workspace file the server cannot read. */
export interface UnreadableFileDetails {
  /** `unsupported-name` (the file's name) or `invalid-encoding` (its content is not UTF-8). */
  readonly reason: string;
  /** The file's path; a name that is not valid UTF-8 as its lossy text (U+FFFD). */
  readonly path: string;
}

/**
 * The file a `WorkspaceError` names when a ref's tree holds a workspace file the server cannot
 * read: one with an unsupported name (`invalid-path`, `unsupported-name`: a control character or a
 * name that is not valid UTF-8) or with content that is not UTF-8 (`invalid-encoding`). `null`
 * for every other error, also another `invalid-path`, whose path may be a directory of the
 * server (`outside-objects`).
 */
export function unreadableFileDetails(error: unknown): UnreadableFileDetails | null {
  if (!(error instanceof WorkspaceError)) return null;
  const { path, reason } = error.details;
  if (typeof path !== "string") return null;
  if (error.code === "invalid-path" && reason === "unsupported-name") return { reason, path };
  if (error.code === "invalid-encoding") return { reason: error.code, path };
  return null;
}

const CODES_BY_STATUS: Readonly<Record<number, string>> = {
  400: "bad_request",
  401: "unauthenticated",
  403: "forbidden",
  404: "not_found",
  413: "payload_too_large",
  415: "unsupported_media_type",
};

/** The error code for a 4xx status that a route did not set itself (e.g. invalid JSON). */
export function codeForStatus(status: number): string {
  return CODES_BY_STATUS[status] ?? "request_failed";
}
