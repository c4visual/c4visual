import { API_ERROR_STATUS, type ApiErrorCode } from "@c4visual/api-contract";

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
