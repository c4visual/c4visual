import {
  type AdminApiTokensResponse,
  API_ERROR_CODES,
  type ApiTokensResponse,
  type CreatedApiToken,
  type EditPreview,
  HTTP_METHODS,
  isRouteRole,
  isRouteTokenScope,
  type LogoutResponse,
  NoContent,
  type ParsedRequest,
  type ProposalDetail,
  ProposalParams,
  type ProposalSummary,
  parseRequest,
  pathParams,
  Redirect,
  ROUTES,
  type RoleMapping,
  type RouteDescriptor,
  type RouteInput,
  type RouteResponse,
  routeErrorCodes,
  routeUrl,
  type Session,
  type UploadPreview,
} from "@c4visual/api-contract";
import type { CompanyModel, EditOperation, OrgKey, Severity } from "@c4visual/model";
import { describe, expect, expectTypeOf, test } from "vitest";
import type { z } from "zod";

const routes: readonly (readonly [string, RouteDescriptor])[] = Object.entries(ROUTES);

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

describe("route table", () => {
  test("every descriptor declares a method, a role and a success status", () => {
    for (const [name, route] of routes) {
      expect(HTTP_METHODS, name).toContain(route.method);
      expect(isRouteRole(route.role), name).toBe(true);
      expect([200, 201, 204, 302], name).toContain(route.status);
      expect(route.response, name).toBeDefined();
    }
  });

  test("only health, the sign-in routes, the public demo's session and the branding are public; uploads commit as an expert", () => {
    const publicRoutes = routes.filter(([, route]) => route.role === "public").map(([n]) => n);
    // The branding: the sign-in page shows the company's brand before anyone signs in.
    expect(publicRoutes.sort()).toEqual([
      "authMethods",
      "branding",
      "health",
      "login",
      // ADR-0038: the sign-in of a local account that replaces its one-time password.
      "loginWithNewPassword",
      "logout",
      "oidcCallback",
      "oidcLogin",
      // ADR-0037: a public demo's visitor session, without credentials (404 unless the mode is on).
      "publicDemoSession",
    ]);
    // ADR-0021: KeyUsers stage uploads and propose them; only Experts commit them directly.
    expect(ROUTES.stageUpload.role).toBe("keyuser");
    expect(ROUTES.proposeUpload.role).toBe("keyuser");
    expect(ROUTES.commitUpload.role).toBe("expert");
    // ADR-0022: KeyUsers preview edits (and propose them); only Experts commit them directly.
    expect(ROUTES.previewEdits.role).toBe("keyuser");
    expect(ROUTES.commitEdits.role).toBe("expert");
    const viewerRoutes = [
      "session",
      "refs",
      "model",
      "diagnostics",
      "element",
      "file",
      "workspace",
    ] as const;
    for (const name of viewerRoutes) {
      expect(ROUTES[name].role, name).toBe("viewer");
    }
  });

  test("every descriptor declares its token scope (ADR-0024)", () => {
    for (const [name, route] of routes) {
      expect(isRouteTokenScope(route.tokenScope), name).toBe(true);
      // Public routes authenticate nobody, so they never name a scope.
      if (route.role === "public") expect(route.tokenScope, name).toBe("none");
    }
  });

  /** Every `POST` that is not `once`, by the reason. */
  const NOT_ONCE: Readonly<Record<string, readonly (keyof typeof ROUTES)[]>> = {
    "They only read, or keep something for some minutes that nobody misses.": [
      "previewEdits",
      "previewRefresh",
      "previewScenarioRefresh",
      "previewImport",
      "previewLocalImport",
      "searchKnowledge",
      "searchDictionary",
      "searchDocuments",
      "checkAiConnection",
      "stageUpload",
      "addWordImportFile",
      "addDocumentDraftFile",
      "keepDraftPictures",
      "markAiTexts",
      "uploadPicture",
      "placeDictionaryFile",
      "placeKnowledgeFile",
      "openKnowledgeFiles",
      "lookAtKnowledgeSite",
    ],
    "Never: their answers are secrets, or belong to a sign-in.": [
      "createApiToken",
      "createLocalAccount",
      "resetLocalAccountPassword",
      "login",
      "loginWithNewPassword",
      "logout",
      "changePassword",
      "publicDemoSession",
      "decideOAuthAuthorization",
    ],
    "Never: the report of a reader names no person (ADR-0052).": ["createReaderReport"],
    "Never: the answer names an invited person (#979). A second invitation is refused.": [
      "createInterviewInvitation",
      "createPendingInterviewInvitation",
      "startOwnInterview",
    ],
    "An interview has ids and a writer of its own (ADR-0017).": [
      "interviewTurn",
      "beginInterview",
      "acquireInterviewWriter",
      "heartbeatInterviewWriter",
      "pauseInterview",
      "resumeInterview",
      "cancelInterview",
      "revokeInterviewProposalAccess",
      "acquireInterviewReviewWriter",
      "prepareInterviewConfirmation",
      "confirmInterview",
      "reopenInterview",
      "submitInterview",
      "correctInterviewDraft",
      "setInterviewProcess",
    ],
    "The same run is shared, or its result is found.": [
      "createValueStreamReport",
      "createValueStreamIdeaDraft",
      "startDocumentDraft",
      "startTestCaseDraft",
    ],
    "They set a state or start something that runs once anyway. Read, not tried.": [
      "redactProposal",
      "restoreInterviewBriefing",
      "syncMirror",
      "startKnowledgeSelfTest",
      "rebuildKnowledgeIndex",
      "sendTestMail",
      "loadDemo",
      "loadDemoRefs",
      "disableLocalAccount",
      "enableLocalAccount",
      "useKnowledgeState",
      "refuseKnowledgeState",
      "startKnowledgeSite",
      "pauseKnowledgeSite",
      "continueKnowledgeSite",
      "startKnowledgeUpdate",
      "removePictures",
      "allowPicture",
      "confirmDocument",
      "setProcessReviewStatus",
    ],
  };

  test("whatever is saved with a POST comes in once, or says here why not (#979)", () => {
    const all = Object.entries<RouteDescriptor>(ROUTES);
    const once = all.filter(([, route]) => route.once === true);
    const posts = all.filter(([, route]) => route.method === "POST").map(([name]) => name);
    const named = Object.values(NOT_ONCE).flat();
    // A new route that saves something: `once: true`, or a reason above.
    expect([...once.map(([name]) => name), ...named].sort()).toEqual(posts.sort());
    for (const [name, route] of once) {
      // The answer is kept in memory and told again: a body, and somebody it belongs to.
      expect(route.role, name).not.toBe("public");
      expect(route.status, name).not.toBe(204);
      expect(routeErrorCodes(route), name).toContain("conflict");
    }
    expect(routeErrorCodes(ROUTES.previewImport)).not.toContain("conflict");
  });

  // ADR-0024's table. Routes appended later declare their scope in their own story and add it
  // here; a route missing from this list fails the test.
  test("token scopes follow ADR-0024: reads and previews read, proposals propose, main commit", () => {
    const expected: Readonly<Record<string, string>> = {
      requestOutcome: "none",
      proposalInterview: "none",
      myInterviewProposals: "none",
      interviewProposal: "none",
      interviewProposalReview: "none",
      interviewProposalComments: "none",
      createInterviewProposalComment: "none",
      revokeInterviewProposalAccess: "none",
      knowledgeSources: "read",
      knowledgeSource: "read",
      createKnowledgeSource: "none",
      updateKnowledgeSource: "none",
      deleteKnowledgeSource: "none",
      setKnowledgeBasis: "none",
      setKnowledgeAi: "none",
      knowledgeTree: "read",
      knowledgePage: "read",
      searchKnowledge: "read",
      searchDictionary: "read",
      dictionaryTable: "read",
      dictionaryDifferences: "none",
      placeDictionaryFile: "none",
      knowledgeFiles: "none",
      openKnowledgeFiles: "none",
      placeKnowledgeFile: "none",
      changeKnowledgeFile: "none",
      knowledgePicture: "read",
      knowledgeState: "none",
      knowledgeChanges: "none",
      sendKnowledgeFile: "none",
      useKnowledgeState: "none",
      moveKnowledgeSource: "none",
      removeKnowledgePage: "none",
      adminPicture: "none",
      refuseKnowledgeState: "none",
      knowledgeSite: "none",
      knowledgeUpdates: "none",
      scheduleKnowledgeUpdates: "none",
      startKnowledgeUpdate: "none",
      lookAtKnowledgeSite: "none",
      knowledgeSiteLook: "none",
      startKnowledgeSite: "none",
      pauseKnowledgeSite: "none",
      continueKnowledgeSite: "none",
      health: "none",
      login: "none",
      logout: "none",
      session: "read",
      identitySession: "none",
      interviewParticipation: "none",
      interviewTurn: "none",
      refs: "read",
      model: "read",
      diagnostics: "read",
      element: "read",
      file: "read",
      // A preview writes nothing.
      stageUpload: "read",
      commitUpload: "commit",
      workspace: "read",
      listProposals: "read",
      proposal: "read",
      proposalComments: "read",
      createProposal: "propose",
      commitToProposal: "propose",
      withdrawProposal: "propose",
      declineProposal: "commit",
      createComment: "propose",
      editComment: "propose",
      deleteComment: "propose",
      previewEdits: "read",
      commitEdits: "commit",
      // ADR-0024: a [read, propose] token never changes main or closes a proposal as reviewer.
      commitChanges: "commit",
      mergeProposal: "commit",
      // Session only: a token never manages tokens or role mappings.
      listApiTokens: "none",
      createApiToken: "none",
      revokeApiToken: "none",
      listRoleMappings: "none",
      createRoleMapping: "none",
      deleteRoleMapping: "none",
      listAllApiTokens: "none",
      revokeAnyApiToken: "none",
      // Session only: offboarding a leaver is an admin's, from the app.
      revokeUserApiTokens: "none",
      endUserSessions: "none",
      userAccess: "none",
      listRoleAssignments: "none",
      createRoleAssignment: "none",
      deleteRoleAssignment: "none",
      proposalReview: "read",
      proposalActivity: "read",
      // ADR-0024: a token never reads the audit log.
      listAuditEvents: "none",
      listAuditUsers: "none",
      proposeUpload: "propose",
      // ADR-0023, ADR-0024: a clean refresh proposes; resolving needs commit (checked in the handler).
      refreshProposal: "propose",
      // A refresh's gate verdict before sending writes nothing.
      previewRefresh: "read",
      proposalConflicts: "read",
      // Session only: a data-protection redaction is an admin's, from the app.
      redactProposal: "none",
      // The author's or a reviewer's edit of an open proposal's texts, as a commit to it.
      editProposal: "propose",
      aiSettings: "none",
      checkAiConnection: "none",
      interviewBriefing: "none",
      interviewBriefingVersion: "none",
      updateInterviewBriefing: "none",
      restoreInterviewBriefing: "none",
      resetInterviewBriefing: "none",
      createInterviewInvitation: "none",
      createPendingInterviewInvitation: "none",
      listPendingInterviewInvitations: "none",
      revokePendingInterviewInvitation: "none",
      listInterviewInvitations: "none",
      listInterviewKnownUsers: "none",
      interviewDocumentChoices: "none",
      startOwnInterview: "none",
      myInterviews: "none",
      cancelInterview: "none",
      interviewSession: "none",
      beginInterview: "none",
      acquireInterviewWriter: "none",
      heartbeatInterviewWriter: "none",
      pauseInterview: "none",
      resumeInterview: "none",
      interviewDraftPreview: "none",
      correctInterviewDraft: "none",
      setInterviewProcess: "none",
      acquireInterviewReviewWriter: "none",
      prepareInterviewConfirmation: "none",
      confirmInterview: "none",
      reopenInterview: "none",
      submitInterview: "none",
      interviewSubmission: "none",

      updateAiSettings: "none",
      // Session only: the push mirror's status and "Jetzt spiegeln" (ADR-0031).
      knowledgeContainer: "none",
      startKnowledgeSelfTest: "none",
      knowledgeIndex: "none",
      rebuildKnowledgeIndex: "none",
      mirrorStatus: "none",
      syncMirror: "none",
      // Session only: the notifications' status, the test mail and one's own address (ADR-0036).
      mailStatus: "none",
      sendTestMail: "none",
      myMail: "none",
      // ADR-0024: creating scenarios and snapshots and archiving a scenario need commit.
      createScenario: "commit",
      archiveScenario: "commit",
      archivedScenarios: "read",
      restoreScenario: "commit",
      createSnapshot: "commit",
      // A read of two compiled refs.
      compare: "read",
      affectedDocuments: "read",
      // Public: the company branding for the sign-in page.
      branding: "none",
      // The scenario refresh writes the scenario (commit); its conflicts and its gate
      // verdict write nothing.
      scenarioConflicts: "read",
      previewScenarioRefresh: "read",
      refreshScenario: "commit",
      // ADR-0024: loading the demo commits to main and creates refs.
      loadDemo: "commit",
      // ADR-0035: the demo beside real data writes refs below refs/demo/.
      loadDemoRefs: "commit",
      // "Als Vorschlag für main" creates a proposal: propose (ADR-0023 update 2026-11-12).
      proposeScenario: "propose",
      // The scenario note reads the newest proposal made from the scenario.
      scenarioProposal: "read",
      // "Vorschlag nachziehen" adds the scenario's commits to its proposal: propose.
      followScenarioProposal: "propose",
      // A counter-change's preview writes nothing; its create is a proposal.
      previewCounterChange: "read",
      createCounterChange: "propose",
      // ADR-0032: an import's preview writes nothing; its commit and proposal need their scopes,
      // so a [read, propose] token can only propose.
      previewImport: "read",
      commitImport: "commit",
      proposeImport: "propose",
      // A department's import of local tools previews (read) and always proposes.
      previewLocalImport: "read",
      proposeLocalImport: "propose",
      // The template only reads the ref's catalog.
      importTemplate: "read",
      // Session only: a user's own presentation preferences are the app's.
      userPreferences: "none",
      updateUserPreferences: "none",
      // ADR-0034: approving an MCP client takes a login session; a token never approves one.
      oauthAuthorization: "none",
      decideOAuthAuthorization: "none",
      // Sign-in: public, nobody is authenticated there.
      authMethods: "none",
      oidcLogin: "none",
      oidcCallback: "none",
      // ADR-0037: public, as the sign-in.
      publicDemoSession: "none",
      // ADR-0038: local accounts are managed, and a password is changed, from a session only.
      listLocalAccounts: "none",
      createLocalAccount: "none",
      resetLocalAccountPassword: "none",
      disableLocalAccount: "none",
      enableLocalAccount: "none",
      deleteLocalAccount: "none",
      changePassword: "none",
      loginWithNewPassword: "none",
      // ADR-0039: colour profiles are presentation, read as every read; admins save them from a
      // session only.
      // ADR-0055: everybody else reads what is off with the session.
      areas: "none",
      switchArea: "none",
      listColourProfiles: "read",
      setInstructionWarnings: "none",
      createColourProfile: "none",
      updateColourProfile: "none",
      deleteColourProfile: "none",
      setDefaultColourProfile: "none",
      uploadPicture: "none",
      picture: "read",
      listPictures: "none",
      removePictures: "none",
      allowPicture: "none",
      documentText: "read",
      documentVersions: "read",
      documentLink: "read",
      documentStates: "read",
      documentChangeOrigins: "read",
      // #571: a person says that a text still holds, never a token.
      confirmDocument: "none",
      searchDocuments: "read",
      documentArchive: "read",
      createWordImport: "none",
      wordImport: "none",
      addWordImportFile: "none",
      wordImportFile: "none",
      wordImportOriginal: "none",
      wordImportPicture: "none",
      removeWordImportFile: "none",
      wordImportProposals: "none",
      saveWordImport: "none",
      proposedDocuments: "none",
      mergeImportProposals: "none",
      createAndMergeProposal: "none",
      discardWordImport: "none",
      // #577: a person's drafts by the AI, never a token's.
      documentDrafts: "none",
      createDocumentDraft: "none",
      documentDraft: "none",
      discardDocumentDraft: "none",
      addDocumentDraftFile: "none",
      removeDocumentDraftFile: "none",
      documentDraftPicture: "none",
      startDocumentDraft: "none",
      keepDraftPictures: "none",
      markAiTexts: "none",
      // ADR-0044: process comments are read as every read and written as proposal comments.
      listProcessComments: "read",
      processCommentCounts: "read",
      createProcessComment: "propose",
      replyToProcessComment: "propose",
      setProcessCommentState: "propose",
      deleteProcessComment: "propose",
      deleteProcessCommentReply: "propose",
      // ADR-0052: reports without a name; a token has a name and a time of last use.
      openReaderReports: "none",
      createReaderReport: "none",
      listReaderReports: "none",
      setReaderReportState: "none",
      passReaderReport: "none",
      answerReaderReport: "none",
      deleteReaderReport: "none",
      setReaderReportHelp: "none",
      readerReportHelp: "none",
      // #573: the list holds readers' reports.
      waiting: "none",
      waitingCount: "none",
      // ADR-0045: everyone who reads the value stream reads its reports; only a session (an
      // Expert's or admin's) starts one, so an API token never spends the AI budget.
      valueStreamReports: "read",
      valueStreamReport: "read",
      createValueStreamReport: "none",
      // #399: drafting spends the report budget and proposing from a draft is the AI's
      // proposal, so both need an Expert's session; reading a draft is Expert-only too.
      createValueStreamIdeaDraft: "none",
      testCaseDraftBasis: "none",
      startTestCaseDraft: "none",
      testCaseDraft: "none",
      discardTestCaseDraft: "none",
      valueStreamIdeaDraft: "read",
      createValueStreamDraftProposal: "none",
      valueStreamReportSchedules: "none",
      setValueStreamReportSchedule: "none",
      // ADR-0046: a direct commit; KeyUsers' tokens carry no `commit`, so they set it in a session.
      setProcessReviewStatus: "commit",
      processReviewHistory: "read",
    };
    for (const [name, route] of routes) {
      expect(route.tokenScope, name).toBe(expected[name]);
    }
  });

  test("proposal and own-interview reads/actions are grantAware", () => {
    const grantAware = routes.filter(([, route]) => route.grantAware === true).map(([n]) => n);
    expect(grantAware.sort()).toEqual(
      [
        "beginInterview",
        "acquireInterviewWriter",
        "heartbeatInterviewWriter",
        "pauseInterview",
        "resumeInterview",
        "interviewTurn",
        "interviewDraftPreview",
        "correctInterviewDraft",
        "setInterviewProcess",
        "cancelInterview",
        "createComment",
        "deleteComment",
        "editComment",
        "listProposals",
        "proposal",
        "proposalActivity",
        "proposalComments",
        "proposalReview",
        "proposalConflicts",
      ].sort(),
    );
  });

  test("paths are under /api/v1 and unique per method, whatever the param names", () => {
    const seen = new Map<string, string>();
    for (const [name, route] of routes) {
      expect(route.path, name).toMatch(/^\/api\/v1\/[a-z]/);
      expect(route.path, name).not.toMatch(/\/$/);
      const shape = `${route.method} ${route.path.replace(/:[^/]+/g, ":")}`;
      expect(seen.get(shape), `${name} duplicates ${seen.get(shape)}`).toBeUndefined();
      seen.set(shape, name);
    }
  });

  test("per-ref routes carry the ref as the first segment after /api/v1/refs", () => {
    for (const [name, route] of routes) {
      if (!route.path.startsWith("/api/v1/refs/")) continue;
      expect(route.path, name).toMatch(/^\/api\/v1\/refs\/:ref\//);
    }
    expect(ROUTES.refs.path).toBe("/api/v1/refs");
  });

  test("path params are exactly the keys of the params schema", () => {
    for (const [name, route] of routes) {
      const schema = route.request?.params as z.ZodObject | undefined;
      const declared = schema === undefined ? [] : Object.keys(schema.shape).sort();
      expect(pathParams(route.path).sort(), name).toEqual(declared);
    }
  });

  test("GET routes have no body; 204 routes answer NoContent and 302 routes Redirect", () => {
    for (const [name, route] of routes) {
      if (route.method === "GET") expect(route.request?.body, name).toBeUndefined();
      expect(route.status === 204, name).toBe(route.response === NoContent);
      expect(route.status === 302, name).toBe(route.response === Redirect);
    }
  });

  test("route-specific errors are catalog codes, listed once", () => {
    for (const [name, route] of routes) {
      expect(new Set(route.errors).size, name).toBe(route.errors.length);
      for (const code of route.errors) expect(API_ERROR_CODES, name).toContain(code);
    }
  });

  test("routeErrorCodes adds the codes every route of its kind may answer, each once", () => {
    // Public, no body: only the common codes and its own.
    expect(routeErrorCodes(ROUTES.health)).toEqual([
      "bad_request",
      "request_failed",
      "internal_error",
      "service_unavailable",
    ]);
    // Public with a body: the body's codes, no sign-in codes; a write: `forbidden` from another
    // origin.
    expect(routeErrorCodes(ROUTES.login)).toEqual([
      "bad_request",
      "request_failed",
      "internal_error",
      "forbidden",
      "payload_too_large",
      "unsupported_media_type",
      "invalid_credentials",
      "password_change_required",
      // A public demo limits every attempt (ADR-0037); every install throttles failures.
      "rate_limited",
      "too_many_attempts",
    ]);
    for (const [name, route] of routes) {
      const codes = routeErrorCodes(route);
      expect(new Set(codes).size, name).toBe(codes.length);
      expect(codes, name).toEqual(expect.arrayContaining([...route.errors]));
      expect(codes.includes("forbidden"), name).toBe(
        route.role !== "public" || route.method !== "GET",
      );
      expect(codes.includes("session_required"), name).toBe(
        route.role !== "public" && route.tokenScope === "none",
      );
      expect(codes.includes("payload_too_large"), name).toBe(
        route.request?.body !== undefined || route.errors.includes("payload_too_large"),
      );
    }
  });

  test("proposal routes: every role reads and comments, KeyUsers propose, Experts decline", () => {
    const expected = {
      listProposals: ["GET", "/api/v1/proposals", "viewer", 200],
      proposal: ["GET", "/api/v1/proposals/:number", "viewer", 200],
      proposalComments: ["GET", "/api/v1/proposals/:number/comments", "viewer", 200],
      createProposal: ["POST", "/api/v1/proposals", "keyuser", 201],
      commitToProposal: ["POST", "/api/v1/proposals/:number/commits", "keyuser", 200],
      withdrawProposal: ["POST", "/api/v1/proposals/:number/withdraw", "keyuser", 200],
      declineProposal: ["POST", "/api/v1/proposals/:number/decline", "keyuser", 200],
      createComment: ["POST", "/api/v1/proposals/:number/comments", "viewer", 201],
      editComment: ["PATCH", "/api/v1/proposals/:number/comments/:commentId", "viewer", 200],
      deleteComment: ["DELETE", "/api/v1/proposals/:number/comments/:commentId", "viewer", 204],
    } as const;
    for (const [name, [method, path, role, status]] of Object.entries(expected)) {
      const route = ROUTES[name as keyof typeof expected];
      expect([route.method, route.path, route.role, route.status], name).toEqual([
        method,
        path,
        role,
        status,
      ]);
    }
    // Appended after the routes, as one block in this order. Anchored on the block itself, so
    // routes other stories append after `workspace` do not break the check.
    const names = Object.keys(ROUTES);
    const first = names.indexOf("listProposals");
    expect(first).toBeGreaterThan(names.indexOf("workspace"));
    expect(names.slice(first, first + 10)).toEqual(Object.keys(expected));
  });

  test("proposalActivity: every role polls its counts, no params, no body", () => {
    const route = ROUTES.proposalActivity;
    expect([route.method, route.path, route.role, route.status]).toEqual([
      "GET",
      "/api/v1/proposals/activity",
      "viewer",
      200,
    ]);
    expect(route).not.toHaveProperty("request");
    // `activity` is no proposal number, so it never reads as `/api/v1/proposals/:number`.
    expect(ProposalParams.safeParse({ number: "activity" }).success).toBe(false);
  });

  test("proposal writes name the proposal errors they can answer", () => {
    expect(ROUTES.commitToProposal.errors).toEqual(
      expect.arrayContaining(["proposal_not_found", "proposal_not_open", "proposal_changed"]),
    );
    // A commit from edit operations is planned: a planner refuses as on create.
    expect(ROUTES.commitToProposal.errors).toContain("invalid_edit");
    for (const name of ["withdrawProposal", "declineProposal", "createComment"] as const) {
      expect(ROUTES[name].errors, name).toEqual(
        expect.arrayContaining(["proposal_not_found", "proposal_not_open"]),
      );
    }
    // A close deletes the proposal's branch with compare-and-swap; a crash can leave it gone.
    for (const name of ["withdrawProposal", "declineProposal"] as const) {
      expect(ROUTES[name].errors, name).toContain("proposal_changed");
    }
    // An anchor is checked against the proposal's branch, which a crash can leave gone,
    // and a partial restore with its head commit.
    expect(ROUTES.createComment.errors).toEqual(
      expect.arrayContaining(["element_not_found", "proposal_changed", "proposal_head_missing"]),
    );
    // A branch gone together with its head commit (a partial restore) on every proposal write
    // that reads the head, commitEdits on a proposal ref and the closes too, and
    // previewEdits on a proposal ref, which reads it as commitEdits does.
    for (const name of [
      "commitToProposal",
      "stageUpload",
      "proposeUpload",
      "mergeProposal",
      "commitEdits",
      "previewEdits",
      "withdrawProposal",
      "declineProposal",
    ] as const) {
      expect(ROUTES[name].errors, name).toContain("proposal_head_missing");
    }
    for (const name of ["editComment", "deleteComment"] as const) {
      expect(ROUTES[name].errors, name).toContain("comment_not_found");
    }
    expect(ROUTES.createProposal.errors).toEqual(
      expect.arrayContaining(["invalid_changes", "compile_errors"]),
    );
    // ADR-0023 "Merge": the commit scope (a KeyUser for documents, ADR-0051: the server decides); CAS on both heads, conflicts, the gate.
    const merge = ROUTES.mergeProposal;
    expect([merge.method, merge.path, merge.role, merge.tokenScope, merge.status]).toEqual([
      "POST",
      "/api/v1/proposals/:number/merge",
      "keyuser",
      "commit",
      200,
    ]);
    expect(merge.errors).toEqual(
      expect.arrayContaining([
        "proposal_not_found",
        "proposal_not_open",
        "proposal_changed",
        "ref_changed",
        "merge_conflict",
        "compile_errors",
      ]),
    );
    // commitEdits on proposal/<n> appends to the proposal (ADR-0022, ADR-0023); its preview
    // answers the same proposal codes.
    for (const name of ["commitEdits", "previewEdits"] as const) {
      expect(ROUTES[name].errors, name).toEqual(
        expect.arrayContaining(["proposal_not_open", "proposal_changed", "proposal_head_missing"]),
      );
    }
    // commitChanges takes no proposal ref (`WritableRef`: `bad_request`), so no proposal codes.
    expect(ROUTES.commitChanges.errors).toEqual([
      "ref_not_found",
      "ref_changed",
      "invalid_changes",
      "compile_errors",
    ]);
  });

  // The server served these before the contract described them (ADR-0008, ADR-0024); the token
  // and role-mapping pages and the curl lines in docs/operate/sign-in.md depend on them.
  test("token routes: every role, session only; role mappings and all tokens: admins, session only", () => {
    const expected = {
      listApiTokens: ["GET", "/api/v1/api-tokens", "viewer", 200, []],
      createApiToken: ["POST", "/api/v1/api-tokens", "viewer", 201, []],
      revokeApiToken: ["DELETE", "/api/v1/api-tokens/:id", "viewer", 204, ["not_found"]],
      listRoleMappings: ["GET", "/api/v1/admin/role-mappings", "admin", 200, []],
      createRoleMapping: ["POST", "/api/v1/admin/role-mappings", "admin", 201, ["conflict"]],
      deleteRoleMapping: ["DELETE", "/api/v1/admin/role-mappings/:id", "admin", 204, ["not_found"]],
      // ADR-0024: the admins' overview of every token.
      listAllApiTokens: ["GET", "/api/v1/admin/api-tokens", "admin", 200, []],
      revokeAnyApiToken: ["DELETE", "/api/v1/admin/api-tokens/:id", "admin", 204, ["not_found"]],
    } as const;
    for (const [name, [method, path, role, status, errors]] of Object.entries(expected)) {
      const route: RouteDescriptor = ROUTES[name as keyof typeof expected];
      expect(
        [route.method, route.path, route.role, route.status, route.tokenScope, route.errors],
        name,
      ).toEqual([method, path, role, status, "none", errors]);
      expect(route.grantAware, name).toBeUndefined();
    }
    // Appended as one block in this order, anchored on the block itself.
    const names = Object.keys(ROUTES);
    const first = names.indexOf("listApiTokens");
    expect(first).toBeGreaterThan(names.indexOf("commitChanges"));
    expect(names.slice(first, first + 8)).toEqual(Object.keys(expected));
  });

  // The server served these four before the contract existed; clients depend on them.
  test("matches the server skeleton's routes", () => {
    const skeleton = {
      health: { method: "GET", url: "/api/v1/health", role: "public" },
      login: { method: "POST", url: "/api/v1/auth/login", role: "public" },
      logout: { method: "POST", url: "/api/v1/auth/logout", role: "public" },
      session: { method: "GET", url: "/api/v1/session", role: "viewer" },
    } as const;
    for (const [name, expected] of Object.entries(skeleton)) {
      const route = ROUTES[name as keyof typeof skeleton];
      expect({ method: route.method, url: route.path, role: route.role }, name).toEqual(expected);
    }
  });
});

describe("routeUrl", () => {
  test("encodes refs with slashes and element keys into the path", () => {
    expect(routeUrl(ROUTES.model, { params: { ref: "scenario/erp-2027" } })).toBe(
      "/api/v1/refs/scenario%2Ferp-2027/model",
    );
    expect(routeUrl(ROUTES.element, { params: { ref: "main", key: "element:erp.pps" } })).toBe(
      "/api/v1/refs/main/elements/element%3Aerp.pps",
    );
    expect(
      routeUrl(ROUTES.commitUpload, { params: { ref: "main", uploadId: "u_9f2c4e1a7b3d" } }),
    ).toBe("/api/v1/refs/main/uploads/u_9f2c4e1a7b3d/commit");
    expect(
      routeUrl(ROUTES.proposeUpload, {
        params: { ref: "proposal/12", uploadId: "u_9f2c4e1a7b3d" },
      }),
    ).toBe("/api/v1/refs/proposal%2F12/uploads/u_9f2c4e1a7b3d/propose");
    expect(
      routeUrl(ROUTES.file, {
        params: { ref: "main", path: "departments/vertrieb/processes/order-to-cash.bpmn" },
      }),
    ).toBe("/api/v1/refs/main/files/departments%2Fvertrieb%2Fprocesses%2Forder-to-cash.bpmn");
  });

  test("writes proposal numbers as decimal text", () => {
    expect(routeUrl(ROUTES.proposal, { params: { number: 42 } })).toBe("/api/v1/proposals/42");
    expect(routeUrl(ROUTES.proposal, { params: { number: "42" } })).toBe("/api/v1/proposals/42");
    expect(routeUrl(ROUTES.deleteComment, { params: { number: 7, commentId: "c_01" } })).toBe(
      "/api/v1/proposals/7/comments/c_01",
    );
    expect(
      routeUrl(ROUTES.listProposals, {
        query: { status: ["open"], department: "org:vertrieb", limit: 20 },
      }),
    ).toBe("/api/v1/proposals?department=org%3Avertrieb&limit=20&status=open");
    expect(() => routeUrl(ROUTES.proposal, { params: { number: 1.5 } })).toThrowError(TypeError);
  });

  test("needs no input for routes without params", () => {
    expect(routeUrl(ROUTES.refs)).toBe("/api/v1/refs");
    expect(routeUrl(ROUTES.health, {})).toBe("/api/v1/health");
  });

  test("sorts query keys, repeats lists and skips undefined values", () => {
    expect(
      routeUrl(ROUTES.diagnostics, {
        params: { ref: COMMIT },
        query: { severity: ["error", "warning"], department: "org:einkauf", code: undefined },
      }),
    ).toBe(
      `/api/v1/refs/${COMMIT}/diagnostics?department=org%3Aeinkauf&severity=error&severity=warning`,
    );
    expect(routeUrl(ROUTES.diagnostics, { params: { ref: "main" }, query: {} })).toBe(
      "/api/v1/refs/main/diagnostics",
    );
  });

  test("throws on a missing path param", () => {
    expect(() => routeUrl(ROUTES.model, { params: {} as unknown as { ref: string } })).toThrowError(
      /ref/,
    );
    expect(() => routeUrl(ROUTES.model, { params: { ref: "" } })).toThrowError(TypeError);
  });

  test("the types demand params and a required query", () => {
    // @ts-expect-error: the model route needs its ref
    expect(() => routeUrl(ROUTES.model)).toThrowError(TypeError);
    // @ts-expect-error: the compare route needs a query with both refs
    expect(routeUrl(ROUTES.compare)).toBe("/api/v1/compare");
    // @ts-expect-error: element keys are typed
    expect(routeUrl(ROUTES.element, { params: { ref: "main", key: "erp" } })).toBe(
      "/api/v1/refs/main/elements/erp",
    );
  });

  test("round-trips through URL decoding", () => {
    const url = routeUrl(ROUTES.diagnostics, {
      params: { ref: "snapshot/ist-2026-q4" },
      query: { severity: "error", department: ["org:a&b", "org:c d"] },
    });
    const [path, search] = url.split("?") as [string, string];
    expect(decodeURIComponent(path.split("/")[4] as string)).toBe("snapshot/ist-2026-q4");
    expect(search.split("&").map((pair) => pair.split("=").map(decodeURIComponent))).toEqual([
      ["department", "org:a&b"],
      ["department", "org:c d"],
      ["severity", "error"],
    ]);
  });
});

describe("parseRequest", () => {
  test("returns the parsed parts; parts without a schema are undefined", () => {
    const result = parseRequest(ROUTES.diagnostics, {
      params: { ref: "main" },
      query: { severity: "error" },
      body: { ignored: true },
    });
    expect(result).toEqual({
      success: true,
      data: { params: { ref: "main" }, query: { severity: ["error"] }, body: undefined },
    });
  });

  test("collects the issues of all parts into one bad_request error", () => {
    const result = parseRequest(ROUTES.stageUpload, {
      params: { ref: "snapshot/ist-2026-q4" },
      body: { kind: "files", files: [{ path: "../x.c4v", content: "" }] },
    });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe("bad_request");
    const issues = (result.error.details as { issues: { part: string; path: unknown[] }[] }).issues;
    expect(issues.map((issue) => issue.part)).toEqual(["params", "body"]);
    expect(issues[0]?.path).toEqual(["ref"]);
    expect(issues[1]?.path).toEqual(["files", 0, "path"]);
  });

  test("parses the proposal number from the path; a body-less write ignores the body", () => {
    expect(parseRequest(ROUTES.withdrawProposal, { params: { number: "42" } })).toEqual({
      success: true,
      data: { params: { number: 42 }, query: undefined, body: undefined },
    });
    const refused = parseRequest(ROUTES.commitToProposal, {
      params: { number: "x" },
      body: { expectedHead: "abc", changes: {}, origin: "git" },
    });
    expect(refused.success).toBe(false);
    if (refused.success) return;
    const issues = (refused.error.details as { issues: { part: string; path: unknown[] }[] })
      .issues;
    expect(issues.map((issue) => [issue.part, issue.path[0]])).toEqual([
      ["params", "number"],
      ["body", "expectedHead"],
      ["body", "origin"],
    ]);
  });

  test("refuses edits on tags and malformed operations as bad_request", () => {
    const result = parseRequest(ROUTES.commitEdits, {
      params: { ref: "snapshot/ist-2026-q4" },
      body: {
        operations: [{ op: "removeStep", process: "o2c", step: "Task_A" }],
        expectedHead: COMMIT,
        planHash: "3f1c0a528d7e4c1b",
      },
    });
    expect(result.success).toBe(false);
    if (result.success) return;
    const issues = (result.error.details as { issues: { part: string; path: unknown[] }[] }).issues;
    expect(issues.map((issue) => [issue.part, issue.path])).toEqual([
      ["params", ["ref"]],
      ["body", ["operations", 0, "process"]],
    ]);
  });

  test("validates a missing body against the schema", () => {
    const result = parseRequest(ROUTES.login, {});
    expect(result.success).toBe(false);
  });
});

describe("types", () => {
  test("RouteInput requires params and body where the route declares them", () => {
    expectTypeOf<RouteInput<typeof ROUTES.model>["params"]>().toEqualTypeOf<{ ref: string }>();
    expectTypeOf<RouteInput<typeof ROUTES.diagnostics>["query"]>().toEqualTypeOf<{
      severity?: Severity | Severity[] | undefined;
      department?: OrgKey | OrgKey[] | undefined;
      code?: `C4V-${string}` | `C4V-${string}`[] | undefined;
    }>();
    expectTypeOf<RouteInput<typeof ROUTES.refs>["params"]>().toEqualTypeOf<undefined>();
    expectTypeOf<RouteInput<typeof ROUTES.login>["body"]>().toEqualTypeOf<{
      username: string;
      password: string;
    }>();
  });

  test("ParsedRequest and RouteResponse give the server's and client's types", () => {
    expectTypeOf<ParsedRequest<typeof ROUTES.diagnostics>["query"]["severity"]>().toEqualTypeOf<
      Severity[] | undefined
    >();
    expectTypeOf<ParsedRequest<typeof ROUTES.refs>["body"]>().toEqualTypeOf<undefined>();
    expectTypeOf<RouteResponse<typeof ROUTES.model>["model"]>().toEqualTypeOf<CompanyModel>();
    expectTypeOf<RouteResponse<typeof ROUTES.session>>().toEqualTypeOf<Session>();
    expectTypeOf<RouteResponse<typeof ROUTES.stageUpload>>().toEqualTypeOf<UploadPreview>();
    expectTypeOf<RouteResponse<typeof ROUTES.logout>>().toEqualTypeOf<LogoutResponse>();
    expectTypeOf<
      ParsedRequest<typeof ROUTES.previewEdits>["body"]["operations"][number]
    >().toEqualTypeOf<EditOperation>();
    expectTypeOf<RouteResponse<typeof ROUTES.previewEdits>>().toEqualTypeOf<EditPreview>();
    expectTypeOf<RouteResponse<typeof ROUTES.listApiTokens>>().toEqualTypeOf<ApiTokensResponse>();
    expectTypeOf<RouteResponse<typeof ROUTES.createApiToken>>().toEqualTypeOf<CreatedApiToken>();
    expectTypeOf<RouteResponse<typeof ROUTES.createRoleMapping>>().toEqualTypeOf<RoleMapping>();
    expectTypeOf<RouteResponse<typeof ROUTES.revokeApiToken>>().toEqualTypeOf<undefined>();
    expectTypeOf<
      RouteResponse<typeof ROUTES.listAllApiTokens>
    >().toEqualTypeOf<AdminApiTokensResponse>();
    expectTypeOf<RouteResponse<typeof ROUTES.revokeAnyApiToken>>().toEqualTypeOf<undefined>();
    expectTypeOf<RouteInput<typeof ROUTES.createApiToken>["body"]>().toEqualTypeOf<{
      name: string;
      expiresInDays?: number | undefined;
      scopes?: ("read" | "propose" | "commit")[] | undefined;
    }>();
    expectTypeOf<RouteResponse<typeof ROUTES.workspace>["files"]>().toEqualTypeOf<
      { path: string; content: string }[]
    >();
  });

  test("proposal numbers: clients send a number or its text, handlers get a number", () => {
    expectTypeOf<RouteInput<typeof ROUTES.proposal>["params"]>().toEqualTypeOf<{
      number: string | number;
    }>();
    expectTypeOf<ParsedRequest<typeof ROUTES.proposal>["params"]>().toEqualTypeOf<{
      number: number;
    }>();
    expectTypeOf<RouteResponse<typeof ROUTES.createProposal>>().toEqualTypeOf<ProposalSummary>();
    expectTypeOf<RouteResponse<typeof ROUTES.proposal>>().toEqualTypeOf<ProposalDetail>();
    expectTypeOf<RouteResponse<typeof ROUTES.deleteComment>>().toEqualTypeOf<undefined>();
    type CreateBody = ParsedRequest<typeof ROUTES.createProposal>["body"];
    expectTypeOf<Exclude<CreateBody["source"], undefined>>().toEqualTypeOf<
      "changes" | "operations"
    >();
    expectTypeOf<Exclude<CreateBody, { source: "operations" }>["origin"]>().toEqualTypeOf<
      "editor" | "form" | "bpmn" | "review" | "upload"
    >();
    // From operations the origin is the server's; the body has none.
    expectTypeOf<Extract<CreateBody, { source: "operations" }>>().not.toHaveProperty("origin");
    expectTypeOf<
      Extract<CreateBody, { source: "operations" }>["operations"][number]
    >().toEqualTypeOf<EditOperation>();
  });
});
