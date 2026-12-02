import {
  API_ERROR_CODES,
  API_ERROR_STATUS,
  ArchivedScenario,
  ArchivedScenarioInfo,
  ArchivedScenariosResponse,
  CLIENT_ORIGINS,
  CreateScenarioRequest,
  FollowScenarioProposalRequest,
  MergeConflictDetails,
  ORIGINS,
  PreviewScenarioRefreshRequest,
  ProposalDivergedDetails,
  ProposalSource,
  ProposalSummary,
  ProposeScenarioRequest,
  parseScenarioArchiveRef,
  RefInfo,
  RefreshConflicts,
  RefreshedScenario,
  RefreshScenarioRequest,
  RefreshVerdict,
  RefSlug,
  RestoreScenarioRequest,
  ROUTES,
  SCENARIO_ARCHIVE_PREFIX,
  SCENARIO_FOLLOW_STATES,
  ScenarioArchiveRef,
  ScenarioBusyDetails,
  ScenarioConflicts,
  ScenarioName,
  ScenarioParams,
  ScenarioProposalFollow,
  ScenarioProposalOpenDetails,
  ScenarioProposalResponse,
  ScenarioProposalsOpenDetails,
  ScenarioRefreshPreview,
  ScenarioRefreshQuery,
  ScenarioRefreshSource,
  ScenarioSource,
  scenarioArchiveRef,
} from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";

describe("createScenario", () => {
  test("the route: POST /api/v1/scenarios, Experts with the commit scope, 201 with the RefInfo", () => {
    const route = ROUTES.createScenario;
    expect([route.method, route.path, route.role, route.tokenScope, route.status]).toEqual([
      "POST",
      "/api/v1/scenarios",
      "expert",
      "commit",
      201,
    ]);
    // Over REST: neither MCP nor the interview reaches it (ADR-0013), so it admits no grants.
    expect("grantAware" in route).toBe(false);
    expect(route.response).toBe(RefInfo);
    expect(route.errors).toEqual(["ref_not_found", "conflict", "unrelated_histories"]);
    expect(API_ERROR_STATUS.conflict).toBe(409);
    expect(API_ERROR_STATUS.unrelated_histories).toBe(422);
  });

  test("the name follows the slug rule of the managed refs", () => {
    for (const name of ["erp-2027", "ist-2026-q4", "42", "a".repeat(64)]) {
      expect(RefSlug.safeParse(name).success, name).toBe(true);
    }
    for (const name of [
      "",
      "ERP-2027",
      "erp_2027",
      "erp--2027",
      "-erp",
      "erp-",
      "scenario/erp",
      "erp 2027",
      "a".repeat(65),
    ]) {
      expect(RefSlug.safeParse(name).success, name).toBe(false);
    }
  });

  test("a scenario starts from main, a scenario or a snapshot, never a proposal or a commit id", () => {
    for (const from of ["main", "scenario/erp-2027", "snapshot/ist-2026-q4"]) {
      expect(ScenarioSource.safeParse(from).success, from).toBe(true);
    }
    for (const from of [
      "proposal/7",
      "0123456789abcdef0123456789abcdef01234567",
      "refs/heads/main",
      "refs/archive/scenario/alt",
      "feature/x",
    ]) {
      expect(ScenarioSource.safeParse(from).success, from).toBe(false);
    }
  });

  test("the body is { name, from }, nothing else", () => {
    const body = { name: "erp-2027", from: "snapshot/ist-2026-q4" };
    expect(CreateScenarioRequest.parse(body)).toEqual(body);
    expect(CreateScenarioRequest.safeParse({ name: "erp-2027" }).success).toBe(false);
    expect(CreateScenarioRequest.safeParse({ from: "main" }).success).toBe(false);
    expect(CreateScenarioRequest.safeParse({ ...body, origin: "ref" }).success).toBe(false);
  });
});

