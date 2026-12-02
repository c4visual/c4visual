import type { ApiErrorCode, AuditEntry, AuthMethods } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import { signInPlan } from "../src/components/auth/sign-in-page";
import {
  newPasswordProblems,
  passwordProblemText,
  serverPasswordProblem,
} from "../src/features/account/password";
import { auditWhat } from "../src/features/admin/audit";
import {
  accountActionProblem,
  accountActions,
  accountName,
  accountState,
  createAccountProblem,
} from "../src/features/admin/local-accounts";
import { ApiRequestError } from "../src/lib/api";
import { OIDC_AND_LOCAL, OIDC_ONLY } from "./helpers";

// The pure rules of local accounts (ADR-0038): the sign-in plan, a row's status and
// actions, how failed calls read, the new-password checks and the audit sentence.

const problem = (code: ApiErrorCode, status: number, details?: unknown) =>
  new ApiRequestError(code, status, code, details);

describe("the sign-in plan with local accounts", () => {
  const plan = (methods: AuthMethods, search = {}) => {
    const { oidc, ...rest } = signInPlan(methods, search);
    return { oidc: oidc !== null, ...rest };
  };

  test("without a company login the form is the page, with or without the bootstrap admin", () => {
    for (const local of [true, false]) {
      expect(plan({ local, localAccounts: true, oidc: null })).toEqual({
        oidc: false,
        local: true,
        redirect: false,
        accounts: true,
      });
    }
  });

  test("beside the company login the form shows too, and nothing redirects to the IdP", () => {
    expect(plan({ ...OIDC_ONLY, localAccounts: true })).toEqual({
      oidc: true,
      local: true,
      redirect: false,
      accounts: true,
    });
    expect(plan({ ...OIDC_AND_LOCAL, localAccounts: true }, { signedOut: true })).toMatchObject({
      oidc: true,
      local: true,
      redirect: false,
    });
    // ?method=local leaves the form alone on the page.
    expect(plan({ ...OIDC_ONLY, localAccounts: true }, { method: "local" })).toMatchObject({
      oidc: false,
      local: true,
    });
  });

  test("off (or an older server): the plan is as before", () => {
    expect(plan(OIDC_AND_LOCAL)).toEqual({
      oidc: true,
      local: false,
      redirect: true,
      accounts: false,
    });
    expect(plan({ ...OIDC_ONLY, localAccounts: false })).toMatchObject({
      local: false,
      redirect: true,
    });
  });
});

describe("a row of Lokale Konten", () => {
  test("status: disabled wins, then an open one-time password, else active", () => {
    expect(accountState({ disabled: false, mustChangePassword: false })).toBe("active");
    expect(accountState({ disabled: false, mustChangePassword: true })).toBe("oneTime");
    expect(accountState({ disabled: true, mustChangePassword: true })).toBe("disabled");
  });

  test("actions: reset and disable; delete only before the first sign-in; never on oneself", () => {
    const never = { disabled: false, lastLoginAt: null };
    const used = { disabled: false, lastLoginAt: "2026-11-14T08:00:00.000Z" };
    expect(accountActions(never, false)).toEqual(["reset", "disable", "delete"]);
    expect(accountActions(used, false)).toEqual(["reset", "disable"]);
    expect(accountActions({ ...used, disabled: true }, false)).toEqual(["enable"]);
    expect(accountActions({ ...never, disabled: true }, false)).toEqual(["enable", "delete"]);
    // An admin neither resets, disables nor deletes their own account.
    expect(accountActions(used, true)).toEqual([]);
    expect(accountActions(never, true)).toEqual([]);
  });

  test("the person's name, else the user name", () => {
    expect(accountName({ displayName: "Anna Weber", username: "anna.weber" })).toBe("Anna Weber");
    expect(accountName({ displayName: null, username: "anna.weber" })).toBe("anna.weber");
  });
});

