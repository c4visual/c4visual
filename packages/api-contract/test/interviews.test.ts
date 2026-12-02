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
