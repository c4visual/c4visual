import { ProposalReview, UploadPreview } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";

const review = {
  number: 1,
  status: "open",
  head: "a".repeat(40),
  targetHead: "b".repeat(40),
  mergeBase: "b".repeat(40),
  stale: false,
  mergeable: true,
  conflicts: [],
  compared: "merge",
  from: "b".repeat(40),
  files: [],
  diff: { added: [], removed: [], changed: [] },
  diagnostics: { introduced: [], resolved: [] },
  names: {},
  parents: {},
  steps: {},
  canMerge: true,
};
const additions = {
  items: [
    {
      key: "role:vertrieb.sales",
      fields: [
        { path: ["count"], value: 17 },
        { path: ["uses"], value: [{ target: "element:erp", purpose: "Angebote pflegen" }] },
      ],
      truncated: false,
    },
  ],
  truncated: false,
};

describe("review-only added element snapshots", () => {
  test("appends the snapshot without requiring it on older review payloads", () => {
    expect(ProposalReview.parse(review)).toEqual(review);
    expect(ProposalReview.parse({ ...review, addedElements: additions })).toEqual({
      ...review,
      addedElements: additions,
    });
  });
  test.each([
    { ...additions, secret: "not a contract field" },
    { ...additions, items: [{ ...additions.items[0], fields: [{ path: [], value: "bad" }] }] },
    {
      ...additions,
      items: [{ ...additions.items[0], fields: [{ path: ["count"], value: null }] }],
    },
    {
      ...additions,
      items: [
        { ...additions.items[0], fields: [{ path: ["description"], value: "x".repeat(9000) }] },
      ],
    },
    { ...additions, items: Array.from({ length: 101 }, () => additions.items[0]) },
    {
      ...additions,
      items: [
        {
          ...additions.items[0],
          fields: [
            { path: ["relationships"], value: [{ provenance: { file: "secret.c4v", range: {} } }] },
          ],
        },
      ],
    },
  ])("rejects invalid, unbounded or provenance-bearing snapshot carriers", (addedElements) => {
    expect(ProposalReview.safeParse({ ...review, addedElements }).success).toBe(false);
  });
});

describe("the same snapshots in the upload preview", () => {
  const preview = {
    id: "u_9f2c4e1a7b3d",
    ref: "main",
    baseCommit: null,
    expiresAt: "2026-11-04T19:40:53.000Z",
    files: [{ path: "departments/vertrieb/vertrieb.c4v", change: "added" }],
    ignored: [],
    diagnostics: [],
    introduced: [],
    delta: { introduced: [], resolved: [] },
    elements: { added: ["role:vertrieb.sales"], removed: [], changed: [] },
    diff: {
      added: [{ key: "role:vertrieb.sales", kind: "role", department: "org:vertrieb" }],
      removed: [],
      changed: [],
    },
    names: {},
    parents: {},
    steps: {},
    canCommit: true,
  };
  test("carries the bounded snapshots, optional for an older server's preview", () => {
    expect(UploadPreview.parse(preview)).toEqual(preview);
    expect(UploadPreview.parse({ ...preview, addedElements: additions })).toEqual({
      ...preview,
      addedElements: additions,
    });
  });
  test("refuses the carriers the review refuses: unbounded or with provenance", () => {
    for (const addedElements of [
      { ...additions, items: Array.from({ length: 101 }, () => additions.items[0]) },
      {
        ...additions,
        items: [
          {
            ...additions.items[0],
            fields: [{ path: ["uses"], value: [{ provenance: { file: "a.c4v", range: {} } }] }],
          },
        ],
      },
    ]) {
      expect(UploadPreview.safeParse({ ...preview, addedElements }).success).toBe(false);
    }
  });
});
