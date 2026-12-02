import {
  AUDIT_LOGIN_METHODS,
  AUDIT_PAGE_MAX,
  AuditEntry,
  AuditEventsResponse,
  AuditQuery,
  AuditUsersResponse,
  parseRequest,
  ROUTES,
  type RouteResponse,
} from "@c4visual/api-contract";
import { describe, expect, expectTypeOf, test } from "vitest";

const ACTOR = { id: "0b6f2d3e-1c4a-4e8b-9a7d-5f3c2b1a0e9d", displayName: "Anna", deleted: false };

const REF_UPDATE = {
  id: "12",
  at: "2026-11-06T09:00:00.000Z",
  type: "ref-update",
  actor: ACTOR,
  token: null,
  transport: "rest",
  origin: "editor",
  ref: "main",
  old: "a".repeat(40),
  new: "b".repeat(40),
  paths: ["catalog/systems.c4v"],
  pathCount: 1,
  proposal: null,
  apiToken: null,
  roleMapping: null,
  roleAssignment: null,
  redaction: null,
  sessions: null,
  comment: null,
};

describe("listAuditEvents", () => {
  test("admins, session only, GET /api/v1/admin/audit", () => {
    const route = ROUTES.listAuditEvents;
    expect([route.method, route.path, route.role, route.tokenScope, route.status]).toEqual([
      "GET",
      "/api/v1/admin/audit",
      "admin",
      "none",
      200,
    ]);
    expect("grantAware" in route).toBe(false);
    expectTypeOf<
      RouteResponse<typeof ROUTES.listAuditEvents>
    >().toEqualTypeOf<AuditEventsResponse>();
  });

  test("the query takes list filters as one value or many, and pages", () => {
    const parsed = parseRequest(ROUTES.listAuditEvents, {
      query: {
        kind: "model",
        origin: ["editor", "git"],
        ref: "main",
        actor: ACTOR.id,
        since: "2026-11-01T00:00:00.000Z",
        cursor: "42",
        limit: "20",
      },
    });
    expect(parsed.success && parsed.data.query).toEqual({
      kind: ["model"],
      origin: ["editor", "git"],
      ref: "main",
      actor: ACTOR.id,
      since: "2026-11-01T00:00:00.000Z",
      cursor: "42",
      limit: 20,
    });
  });

  test("the query refuses unknown filters, bad values and pages beyond the maximum", () => {
    for (const query of [
      { kind: "everything" },
      { origin: "ftp" },
      { actor: "anna" },
      { cursor: "0" },
      { cursor: "-1" },
      { limit: String(AUDIT_PAGE_MAX + 1) },
      { limit: "0" },
      { since: "yesterday" },
      { ip: "127.0.0.1" },
    ]) {
      expect(AuditQuery.safeParse(query).success, JSON.stringify(query)).toBe(false);
    }
  });

  test("entries: a ref update, a token revoke by the server, a role mapping", () => {
    expect(AuditEntry.parse(REF_UPDATE)).toEqual(REF_UPDATE);
    const revoke = {
      ...REF_UPDATE,
      type: "token-revoke",
      actor: null,
      transport: null,
      origin: null,
      ref: null,
      old: null,
      new: null,
      paths: [],
      pathCount: 0,
      apiToken: {
        id: ACTOR.id,
        name: "Laptop",
        owner: { ...ACTOR, displayName: null, deleted: true },
        scopes: null,
        expiresAt: null,
      },
    };
    expect(AuditEntry.parse(revoke)).toEqual(revoke);
    const mapping = {
      ...revoke,
      type: "role-mapping-create",
      actor: ACTOR,
      transport: "rest",
      apiToken: null,
      roleMapping: { id: ACTOR.id, group: "C4visual.Admin", role: "admin", department: null },
    };
    expect(AuditEntry.parse(mapping)).toEqual(mapping);
    // A redaction names the proposal and the fields, never a text.
    const redact = {
      ...mapping,
      type: "proposal-redact",
      roleMapping: null,
      proposal: { number: 12, title: null },
      redaction: { fields: ["title", "reason"] },
    };
    expect(AuditEntry.parse(redact)).toEqual(redact);
    // A direct role assignment names its user.
    const assignment = {
      ...mapping,
      type: "role-assignment-delete",
      roleMapping: null,
      roleAssignment: {
        id: ACTOR.id,
        user: { ...ACTOR, displayName: "Erika" },
        role: "keyuser",
        department: "vertrieb",
      },
    };
    expect(AuditEntry.parse(assignment)).toEqual(assignment);
    expect(AuditQuery.parse({ kind: "role-assignments", type: "role-assignment-create" })).toEqual({
      kind: ["role-assignments"],
      type: ["role-assignment-create"],
    });
    // Ending a person's sessions names whose and how many.
    const sessions = {
      ...mapping,
      type: "sessions-end",
      roleMapping: null,
      sessions: { user: { ...ACTOR, displayName: "Erika" }, count: 2 },
    };
    expect(AuditEntry.parse(sessions)).toEqual(sessions);
    expect(
      AuditEntry.safeParse({ ...sessions, sessions: { ...sessions.sessions, count: -1 } }).success,
    ).toBe(false);
    expect(AuditQuery.parse({ kind: "sessions", type: "sessions-end" })).toEqual({
      kind: ["sessions"],
      type: ["sessions-end"],
    });
    // An admin's delete of a comment on a closed proposal names the proposal, the comment and the
    // proposal's status, never the comment's text.
    const commentDelete = {
      ...mapping,
      type: "comment-delete",
      roleMapping: null,
      proposal: { number: 12, title: "Neue Schnittstelle" },
      comment: { id: "41", status: "merged" },
    };
    expect(AuditEntry.parse(commentDelete)).toEqual(commentDelete);
    expect(
      AuditEntry.safeParse({ ...commentDelete, comment: { id: "", status: "merged" } }).success,
    ).toBe(false);
    expect(
      AuditEntry.safeParse({ ...commentDelete, comment: { id: "41", status: "closed" } }).success,
    ).toBe(false);
    expect(AuditQuery.parse({ kind: "proposals", type: "comment-delete" })).toEqual({
      kind: ["proposals"],
      type: ["comment-delete"],
    });
    // An edit of an open proposal's texts names the proposal and the texts, never a text;
    // `edit` is left out on every other event.
    const edit = {
      ...mapping,
      type: "proposal-edit",
      roleMapping: null,
      proposal: { number: 12, title: "CRM einführen" },
      edit: { fields: ["title", "description"] },
    };
    expect(AuditEntry.parse(edit)).toEqual(edit);
    expect(AuditEntry.parse(REF_UPDATE)).not.toHaveProperty("edit");
    for (const fields of [[], ["reason"], ["body"]]) {
      expect(AuditEntry.safeParse({ ...edit, edit: { fields } }).success).toBe(false);
    }
    expect(AuditQuery.parse({ kind: "proposals", type: "proposal-edit" })).toEqual({
      kind: ["proposals"],
      type: ["proposal-edit"],
    });
    // Sign-ins: who signed in how; failed local admin sign-ins as one event with their
    // number and no actor. Never a user name tried or an address. `login` is left out on every
    // other event.
    const signIn = { ...mapping, type: "login", roleMapping: null };
    for (const method of AUDIT_LOGIN_METHODS) {
      const entry = { ...signIn, login: { method, count: 1 } };
      expect(AuditEntry.parse(entry)).toEqual(entry);
    }
    expect([...AUDIT_LOGIN_METHODS]).toEqual(["local", "oidc"]);
    const failed = {
      ...signIn,
      type: "login-failed",
      actor: null,
      transport: null,
      login: { method: "local", count: 37 },
    };
    expect(AuditEntry.parse(failed)).toEqual(failed);
    expect(AuditEntry.parse(REF_UPDATE)).not.toHaveProperty("login");
    for (const login of [
      { method: "local", count: 0 },
      { method: "password", count: 1 },
      { method: "local" },
    ]) {
      expect(AuditEntry.safeParse({ ...failed, login }).success).toBe(false);
    }
    expect(AuditQuery.parse({ kind: "sessions", type: ["login", "login-failed"] })).toEqual({
      kind: ["sessions"],
      type: ["login", "login-failed"],
    });
    for (const redaction of [{ fields: [] }, { fields: ["body"] }]) {
      expect(AuditEntry.safeParse({ ...redact, redaction }).success).toBe(false);
    }
    expect(AuditEntry.safeParse({ ...REF_UPDATE, paths: Array(201).fill("x") }).success).toBe(
      false,
    );
  });

  test("the answer carries the retention and the cursor", () => {
    const answer = { events: [REF_UPDATE], nextCursor: "12", retentionDays: 365 };
    expect(AuditEventsResponse.parse(answer)).toEqual(answer);
    expect(AuditEventsResponse.safeParse({ ...answer, nextCursor: "" }).success).toBe(false);
  });
});

describe("listAuditUsers", () => {
  test("admins, session only, GET /api/v1/admin/users", () => {
    const route = ROUTES.listAuditUsers;
    expect([route.method, route.path, route.role, route.tokenScope, route.status]).toEqual([
      "GET",
      "/api/v1/admin/users",
      "admin",
      "none",
      200,
    ]);
    expect("grantAware" in route).toBe(false);
    expect("request" in route).toBe(false);
    expectTypeOf<RouteResponse<typeof ROUTES.listAuditUsers>>().toEqualTypeOf<AuditUsersResponse>();
  });

  test("the answer lists people as the audit log names them, deleted ones too", () => {
    const gone = { id: "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f", displayName: null, deleted: true };
    const answer = { users: [ACTOR, gone] };
    expect(AuditUsersResponse.parse(answer)).toEqual(answer);
    expect(AuditUsersResponse.safeParse({ users: [{ ...ACTOR, id: "anna" }] }).success).toBe(false);
  });
});
