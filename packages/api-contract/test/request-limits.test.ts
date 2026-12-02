import {
  COLOUR_PROFILE_MAX_PROPERTIES,
  FILE_CHANGES_MAX,
  FileChangesShape,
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
