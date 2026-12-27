import {
  COMMIT_ORIGINS,
  CommitChangesRequest,
  CommitChangesResponse,
  type ParsedRequest,
  parseRequest,
  ROUTES,
  type RouteResponse,
} from "@c4visual/api-contract";
import type { ElementKey } from "@c4visual/model";
import { describe, expect, expectTypeOf, test } from "vitest";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

const BODY = {
  expectedParent: COMMIT,
  changes: { upsert: [{ path: "catalog/systems.c4v", content: "" }] },
  origin: "editor",
} as const;

function issuesOf(result: ReturnType<typeof parseRequest>): unknown[][] {
  if (result.success) return [];
  const { issues } = result.error.details as { issues: { part: string; path: unknown[] }[] };
  return issues.map((issue) => [issue.part, issue.path]);
}

describe("commitChanges", () => {
  test("is an Expert's POST onto a branch's commits, answering 201", () => {
    const route = ROUTES.commitChanges;
    expect([route.method, route.path, route.role, route.status]).toEqual([
      "POST",
      "/api/v1/refs/:ref/commits",
      "expert",
      201,
    ]);
    expect(route.errors).toEqual(
      expect.arrayContaining(["ref_not_found", "ref_changed", "invalid_changes", "compile_errors"]),
    );
  });

  test("takes main or a scenario, a change set on a parent, and an origin", () => {
    const parsed = parseRequest(ROUTES.commitChanges, {
      params: { ref: "scenario/erp-2027" },
      body: { ...BODY, renamedKeys: { "element:erp": "element:sap" }, message: " Rename " },
    });
    expect(parsed).toEqual({
      success: true,
      data: {
        params: { ref: "scenario/erp-2027" },
        query: undefined,
        body: {
          expectedParent: COMMIT,
          changes: { upsert: [{ path: "catalog/systems.c4v", content: "" }], delete: [] },
          message: "Rename",
          renamedKeys: { "element:erp": "element:sap" },
          origin: "editor",
        },
      },
    });
    // The first save onto a main that does not exist yet.
    expect(
      CommitChangesRequest.safeParse({ ...BODY, expectedParent: null, origin: "bpmn" }).success,
    ).toBe(true);
    expect(COMMIT_ORIGINS).toEqual(["editor", "bpmn", "form"]);
  });

  test("form is for the texts of documents alone, without anything a planner would have to vouch for", () => {
    const upsert = [{ path: "departments/lager/anleitungen/scan.md", content: "# Scan\n" }];
    const text = { ...BODY, changes: { upsert }, origin: "form" };
    expect(CommitChangesRequest.safeParse(text).success).toBe(true);
    for (const more of [
      { changes: { upsert: [...upsert, ...BODY.changes.upsert] } },
      { changes: { upsert, delete: ["catalog/alt.md"] } },
      { renamedKeys: { "element:erp": "element:sap" } },
      { movedPaths: { "catalog/a.md": "catalog/b.md" } },
    ]) {
      const request = { params: { ref: "main" }, body: { ...text, ...more } };
      expect(issuesOf(parseRequest(ROUTES.commitChanges, request))).toEqual([["body", ["origin"]]]);
    }
  });

  test("takes the editor's recorded moves; the handler checks them", () => {
    const movedPaths = { "catalog/systems.c4v": "catalog/it/systems.c4v" };
    const parsed = CommitChangesRequest.parse({ ...BODY, movedPaths });
    expect(parsed.movedPaths).toEqual(movedPaths);
    expect(CommitChangesRequest.parse(BODY).movedPaths).toBeUndefined();
    // Paths are the handler's (`movedPathsProblem`: `invalid_changes`), not the schema's.
    expect(CommitChangesRequest.safeParse({ ...BODY, movedPaths: { "../x": "y" } }).success).toBe(
      true,
    );
    expect(CommitChangesRequest.safeParse({ ...BODY, movedPaths: { a: 1 } }).success).toBe(false);
    expectTypeOf<ParsedRequest<typeof ROUTES.commitChanges>["body"]["movedPaths"]>().toEqualTypeOf<
      Record<string, string> | undefined
    >();
  });

  test("refuses proposal refs, tags, other origins, bad keys and unknown fields", () => {
    expect(
      issuesOf(
        parseRequest(ROUTES.commitChanges, {
          params: { ref: "proposal/7" },
          body: { ...BODY, origin: "upload", renamedKeys: { erp: "element:sap" }, extra: 1 },
        }),
      ),
    ).toEqual([
      ["params", ["ref"]],
      ["body", ["renamedKeys", "erp"]],
      ["body", ["origin"]],
      ["body", []],
    ]);
    expect(
      issuesOf(
        parseRequest(ROUTES.commitChanges, {
          params: { ref: "snapshot/ist-2026-q4" },
          body: { ...BODY, expectedParent: undefined },
        }),
      ),
    ).toEqual([
      ["params", ["ref"]],
      ["body", ["expectedParent"]],
    ]);
  });

  test("answers the commit and its files", () => {
    const answer = {
      ref: "main",
      commit: COMMIT,
      files: [
        { path: "catalog/new.c4v", change: "added" },
        { path: "catalog/old.c4v", change: "deleted" },
      ],
    };
    expect(CommitChangesResponse.parse(answer)).toEqual(answer);
    expect(
      CommitChangesResponse.safeParse({ ...answer, files: [{ path: "x", change: "unchanged" }] })
        .success,
    ).toBe(false);
    expectTypeOf<RouteResponse<typeof ROUTES.commitChanges>["files"]>().toEqualTypeOf<
      { path: string; change: "added" | "modified" | "deleted" }[]
    >();
    expectTypeOf<ParsedRequest<typeof ROUTES.commitChanges>["body"]["renamedKeys"]>().toEqualTypeOf<
      Record<ElementKey, ElementKey> | undefined
    >();
  });
});
