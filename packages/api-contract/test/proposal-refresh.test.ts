import {
  API_ERROR_STATUS,
  CONFLICT_FILE_TYPES,
  hasConflictMarkers,
  INVALID_RESOLUTION_REASONS,
  InvalidResolutionDetails,
  PreviewRefreshRequest,
  ProposalConflicts,
  parseRequest,
  RefreshPreview,
  RefreshProposalRequest,
  RefreshProposalResponse,
  ROUTES,
  routeUrl,
} from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";

const HEAD = "0123456789abcdef0123456789abcdef01234567";
const TARGET = "89abcdef0123456789abcdef0123456789abcdef";
const BASE = "fedcba9876543210fedcba9876543210fedcba98";
const PATH = "departments/vertrieb/vertrieb.c4v";

describe("RefreshProposalRequest", () => {
  test("takes both heads and, optionally, one resolution per path: a side or an edited text", () => {
    const clean = { expectedHead: HEAD, expectedTargetHead: TARGET };
    expect(RefreshProposalRequest.parse(clean)).toEqual(clean);
    const resolved = {
      ...clean,
      resolutions: [
        { path: PATH, take: "proposal" },
        { path: "departments/vertrieb/o2c.bpmn", take: "target" },
        { path: "catalog/systems.c4v", content: 'system erp "ERP" {\n}\n' },
      ],
    };
    expect(RefreshProposalRequest.parse(resolved)).toEqual(resolved);
  });

  test("refuses an empty list, unknown sides, both a side and a text, unsafe paths, extra keys", () => {
    const heads = { expectedHead: HEAD, expectedTargetHead: TARGET };
    for (const body of [
      { ...heads, resolutions: [] },
      { ...heads, resolutions: [{ path: PATH, take: "ours" }] },
      { ...heads, resolutions: [{ path: PATH, take: "proposal", content: "x" }] },
      { ...heads, resolutions: [{ path: "../etc/passwd", take: "target" }] },
      { ...heads, resolutions: [{ path: PATH }] },
      { ...heads, message: "no messages" },
      { expectedHead: HEAD },
    ]) {
      expect(RefreshProposalRequest.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });
});

describe("refresh route and answers", () => {
  test("refreshProposal: keyuser, the propose scope, the proposal's errors and invalid_resolution", () => {
    const route = ROUTES.refreshProposal;
    expect([route.method, route.path, route.role, route.tokenScope, route.status]).toEqual([
      "POST",
      "/api/v1/proposals/:number/refresh",
      "keyuser",
      "propose",
      200,
    ]);
    expect(route.errors).toEqual(
      expect.arrayContaining([
        "proposal_not_open",
        "proposal_changed",
        "ref_changed",
        "merge_conflict",
        "invalid_resolution",
        "compile_errors",
        "invalid_changes",
        "proposal_head_missing",
      ]),
    );
    expect(API_ERROR_STATUS.invalid_resolution).toBe(422);
    expect(routeUrl(route, { params: { number: 7 } })).toBe("/api/v1/proposals/7/refresh");
    const parsed = parseRequest(route, {
      params: { number: "7" },
      body: { expectedHead: HEAD, expectedTargetHead: TARGET },
    });
    expect(parsed.success && parsed.data.params.number).toBe(7);
  });

  test("previewRefresh: the refresh's body and checks, the read scope, no compile_errors", () => {
    const route = ROUTES.previewRefresh;
    expect([route.method, route.path, route.role, route.tokenScope, route.status]).toEqual([
      "POST",
      "/api/v1/proposals/:number/refresh/preview",
      "keyuser",
      "read",
      200,
    ]);
    // The verdict is the answer, never a refusal; every other refusal is the refresh's.
    expect(route.errors).not.toContain("compile_errors");
    expect([...route.errors, "compile_errors"].sort()).toEqual(
      [...ROUTES.refreshProposal.errors].sort(),
    );
    expect(PreviewRefreshRequest).toBe(RefreshProposalRequest);
    expect(routeUrl(route, { params: { number: 7 } })).toBe("/api/v1/proposals/7/refresh/preview");
    const parsed = parseRequest(route, {
      params: { number: "7" },
      body: {
        expectedHead: HEAD,
        expectedTargetHead: TARGET,
        resolutions: [{ path: PATH, take: "target" }],
      },
    });
    expect(parsed.success && parsed.data.body.resolutions).toEqual([
      { path: PATH, take: "target" },
    ]);
  });

  test("RefreshPreview: the delta, the blocking errors, names and the verdict", () => {
    const error = {
      code: "C4V-REF-001",
      severity: "error",
      source: {
        file: PATH,
        range: { start: { line: 2, character: 7 }, end: { line: 2, character: 10 } },
      },
      target: "org:vertrieb",
      params: { name: "crm" },
    };
    const preview = {
      number: 7,
      head: HEAD,
      targetHead: TARGET,
      introduced: [error],
      resolved: [],
      introducedErrors: [error],
      names: { "org:vertrieb": "Vertrieb" },
      parents: {},
      steps: {},
      canRefresh: false,
    };
    expect(RefreshPreview.parse(preview)).toEqual(preview);
    const { canRefresh: _, ...withoutVerdict } = preview;
    expect(RefreshPreview.safeParse(withoutVerdict).success).toBe(false);
    // The files the blocking errors point to: the merge result's and the target's text.
    const editable = [{ path: PATH, merged: "department vertrieb {}\n", target: null }];
    expect(RefreshPreview.parse({ ...preview, editable })).toEqual({ ...preview, editable });
    expect(
      RefreshPreview.safeParse({ ...preview, editable: [{ path: PATH, target: null }] }).success,
    ).toBe(false);
    expect(
      RefreshPreview.safeParse({ ...preview, editable: [{ ...editable[0], path: "../x.c4v" }] })
        .success,
    ).toBe(false);
  });

  test("an edited text may name a non-conflicted path: same shape, refused as not-in-merge", () => {
    const edits = {
      expectedHead: HEAD,
      expectedTargetHead: TARGET,
      resolutions: [{ path: "catalog/systems.c4v", content: "system erp {}\n" }],
    };
    expect(RefreshProposalRequest.parse(edits)).toEqual(edits);
    expect(INVALID_RESOLUTION_REASONS).toContain("not-in-merge");
    expect(INVALID_RESOLUTION_REASONS.indexOf("not-in-merge")).toBe(
      INVALID_RESOLUTION_REASONS.length - 1,
    );
  });

  test("proposalConflicts: every role reads, grantAware", () => {
    const route = ROUTES.proposalConflicts;
    expect([route.method, route.path, route.role, route.tokenScope, route.grantAware]).toEqual([
      "GET",
      "/api/v1/proposals/:number/conflicts",
      "viewer",
      "read",
      true,
    ]);
  });

  test("proposalConflicts declares every code the conflicts read throws", () => {
    // ProposalService.conflicts: proposal_changed when the branch of an open proposal is gone,
    // proposal_head_missing when its head commit is gone too (a partial restore).
    expect(ROUTES.proposalConflicts.errors).toEqual([
      "proposal_not_found",
      "proposal_not_open",
      "proposal_changed",
      "ref_not_found",
      "proposal_head_missing",
    ]);
  });

  test("parses the answers and the resolution refusals", () => {
    const summary = {
      number: 7,
      ref: "proposal/7",
      title: "Vertrieb",
      status: "open",
      origin: "form",
      target: "main",
      departments: ["org:vertrieb"],
      touchesCatalog: false,
      createdBy: { id: "u1", displayName: "Vera" },
      createdAt: "2026-11-06T10:00:00.000Z",
      updatedAt: "2026-11-06T10:00:00.000Z",
      head: HEAD,
      base: TARGET,
      stale: false,
      commentCount: 0,
    };
    const refreshed = { proposal: summary, commit: HEAD };
    expect(RefreshProposalResponse.parse(refreshed)).toEqual(refreshed);
    const conflicts = {
      number: 7,
      head: HEAD,
      targetHead: TARGET,
      mergeBase: BASE,
      conflicts: [
        {
          path: PATH,
          kind: "content",
          wholeFile: false,
          base: "a\n",
          proposal: "b\n",
          target: "c\n",
          files: { base: "text", proposal: "text", target: "text" },
          marked: `<<<<<<< ${HEAD}\nb\n=======\nc\n>>>>>>> ${TARGET}\n`,
        },
        {
          path: "departments/vertrieb/o2c.bpmn",
          kind: "modify-delete",
          wholeFile: true,
          base: "<x/>",
          proposal: null,
          target: "<y/>",
          files: { base: "text", proposal: "none", target: "text" },
          marked: null,
        },
        {
          // A binary file and a symlink have no text, and are no deletion either.
          path: "docs/logo.png",
          kind: "other",
          wholeFile: false,
          base: null,
          proposal: null,
          target: null,
          files: { base: "none", proposal: "binary", target: "symlink" },
          marked: null,
        },
      ],
      proposalOnly: ["departments/vertrieb/notes.c4v"],
      bothChanged: ["catalog/systems.c4v"],
      targetOnly: ["departments/einkauf/einkauf.c4v"],
    };
    expect(ProposalConflicts.parse(conflicts)).toEqual(conflicts);
    expect(
      ProposalConflicts.parse({
        ...conflicts,
        mergeBase: null,
        conflicts: [],
        proposalOnly: [],
        bothChanged: [],
        targetOnly: [],
      }),
    ).toBeTruthy();
    // Each side's paths are safe relative paths, and every list is required.
    for (const field of ["proposalOnly", "bothChanged", "targetOnly"] as const) {
      expect(ProposalConflicts.safeParse({ ...conflicts, [field]: ["../x.c4v"] }).success).toBe(
        false,
      );
      const { [field]: _, ...without } = conflicts;
      expect(ProposalConflicts.safeParse(without).success).toBe(false);
    }
    // Every side's file type is required and one of CONFLICT_FILE_TYPES.
    const [first] = conflicts.conflicts;
    expect(
      ProposalConflicts.safeParse({
        ...conflicts,
        conflicts: [{ ...first, files: { base: "text", proposal: "text" } }],
      }).success,
    ).toBe(false);
    expect(
      ProposalConflicts.safeParse({
        ...conflicts,
        conflicts: [{ ...first, files: { base: "text", proposal: "text", target: "gitlink" } }],
      }).success,
    ).toBe(false);
    const { files: _files, ...withoutFiles } = first as (typeof conflicts.conflicts)[number];
    expect(ProposalConflicts.safeParse({ ...conflicts, conflicts: [withoutFiles] }).success).toBe(
      false,
    );
    expect(CONFLICT_FILE_TYPES).toEqual(["none", "text", "binary", "symlink", "large"]);
    for (const reason of INVALID_RESOLUTION_REASONS) {
      expect(InvalidResolutionDetails.parse({ reason, path: PATH })).toEqual({
        reason,
        path: PATH,
      });
    }
    expect(InvalidResolutionDetails.safeParse({ reason: "other", path: PATH }).success).toBe(false);
  });
});

describe("hasConflictMarkers", () => {
  test("finds git's markers at the start of a line, LF or CRLF, and nothing else", () => {
    expect(hasConflictMarkers("<<<<<<< proposal/10\n")).toBe(true);
    expect(hasConflictMarkers("a\n>>>>>>> main\n")).toBe(true);
    expect(hasConflictMarkers("a\r\n||||||| base\r\nb")).toBe(true);
    expect(hasConflictMarkers("a\r\n<<<<<<<\r\nb")).toBe(true);
    expect(hasConflictMarkers(">>>>>>>")).toBe(true);
    expect(hasConflictMarkers("a\n=======\nb\n")).toBe(false);
    expect(hasConflictMarkers('  "<<<<<<< inside"\n')).toBe(false);
    expect(hasConflictMarkers("<<<<<<<<\n")).toBe(false);
    expect(hasConflictMarkers("<<<<<<<x\n")).toBe(false);
    expect(hasConflictMarkers("")).toBe(false);
  });
});
