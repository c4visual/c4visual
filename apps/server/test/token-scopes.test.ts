import {
  ROUTES as API,
  type RouteDescriptor as ContractRoute,
  type RouteTokenScope,
  TOKEN_SCOPES,
  type TokenScope,
} from "@c4visual/api-contract";
import { fastifyCookie } from "@fastify/cookie";
import { type FastifyInstance, fastify } from "fastify";
import { afterEach, describe, expect, test } from "vitest";
import { registerAccessControl, requireTokenScope } from "../src/auth/access.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { sessionCookie } from "../src/auth/cookie.ts";
import type { Role } from "../src/auth/roles.ts";
import { createSession } from "../src/auth/sessions.ts";
import { addContractRoute, addRoute, ROUTES } from "../src/routes/descriptors.ts";
import { SESSION_SECRET, type TestDatabase, userWith, useTestDatabases } from "./helpers.ts";

// Route scopes (ADR-0024) against the access hook alone: every contract and server route is
// registered with its real descriptor and a stub that answers 200 `{ admitted: true }` before any
// handler or request parsing runs, so no git, compile or service is involved.

const newDatabase = useTestDatabases();
const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

interface Probe {
  readonly name: string;
  readonly method: string;
  readonly url: string;
  readonly role: string;
  readonly tokenScope: RouteTokenScope;
  /** `git` routes take HTTP Basic with the token as the password, never a cookie or a bearer. */
  readonly git: boolean;
}

const serverShapes = new Set(Object.values(ROUTES).map((route) => `${route.method} ${route.url}`));

/** Contract routes, but any the server also lists as its own (none at present). */
const contractRoutes: readonly (readonly [string, ContractRoute])[] = Object.entries(API).filter(
  ([, route]) => !serverShapes.has(`${route.method} ${route.path}`),
);

/** A concrete URL of a route; any param value does, the hook runs before parsing. */
const concrete = (path: string) => path.replace(/:[A-Za-z]+/g, "1").replace("*", "x.js");

const probes: readonly Probe[] = [
  ...contractRoutes.map(([name, route]) => ({
    name,
    method: route.method,
    url: concrete(route.path),
    role: route.role,
    tokenScope: route.tokenScope,
    git: false,
  })),
  // Not those of the knowledge container, which nobody here opens (test/knowledge-job-routes.test.ts).
  ...Object.entries(ROUTES)
    .filter(([, route]) => !("credential" in route))
    .map(([name, route]) => ({
      name: `server:${name}`,
      method: route.method,
      url: concrete(route.url),
      role: route.role,
      tokenScope: route.tokenScope,
      git: "transport" in route && route.transport === "git",
    })),
];

async function stubApp(database: TestDatabase): Promise<FastifyInstance> {
  const app = fastify();
  apps.push(app);
  await app.register(fastifyCookie, { secret: SESSION_SECRET });
  registerAccessControl(app, { db: database.db, cookie: sessionCookie(false) });
  // After access control, before any handler: the request was admitted.
  app.addHook("preHandler", async (_request, reply) => {
    await reply.code(200).send({ admitted: true });
    return reply;
  });
  const never = async (): Promise<never> => {
    throw new Error("a stubbed route's handler ran");
  };
  for (const [, route] of contractRoutes) addContractRoute(app, route, never);
  for (const route of Object.values(ROUTES)) addRoute(app, route, never);
  await app.ready();
  return app;
}

async function tokenOf(
  database: TestDatabase,
  grants: ReadonlyArray<{ role: Role; department?: string }>,
  scopes: readonly TokenScope[],
): Promise<string> {
  const userId = await userWith(database, grants);
  const { token } = await createApiToken(database.db, {
    userId,
    name: "probe",
    expiresInDays: 1,
    scopes,
  });
  return token;
}

/** The `Authorization` header of an API token on the probe's route. */
function tokenHeader(probe: Probe, token: string): Record<string, string> {
  const authorization = probe.git
    ? `Basic ${Buffer.from(`git:${token}`).toString("base64")}`
    : `Bearer ${token}`;
  return { authorization };
}

function call(app: FastifyInstance, probe: Probe, headers: Record<string, string>) {
  return app.inject({ method: probe.method as "GET", url: probe.url, headers });
}