describe("archiveScenario", () => {
  const COMMIT = "0123456789abcdef0123456789abcdef01234567";

  test("the route: POST /api/v1/scenarios/:slug/archive, Experts with the commit scope, 200", () => {
    const route = ROUTES.archiveScenario;
    expect([route.method, route.path, route.role, route.tokenScope, route.status]).toEqual([
      "POST",
      "/api/v1/scenarios/:slug/archive",
      "expert",
      "commit",
      200,
    ]);
    expect("grantAware" in route).toBe(false);
    expect(route.request.params).toBe(ScenarioParams);
    expect(route.response).toBe(ArchivedScenario);
    expect(route.errors).toEqual([
      "ref_not_found",
      "proposal_open",
      "ref_changed",
      "conflict",
      "ref_busy",
    ]);
    for (const code of ["proposal_open", "ref_changed", "conflict", "ref_busy"] as const) {
      expect(API_ERROR_STATUS[code], code).toBe(409);
    }
  });

  test("the path names the slug alone", () => {
    expect(ScenarioParams.parse({ slug: "erp-2027" })).toEqual({ slug: "erp-2027" });
    for (const slug of ["scenario/erp-2027", "ERP", "erp--2027", "", "a".repeat(65)]) {
      expect(ScenarioParams.safeParse({ slug }).success, slug).toBe(false);
    }
  });

  test("the archive ref is refs/archive/scenario/<slug>, a repeated archive's <slug>.<n>", () => {
    expect(SCENARIO_ARCHIVE_PREFIX).toBe("refs/archive/scenario/");
    expect(scenarioArchiveRef("erp-2027")).toBe("refs/archive/scenario/erp-2027");
    expect(scenarioArchiveRef("erp-2027", 1)).toBe("refs/archive/scenario/erp-2027");
    expect(scenarioArchiveRef("erp-2027", 2)).toBe("refs/archive/scenario/erp-2027.2");
    expect(scenarioArchiveRef("erp-2027", 12)).toBe("refs/archive/scenario/erp-2027.12");
    for (const generation of [0, -1, 1.5, Number.NaN]) {
      expect(() => scenarioArchiveRef("erp-2027", generation), String(generation)).toThrow(
        RangeError,
      );
    }
    for (const [ref, parsed] of [
      ["refs/archive/scenario/erp-2027", { slug: "erp-2027", generation: 1 }],
      ["refs/archive/scenario/erp-2027.2", { slug: "erp-2027", generation: 2 }],
      ["refs/archive/scenario/erp-2027.12", { slug: "erp-2027", generation: 12 }],
    ] as const) {
      expect(parseScenarioArchiveRef(ref), ref).toEqual(parsed);
      expect(ScenarioArchiveRef.safeParse(ref).success, ref).toBe(true);
    }
    for (const ref of [
      "refs/archive/scenario/",
      "refs/archive/proposal/7",
      "refs/heads/scenario/erp-2027",
      "refs/archive/scenario/ERP",
      "refs/archive/scenario/erp/2027",
      // The first archive has no suffix; a suffix is n >= 2 without leading zeros.
      "refs/archive/scenario/erp-2027.1",
      "refs/archive/scenario/erp-2027.0",
      "refs/archive/scenario/erp-2027.02",
      "refs/archive/scenario/erp-2027.",
      "refs/archive/scenario/erp-2027.2.3",
      "refs/archive/scenario/erp-2027.x",
      "refs/archive/scenario/.2",
    ]) {
      expect(parseScenarioArchiveRef(ref), ref).toBeNull();
      expect(ScenarioArchiveRef.safeParse(ref).success, ref).toBe(false);
    }
  });

  test("the answer names the scenario, its archive ref and the archived head", () => {
    const answer = {
      name: "scenario/erp-2027",
      archiveRef: "refs/archive/scenario/erp-2027",
      commit: COMMIT,
    };
    expect(ArchivedScenario.parse(answer)).toEqual(answer);
    const again = { ...answer, archiveRef: "refs/archive/scenario/erp-2027.2" };
    expect(ArchivedScenario.parse(again)).toEqual(again);
    expect(ArchivedScenario.safeParse({ ...answer, name: "main" }).success).toBe(false);
    expect(ArchivedScenario.safeParse({ ...answer, name: "proposal/7" }).success).toBe(false);
    expect(ArchivedScenario.safeParse({ ...answer, commit: "abc" }).success).toBe(false);
    expect(ArchivedScenario.safeParse({ ...answer, extra: true }).success).toBe(false);
  });

  test("a refusal for open proposals names them", () => {
    const details = { ref: "scenario/erp-2027", proposals: [3, 12] };
    expect(ScenarioProposalsOpenDetails.parse(details)).toEqual(details);
    expect(ScenarioProposalsOpenDetails.safeParse({ ...details, proposals: [] }).success).toBe(
      false,
    );
  });

  test("a scenario a push holds past the archive's wait is ref_busy with a retry hint", () => {
    // Appended after the codes before it: clients switch on the codes' names, never their order.
    expect(API_ERROR_CODES.indexOf("ref_busy")).toBeGreaterThan(
      API_ERROR_CODES.indexOf("oidc_disabled"),
    );
    const details = { ref: "scenario/erp-2027", retryAfterSeconds: 5 };
    expect(ScenarioBusyDetails.parse(details)).toEqual(details);
    for (const retryAfterSeconds of [0, 1.5, -1]) {
      expect(ScenarioBusyDetails.safeParse({ ...details, retryAfterSeconds }).success).toBe(false);
    }
    expect(ScenarioBusyDetails.safeParse({ ref: "scenario/erp-2027" }).success).toBe(false);
  });
});

