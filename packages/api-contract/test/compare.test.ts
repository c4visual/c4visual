import {
  CompareDiagramChange,
  CompareQuery,
  CompareResponse,
  diffChangeCount,
  ROUTES,
  type RouteDescriptor,
} from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";

// Comparing two refs: `GET /api/v1/compare?base=&head=&mode=`.

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const OTHER = "89abcdef0123456789abcdef0123456789abcdef";

describe("CompareQuery", () => {
  test("takes two refs or commit ids; the mode defaults to fork", () => {
    expect(CompareQuery.parse({ base: "main", head: "scenario/erp-2027" })).toEqual({
      base: "main",
      head: "scenario/erp-2027",
      mode: "fork",
    });
    expect(
      CompareQuery.parse({ base: "snapshot/ist-2026-q3", head: COMMIT, mode: "direct" }),
    ).toEqual({ base: "snapshot/ist-2026-q3", head: COMMIT, mode: "direct" });
    expect(CompareQuery.parse({ base: "proposal/7", head: "main" }).mode).toBe("fork");
  });

  test("refuses unknown refs, modes and fields, and a missing side", () => {
    for (const query of [
      { base: "feature", head: "main" },
      { base: "main", head: "refs/heads/main" },
      { base: "main", head: "main", mode: "merge" },
      { base: "main", head: "main", extra: "1" },
      { base: "main" },
      { head: "main" },
    ]) {
      expect(CompareQuery.safeParse(query).success, JSON.stringify(query)).toBe(false);
    }
  });
});

describe("CompareResponse", () => {
  const answer = {
    mode: "fork",
    base: { ref: "main", commit: COMMIT },
    head: { ref: "scenario/erp-2027", commit: OTHER },
    mergeBase: COMMIT,
    from: COMMIT,
    fromCommittedAt: "2026-11-02T09:30:00.000Z",
    diff: {
      added: [],
      removed: [],
      changed: [
        {
          key: "element:sap",
          kind: "system",
          fields: [{ type: "value", path: ["key"], before: "element:erp", after: "element:sap" }],
        },
      ],
    },
    diagrams: [],
    changeCount: 1,
    diagnosticsDelta: { introduced: [], resolved: [] },
    baseCommitsSinceFork: 2,
    names: { "element:sap": "SAP", "element:erp": "ERP" },
    parents: {},
    steps: {},
  } as const;

  test("carries both sides, the diff, its count, the findings delta and the banner count", () => {
    expect(CompareResponse.parse(answer)).toEqual(answer);
    expect(
      CompareResponse.parse({
        ...answer,
        mode: "direct",
        mergeBase: null,
        baseCommitsSinceFork: null,
      }),
    ).toMatchObject({ mergeBase: null, baseCommitsSinceFork: null });
  });

  test("refuses a missing diff, a negative count and a side without a commit", () => {
    const { diff: _, ...withoutDiff } = answer;
    expect(CompareResponse.safeParse(withoutDiff).success).toBe(false);
    expect(CompareResponse.safeParse({ ...answer, baseCommitsSinceFork: -1 }).success).toBe(false);
    expect(CompareResponse.safeParse({ ...answer, changeCount: 0.5 }).success).toBe(false);
    expect(CompareResponse.safeParse({ ...answer, head: { ref: "main" } }).success).toBe(false);
  });

  test("diffChangeCount counts every element once", () => {
    expect(diffChangeCount(answer.diff)).toBe(1);
    expect(diffChangeCount({ added: [1, 2], removed: [3], changed: [] })).toBe(3);
  });

  test("a value scale that differs counts too: a scale-only diff is not empty", () => {
    const propertyScales = [
      { property: "criticality", change: "changed", before: ["niedrig"], after: ["hoch"] },
    ];
    const scaleOnly = { added: [], removed: [], changed: [], propertyScales };
    expect(diffChangeCount(scaleOnly)).toBe(1);
    expect(diffChangeCount({ ...answer.diff, propertyScales })).toBe(2);
    const parsed = CompareResponse.parse({ ...answer, diff: scaleOnly, changeCount: 1 });
    expect(parsed.diff.propertyScales).toEqual(propertyScales);
  });
});

describe("the compare route", () => {
  test("a read for every role with the read scope", () => {
    const route: RouteDescriptor = ROUTES.compare;
    expect([route.method, route.path, route.role, route.tokenScope, route.status]).toEqual([
      "GET",
      "/api/v1/compare",
      "viewer",
      "read",
      200,
    ]);
    expect(route.request?.query).toBe(CompareQuery);
    expect(route.response).toBe(CompareResponse);
    expect(route.errors).toEqual(["ref_not_found", "unrelated_histories"]);
    expect(route.grantAware).toBeUndefined();
  });
});

test("diagram metadata requires a process and safe paths; missing/deleted/unsafe drawings stay explicit", () => {
  const available = {
    process: "process:order",
    bpmnFile: "departments/sales/flow.bpmn",
    comparison: "available",
    file: "modified",
  };
  expect(CompareDiagramChange.parse(available)).toEqual(available);
  expect(CompareDiagramChange.safeParse({ ...available, process: "element:erp" }).success).toBe(
    false,
  );
  expect(
    CompareDiagramChange.safeParse({ ...available, bpmnFile: "../outside.bpmn" }).success,
  ).toBe(false);
  expect(
    CompareDiagramChange.safeParse({ ...available, beforeBpmnFile: "../outside.bpmn" }).success,
  ).toBe(false);
  expect(CompareDiagramChange.safeParse({ ...available, file: "deleted" }).success).toBe(false);
  const unavailable = { process: "process:order", file: "deleted", comparison: "unavailable" };
  expect(CompareDiagramChange.parse(unavailable)).toEqual(unavailable);
});
