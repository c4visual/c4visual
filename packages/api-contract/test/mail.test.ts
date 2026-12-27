import { describe, expect, test } from "vitest";
import {
  AUDIT_EVENT_TYPES,
  AUDIT_KINDS,
  AuditEntry,
  AuditMail,
  BeginInterviewRequest,
  INTERVIEW_NOTICE_VERSION,
  MAIL_KINDS,
  MAIL_REQUIRED_VARIABLES,
  MAIL_VARIABLES,
  MailStatusResponse,
  MyMailResponse,
  mailTopicOf,
  ROUTES,
  Session,
  TestMailResponse,
  UpdateUserPreferencesRequest,
  UserPreferences,
} from "../src/index";

const failing = {
  state: "failing",
  configured: true,
  missing: [],
  host: "mail.example.com:587",
  from: "C4visual <c4visual@example.com>",
  publicUrl: "https://c4visual.example.com",
  queued: 3,
  lastSuccessAt: "2026-11-14T07:00:00.000Z",
  lastError: { message: "535 authentication failed", since: "2026-11-14T08:00:00Z" },
  recipientAddress: true,
};

describe("email notifications contract (ADR-0036)", () => {
  test("the admin routes are admins' and session only and take no input", () => {
    expect(ROUTES.mailStatus).toMatchObject({
      method: "GET",
      path: "/api/v1/admin/mail",
      role: "admin",
      tokenScope: "none",
      status: 200,
      response: MailStatusResponse,
      errors: [],
    });
    expect(ROUTES.sendTestMail).toMatchObject({
      method: "POST",
      path: "/api/v1/admin/mail/test",
      role: "admin",
      tokenScope: "none",
      status: 200,
      response: TestMailResponse,
      errors: ["conflict"],
    });
    // No request: neither route can point a mail at an address or a server.
    expect("request" in ROUTES.mailStatus).toBe(false);
    expect("request" in ROUTES.sendTestMail).toBe(false);
    expect(ROUTES.myMail).toMatchObject({
      method: "GET",
      path: "/api/v1/me/mail",
      role: "authenticated",
      tokenScope: "none",
      response: MyMailResponse,
    });
  });

  test("the status carries the host and the sender, never a credential field", () => {
    expect(MailStatusResponse.parse(failing)).toEqual(failing);
    expect(Object.keys(MailStatusResponse.shape).sort()).toEqual([
      "configured",
      "from",
      "host",
      "lastError",
      "lastSuccessAt",
      "missing",
      "publicUrl",
      "queued",
      "recipientAddress",
      "state",
    ]);
    expect(MailStatusResponse.safeParse({ ...failing, state: "running" }).success).toBe(false);
    expect(
      MailStatusResponse.safeParse({ ...failing, missing: ["C4V_SMTP_URL_FILE"] }).success,
    ).toBe(false);
    expect(TestMailResponse.parse({ sent: false, error: "421 try later" })).toEqual({
      sent: false,
      error: "421 try later",
    });
  });

  test("names the variables of the environment and the kinds with their switch", () => {
    expect(MAIL_VARIABLES).toEqual({
      url: "C4V_SMTP_URL",
      urlFile: "C4V_SMTP_URL_FILE",
      from: "C4V_MAIL_FROM",
      publicUrl: "C4V_PUBLIC_URL",
    });
    expect(MAIL_REQUIRED_VARIABLES).toEqual(["C4V_SMTP_URL", "C4V_MAIL_FROM"]);
    expect(Object.fromEntries(MAIL_KINDS.map((kind) => [kind, mailTopicOf(kind)]))).toEqual({
      "review-requested": "review",
      "author-replied": "review",
      "review-conflict": "review",
      "changes-requested": "activity",
      commented: "activity",
      merged: "activity",
      declined: "activity",
      refreshed: "activity",
    });
  });

  test("the switches are preferences; missing means on", () => {
    expect(UserPreferences.parse({})).toEqual({});
    expect(UserPreferences.parse({ mailReview: false, mailActivity: true })).toEqual({
      mailReview: false,
      mailActivity: true,
    });
    expect(UpdateUserPreferencesRequest.safeParse({ mailReview: "off" }).success).toBe(false);
    expect(UpdateUserPreferencesRequest.safeParse({ mailDigest: true }).success).toBe(false);
  });

  test("the session says whether mail is configured; old answers have no flag", () => {
    const session = {
      user: { id: "7b6f3f4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b", displayName: null },
      role: null,
      departments: [],
    };
    expect(Session.parse(session).mail).toBeUndefined();
    expect(Session.parse({ ...session, mail: true }).mail).toBe(true);
  });

  test("an interview's begin may carry the participant's mail choice; left out, nothing is agreed", () => {
    expect(BeginInterviewRequest.parse({ noticeVersion: INTERVIEW_NOTICE_VERSION })).toEqual({
      noticeVersion: INTERVIEW_NOTICE_VERSION,
    });
    expect(
      BeginInterviewRequest.parse({
        noticeVersion: INTERVIEW_NOTICE_VERSION,
        mailNotifications: true,
      }).mailNotifications,
    ).toBe(true);
    expect(
      BeginInterviewRequest.safeParse({
        noticeVersion: INTERVIEW_NOTICE_VERSION,
        mailNotifications: "yes",
      }).success,
    ).toBe(false);
  });

  test("the audit log has mail-queue with the kind and the recipient, mail-test, and the kind mail", () => {
    expect(AUDIT_EVENT_TYPES).toEqual(expect.arrayContaining(["mail-queue", "mail-test"]));
    expect(AUDIT_KINDS).toContain("mail");
    const user = {
      id: "7b6f3f4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b",
      displayName: "Karl Key",
      deleted: false,
    };
    const entry = {
      id: "7",
      at: "2026-11-14T08:00:00.000Z",
      type: "mail-queue",
      actor: null,
      token: null,
      transport: null,
      origin: null,
      ref: null,
      old: null,
      new: null,
      paths: [],
      pathCount: 0,
      proposal: { number: 12, title: "Vertrieb umbenennen" },
      apiToken: null,
      roleMapping: null,
      roleAssignment: null,
      redaction: null,
      sessions: null,
      comment: null,
      mail: { kind: "changes-requested", user },
    };
    expect(AuditEntry.parse(entry).mail).toEqual({ kind: "changes-requested", user });
    // Never an address or a text: the schema has no field for them.
    expect(Object.keys(AuditMail.shape).sort()).toEqual(["kind", "user"]);
  });
});