describe("route token scopes (ADR-0024)", () => {
  test("every contract and server route declares one", () => {
    for (const probe of probes) {
      expect(["read", "propose", "commit", "none"], probe.name).toContain(probe.tokenScope);
    }
  });

  test("a session passes every route its role allows, whatever the scope, except git's", async () => {
    const database = await newDatabase();
    const app = await stubApp(database);
    const userId = await userWith(database, [{ role: "admin" }]);
    const { token } = await createSession(database.db, { userId, ttlHours: 1 });
    const cookie = `c4v_session=${app.signCookie(token)}`;
    for (const probe of probes) {
      const response = await call(app, probe, { cookie });
      if (probe.git) {
        // Cookies are ignored on /git (ADR-0024): a browser session never fetches or pushes.
        expect(response.statusCode, probe.name).toBe(401);
        continue;
      }
      expect(response.statusCode, probe.name).toBe(200);
      expect(response.json(), probe.name).toEqual({ admitted: true });
    }
  });

  test.each(TOKEN_SCOPES)("a [%s] token passes exactly the routes of that scope", async (scope) => {
    const database = await newDatabase();
    const app = await stubApp(database);
    const token = await tokenOf(database, [{ role: "admin" }], [scope]);
    for (const probe of probes) {
      const response = await call(app, probe, tokenHeader(probe, token));
      if (probe.role === "public" || probe.tokenScope === scope) {
        expect(response.statusCode, probe.name).toBe(200);
      } else if (probe.tokenScope === "none") {
        expect(response.statusCode, probe.name).toBe(403);
        expect(response.json(), probe.name).toMatchObject({ code: "session_required" });
      } else {
        expect(response.statusCode, probe.name).toBe(403);
        expect(response.json(), probe.name).toEqual({
          code: "forbidden",
          message: `The API token lacks the scope ${probe.tokenScope}`,
          details: { scope: probe.tokenScope },
        });
      }
    }
  });

  // Such a token can never change main or close a proposal as reviewer.
  test("an Expert [read, propose] token is refused on every route that changes main", async () => {
    const database = await newDatabase();
    const app = await stubApp(database);
    const token = await tokenOf(database, [{ role: "expert" }], ["read", "propose"]);
    const named = ["mergeProposal", "declineProposal", "commitEdits", "commitChanges"];
    const commitRoutes = probes.filter((probe) => probe.tokenScope === "commit");
    expect(commitRoutes.map((probe) => probe.name)).toEqual(
      expect.arrayContaining([...named, "commitUpload"]),
    );
    for (const probe of commitRoutes) {
      const response = await call(app, probe, tokenHeader(probe, token));
      expect(response.statusCode, probe.name).toBe(403);
      // An admin route (the demo loads) refuses an Expert on the role, before
      // the scope.
      expect(response.json(), probe.name).toMatchObject(
        probe.role === "admin"
          ? { code: "forbidden", message: "Requires role admin" }
          : { code: "forbidden", details: { scope: "commit" } },
      );
    }
    expect(
      commitRoutes.filter((probe) => probe.role === "admin").map((probe) => probe.name),
    ).toEqual(["loadDemo", "loadDemoRefs"]);
    // The same token reads and proposes.
    for (const name of ["model", "createProposal", "commitToProposal", "createComment"] as const) {
      const probe = probes.find((candidate) => candidate.name === name);
      if (!probe) throw new Error(`no probe ${name}`);
      const response = await call(app, probe, tokenHeader(probe, token));
      expect(response.statusCode, name).toBe(200);
    }
  });

  test("session-only routes answer a token 403 session_required, before the role", async () => {
    const database = await newDatabase();
    const app = await stubApp(database);
    const viewer = await tokenOf(database, [{ role: "viewer" }], ["read"]);
    const sessionOnly = probes.filter(
      (probe) => probe.tokenScope === "none" && probe.role !== "public",
    );
    expect(sessionOnly.map((probe) => probe.name).sort()).toEqual([
      "acquireInterviewReviewWriter",
      "acquireInterviewWriter",
      "addDocumentDraftFile",
      "addWordImportFile",
      "adminPicture",
      "aiSettings",
      "allowPicture",
      "answerReaderReport",
      "areas",
      "beginInterview",
      "cancelInterview",
      "changeKnowledgeFile",
      "changePassword",
      "checkAiConnection",
      "confirmDocument",
      "confirmInterview",
      "continueKnowledgeSite",
      "correctInterviewDraft",
      "createAndMergeProposal",
      "createApiToken",
      "createColourProfile",
      "createDocumentDraft",
      "createInterviewInvitation",
      "createInterviewProposalComment",
      "createKnowledgeSource",
      "createLocalAccount",
      "createPendingInterviewInvitation",
      "createReaderReport",
      "createRoleAssignment",
      "createRoleMapping",
      "createValueStreamDraftProposal",
      "createValueStreamIdeaDraft",
      "createValueStreamReport",
      "createWordImport",
      "decideOAuthAuthorization",
      "deleteColourProfile",
      "deleteKnowledgeSource",
      "deleteLocalAccount",
      "deleteReaderReport",
      "deleteRoleAssignment",
      "deleteRoleMapping",
      "dictionaryDifferences",
      "disableLocalAccount",
      "discardDocumentDraft",
      "discardTestCaseDraft",
      "discardWordImport",
      "documentDraft",
      "documentDraftPicture",
      "documentDrafts",
      "enableLocalAccount",
      "endUserSessions",
      "heartbeatInterviewWriter",
      "identitySession",
      "interviewBriefing",
      "interviewBriefingVersion",
      "interviewDocumentChoices",
      "interviewDraftPreview",
      "interviewParticipation",
      "interviewProposal",
      "interviewProposalComments",
      "interviewProposalReview",
      "interviewSession",
      "interviewSubmission",
      "interviewTurn",
      "keepDraftPictures",
      "knowledgeChanges",
      "knowledgeContainer",
      "knowledgeFiles",
      "knowledgeIndex",
      "knowledgePageInUse",
      "knowledgeSite",
      "knowledgeSiteLook",
      "knowledgeState",
      "knowledgeUpdates",
      "listAllApiTokens",
      "listApiTokens",
      "listAuditEvents",
      "listAuditUsers",
      "listInterviewInvitations",
      "listInterviewKnownUsers",
      "listLocalAccounts",
      "listPendingInterviewInvitations",
      "listPictures",
      "listReaderReports",
      "listRoleAssignments",
      "listRoleMappings",
      "lookAtKnowledgeSite",
      "mailStatus",
      "makeSupportFile",
      "markAiTexts",
      "mergeImportProposals",
      "mirrorStatus",
      "moveKnowledgeSource",
      "myInterviewProposals",
      "myInterviews",
      "myMail",
      "oauthAuthorization",
      "openKnowledgeFiles",
      "openReaderReports",
      "passReaderReport",
      "pauseInterview",
      "pauseKnowledgeSite",
      "placeDictionaryFile",
      "placeKnowledgeFile",
      "prepareInterviewConfirmation",
      "proposalInterview",
      "proposedDocuments",
      "readerReportHelp",
      "rebuildKnowledgeIndex",
      "redactProposal",
      "refuseKnowledgeState",
      "removeDocumentDraftFile",
      "removeKnowledgePage",
      "removePictures",
      "removeWordImportFile",
      "reopenInterview",
      "requestOutcome",
      "resetInterviewBriefing",
      "resetLocalAccountPassword",
      "restoreInterviewBriefing",
      "resumeInterview",
      "revokeAnyApiToken",
      "revokeApiToken",
      "revokeInterviewProposalAccess",
      "revokePendingInterviewInvitation",
      "revokeUserApiTokens",
      "saveWordImport",
      "scheduleKnowledgeUpdates",
      "sendKnowledgeFile",
      "sendTestMail",
      "setDefaultColourProfile",
      "setInstructionWarnings",
      "setInterviewProcess",
      "setKnowledgeAi",
      "setKnowledgeBasis",
      "setReaderReportHelp",
      "setReaderReportState",
      "setValueStreamReportSchedule",
      "startDocumentDraft",
      "startKnowledgeSelfTest",
      "startKnowledgeSite",
      "startKnowledgeUpdate",
      "startOwnInterview",
      "startTestCaseDraft",
      "submitInterview",
      "switchArea",
      "syncMirror",
      "testCaseDraft",
      "testCaseDraftBasis",
      "updateAiSettings",
      "updateColourProfile",
      "updateInterviewBriefing",
      "updateKnowledgeSource",
      "updateUserPreferences",
      "uploadPicture",
      "useKnowledgeState",
      "userAccess",
      "userPreferences",
      "valueStreamReportSchedules",
      "waiting",
      "waitingCount",
      "wordImport",
      "wordImportFile",
      "wordImportOriginal",
      "wordImportPicture",
      "wordImportProposals",
    ]);
    for (const probe of sessionOnly) {
      const response = await call(app, probe, { authorization: `Bearer ${viewer}` });
      expect(response.statusCode, probe.name).toBe(403);
      expect(response.json(), probe.name).toEqual({
        code: "session_required",
        message: "This route needs a login session, not an API token",
      });
    }
  });

  test("the role still decides first: a viewer [read] token is refused above viewer", async () => {
    const database = await newDatabase();
    const app = await stubApp(database);
    const token = await tokenOf(database, [{ role: "viewer" }], ["read"]);
    const stage = probes.find((probe) => probe.name === "stageUpload");
    if (!stage) throw new Error("no stageUpload");
    const response = await call(app, stage, { authorization: `Bearer ${token}` });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ code: "forbidden", message: "Requires role keyuser" });
  });
});

describe("requireTokenScope", () => {
  // A route whose scope depends on the body declares the lowest one; the handler asks for more.
  test("refuses a token without the scope as the hook does; sessions pass", () => {
    const request = (scopes: readonly TokenScope[]) =>
      ({ auth: { scopes } }) as unknown as Parameters<typeof requireTokenScope>[0];
    expect(() => requireTokenScope(request(TOKEN_SCOPES), "commit")).not.toThrow();
    expect(() => requireTokenScope(request(["read", "propose"]), "propose")).not.toThrow();
    expect(() => requireTokenScope(request(["read", "propose"]), "commit")).toThrow(
      expect.objectContaining({
        code: "forbidden",
        statusCode: 403,
        message: "The API token lacks the scope commit",
        details: { scope: "commit" },
      }),
    );
  });
});
