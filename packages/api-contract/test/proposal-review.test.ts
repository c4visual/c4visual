import {
  MERGE_CONFLICT_KINDS,
  ProposalReview,
  parseRequest,
  REVIEW_COMPARISONS,
  ROUTES,
  type RouteResponse,
  routeUrl,
} from "@c4visual/api-contract";
import { describe, expect, expectTypeOf, test } from "vitest";

const HEAD = "0123456789abcdef0123456789abcdef01234567";
const TARGET = "89abcdef0123456789abcdef0123456789abcdef";
const BASE = "fedcba9876543210fedcba9876543210fedcba98";

const review = {
  number: 7,
  status: "open",
  head: HEAD,
  targetHead: TARGET,
  mergeBase: BASE,
  stale: true,
  mergeable: true,
  conflicts: [],
  compared: "merge",
  from: TARGET,
  files: [{ path: "departments/vertrieb/vertrieb.c4v", change: "modified" }],
  diff: { added: [], removed: [], changed: [] },
  diagnostics: { introduced: [], resolved: [] },
  names: { "element:vertrieb": "Vertrieb" },
  parents: {},
  steps: {},
  canMerge: true,
} as const;

describe("ProposalReview", () => {
  test("optional raw text paths are distinct from semantic merge paths and retain path/change validation", () => {
    const textFiles = [{ path: "departments/vertrieb/original.c4v", change: "modified" }];
    expect(ProposalReview.parse({ ...review, textFiles }).textFiles).toEqual(textFiles);
    expect(ProposalReview.parse(review).textFiles).toBeUndefined();
    for (const file of [
      { path: "../secret.c4v", change: "modified" },
      { path: "catalog/a.c4v", change: "unchanged" },
    ]) {
      expect(ProposalReview.safeParse({ ...review, textFiles: [file] }).success).toBe(false);
    }
  });
  test("parses a clean, a conflicted and a closed review", () => {
    expect(ProposalReview.parse(review)).toEqual(review);
    const conflicted = {
      ...review,
      mergeable: false,
      canMerge: false,
      compared: "head",
      from: BASE,
      conflicts: [{ path: "departments/vertrieb/o2c.bpmn", kind: "content" }],
    };
    expect(ProposalReview.parse(conflicted)).toEqual(conflicted);
    const closed = {
      ...review,
      status: "merged",
      targetHead: null,
      mergeBase: null,
      stale: false,
      mergeable: false,
      canMerge: false,
      compared: "merged",
      from: null,
    };
    expect(ProposalReview.parse(closed)).toEqual(closed);
  });

  test("refuses unknown comparisons, conflict kinds and unsafe paths", () => {
    expect(ProposalReview.safeParse({ ...review, compared: "rebase" }).success).toBe(false);
    for (const conflict of [
      { path: "a.c4v", kind: "both-modified" },
      { path: "../a.c4v", kind: "content" },
    ]) {
      expect(ProposalReview.safeParse({ ...review, conflicts: [conflict] }).success).toBe(false);
    }
    expect(
      ProposalReview.safeParse({ ...review, files: [{ path: "a.c4v", change: "unchanged" }] })
        .success,
    ).toBe(false);
  });

  test("the comparisons and the conflict kinds of git merge-tree", () => {
    expect(REVIEW_COMPARISONS).toEqual(["merge", "head", "merged"]);
    // The workspace's `MergeConflictKind`; the server passes it on (a type error there if it grows).
    expect(MERGE_CONFLICT_KINDS).toEqual([
      "content",
      "add-add",
      "modify-delete",
      "file-directory",
      "rename",
      "other",
    ]);
  });
});

describe("proposalReview route", () => {
  test("GET /api/v1/proposals/:number/review: viewer, read, grantAware", () => {
    const route = ROUTES.proposalReview;
    expect([route.method, route.path, route.role, route.tokenScope, route.status]).toEqual([
      "GET",
      "/api/v1/proposals/:number/review",
      "viewer",
      "read",
      200,
    ]);
    expect(route.grantAware).toBe(true);
    // A head commit gone after a partial restore is declared, not a 500.
    expect(route.errors).toEqual(["proposal_not_found", "proposal_head_missing"]);
    expect(routeUrl(route, { params: { number: 7 } })).toBe("/api/v1/proposals/7/review");
    const parsed = parseRequest(route, { params: { number: "7" }, query: {}, body: undefined });
    expect(parsed.success && parsed.data.params.number).toBe(7);
    expectTypeOf<RouteResponse<typeof route>>().toEqualTypeOf<ProposalReview>();
  });
});
