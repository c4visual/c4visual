import {
  COLOUR_PROFILE_MAX_PROPERTIES,
  EDIT_LIMITS,
  FILE_CHANGES_MAX,
  FileChangesShape,
  fileListsTooLarge,
  hasFileLists,
  MovedPathsSchema,
  ProfileColours,
  parseRequest,
  REQUEST_ISSUES_MAX,
  REQUEST_VALUES_MAX,
  RefreshProposalRequest,
  RenamedKeysSchema,
  ROUTES,
  UploadRequest,
} from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";

// A request's validation stays bounded: a part with more values than `REQUEST_VALUES_MAX` is
// refused before its schema runs, each list of a change set has a size bound that zod checks
// before it reads the items, and an answer carries at most `REQUEST_ISSUES_MAX` issues.

const ref = { ref: "main" };

describe("values per request part", () => {
  test("a part with more values than the budget is refused before its schema runs", () => {
    const files = new Array<number>(REQUEST_VALUES_MAX).fill(0);
    const parsed = parseRequest(ROUTES.stageUpload, {
      params: ref,
      body: { kind: "files", files },
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error).toEqual({
      code: "bad_request",
      message: "Invalid request",
      details: {
        issues: [{ part: "body", path: [], message: `More than ${REQUEST_VALUES_MAX} values` }],
      },
    });
  });

  test("nested values count too", () => {
    const deep = new Array(1000).fill(new Array(REQUEST_VALUES_MAX / 1000).fill("x"));
    const parsed = parseRequest(ROUTES.stageUpload, {
      params: ref,
      body: { kind: "files", files: deep },
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(parsed.error.details).toMatchObject({ issues: [{ path: [] }] });
  });

  test("the largest upload the server can be configured for fits the budget", () => {
    const files = Array.from({ length: FILE_CHANGES_MAX }, (_, index) => ({
      path: `catalog/s${index}.c4v`,
      content: "",
    }));
    const parsed = parseRequest(ROUTES.stageUpload, {
      params: ref,
      body: { kind: "files", files },
    });
    expect(parsed.success).toBe(true);
  });
});

describe("issues per answer", () => {
  test("at most REQUEST_ISSUES_MAX issues, with the total in issueCount", () => {
    const files = new Array<number>(1000).fill(0);
    const parsed = parseRequest(ROUTES.stageUpload, {
      params: ref,
      body: { kind: "files", files },
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    const details = parsed.error.details as { issues: unknown[]; issueCount?: number };
    expect(details.issues).toHaveLength(REQUEST_ISSUES_MAX);
    expect(details.issueCount).toBe(1000);
  });

  test("a short list of issues has no issueCount", () => {
    const parsed = parseRequest(ROUTES.stageUpload, { params: ref, body: { kind: "files" } });
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(parsed.error.details).not.toHaveProperty("issueCount");
  });
});

describe("list and record bounds", () => {
  const over = FILE_CHANGES_MAX + 1;

  test("a change set's lists, an upload's files and the resolutions", () => {
    const zeros = new Array<number>(over).fill(0);
    for (const result of [
      FileChangesShape.safeParse({ upsert: zeros }),
      FileChangesShape.safeParse({ delete: zeros }),
      UploadRequest.safeParse({ kind: "files", files: zeros }),
      RefreshProposalRequest.safeParse({
        expectedHead: "a".repeat(40),
        expectedTargetHead: "b".repeat(40),
        resolutions: zeros,
      }),
    ]) {
      // One issue for the size, none per item: the items were never read.
      expect(result.error?.issues).toHaveLength(1);
    }
    expect(
      FileChangesShape.safeParse({ delete: new Array(FILE_CHANGES_MAX).fill("a.c4v") }).success,
    ).toBe(true);
  });

  test("renamed keys and moved paths: the entry count is checked before the entries", () => {
    const entries = (count: number, value: unknown) =>
      Object.fromEntries(Array.from({ length: count }, (_, index) => [`k${index}`, value]));
    expect(RenamedKeysSchema.safeParse(entries(over, 0)).error?.issues).toHaveLength(1);
    expect(MovedPathsSchema.safeParse(entries(over, 0)).error?.issues).toHaveLength(1);
    expect(MovedPathsSchema.safeParse(entries(10, "b.c4v")).success).toBe(true);
    expect(RenamedKeysSchema.safeParse({ "element:a": "element:b" }).success).toBe(true);
    // Not an object at all: the record's own message.
    expect(MovedPathsSchema.safeParse([]).success).toBe(false);
  });

  test("a colour profile's properties are counted before they are read", () => {
    const properties = Object.fromEntries(
      Array.from({ length: COLOUR_PROFILE_MAX_PROPERTIES + 1 }, (_, index) => [`p${index}`, 0]),
    );
    expect(ProfileColours.safeParse(properties).error?.issues).toHaveLength(1);
    expect(ProfileColours.safeParse({ hosting: { saas: "blue" } }).success).toBe(true);
  });
});

describe("fileListsTooLarge", () => {
  const limits = { maxBytes: 1024, maxFiles: FILE_CHANGES_MAX };
  const details = { limit: "maxFiles", maxBytes: 1024, maxFiles: FILE_CHANGES_MAX };
  const changeSet = {
    code: "payload_too_large",
    message: `The change set exceeds ${FILE_CHANGES_MAX} files`,
    details,
  };
  /** A list of `length` entries that throws when an entry is read: only its length may be. */
  const unread = (length: number) =>
    new Proxy(new Array(length), {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/.test(key)) throw new Error(`entry ${key} read`);
        return Reflect.get(target, key, receiver);
      },
    });
  const half = FILE_CHANGES_MAX / 2;

  test("upserts plus deletes count against maxFiles, read by their lengths", () => {
    // A move of every file: each list within FILE_CHANGES_MAX, both together over the limit.
    const move = { upsert: unread(FILE_CHANGES_MAX), delete: unread(FILE_CHANGES_MAX) };
    expect(fileListsTooLarge(ROUTES.commitChanges, { changes: move }, limits)).toEqual(changeSet);
    const over = { upsert: unread(half), delete: unread(half + 1) };
    expect(fileListsTooLarge(ROUTES.commitChanges, { changes: over }, limits)).toEqual(changeSet);
    const within = { upsert: unread(half), delete: unread(half) };
    expect(fileListsTooLarge(ROUTES.commitChanges, { changes: within }, limits)).toBeUndefined();
  });

  test("only the lists the route's schema defines for the body's type count", () => {
    const many = { upsert: unread(FILE_CHANGES_MAX + 1) };
    const one = { upsert: [{ path: "catalog/a.c4v", content: "" }] };
    // A key the route's schema does not take never counts (the schema refuses it as unknown).
    for (const [route, body] of [
      [ROUTES.commitChanges, { changes: one, files: unread(FILE_CHANGES_MAX + 1) }],
      [ROUTES.commitChanges, { changes: one, extraChanges: many }],
      [ROUTES.previewEdits, { operations: [], changes: many }],
      [ROUTES.createProposal, { changes: one, extraChanges: many }],
      [ROUTES.createProposal, { source: "operations", changes: many }],
      // An unknown body type counts nothing: the schema refuses it first (400).
      [ROUTES.createProposal, { source: "bogus", changes: many, extraChanges: many }],
      [ROUTES.commitToProposal, { source: 1, changes: many }],
      [ROUTES.stageUpload, { kind: "zip", data: "", files: unread(FILE_CHANGES_MAX + 1) }],
    ] as const) {
      expect(fileListsTooLarge(route, body, limits), route.path).toBeUndefined();
    }
    for (const [route, body] of [
      [ROUTES.createProposal, { changes: many }],
      [ROUTES.createAndMergeProposal, { changes: many }],
      [ROUTES.createAndMergeProposal, { source: "operations", extraChanges: many }],
      [ROUTES.createProposal, { source: "changes", changes: many }],
      [ROUTES.createProposal, { source: "operations", extraChanges: many }],
      [ROUTES.commitToProposal, { changes: many }],
      [ROUTES.commitToProposal, { source: "operations", extraChanges: many }],
      [ROUTES.previewEdits, { extraChanges: many }],
      [ROUTES.commitEdits, { extraChanges: many }],
    ] as const) {
      expect(fileListsTooLarge(route, body, limits), route.path).toEqual(changeSet);
    }
    const upload = { kind: "files", files: unread(FILE_CHANGES_MAX + 1) };
    expect(fileListsTooLarge(ROUTES.stageUpload, upload, limits)).toEqual({
      code: "payload_too_large",
      message: `The upload exceeds ${FILE_CHANGES_MAX} files`,
      details,
    });
  });

  test("routes without file lists and bodies of another shape", () => {
    expect(hasFileLists(ROUTES.commitChanges)).toBe(true);
    expect(hasFileLists(ROUTES.declineProposal)).toBe(false);
    expect(fileListsTooLarge(ROUTES.declineProposal, { changes: unreadMany() }, limits)).toBe(
      undefined,
    );
    for (const body of [null, undefined, "x", [], { changes: "x" }, { changes: { upsert: 1 } }]) {
      expect(fileListsTooLarge(ROUTES.commitChanges, body, limits)).toBeUndefined();
    }
    function unreadMany() {
      return { upsert: unread(FILE_CHANGES_MAX + 1) };
    }
  });
});

describe("the largest valid change set fits the value budget", () => {
  const upserts = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ path: `catalog/s${index}.c4v`, content: "" }));
  const renamed = Object.fromEntries(
    Array.from({ length: FILE_CHANGES_MAX }, (_, index) => [
      `element:a${index}`,
      `element:b${index}`,
    ]),
  );
  const head = {
    expectedParent: "a".repeat(40),
    origin: "editor" as const,
    message: "Viele Dateien",
  };

  test("maxFiles upserts with the most renamed keys", () => {
    const body = { ...head, changes: { upsert: upserts(FILE_CHANGES_MAX) }, renamedKeys: renamed };
    const parsed = parseRequest(ROUTES.commitChanges, { params: { ref: "main" }, body });
    expect(parsed.success).toBe(true);
  });

  test("a move of half the files, each recorded, with the most renamed keys", () => {
    const moved = upserts(half());
    const body = {
      ...head,
      changes: { upsert: moved, delete: moved.map((file) => `catalog/old/${file.path}`) },
      movedPaths: Object.fromEntries(moved.map((file) => [`catalog/old/${file.path}`, file.path])),
      renamedKeys: renamed,
    };
    const parsed = parseRequest(ROUTES.commitChanges, { params: { ref: "main" }, body });
    expect(parsed.success).toBe(true);
  });

  test("a full batch of operations with maxFiles generated files", () => {
    const operations = Array.from({ length: EDIT_LIMITS.operations }, (_, index) => ({
      op: "ensureDepartment",
      department: `org:d${index}`,
      name: `D${index}`,
    }));
    const body = { operations, extraChanges: { upsert: upserts(FILE_CHANGES_MAX) } };
    const parsed = parseRequest(ROUTES.previewEdits, { params: { ref: "main" }, body });
    expect(parsed.success).toBe(true);
  });

  function half() {
    return FILE_CHANGES_MAX / 2;
  }
});
