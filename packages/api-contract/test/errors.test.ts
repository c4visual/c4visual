import {
  API_ERROR_CODES,
  API_ERROR_STATUS,
  ApiError,
  apiError,
  ROUTES,
} from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";

describe("error catalog", () => {
  test("codes are unique snake_case and each has a 4xx or 5xx status", () => {
    expect(new Set(API_ERROR_CODES).size).toBe(API_ERROR_CODES.length);
    expect(Object.keys(API_ERROR_STATUS)).toEqual([...API_ERROR_CODES]);
    for (const code of API_ERROR_CODES) {
      expect(code).toMatch(/^[a-z]+(?:_[a-z]+)*$/);
      expect(API_ERROR_STATUS[code]).toBeGreaterThanOrEqual(400);
      expect(API_ERROR_STATUS[code]).toBeLessThan(600);
    }
  });

  // Clients switch on these codes. Adding codes is fine; renaming or removing one breaks clients.
  test("keeps the codes the server skeleton already sends", () => {
    for (const code of [
      "bad_request",
      "request_failed",
      "unauthenticated",
      "invalid_credentials",
      "forbidden",
      "not_found",
      "payload_too_large",
      "unsupported_media_type",
    ]) {
      expect(API_ERROR_CODES).toContain(code);
    }
    expect(API_ERROR_STATUS.unauthenticated).toBe(401);
    expect(API_ERROR_STATUS.forbidden).toBe(403);
  });

  test("appends the proposal codes (ADR-0023) after the write codes", () => {
    const codes: readonly string[] = API_ERROR_CODES;
    const proposalCodes = [
      "proposal_not_found",
      "proposal_not_open",
      "proposal_changed",
      "merge_conflict",
      "comment_not_found",
    ];
    const first = codes.indexOf("proposal_not_found");
    expect(first).toBeGreaterThan(codes.indexOf("invalid_changes"));
    expect(codes.slice(first, first + proposalCodes.length)).toEqual(proposalCodes);
    expect(API_ERROR_STATUS.proposal_not_found).toBe(404);
    expect(API_ERROR_STATUS.proposal_not_open).toBe(409);
    expect(API_ERROR_STATUS.proposal_changed).toBe(409);
    expect(API_ERROR_STATUS.merge_conflict).toBe(409);
    expect(API_ERROR_STATUS.comment_not_found).toBe(404);
  });

  test("appends invalid_edit (ADR-0022) after the write path's codes", () => {
    expect(API_ERROR_CODES.indexOf("invalid_edit")).toBeGreaterThan(
      API_ERROR_CODES.indexOf("invalid_changes"),
    );
    expect(API_ERROR_STATUS.invalid_edit).toBe(422);
  });

  test("appends session_required (ADR-0024) after invalid_edit", () => {
    expect(API_ERROR_CODES.indexOf("session_required")).toBeGreaterThan(
      API_ERROR_CODES.indexOf("invalid_edit"),
    );
    expect(API_ERROR_STATUS.session_required).toBe(403);
  });

  test("appends conflict (a duplicate role mapping) after session_required", () => {
    expect(API_ERROR_CODES.indexOf("conflict")).toBeGreaterThan(
      API_ERROR_CODES.indexOf("session_required"),
    );
    expect(API_ERROR_STATUS.conflict).toBe(409);
  });

  test("appends proposal_head_missing (a review after a partial restore) after conflict", () => {
    expect(API_ERROR_CODES.indexOf("proposal_head_missing")).toBeGreaterThan(
      API_ERROR_CODES.indexOf("conflict"),
    );
    expect(API_ERROR_STATUS.proposal_head_missing).toBe(404);
  });

  test("appends proposal_open (a redaction of an open proposal) after invalid_resolution", () => {
    expect(API_ERROR_CODES.indexOf("proposal_open")).toBeGreaterThan(
      API_ERROR_CODES.indexOf("invalid_resolution"),
    );
    expect(API_ERROR_STATUS.proposal_open).toBe(409);
  });

  test("appends proposal_diverged (Vorschlag nachziehen) after ref_busy, a 409", () => {
    expect(API_ERROR_CODES.indexOf("proposal_diverged")).toBe(
      API_ERROR_CODES.indexOf("ref_busy") + 1,
    );
    expect(API_ERROR_STATUS.proposal_diverged).toBe(409);
  });

  test("appends rate_limited (the public demo's request limits, ADR-0037) after proposal_diverged, a 429", () => {
    expect(API_ERROR_CODES.indexOf("rate_limited")).toBe(
      API_ERROR_CODES.indexOf("proposal_diverged") + 1,
    );
    expect(API_ERROR_STATUS.rate_limited).toBe(429);
    expect(ROUTES.publicDemoSession.errors).toEqual(["not_found", "rate_limited"]);
    // Beside the throttle of every install (too_many_attempts).
    expect(ROUTES.login.errors).toEqual([
      "invalid_credentials",
      "password_change_required",
      "rate_limited",
      "too_many_attempts",
    ]);
  });
});

describe("ApiError", () => {
  test("accepts the one error shape, with and without details", () => {
    expect(ApiError.parse({ code: "forbidden", message: "Requires role expert" })).toEqual({
      code: "forbidden",
      message: "Requires role expert",
    });
    const withDetails = {
      code: "bad_request",
      message: "Invalid request",
      details: { issues: [] },
    };
    expect(ApiError.parse(withDetails)).toEqual(withDetails);
  });

  test("rejects unknown codes and missing messages", () => {
    expect(ApiError.safeParse({ code: "teapot", message: "x" }).success).toBe(false);
    expect(ApiError.safeParse({ code: "forbidden" }).success).toBe(false);
    expect(ApiError.safeParse({ status: "unavailable" }).success).toBe(false);
  });

  test("apiError leaves out undefined details", () => {
    expect(apiError("not_found", "No such route")).toEqual({
      code: "not_found",
      message: "No such route",
    });
    expect(Object.hasOwn(apiError("not_found", "x"), "details")).toBe(false);
    expect(apiError("ref_changed", "moved", { actual: null })).toEqual({
      code: "ref_changed",
      message: "moved",
      details: { actual: null },
    });
  });
});
