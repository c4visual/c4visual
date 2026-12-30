import { describe, expect, test } from "vitest";
import {
  DEMO_REFS_REFUSAL_REASONS,
  DEMO_REFUSAL_REASONS,
  DemoRefsRefusedDetails,
  DemoRefusedDetails,
  EditableRef,
  RefsResponse,
  ROUTES,
  ScenarioSource,
  SnapshotSource,
  UploadRef,
  WritableRef,
} from "../src/index";

// The demo company: `POST /api/v1/admin/demo` on an empty repository.

describe("demo load contract", () => {
  test("admins only, with the commit scope; no input; answers the ref list", () => {
    expect(ROUTES.loadDemo).toEqual({
      method: "POST",
      path: "/api/v1/admin/demo",
      role: "admin",
      tokenScope: "commit",
      once: true,
      status: 201,
      response: RefsResponse,
      errors: [
        "conflict",
        "ref_changed",
        "compile_errors",
        "invalid_upload",
        "payload_too_large",
        "picture_store_full",
        "ref_not_found",
      ],
    });
    expect("request" in ROUTES.loadDemo).toBe(false);
  });

  test("a refusal names one of two reasons", () => {
    expect(DEMO_REFUSAL_REASONS).toEqual(["not-empty", "mirror-configured"]);
    for (const reason of DEMO_REFUSAL_REASONS) {
      expect(DemoRefusedDetails.parse({ reason })).toEqual({ reason });
    }
    expect(DemoRefusedDetails.safeParse({ reason: "loading" }).success).toBe(false);
    expect(DemoRefusedDetails.safeParse({ reason: "not-empty", ref: "main" }).success).toBe(false);
  });
});

// The demo beside real data (ADR-0035): read-only refs `refs/demo/<slug>`.
describe("demo refs contract", () => {
  test("admins only, with the commit scope; no input; answers the ref list", () => {
    expect(ROUTES.loadDemoRefs).toEqual({
      method: "POST",
      path: "/api/v1/admin/demo-refs",
      role: "admin",
      tokenScope: "commit",
      once: true,
      status: 201,
      response: RefsResponse,
      errors: ["conflict", "picture_store_full"],
    });
    expect("request" in ROUTES.loadDemoRefs).toBe(false);
  });

  test("a refusal names its reason: the demo is present, or the repository is empty", () => {
    expect(DEMO_REFS_REFUSAL_REASONS).toEqual(["demo-present", "empty"]);
    expect(DemoRefsRefusedDetails.parse({ reason: "empty" })).toEqual({ reason: "empty" });
    expect(DemoRefsRefusedDetails.parse({ reason: "demo-present" })).toEqual({
      reason: "demo-present",
    });
    expect(DemoRefsRefusedDetails.safeParse({ reason: "not-empty" }).success).toBe(false);
  });

  test("a demo ref is listed but no write takes it as a target or a source", () => {
    expect(
      RefsResponse.parse({
        refs: [
          {
            name: "demo/main",
            kind: "demo",
            commit: "a".repeat(40),
            committedAt: "2026-11-14T08:00:00.000Z",
            author: "Demo",
          },
        ],
      }).refs[0]?.kind,
    ).toBe("demo");
    for (const schema of [EditableRef, UploadRef, WritableRef, ScenarioSource, SnapshotSource]) {
      expect(schema.safeParse("demo/main").success).toBe(false);
    }
  });
});