describe("refreshing a scenario from main", () => {
  const HEAD = "1".repeat(40);
  const MAIN = "2".repeat(40);

  test("the routes: conflicts and preview read, the refresh commits; Experts over REST, no grants", () => {
    const { scenarioConflicts, previewScenarioRefresh, refreshScenario } = ROUTES;
    expect(
      [scenarioConflicts, previewScenarioRefresh, refreshScenario].map((route) => [
        route.method,
        route.path,
        route.role,
        route.tokenScope,
        route.status,
        "grantAware" in route,
        "transport" in route,
      ]),
    ).toEqual([
      ["GET", "/api/v1/scenarios/:slug/refresh", "expert", "read", 200, false, false],
      ["POST", "/api/v1/scenarios/:slug/refresh/preview", "expert", "read", 200, false, false],
      ["POST", "/api/v1/scenarios/:slug/refresh", "expert", "commit", 200, false, false],
    ]);
    expect(scenarioConflicts.request.params).toBe(ScenarioParams);
    expect(scenarioConflicts.request.query).toBe(ScenarioRefreshQuery);
    expect(scenarioConflicts.response).toBe(ScenarioConflicts);
    expect(previewScenarioRefresh.request.body).toBe(PreviewScenarioRefreshRequest);
    expect(previewScenarioRefresh.response).toBe(ScenarioRefreshPreview);
    expect(refreshScenario.request.body).toBe(RefreshScenarioRequest);
    expect(refreshScenario.response).toBe(RefreshedScenario);
    expect(refreshScenario.errors).toEqual([
      "ref_not_found",
      "ref_changed",
      "merge_conflict",
      "invalid_resolution",
      "compile_errors",
      "invalid_changes",
    ]);
    // The preview answers the verdict instead of refusing it.
    expect(previewScenarioRefresh.errors).not.toContain("compile_errors");
    expect([API_ERROR_STATUS.ref_changed, API_ERROR_STATUS.invalid_changes]).toEqual([409, 422]);
  });

  test("the body names both heads and, for conflicts, at least one resolution per path", () => {
    const body = { expectedHead: HEAD, expectedMainHead: MAIN };
    expect(RefreshScenarioRequest.parse(body)).toEqual(body);
    const resolved = {
      ...body,
      resolutions: [
        { path: "departments/einkauf/einkauf.c4v", take: "proposal" },
        { path: "departments/vertrieb/o2c.bpmn", take: "target" },
        { path: "catalog/systems.c4v", content: "system erp {}\n" },
      ],
    };
    expect(RefreshScenarioRequest.parse(resolved)).toEqual(resolved);
    expect(PreviewScenarioRefreshRequest).toBe(RefreshScenarioRequest);
    for (const wrong of [
      { expectedHead: HEAD },
      { expectedMainHead: MAIN },
      { ...body, expectedTargetHead: MAIN },
      { ...body, resolutions: [] },
      { ...body, resolutions: [{ path: "../x.c4v", take: "target" }] },
      { ...body, resolutions: [{ path: "a.c4v", take: "main" }] },
      { ...body, expectedHead: "main" },
    ]) {
      expect(RefreshScenarioRequest.safeParse(wrong).success, JSON.stringify(wrong)).toBe(false);
    }
  });

  test("the source is main by default or another scenario, never a snapshot or proposal", () => {
    for (const from of ["main", "scenario/erp-2027"]) {
      expect(ScenarioRefreshSource.safeParse(from).success, from).toBe(true);
    }
    for (const from of ["snapshot/ist-2026", "proposal/7", HEAD, "scenario/ERP", "feature/x"]) {
      expect(ScenarioRefreshSource.safeParse(from).success, from).toBe(false);
    }
    const body = { from: "scenario/erp-2027", expectedHead: HEAD, expectedMainHead: MAIN };
    expect(RefreshScenarioRequest.parse(body)).toEqual(body);
    expect(RefreshScenarioRequest.safeParse({ ...body, from: "snapshot/ist-2026" }).success).toBe(
      false,
    );
    expect(ScenarioRefreshQuery.parse({})).toEqual({});
    expect(ScenarioRefreshQuery.parse({ from: "scenario/erp-2027" })).toEqual({
      from: "scenario/erp-2027",
    });
    expect(ScenarioRefreshQuery.safeParse({ from: "proposal/7" }).success).toBe(false);
    expect(ScenarioRefreshQuery.safeParse({ other: "main" }).success).toBe(false);
  });

  test("the answers name the scenario; conflicts and verdict share the proposal refresh's shapes", () => {
    expect(ScenarioName.safeParse("scenario/erp-2027").success).toBe(true);
    for (const name of ["main", "proposal/7", "snapshot/ist-2026", "scenario/ERP"]) {
      expect(ScenarioName.safeParse(name).success, name).toBe(false);
    }

    const refreshed = { name: "scenario/erp-2027", commit: HEAD, mainHead: MAIN };
    expect(RefreshedScenario.parse(refreshed)).toEqual(refreshed);
    expect(RefreshedScenario.safeParse({ ...refreshed, name: "main" }).success).toBe(false);
    expect(RefreshedScenario.safeParse({ ...refreshed, extra: 1 }).success).toBe(false);

    const sides = {
      head: HEAD,
      targetHead: MAIN,
      mergeBase: null,
      conflicts: [],
      proposalOnly: [],
      bothChanged: [],
      targetOnly: [],
    };
    expect(RefreshConflicts.parse(sides)).toEqual(sides);
    const conflicts = { name: "scenario/erp-2027", ...sides, mergeBase: HEAD };
    expect(ScenarioConflicts.parse(conflicts)).toEqual(conflicts);
    expect(ScenarioConflicts.safeParse(sides).success).toBe(false);
    expect(Object.keys(ScenarioConflicts.shape).sort()).toEqual(
      ["name", ...Object.keys(RefreshConflicts.shape)].sort(),
    );

    const verdict = {
      head: HEAD,
      targetHead: MAIN,
      introduced: [],
      resolved: [],
      introducedErrors: [],
      names: {},
      parents: {},
      steps: {},
      canRefresh: true,
    };
    expect(RefreshVerdict.parse(verdict)).toEqual(verdict);
    const preview = { name: "scenario/erp-2027", ...verdict };
    expect(ScenarioRefreshPreview.parse(preview)).toEqual(preview);
    expect(ScenarioRefreshPreview.safeParse(verdict).success).toBe(false);
    // A conflicted refresh without resolutions is refused with the merge's conflicts.
    expect(
      MergeConflictDetails.parse({ conflicts: [{ path: "catalog/a.c4v", kind: "content" }] }),
    ).toBeTruthy();
  });
});

