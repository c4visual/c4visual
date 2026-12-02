import { describe, expect, expectTypeOf, test } from "vitest";
import {
  API_ERROR_CODES,
  API_ERROR_STATUS,
  AUDIT_EVENT_TYPES,
  AUDIT_KINDS,
  AuditEntry,
  AuthMethods,
  ChangePasswordRequest,
  CreateLocalAccountRequest,
  InvalidPasswordDetails,
  LOCAL_ACCOUNT_ACTIONS,
  LOCAL_PASSWORD_MAX,
  LOCAL_PASSWORD_MIN,
  type LocalAccount,
  LocalAccountParams,
  type LocalAccountPassword,
  LocalAccountsResponse,
  LocalAccountUsername,
  LoginWithNewPasswordRequest,
  localAccountsEnabled,
  normalizeLocalUsername,
  PASSWORD_PROBLEMS,
  passwordProblem,
  ROUTES,
  type RouteResponse,
  Session,
} from "../src/index";

describe("local accounts contract (ADR-0038)", () => {
  test("the routes: admins manage accounts from a session; the person changes the password", () => {
    const shape = (name: keyof typeof ROUTES) => {
      const route = ROUTES[name];
      return [route.method, route.path, route.role, route.tokenScope, route.status];
    };
    expect({
      listLocalAccounts: shape("listLocalAccounts"),
      createLocalAccount: shape("createLocalAccount"),
      resetLocalAccountPassword: shape("resetLocalAccountPassword"),
      disableLocalAccount: shape("disableLocalAccount"),
      enableLocalAccount: shape("enableLocalAccount"),
      deleteLocalAccount: shape("deleteLocalAccount"),
      changePassword: shape("changePassword"),
      loginWithNewPassword: shape("loginWithNewPassword"),
    }).toEqual({
      listLocalAccounts: ["GET", "/api/v1/admin/local-accounts", "admin", "none", 200],
      createLocalAccount: ["POST", "/api/v1/admin/local-accounts", "admin", "none", 201],
      resetLocalAccountPassword: [
        "POST",
        "/api/v1/admin/local-accounts/:id/password",
        "admin",
        "none",
        200,
      ],
      disableLocalAccount: [
        "POST",
        "/api/v1/admin/local-accounts/:id/disable",
        "admin",
        "none",
        200,
      ],
      enableLocalAccount: ["POST", "/api/v1/admin/local-accounts/:id/enable", "admin", "none", 200],
      deleteLocalAccount: ["DELETE", "/api/v1/admin/local-accounts/:id", "admin", "none", 204],
      changePassword: ["POST", "/api/v1/account/password", "authenticated", "none", 204],
      loginWithNewPassword: ["POST", "/api/v1/auth/login/password", "public", "none", 200],
    });
    expectTypeOf<
      RouteResponse<typeof ROUTES.createLocalAccount>
    >().toEqualTypeOf<LocalAccountPassword>();
    expectTypeOf<
      RouteResponse<typeof ROUTES.resetLocalAccountPassword>
    >().toEqualTypeOf<LocalAccountPassword>();
    expectTypeOf<RouteResponse<typeof ROUTES.disableLocalAccount>>().toEqualTypeOf<LocalAccount>();
    expect(ROUTES.deleteLocalAccount.request.params).toBe(LocalAccountParams);
    expect(ROUTES.createLocalAccount.errors).toEqual([
      "conflict",
      "local_accounts_disabled",
      "too_many_attempts",
    ]);
    // The admin's own account is `conflict`: a reset would end the session that asks for it.
    expect(ROUTES.resetLocalAccountPassword.errors).toEqual([
      "not_found",
      "conflict",
      "local_accounts_disabled",
      "too_many_attempts",
    ]);
    expect(ROUTES.deleteLocalAccount.errors).toEqual([
      "not_found",
      "conflict",
      "local_accounts_disabled",
    ]);
    expect(ROUTES.changePassword.errors).toEqual([
      "not_found",
      "invalid_credentials",
      "invalid_password",
      "local_accounts_disabled",
      "too_many_attempts",
    ]);
    // The first sign-in: `login` refuses a one-time password, the second route replaces it.
    expect(ROUTES.login.errors).toEqual([
      "invalid_credentials",
      "password_change_required",
      "rate_limited",
      "too_many_attempts",
    ]);
    expect(ROUTES.loginWithNewPassword.errors).toEqual([
      "invalid_credentials",
      "invalid_password",
      "rate_limited",
      "too_many_attempts",
    ]);
    expect(ROUTES.loginWithNewPassword.response).toBe(Session);
  });

  test("the new error codes are appended: 403, 422 and 409", () => {
    expect(API_ERROR_CODES.slice(API_ERROR_CODES.indexOf("proposal_diverged") + 1)).toEqual(
      expect.arrayContaining([
        "password_change_required",
        "invalid_password",
        "local_accounts_disabled",
      ]),
    );
    expect(API_ERROR_STATUS.password_change_required).toBe(403);
    expect(API_ERROR_STATUS.invalid_password).toBe(422);
    expect(API_ERROR_STATUS.local_accounts_disabled).toBe(409);
    expect(InvalidPasswordDetails.parse({ reason: "common" })).toEqual({ reason: "common" });
    expect(InvalidPasswordDetails.safeParse({ reason: "weak" }).success).toBe(false);
  });

  test("auto is on exactly without OIDC; true and false say it themselves", () => {
    expect(localAccountsEnabled("auto", false)).toBe(true);
    expect(localAccountsEnabled("auto", true)).toBe(false);
    expect(localAccountsEnabled("true", true)).toBe(true);
    expect(localAccountsEnabled("true", false)).toBe(true);
    expect(localAccountsEnabled("false", false)).toBe(false);
    expect(localAccountsEnabled("false", true)).toBe(false);
  });

  test("user names: lower case, 2-64 characters, letters digits . _ - @", () => {
    for (const name of [
      "ab",
      "anna.weber",
      "a.weber@example.com",
      "kb-01",
      "x_y",
      "a".repeat(64),
    ]) {
      expect(LocalAccountUsername.safeParse(name).success, name).toBe(true);
    }
    for (const name of ["", "a", "Anna", ".anna", "anna.", "anna weber", "a".repeat(65), "änna"]) {
      expect(LocalAccountUsername.safeParse(name).success, name).toBe(false);
    }
    expect(normalizeLocalUsername("  Anna.Weber ")).toBe("anna.weber");
  });

  test("password rules: length, not the user name, not a common one, not the old one", () => {
    expect(LOCAL_PASSWORD_MIN).toBe(12);
    expect(PASSWORD_PROBLEMS).toEqual([
      "too_short",
      "too_long",
      "is_username",
      "common",
      "unchanged",
    ]);
    expect(passwordProblem("kurz", "anna")).toBe("too_short");
    expect(passwordProblem("elf-zeichen", "anna")).toBe("too_short");
    expect(passwordProblem("x".repeat(LOCAL_PASSWORD_MAX + 1), "anna")).toBe("too_long");
    expect(passwordProblem("Anna.Weber@Example.com", "anna.weber@example.com")).toBe("is_username");
    expect(passwordProblem("Password1234", "anna")).toBe("common");
    expect(passwordProblem("passwortpasswort", "anna")).toBe("common");
    // One short block repeated.
    expect(passwordProblem("abababababab", "anna")).toBe("common");
    expect(passwordProblem("777777777777", "anna")).toBe("common");
    expect(passwordProblem("drei Wörter genügen", "anna", "drei Wörter genügen")).toBe("unchanged");
    // No composition rules: a long phrase of lower-case letters is fine, so are umlauts.
    expect(passwordProblem("vier zufällige wörter hier", "anna")).toBeUndefined();
    expect(passwordProblem("zwölf-Zeiche", "anna")).toBeUndefined();
    // Characters count, not UTF-16 units: twelve emoji are twelve characters.
    expect(passwordProblem("😀😁😂🤣😃😄😅😆😉😊😋", "anna")).toBe("too_short");
  });

  test("the 12-code-point boundary keeps public refusal precedence, even for the removed short list entry", () => {
    const short = "12345678910";
    const twelve = "twelve chars";
    const emoji = "😀😁😂🤣😃😄😅😆😉😊😋😎";
    expect([...short]).toHaveLength(11);
    expect([...twelve]).toHaveLength(12);
    expect([...emoji]).toHaveLength(12);
    // The length guard wins over username/old-password checks, with or without a list entry.
    expect(passwordProblem(short, "anna")).toBe("too_short");
    expect(passwordProblem(short, short, short)).toBe("too_short");
    expect(passwordProblem(twelve, "anna")).toBeUndefined();
    expect(passwordProblem(emoji, "anna")).toBeUndefined();
    expect(passwordProblem(emoji.slice(0, -2), "anna")).toBe("too_short");
    // The first applicable public reason is unchanged at the accepted length floor.
    expect(passwordProblem("Password1234", "anna")).toBe("common");
    expect(passwordProblem("Password1234", "password1234")).toBe("is_username");
    expect(passwordProblem("ANNA.WEBER12", "anna.weber12")).toBe("is_username");
    expect(passwordProblem(twelve, "anna", twelve)).toBe("unchanged");
  });

  test("create: a KeyUser names a department, every other role none; the email is optional", () => {
    const base = { username: "anna.weber", displayName: " Anna Weber " };
    expect(
      CreateLocalAccountRequest.parse({ ...base, role: "keyuser", department: "einkauf" }),
    ).toEqual({
      username: "anna.weber",
      displayName: "Anna Weber",
      role: "keyuser",
      department: "einkauf",
    });
    expect(CreateLocalAccountRequest.safeParse({ ...base, role: "keyuser" }).success).toBe(false);
    expect(
      CreateLocalAccountRequest.safeParse({ ...base, role: "viewer", department: "einkauf" })
        .success,
    ).toBe(false);
    expect(
      CreateLocalAccountRequest.safeParse({ ...base, role: "expert", email: "anna@example.com" })
        .success,
    ).toBe(true);
    expect(
      CreateLocalAccountRequest.safeParse({ ...base, role: "expert", email: "keine-adresse" })
        .success,
    ).toBe(false);
    // No password in the request: the server generates the one-time password.
    expect(
      CreateLocalAccountRequest.safeParse({ ...base, role: "viewer", password: "x".repeat(20) })
        .success,
    ).toBe(false);
    expect(
      CreateLocalAccountRequest.safeParse({ ...base, username: "Anna", role: "viewer" }).success,
    ).toBe(false);
  });

  test("password requests carry texts only; the rules are the server's", () => {
    expect(
      ChangePasswordRequest.safeParse({ currentPassword: "a", newPassword: "b" }).success,
    ).toBe(true);
    expect(ChangePasswordRequest.safeParse({ currentPassword: "", newPassword: "b" }).success).toBe(
      false,
    );
    expect(
      LoginWithNewPasswordRequest.safeParse({ username: "anna", password: "a", newPassword: "b" })
        .success,
    ).toBe(true);
    expect(LoginWithNewPasswordRequest.safeParse({ username: "anna", password: "a" }).success).toBe(
      false,
    );
  });

  test("the sign-in methods and the session name local accounts; older answers read as off", () => {
    expect(AuthMethods.parse({ local: true, oidc: null }).localAccounts).toBeUndefined();
    expect(AuthMethods.parse({ local: false, localAccounts: true, oidc: null }).localAccounts).toBe(
      true,
    );
    const session = {
      user: { id: "u1", displayName: "Anna Weber" },
      role: "keyuser",
      departments: ["org:einkauf"],
    };
    expect(Session.parse(session).localAccount).toBeUndefined();
    expect(Session.parse({ ...session, localAccount: true }).localAccount).toBe(true);
  });

  test("the list answer says whether local accounts are on and why", () => {
    const answer = { enabled: false, setting: "auto", oidc: true, accounts: [] };
    expect(LocalAccountsResponse.parse(answer)).toEqual(answer);
    expect(LocalAccountsResponse.safeParse({ ...answer, setting: "on" }).success).toBe(false);
  });

  test("the audit log has one local-account type with its action, and a kind for it", () => {
    expect(AUDIT_EVENT_TYPES).toContain("local-account");
    expect(AUDIT_KINDS).toContain("local-accounts");
    expect(LOCAL_ACCOUNT_ACTIONS).toEqual([
      "create",
      "password-reset",
      "disable",
      "enable",
      "delete",
      "password-change",
    ]);
    const entry = {
      id: "7",
      at: "2026-11-14T10:00:00.000Z",
      type: "local-account",
      actor: { id: "3f1c0a52-8d7e-4c1b-9a63-2b7f4e0d9c11", displayName: "admin", deleted: false },
      token: null,
      transport: "rest",
      origin: null,
      ref: null,
      old: null,
      new: null,
      paths: [],
      pathCount: 0,
      proposal: null,
      apiToken: null,
      roleMapping: null,
      roleAssignment: null,
      redaction: null,
      sessions: null,
      comment: null,
      account: {
        user: {
          id: "5a1c0a52-8d7e-4c1b-9a63-2b7f4e0d9c22",
          displayName: "Anna Weber",
          deleted: false,
        },
        username: "anna.weber",
        action: "password-reset",
      },
    };
    expect(AuditEntry.parse(entry)).toEqual(entry);
    expect(
      AuditEntry.safeParse({ ...entry, account: { ...entry.account, action: "login" } }).success,
    ).toBe(false);
  });
});