describe("failed calls", () => {
  test("create: a taken user name, a refused field, the setting", () => {
    expect(createAccountProblem(problem("conflict", 409))).toEqual({ kind: "taken" });
    expect(createAccountProblem(problem("local_accounts_disabled", 409))).toEqual({
      kind: "disabled",
    });
    for (const field of ["username", "displayName", "email", "department"] as const) {
      expect(
        createAccountProblem(problem("bad_request", 400, { issues: [{ path: [field] }] })),
      ).toEqual({ kind: field });
    }
    expect(createAccountProblem(problem("bad_request", 400))).toEqual({ kind: "failed" });
    expect(createAccountProblem(new Error("offline"))).toEqual({ kind: "failed" });
  });

  test("a row action: gone, signed in meanwhile, the setting, anything else", () => {
    expect(accountActionProblem(problem("not_found", 404))).toBe("gone");
    expect(accountActionProblem(problem("conflict", 409))).toBe("signedIn");
    expect(accountActionProblem(problem("local_accounts_disabled", 409))).toBe("disabled");
    expect(accountActionProblem(problem("internal_error", 500))).toBe("failed");
  });
});

describe("a new password", () => {
  test("the contract's rules, plus an empty field and a repeat that differs", () => {
    const form = { username: "anna.weber", current: "k7mfq-x2wpd-9hrtc-b4nzs" };
    expect(newPasswordProblems({ ...form, next: "", repeat: "" })).toEqual({
      next: "missing",
      repeat: "missing",
    });
    expect(newPasswordProblems({ ...form, next: "zu kurz", repeat: "zu kurz" })).toEqual({
      next: "too_short",
      repeat: undefined,
    });
    expect(
      newPasswordProblems({ ...form, next: "Passwort1234", repeat: "Passwort1234" }).next,
    ).toBe("common");
    expect(newPasswordProblems({ ...form, next: form.current, repeat: form.current }).next).toBe(
      "unchanged",
    );
    expect(
      newPasswordProblems({ ...form, next: "vier lange wörter hier", repeat: "vier lange worte" }),
    ).toEqual({ next: undefined, repeat: "mismatch" });
    expect(
      newPasswordProblems({
        ...form,
        next: "vier lange wörter hier",
        repeat: "vier lange wörter hier",
      }),
    ).toEqual({ next: undefined, repeat: undefined });
  });

  test("the server's verdict names the rule; other errors name none", () => {
    expect(serverPasswordProblem(problem("invalid_password", 422, { reason: "is_username" }))).toBe(
      "is_username",
    );
    expect(serverPasswordProblem(problem("invalid_password", 422, { reason: "weak" }))).toBe(
      undefined,
    );
    expect(serverPasswordProblem(problem("invalid_credentials", 401))).toBeUndefined();
    expect(passwordProblemText("too_short")).toEqual({
      key: "account.password.problem.too_short",
      values: { min: 12, max: 256 },
    });
  });
});

describe("the audit sentence of a local-account event", () => {
  const ADMIN = {
    id: "00000000-0000-4000-8000-000000000001",
    displayName: "admin",
    deleted: false,
  };
  const ANNA = {
    id: "00000000-0000-4000-8000-000000000002",
    displayName: "Anna Weber",
    deleted: false,
  };
  const entry = (
    action: NonNullable<AuditEntry["account"]>["action"],
    actor = ADMIN,
    user = ANNA,
  ): AuditEntry => ({
    id: "1",
    at: "2026-11-14T10:00:00.000Z",
    type: "local-account",
    actor,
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
    account: { user, username: "anna.weber", action },
  });

  test("each action has its sentence; the person's own password change reads as their own", () => {
    expect(
      (["create", "password-reset", "disable", "enable", "delete"] as const).map(
        (action) => auditWhat(entry(action)).key,
      ),
    ).toEqual([
      "localAccountCreated",
      "localAccountPasswordReset",
      "localAccountDisabled",
      "localAccountEnabled",
      "localAccountDeleted",
    ]);
    expect(auditWhat(entry("password-change", ANNA))).toEqual({
      key: "localAccountPasswordChangedOwn",
      person: { kind: "name", name: "Anna Weber" },
      username: "anna.weber",
    });
    expect(auditWhat(entry("password-change", ADMIN)).key).toBe("localAccountPasswordChanged");
    // An event without its details (none should be).
    expect(auditWhat({ ...entry("create"), account: null })).toEqual({ key: "unknown" });
  });
});
