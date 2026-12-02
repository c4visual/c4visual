import {
  CreateInterviewProposalCommentRequest,
  isRouteRole,
  isUserRole,
  ROUTES,
  roleAllows,
  USER_ROLES,
} from "@c4visual/api-contract";
import { expect, test } from "vitest";

test("explicit identity-only routes do not create another user role or weaken ordinary reads", () => {
  expect(USER_ROLES).toEqual(["viewer", "keyuser", "expert", "admin"]);
  expect(isRouteRole("authenticated")).toBe(true);
  expect(isUserRole("authenticated")).toBe(false);
  expect(roleAllows("authenticated", undefined)).toBe(false);
  expect(roleAllows("authenticated", null)).toBe(true);
  expect(roleAllows("authenticated", "admin")).toBe(true);
  expect(roleAllows("viewer", null)).toBe(false);
  const identityRoutes = Object.entries(ROUTES).filter(
    ([, route]) => route.role === "authenticated",
  );
  expect(identityRoutes.map(([name]) => name).sort()).toEqual([
    "acquireInterviewReviewWriter",
    // ADR-0038: a local account changes its own password, also before a role is assigned.
    "changePassword",
    "confirmInterview",
    "createInterviewProposalComment",
    "identitySession",
    "interviewParticipation",
    "interviewProposal",
    "interviewProposalComments",
    "interviewProposalReview",
    "interviewSession",
    "interviewSubmission",
    "myInterviewProposals",
    "myInterviews",
    // ADR-0036: one's own address for Konto → "Benachrichtigungen", also before a role is assigned.
    "myMail",
    "prepareInterviewConfirmation",
    "proposalInterview",
    "reopenInterview",
    "revokeInterviewProposalAccess",
    "submitInterview",
    // A user's own presentation preferences, also before a role is assigned.
    "updateUserPreferences",
    "userPreferences",
  ]);
  for (const [, route] of identityRoutes) {
    expect(route.tokenScope).toBe("none");
    expect("grantAware" in route && route.grantAware).toBe(false);
  }
  for (const name of [
    "session",
    "model",
    "workspace",
    "file",
    "refs",
    "proposal",
    "listProposals",
  ] as const)
    expect(ROUTES[name].role).toBe("viewer");
});
test("participant replies contain text only, without review powers, operations or binding claims", () => {
  expect(
    CreateInterviewProposalCommentRequest.parse({ body: "Please see my clarification." }),
  ).toEqual({ body: "Please see my clarification." });
  for (const extra of [
    { requestsChanges: true },
    { elementKey: "org:other" },
    { operations: [] },
    { originRef: "forged" },
    { proposalNumber: 99 },
  ])
    expect(
      CreateInterviewProposalCommentRequest.safeParse({ body: "Reply", ...extra }).success,
    ).toBe(false);
  expect(CreateInterviewProposalCommentRequest.safeParse({ body: " " }).success).toBe(false);
});