describe("proposeScenario (ADR-0023 update 2026-11-12)", () => {
  const COMMIT = "0123456789abcdef0123456789abcdef01234567";

  test("the route: POST /api/v1/scenarios/:slug/proposals, Experts with the propose scope, 201", () => {
    const route = ROUTES.proposeScenario;
    expect([route.method, route.path, route.role, route.tokenScope, route.status]).toEqual([
      "POST",
      "/api/v1/scenarios/:slug/proposals",
      "expert",
      "propose",
      201,
    ]);
    // Over REST only: no grant-only principal (an interview invitee) reaches it.
    expect("grantAware" in route).toBe(false);
    expect(route.request.params).toBe(ScenarioParams);
    expect(route.request.body).toBe(ProposeScenarioRequest);
    expect(route.response).toBe(ProposalSummary);
    expect(route.errors).toEqual([
      "ref_not_found",
      "ref_changed",
      "proposal_open",
      "invalid_changes",
      "unrelated_histories",
    ]);
    expect(API_ERROR_STATUS.ref_changed).toBe(409);
    expect(API_ERROR_STATUS.proposal_open).toBe(409);
    expect(API_ERROR_STATUS.invalid_changes).toBe(422);
  });

  test("the body is a title, an optional description and the head the Expert saw, nothing else", () => {
    expect(ProposeScenarioRequest.parse({ title: "  Soll 2027  ", expectedHead: COMMIT })).toEqual({
      title: "Soll 2027",
      expectedHead: COMMIT,
    });
    const full = { title: "Soll 2027", description: "MES im Werk B", expectedHead: COMMIT };
    expect(ProposeScenarioRequest.parse(full)).toEqual(full);
    for (const body of [
      {},
      { expectedHead: COMMIT },
      { title: "Soll 2027" },
      { ...full, expectedHead: "abc" },
      { ...full, title: "" },
      { ...full, title: "a\nb" },
      { ...full, title: "x".repeat(121) },
      { ...full, origin: "scenario" },
      { ...full, baseCommit: COMMIT },
    ]) {
      expect(ProposeScenarioRequest.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });

  test("origin scenario is the server's, and the source names a scenario and its head", () => {
    expect(ORIGINS).toContain("scenario");
    expect(CLIENT_ORIGINS).not.toContain("scenario");
    const source = { ref: "scenario/erp-2027", head: COMMIT };
    expect(ProposalSource.parse(source)).toEqual(source);
    for (const ref of ["main", "proposal/7", "snapshot/ist-2026"]) {
      expect(ProposalSource.safeParse({ ...source, ref }).success, ref).toBe(false);
    }
    expect(ProposalSource.safeParse({ ...source, head: "abc" }).success).toBe(false);
  });

  test("a second open proposal is refused naming it", () => {
    const details = { source: "scenario/erp-2027", proposal: 7 };
    expect(ScenarioProposalOpenDetails.parse(details)).toEqual(details);
    expect(ScenarioProposalOpenDetails.safeParse({ ...details, source: "main" }).success).toBe(
      false,
    );
    expect(ScenarioProposalOpenDetails.safeParse({ ...details, proposal: 0 }).success).toBe(false);
  });

  test("the scenario note's read: GET /api/v1/scenarios/:slug/proposal, every role, read scope", () => {
    const route = ROUTES.scenarioProposal;
    expect([route.method, route.path, route.role, route.tokenScope, route.status]).toEqual([
      "GET",
      "/api/v1/scenarios/:slug/proposal",
      "viewer",
      "read",
      200,
    ]);
    expect("grantAware" in route).toBe(false);
    expect(route.request.params).toBe(ScenarioParams);
    expect(route.response).toBe(ScenarioProposalResponse);
    expect(route.errors).toEqual(["ref_not_found"]);
    for (const answer of [
      { name: "scenario/erp-2027", proposal: null },
      { name: "scenario/erp-2027", proposal: { number: 7, status: "open" } },
      { name: "scenario/erp-2027", proposal: { number: 7, status: "merged" } },
    ]) {
      expect(ScenarioProposalResponse.parse(answer)).toEqual(answer);
    }
    for (const answer of [
      { name: "main", proposal: null },
      { name: "scenario/erp-2027" },
      { name: "scenario/erp-2027", proposal: { number: 7, status: "draft" } },
      { name: "scenario/erp-2027", proposal: { number: 7, status: "open", title: "x" } },
    ]) {
      expect(ScenarioProposalResponse.safeParse(answer).success, JSON.stringify(answer)).toBe(
        false,
      );
    }
  });
});

describe("Vorschlag nachziehen", () => {
  const SCENARIO = "1".repeat(40);
  const PROPOSAL = "2".repeat(40);

  test("the route: POST /api/v1/scenarios/:slug/proposal/follow, Experts with the propose scope, 200", () => {
    const route = ROUTES.followScenarioProposal;
    expect([route.method, route.path, route.role, route.tokenScope, route.status]).toEqual([
      "POST",
      "/api/v1/scenarios/:slug/proposal/follow",
      "expert",
      "propose",
      200,
    ]);
    // Over REST only, as proposeScenario: no grant-only principal reaches it.
    expect("grantAware" in route).toBe(false);
    expect(route.request.params).toBe(ScenarioParams);
    expect(route.request.body).toBe(FollowScenarioProposalRequest);
    expect(route.response).toBe(ProposalSummary);
    expect(route.errors).toEqual([
      "ref_not_found",
      "ref_changed",
      "proposal_not_found",
      "proposal_not_open",
      "proposal_changed",
      "proposal_head_missing",
      "proposal_diverged",
      "invalid_changes",
    ]);
    expect(API_ERROR_STATUS.proposal_diverged).toBe(409);
  });

  test("the body is the two heads the Expert saw, nothing else", () => {
    const body = { expectedHead: SCENARIO, expectedProposalHead: PROPOSAL };
    expect(FollowScenarioProposalRequest.parse(body)).toEqual(body);
    for (const wrong of [
      {},
      { expectedHead: SCENARIO },
      { expectedProposalHead: PROPOSAL },
      { ...body, expectedHead: "abc" },
      { ...body, resolutions: [] },
    ]) {
      expect(FollowScenarioProposalRequest.safeParse(wrong).success, JSON.stringify(wrong)).toBe(
        false,
      );
    }
  });

  test("the scenario note's proposal says how it stands to the scenario head, while open", () => {
    expect(SCENARIO_FOLLOW_STATES).toEqual(["current", "behind", "diverged"]);
    const follow = { head: PROPOSAL, scenarioHead: SCENARIO, state: "behind" };
    expect(ScenarioProposalFollow.parse(follow)).toEqual(follow);
    const answer = { name: "scenario/erp-2027", proposal: { number: 7, status: "open", follow } };
    expect(ScenarioProposalResponse.parse(answer)).toEqual(answer);
    for (const wrong of [
      { ...follow, state: "ahead" },
      { ...follow, head: "abc" },
      { head: PROPOSAL, state: "behind" },
    ]) {
      expect(ScenarioProposalFollow.safeParse(wrong).success, JSON.stringify(wrong)).toBe(false);
    }
  });

  test("a diverged proposal is refused naming both heads", () => {
    const details = { proposal: 7, head: PROPOSAL, scenarioHead: SCENARIO };
    expect(ProposalDivergedDetails.parse(details)).toEqual(details);
    expect(ProposalDivergedDetails.safeParse({ ...details, proposal: 0 }).success).toBe(false);
    expect(ProposalDivergedDetails.safeParse({ proposal: 7, head: PROPOSAL }).success).toBe(false);
  });
});

describe("private archived scenario management", () => {
  const commit = "a".repeat(40);
  const legacy = {
    name: "scenario/future",
    archiveRef: "refs/archive/scenario/future.2",
    commit,
    generation: 2,
    archivedAt: null,
  };
  test("the private index requires an Expert/read; restore requires Expert/commit with original slug", () => {
    expect(ROUTES.archivedScenarios).toMatchObject({
      method: "GET",
      path: "/api/v1/scenarios/archived",
      role: "expert",
      tokenScope: "read",
      status: 200,
      response: ArchivedScenariosResponse,
    });
    expect(ROUTES.restoreScenario).toMatchObject({
      method: "POST",
      path: "/api/v1/scenarios/:slug/restore",
      role: "expert",
      tokenScope: "commit",
      status: 201,
    });
    expect("grantAware" in ROUTES.archivedScenarios).toBe(false);
    expect("grantAware" in ROUTES.restoreScenario).toBe(false);
  });
  test("legacy dates stay null and every repeated generation binds its actual original name", () => {
    expect(ArchivedScenarioInfo.parse(legacy)).toEqual(legacy);
    expect(
      ArchivedScenarioInfo.parse({ ...legacy, archivedAt: "2026-11-15T12:00:00.000Z" }).archivedAt,
    ).not.toBeNull();
    expect(ArchivedScenarioInfo.safeParse({ ...legacy, name: "scenario/other" }).success).toBe(
      false,
    );
    expect(ArchivedScenarioInfo.safeParse({ ...legacy, generation: 1 }).success).toBe(false);
    const { archivedAt: _, ...missing } = legacy;
    expect(ArchivedScenarioInfo.safeParse(missing).success).toBe(false);
  });
  test("restore accepts one archive generation and expected commit, never a replacement name or namespace", () => {
    const input = { archiveRef: legacy.archiveRef, expectedCommit: commit };
    expect(RestoreScenarioRequest.parse(input)).toEqual(input);
    expect(RestoreScenarioRequest.safeParse({ ...input, name: "other" }).success).toBe(false);
    expect(
      RestoreScenarioRequest.safeParse({ ...input, archiveRef: "refs/archive/proposal/1" }).success,
    ).toBe(false);
    expect(RestoreScenarioRequest.safeParse({ ...input, expectedCommit: "main" }).success).toBe(
      false,
    );
  });
});
