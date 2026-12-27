import { describe, expect, test } from "vitest";
import { ForbiddenDetails, REFUSAL_REASONS, RefusalReason } from "../src";

describe("refusal reasons (ADR-0021)", () => {
  test("authorizeChange's reasons, in the order it checks them", () => {
    expect(REFUSAL_REASONS).toEqual([
      "role",
      "department",
      "token-scope",
      "ref",
      "path",
      "transport",
    ]);
    expect(RefusalReason.safeParse("department").success).toBe(true);
    expect(RefusalReason.safeParse("scope").success).toBe(false);
  });

  test("ForbiddenDetails reads authorizeChange's and the access hook's details", () => {
    expect(ForbiddenDetails.parse({ reason: "token-scope", scope: "commit" })).toEqual({
      reason: "token-scope",
      scope: "commit",
    });
    // The access hook: a missing scope alone; the route's role: no details.
    expect(ForbiddenDetails.parse({ scope: "propose" })).toEqual({ scope: "propose" });
    expect(ForbiddenDetails.parse({})).toEqual({});
    // The edit routes add the refused paths; other fields are dropped.
    expect(
      ForbiddenDetails.parse({
        reason: "department",
        paths: ["departments/x/a.c4v"],
        message: "dropped",
      }),
    ).toEqual({ reason: "department", paths: ["departments/x/a.c4v"] });
    // ADR-0051: why no department approves the proposal.
    expect(ForbiddenDetails.parse({ reason: "role", expertsOnly: "content" })).toEqual({
      reason: "role",
      expertsOnly: "content",
    });
    // Unknown reasons and scopes break the contract.
    expect(ForbiddenDetails.safeParse({ reason: "something-new" }).success).toBe(false);
    expect(ForbiddenDetails.safeParse({ scope: "none" }).success).toBe(false);
    expect(ForbiddenDetails.safeParse({ paths: "catalog/a.c4v" }).success).toBe(false);
  });
});
