import { expect, test } from "vitest";
import * as API from "../src/index.js";

const person = "d221f042-d074-4e0f-a95b-350119ef067d";
test("invitations require a known account UUID and one department, never an email or transport override", () => {
  expect(API).toHaveProperty("CreateInterviewInvitationRequest");
  const schema = API.CreateInterviewInvitationRequest;
  expect(schema.safeParse({ userId: person, department: "org:vertrieb" }).success).toBe(true);
  for (const body of [
    { email: "person@example.test", department: "org:vertrieb" },
    { userId: person, department: "org:vertrieb.child" },
    { userId: person, department: "org:vertrieb", transport: "rest" },
    { userId: person, department: "org:vertrieb", expiresAt: "2099-01-01" },
  ])
    expect(schema.safeParse(body).success).toBe(false);
});

test("a department start cannot nominate another person; list queries are bounded", () => {
  expect(API).toHaveProperty("StartOwnInterviewRequest");
  expect(API.StartOwnInterviewRequest.safeParse({ department: "org:vertrieb" }).success).toBe(true);
  expect(
    API.StartOwnInterviewRequest.safeParse({ userId: person, department: "org:vertrieb" }).success,
  ).toBe(false);
  expect(API.InterviewListQuery.safeParse({ limit: "201" }).success).toBe(false);
  expect(API.InterviewListQuery.parse({ limit: "25", cursor: person })).toEqual({
    limit: 25,
    cursor: person,
  });
});

test("a pending invitation takes one address, trimmed and lower case, and one department", () => {
  const schema = API.CreatePendingInterviewInvitationRequest;
  expect(schema.parse({ email: "  Anna.Berg@Example.TEST ", department: "org:vertrieb" })).toEqual({
    email: "anna.berg@example.test",
    department: "org:vertrieb",
  });
  expect(
    schema.parse({
      email: "anna.berg@example.test",
      department: "org:vertrieb",
      focus: { areas: ["value-stream"], note: "" },
    }).focus,
  ).toEqual({ areas: ["value-stream"], note: "" });
  for (const body of [
    { email: "not an address", department: "org:vertrieb" },
    { email: `${"a".repeat(250)}@example.test`, department: "org:vertrieb" },
    { email: "anna.berg@example.test", department: "vertrieb" },
    { email: "anna.berg@example.test", department: "org:vertrieb", userId: person },
    { email: "anna.berg@example.test", department: "org:vertrieb", expiresAt: "2099-01-01" },
  ])
    expect(schema.safeParse(body).success, JSON.stringify(body)).toBe(false);
});

test("pending invitations are listed with their address; the audit carries no address", () => {
  const listed = {
    id: person,
    email: "anna.berg@example.test",
    department: "org:vertrieb",
    invitedBy: null,
    createdAt: "2026-12-10T10:00:00.000Z",
    expiresAt: "2026-12-24T10:00:00.000Z",
    focus: null,
  };
  expect(
    API.PendingInterviewInvitationsResponse.parse({ items: [listed], nextCursor: null }).items[0],
  ).toEqual(listed);
  expect(API.PENDING_INVITATION_CONFLICTS).toEqual(["known_account", "pending_exists"]);
  expect(Object.keys(API.AuditPendingInvitation.shape)).not.toContain("email");
  expect(API.AUDIT_EVENT_TYPES).toContain("interview-pending");
});

test("a process interview names one process key; a department start names none (ADR-0017, 2026-12-12)", () => {
  const schema = API.CreateInterviewInvitationRequest;
  const base = { userId: person, department: "org:vertrieb" };
  expect(schema.parse({ ...base, process: "process:o2c" }).process).toBe("process:o2c");
  expect(schema.parse({ ...base, process: null }).process).toBeNull();
  for (const process of [
    "o2c",
    "org:vertrieb",
    "process:a.b",
    "process:",
    `process:${"a".repeat(200)}`,
  ])
    expect(schema.safeParse({ ...base, process }).success, process).toBe(false);
  expect(
    API.CreatePendingInterviewInvitationRequest.safeParse({
      email: "person@example.test",
      department: "org:vertrieb",
      process: "process:o2c",
    }).success,
  ).toBe(true);
  expect(
    API.StartOwnInterviewRequest.safeParse({ department: "org:vertrieb", process: "process:o2c" })
      .success,
  ).toBe(false);
  expect(API.INTERVIEW_PROCESS_REFUSALS).toEqual(["process_not_in_department", "process_archived"]);
});
