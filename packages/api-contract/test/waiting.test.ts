import { describe, expect, test } from "vitest";
import {
  parseRequest,
  ROUTES,
  routeUrl,
  WAITING_KINDS,
  WaitingEntry,
  WaitingQuery,
  WaitingResponse,
} from "../src/index";

describe("what waits (#573)", () => {
  test("one shape for every kind, also for one that belongs to no version", () => {
    expect(WaitingEntry.options.map((option) => option.shape.kind.value)).toEqual([
      ...WAITING_KINDS,
    ]);
    for (const option of WaitingEntry.options) {
      expect(option.shape.ref.safeParse(null).success).toBe(true);
      expect(option.shape.department.safeParse(null).success).toBe(true);
    }
  });

  test("asks for a department or the Experts, in main or a scenario", () => {
    expect(WaitingQuery.parse({ for: "org:lager" })).toEqual({ for: "org:lager" });
    expect(WaitingQuery.parse({ for: "experts" })).toEqual({ for: "experts" });
    for (const value of [{}, { for: "lager" }, { for: "org:lager", more: 1 }]) {
      expect(WaitingQuery.safeParse(value).success).toBe(false);
    }
    expect(
      routeUrl(ROUTES.waiting, { params: { ref: "scenario/erp" }, query: { for: "experts" } }),
    ).toBe("/api/v1/refs/scenario%2Ferp/waiting?for=experts");
    for (const ref of ["proposal/7", "snapshot/alt", "a".repeat(40)]) {
      expect(parseRequest(ROUTES.waitingCount, { params: { ref } }).success).toBe(false);
    }
  });

  test("an answer without anything", () => {
    const empty = {
      commit: "a".repeat(40),
      entries: [],
      unconfirmed: { count: 0, changed: 0, places: [] },
      elsewhere: [],
      unread: [],
      complete: true,
    };
    expect(WaitingResponse.parse(empty)).toEqual(empty);
    // The page of a newer version, still open after the server went back to an older one.
    const { unread: _, ...older } = empty;
    expect(WaitingResponse.parse(older)).toEqual(empty);
  });
});
