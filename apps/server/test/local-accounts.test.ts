import { AuditEventsResponse, LocalAccountsResponse, ROUTES } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import {
  generateOneTimePassword,
  LOCAL_ACCOUNT_PROVIDER,
  replacePassword,
  signInLocalAccount,
} from "../src/auth/local-accounts.ts";
import { createSession } from "../src/auth/sessions.ts";
import type { Database } from "../src/db/client.ts";
import {
  apiTokens,
  auditEvents,
  localAccounts,
  roleAssignments,
  sessions,
  users,
} from "../src/db/schema.ts";
import { buildInfo } from "../src/version.ts";
import type { AuditEvent, RoleAssignmentEvent } from "../src/write/audit.ts";
import { ADMIN, login, type TestServer, useTestServer } from "./helpers.ts";

// Local accounts (ADR-0038): an admin creates people in the app for an install without a
// company login. They sign in with a user name and a one-time password, set their own, and are
// users like any other: roles come from direct role assignments.

const startServer = useTestServer({ warm: true });
const URL = ROUTES.listLocalAccounts.path;
const NEW_PASSWORD = "vier zufällige wörter hier";
/** Claude's redirect URI for custom connectors (as test/oauth.test.ts). */
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";

function call(
  server: TestServer,
  cookie: string | undefined,
  method: "GET" | "POST" | "DELETE",
  url: string,
  payload?: object,
) {
  return server.app.inject({
    method,
    url,
    ...(cookie === undefined ? {} : { headers: { cookie } }),
    ...(payload ? { payload } : {}),
  });
}

function cookieOf(response: { cookies: ReadonlyArray<{ name: string; value: string }> }): string {
  const [cookie] = response.cookies;
  if (!cookie) throw new Error("the answer set no cookie");
  return `${cookie.name}=${cookie.value}`;
}

async function asAdmin(options: Parameters<typeof startServer>[0] = {}) {
  const server = await startServer(options);
  const cookie = await login(server.app);
  return { server, cookie };
}

/** "Konto anlegen" as the admin: the account's id and its one-time password. */
async function createAccount(
  server: TestServer,
  cookie: string,
  body: object = { username: "anna.weber", displayName: "Anna Weber", role: "viewer" },
) {
  const response = await call(server, cookie, "POST", URL, body);
  expect(response.statusCode).toBe(201);
  const { account, password } = response.json() as {
    account: { id: string; username: string };
    password: string;
  };
  return { id: account.id, username: account.username, password };
}

/** The first sign-in: the one-time password replaced by `newPassword`; the session cookie. */
async function firstSignIn(
  server: TestServer,
  account: { username: string; password: string },
  newPassword = NEW_PASSWORD,
): Promise<string> {
  const response = await call(server, undefined, "POST", ROUTES.loginWithNewPassword.path, {
    username: account.username,
    password: account.password,
    newPassword,
  });
  expect(response.statusCode).toBe(200);
  return cookieOf(response);
}

async function loginStatus(server: TestServer, username: string, password: string) {
  const response = await call(server, undefined, "POST", ROUTES.login.path, { username, password });
  return response.statusCode === 200 ? 200 : ([response.statusCode, response.json().code] as const);
}

async function sessionStatus(server: TestServer, cookie: string): Promise<number> {
  return (await call(server, cookie, "GET", ROUTES.identitySession.path)).statusCode;
}

/** Whether the person's notification mails are paused (`users.mail_paused`, ADR-0036). */
async function mailPaused(server: TestServer, userId: string): Promise<boolean | undefined> {
  const [user] = await server.db
    .select({ mailPaused: users.mailPaused })
    .from(users)
    .where(eq(users.id, userId));
  return user?.mailPaused;
}

async function accountEvents(server: TestServer, cookie: string) {
  const response = await call(server, cookie, "GET", "/api/v1/admin/audit?kind=local-accounts");
  expect(response.statusCode).toBe(200);
  return AuditEventsResponse.parse(response.json())
    .events.map((event) => ({
      action: event.account?.action,
      username: event.account?.username,
      account: event.account?.user.displayName,
      deleted: event.account?.user.deleted,
      actor: event.actor?.displayName,
    }))
    .reverse();
}

describe("Administration · Lokale Konten", () => {
  test("an admin creates an account with a role and gets a one-time password, shown once", async () => {
    const { server, cookie } = await asAdmin();
    const response = await call(server, cookie, "POST", URL, {
      username: "kai.berg",
      displayName: " Kai Berg ",
      email: "kai.berg@muster.example",
      role: "keyuser",
      department: "einkauf",
    });
    expect(response.statusCode).toBe(201);
    const { account, password } = response.json();
    expect(account).toEqual({
      id: expect.any(String),
      username: "kai.berg",
      displayName: "Kai Berg",
      email: "kai.berg@muster.example",
      roles: [{ role: "keyuser", department: "einkauf" }],
      createdAt: expect.any(String),
      lastLoginAt: null,
      disabled: false,
      mustChangePassword: true,
    });
    // Four groups of five characters, generated by the server.
    expect(password).toMatch(/^[a-hjkmnp-z2-9]{5}(-[a-hjkmnp-z2-9]{5}){3}$/);

    // A user like any other: provider `local-account`, the role as a direct assignment.
    const [user] = await server.db.select().from(users).where(eq(users.id, account.id));
    expect(user).toMatchObject({ provider: LOCAL_ACCOUNT_PROVIDER, subject: "kai.berg" });
    expect(await server.db.select().from(roleAssignments)).toContainEqual(
      expect.objectContaining({ userId: account.id, role: "keyuser", department: "einkauf" }),
    );
    // Only a scrypt hash is stored, never the password; no log line carries it.
    const [credential] = await server.db.select().from(localAccounts);
    expect(credential?.passwordHash).toMatch(/^scrypt:/);
    expect(credential?.passwordHash).not.toContain(password);
    expect(server.logs.join("\n")).not.toContain(password);

    const list = LocalAccountsResponse.parse((await call(server, cookie, "GET", URL)).json());
    expect(list).toMatchObject({ enabled: true, setting: "auto", oidc: false });
    // The bootstrap admin is not an account and not listed.
    expect(list.accounts.map((entry) => entry.username)).toEqual(["kai.berg"]);
    expect(JSON.stringify(list)).not.toContain("scrypt");

    // The account shows in "Direkte Rollen" like any known person.
    const known = (await call(server, cookie, "GET", ROUTES.listRoleAssignments.path)).json();
    expect(known.assignments).toContainEqual(
      expect.objectContaining({
        role: "keyuser",
        department: "einkauf",
        user: expect.objectContaining({ id: account.id, displayName: "Kai Berg", local: false }),
      }),
    );
  });

  test("a taken user name, the bootstrap admin's too, is a conflict; bad input a 400", async () => {
    const { server, cookie } = await asAdmin();
    await createAccount(server, cookie);
    const again = await call(server, cookie, "POST", URL, {
      username: "anna.weber",
      displayName: "Andere Anna",
      role: "viewer",
    });
    expect([again.statusCode, again.json().code]).toEqual([409, "conflict"]);
    const admin = await call(server, cookie, "POST", URL, {
      username: ADMIN.username,
      displayName: "Zweiter Admin",
      role: "admin",
    });
    expect([admin.statusCode, admin.json().code]).toEqual([409, "conflict"]);
    for (const body of [
      { username: "Anna", displayName: "Anna", role: "viewer" },
      { username: "anna2", displayName: "", role: "viewer" },
      { username: "anna3", displayName: "Anna", role: "keyuser" },
      { username: "anna4", displayName: "Anna", role: "viewer", password: "selbst gewählt 123" },
    ]) {
      const response = await call(server, cookie, "POST", URL, body);
      expect(response.statusCode, JSON.stringify(body)).toBe(400);
    }
    expect(await server.db.select().from(localAccounts)).toHaveLength(1);
  });

  test("only admins manage accounts, from a login session", async () => {
    const { server, cookie } = await asAdmin();
    const expert = await createAccount(server, cookie, {
      username: "eva.expert",
      displayName: "Eva Expert",
      role: "expert",
    });
    const expertCookie = await firstSignIn(server, expert);
    for (const [method, url] of [
      ["GET", URL],
      ["POST", URL],
      ["POST", `${URL}/${expert.id}/password`],
      ["POST", `${URL}/${expert.id}/disable`],
      ["POST", `${URL}/${expert.id}/enable`],
      ["DELETE", `${URL}/${expert.id}`],
    ] as const) {
      expect((await call(server, expertCookie, method, url)).statusCode, `${method} ${url}`).toBe(
        403,
      );
      expect((await call(server, undefined, method, url)).statusCode, `${method} ${url}`).toBe(401);
    }
    // An admin's API token does not manage accounts either (session only, ADR-0024).
    const token = (
      await call(server, cookie, "POST", ROUTES.createApiToken.path, { name: "Skript" })
    ).json().token as string;
    const viaToken = await server.app.inject({
      method: "GET",
      url: URL,
      headers: { authorization: `Bearer ${token}` },
    });
    expect([viaToken.statusCode, viaToken.json().code]).toEqual([403, "session_required"]);
  });
});

describe("the first sign-in", () => {
  test("a one-time password starts no session: the person sets a new one, then is in", async () => {
    const { server, cookie } = await asAdmin();
    const account = await createAccount(server, cookie, {
      username: "kai.berg",
      displayName: "Kai Berg",
      role: "keyuser",
      department: "einkauf",
    });

    const first = await call(server, undefined, "POST", ROUTES.login.path, {
      username: "kai.berg",
      password: account.password,
    });
    expect([first.statusCode, first.json().code]).toEqual([403, "password_change_required"]);
    expect(first.cookies).toHaveLength(0);
    expect(await server.db.select().from(sessions).where(eq(sessions.userId, account.id))).toEqual(
      [],
    );

    const done = await call(server, undefined, "POST", ROUTES.loginWithNewPassword.path, {
      // The sign-in trims and lower-cases what was typed.
      username: " Kai.Berg ",
      password: account.password,
      newPassword: NEW_PASSWORD,
    });
    expect(done.statusCode).toBe(200);
    expect(done.json()).toEqual({
      user: { id: account.id, displayName: "Kai Berg" },
      build: buildInfo(),
      role: "keyuser",
      departments: ["org:einkauf"],
      aiAvailable: false,
      aiUses: { documentDrafts: false, processDrafts: false },
      gitHttp: true,
      mcpOAuth: true,
      localAccount: true,
    });
    const kai = cookieOf(done);
    expect(await sessionStatus(server, kai)).toBe(200);

    // The one-time password is spent; the new one signs in without another change.
    expect(await loginStatus(server, "kai.berg", account.password)).toEqual([
      401,
      "invalid_credentials",
    ]);
    expect(await loginStatus(server, "kai.berg", NEW_PASSWORD)).toBe(200);
    const [listed] = LocalAccountsResponse.parse(
      (await call(server, cookie, "GET", URL)).json(),
    ).accounts;
    expect(listed).toMatchObject({ mustChangePassword: false, lastLoginAt: expect.any(String) });
    // Neither password reaches a log line.
    expect(server.logs.join("\n")).not.toContain(account.password);
    expect(server.logs.join("\n")).not.toContain(NEW_PASSWORD);
  });

  test("signing in with a new password ends the sessions opened with the replaced one", async () => {
    const { server, cookie } = await asAdmin();
    const account = await createAccount(server, cookie);
    const earlier = await firstSignIn(server, account);
    expect(await sessionStatus(server, earlier)).toBe(200);
    const now = await firstSignIn(
      server,
      { username: account.username, password: NEW_PASSWORD },
      "mein neues langes passwort",
    );
    expect(await sessionStatus(server, now)).toBe(200);
    expect(await sessionStatus(server, earlier)).toBe(401);
  });

  // Browsers drop the Secure cookie of an https install on a plain-http page (test/auth.test.ts
  // has the origins that count and the bootstrap admin's sign-in).
  test("both sign-ins of a local account warn when the page is plain http beside an https URL", async () => {
    const { server, cookie } = await asAdmin({
      config: { publicUrl: "https://c4visual.example.com" },
    });
    const account = await createAccount(server, cookie);
    const warnings = () =>
      server.logs.filter((line) => line.includes("local login over plain http:")).length;
    const signIn = async (url: string, payload: object, origin: string) => {
      const headers = { origin, host: new globalThis.URL(origin).host };
      const response = await server.app.inject({ method: "POST", url, headers, payload });
      expect(response.statusCode, response.body).toBe(200);
    };
    const { username } = account;
    const changed = { username, password: account.password, newPassword: NEW_PASSWORD };
    const plain = "http://c4visual.lan:3000";
    await signIn(ROUTES.loginWithNewPassword.path, changed, plain);
    expect(warnings()).toBe(1);
    await signIn(ROUTES.login.path, { username, password: NEW_PASSWORD }, plain);
    expect(warnings()).toBe(2);
    const secure = "https://c4visual.example.com";
    await signIn(ROUTES.login.path, { username, password: NEW_PASSWORD }, secure);
    expect(warnings()).toBe(2);
  });

  test("the new password follows the rules: 12 characters, not the user name, not a common one", async () => {
    const { server, cookie } = await asAdmin();
    const account = await createAccount(server, cookie, {
      username: "anna.weber@muster.example",
      displayName: "Anna Weber",
      role: "viewer",
    });
    for (const [newPassword, reason] of [
      ["zu kurz", "too_short"],
      ["Anna.Weber@Muster.example", "is_username"],
      ["Passwort1234", "common"],
      ["x".repeat(300), "too_long"],
      [account.password, "unchanged"],
    ] as const) {
      const response = await call(server, undefined, "POST", ROUTES.loginWithNewPassword.path, {
        username: account.username,
        password: account.password,
        newPassword,
      });
      expect([response.statusCode, response.json().code], reason).toEqual([
        422,
        "invalid_password",
      ]);
      expect(response.json().details).toEqual({ reason });
      expect(response.cookies).toHaveLength(0);
    }
    // Nothing changed: the one-time password still stands.
    expect(await loginStatus(server, account.username, account.password)).toEqual([
      403,
      "password_change_required",
    ]);
    // No composition rules: a long lower-case phrase is fine.
    await firstSignIn(server, account, "nur kleine buchstaben");
  });

  test("a wrong password, an unknown user and the bootstrap admin get the same refusal", async () => {
    const { server, cookie } = await asAdmin();
    const account = await createAccount(server, cookie);
    const refusals = [];
    for (const body of [
      { username: account.username, password: "falsches passwort" },
      { username: "gibt.es.nicht", password: account.password },
      // The bootstrap admin's password is the environment's: nothing to replace.
      { username: ADMIN.username, password: ADMIN.password },
    ]) {
      const response = await call(server, undefined, "POST", ROUTES.loginWithNewPassword.path, {
        ...body,
        newPassword: NEW_PASSWORD,
      });
      refusals.push({ status: response.statusCode, body: response.json() });
    }
    expect(new Set(refusals.map((refusal) => JSON.stringify(refusal))).size).toBe(1);
    expect(refusals[0]).toEqual({
      status: 401,
      body: { code: "invalid_credentials", message: "Unknown user or wrong password" },
    });
    // The plain login answers an unknown user and a wrong password alike, too.
    expect(await loginStatus(server, "gibt.es.nicht", "irgendein passwort")).toEqual([
      401,
      "invalid_credentials",
    ]);
    expect(await loginStatus(server, account.username, "falsches passwort")).toEqual([
      401,
      "invalid_credentials",
    ]);
  });
});

describe("reset, disable, enable and delete", () => {
  test("a reset gives a new one-time password and ends the person's sessions", async () => {
    const { server, cookie } = await asAdmin();
    const account = await createAccount(server, cookie);
    const anna = await firstSignIn(server, account);
    expect(await sessionStatus(server, anna)).toBe(200);

    const reset = await call(server, cookie, "POST", `${URL}/${account.id}/password`);
    expect(reset.statusCode).toBe(200);
    const { password, account: after } = reset.json();
    expect(after).toMatchObject({ id: account.id, mustChangePassword: true });
    expect(password).not.toBe(account.password);

    expect(await sessionStatus(server, anna)).toBe(401);
    // Ended sessions pause the person's notification mails until they sign in again (ADR-0036).
    expect(await mailPaused(server, account.id)).toBe(true);
    expect(await loginStatus(server, account.username, NEW_PASSWORD)).toEqual([
      401,
      "invalid_credentials",
    ]);
    expect(await loginStatus(server, account.username, password)).toEqual([
      403,
      "password_change_required",
    ]);
    // A one-time password starts no session and ends no pause; the sign-in with the new one does.
    expect(await mailPaused(server, account.id)).toBe(true);
    await firstSignIn(server, { username: account.username, password }, "ein anderes langes wort");
    expect(await mailPaused(server, account.id)).toBe(false);

    const missing = await call(
      server,
      cookie,
      "POST",
      `${URL}/3f1c0a52-8d7e-4c1b-9a63-2b7f4e0d9c11/password`,
    );
    expect([missing.statusCode, missing.json().code]).toEqual([404, "not_found"]);
    expect((await call(server, cookie, "POST", `${URL}/keine-id/password`)).statusCode).toBe(404);
  });

  test("disabled or enabled twice at once, it stands in the audit log once (#979)", async () => {
    const { server, cookie } = await asAdmin();
    const account = await createAccount(server, cookie);
    for (const action of ["disable", "enable"]) {
      const before = await server.db.$count(auditEvents);
      const send = () => call(server, cookie, "POST", `${URL}/${account.id}/${action}`);
      const both = await Promise.all([send(), send()]);
      expect(both.map((answer) => answer.statusCode)).toEqual([200, 200]);
      expect((await server.db.$count(auditEvents)) - before, action).toBe(1);
    }
  });

  test("a disabled account cannot sign in, loses its sessions and tokens, and comes back enabled", async () => {
    const { server, cookie } = await asAdmin();
    const account = await createAccount(server, cookie, {
      username: "eva.expert",
      displayName: "Eva Expert",
      role: "expert",
    });
    const eva = await firstSignIn(server, account);
    const token = (
      await call(server, eva, "POST", ROUTES.createApiToken.path, { name: "Laptop" })
    ).json().token as string;
    const bearer = () =>
      server.app.inject({
        method: "GET",
        url: ROUTES.session.path,
        headers: { authorization: `Bearer ${token}` },
      });
    expect((await bearer()).statusCode).toBe(200);

    const disabled = await call(server, cookie, "POST", `${URL}/${account.id}/disable`);
    expect(disabled.statusCode).toBe(200);
    expect(disabled.json()).toMatchObject({ id: account.id, disabled: true });
    expect(await sessionStatus(server, eva)).toBe(401);
    expect((await bearer()).statusCode).toBe(401);
    expect(await server.db.select().from(apiTokens)).toEqual([]);
    // A disabled account keeps its roles: its notification mails stop with its sessions (ADR-0036).
    expect(await mailPaused(server, account.id)).toBe(true);
    // The right password answers like a wrong one: the refusal names no account state.
    expect(await loginStatus(server, account.username, NEW_PASSWORD)).toEqual([
      401,
      "invalid_credentials",
    ]);
    const withNew = await call(server, undefined, "POST", ROUTES.loginWithNewPassword.path, {
      username: account.username,
      password: NEW_PASSWORD,
      newPassword: "noch ein langes passwort",
    });
    expect(withNew.statusCode).toBe(401);
    // A second disable changes nothing and records nothing.
    expect((await call(server, cookie, "POST", `${URL}/${account.id}/disable`)).statusCode).toBe(
      200,
    );

    const enabled = await call(server, cookie, "POST", `${URL}/${account.id}/enable`);
    expect(enabled.json()).toMatchObject({ id: account.id, disabled: false });
    // Enabling alone sends no mail again: the person's next sign-in does.
    expect(await mailPaused(server, account.id)).toBe(true);
    expect(await loginStatus(server, account.username, NEW_PASSWORD)).toBe(200);
    expect(await mailPaused(server, account.id)).toBe(false);

    expect(await accountEvents(server, cookie)).toEqual([
      expect.objectContaining({ action: "create", username: "eva.expert", actor: "admin" }),
      // The person set their own password at the first sign-in.
      expect.objectContaining({ action: "password-change", actor: "Eva Expert" }),
      expect.objectContaining({ action: "disable", account: "Eva Expert", actor: "admin" }),
      expect.objectContaining({ action: "enable", actor: "admin" }),
    ]);
    // The revoked token is one token-revoke event, as an admin's revoke records it.
    const revokes = AuditEventsResponse.parse(
      (await call(server, cookie, "GET", "/api/v1/admin/audit?type=token-revoke")).json(),
    ).events;
    expect(revokes.map((event) => event.apiToken?.name)).toEqual(["Laptop"]);
    // No audit row carries a password.
    const rows = JSON.stringify((await call(server, cookie, "GET", "/api/v1/admin/audit")).json());
    expect(rows).not.toContain(account.password);
    expect(rows).not.toContain(NEW_PASSWORD);
  });

  // A sign-in checks the password (scrypt) before it starts the session; a disable, a reset or
  // the person's own change may come in between. The session then starts only while the account
  // still has the checked hash and is enabled.
  test("a sign-in whose account was disabled or reset after the password check starts no session", async () => {
    const { server, cookie } = await asAdmin();
    const account = await createAccount(server, cookie);
    await firstSignIn(server, account);
    const stored = async () => {
      const [row] = await server.db
        .select({ hash: localAccounts.passwordHash, lastLoginAt: users.lastLoginAt })
        .from(localAccounts)
        .innerJoin(users, eq(users.id, localAccounts.userId))
        .where(eq(localAccounts.userId, account.id));
      if (!row) throw new Error("no account row");
      return row;
    };
    const sessionsOf = async () =>
      (await server.db.select().from(sessions).where(eq(sessions.userId, account.id))).length;
    const start = async (tx: Database) => {
      await createSession(tx, { userId: account.id, ttlHours: 1 });
      return "started";
    };

    // Unchanged: the session starts and the sign-in is recorded.
    const checked = await stored();
    const at = new Date(Date.now() + 60_000);
    expect(
      await signInLocalAccount(
        server.db,
        { userId: account.id, passwordHash: checked.hash },
        at,
        start,
      ),
    ).toBe("started");
    expect((await stored()).lastLoginAt).toEqual(at);
    const before = await sessionsOf();

    for (const change of ["disable", "reset"] as const) {
      const verified = await stored();
      if (change === "disable") {
        expect(
          (await call(server, cookie, "POST", `${URL}/${account.id}/disable`)).statusCode,
        ).toBe(200);
      } else {
        await call(server, cookie, "POST", `${URL}/${account.id}/enable`);
        expect(
          (await call(server, cookie, "POST", `${URL}/${account.id}/password`)).statusCode,
        ).toBe(200);
      }
      const later = new Date(Date.now() + 120_000);
      const refused = await signInLocalAccount(
        server.db,
        { userId: account.id, passwordHash: verified.hash },
        later,
        start,
      );
      expect(refused, change).toBeNull();
      expect(await sessionsOf(), change).toBe(0);
      expect((await stored()).lastLoginAt, change).not.toEqual(later);
      expect(await mailPaused(server, account.id), change).toBe(true);
    }
    expect(before).toBeGreaterThan(0);
  });

  test("a password change takes effect only while the proven password stands and the account is enabled", async () => {
    const { server, cookie } = await asAdmin();
    const account = await createAccount(server, cookie);
    await firstSignIn(server, account);
    const stored = async () => {
      const [row] = await server.db
        .select()
        .from(localAccounts)
        .where(eq(localAccounts.userId, account.id));
      if (!row) throw new Error("no account row");
      return row;
    };
    const proven = (await stored()).passwordHash;
    const post = (action: string) => call(server, cookie, "POST", `${URL}/${account.id}/${action}`);

    // A reset came in since the check: its one-time password stands.
    expect((await post("password")).statusCode).toBe(200);
    const reset = await stored();
    expect(await replacePassword(server.db, account.id, proven, "late")).toBe(false);
    expect(await stored()).toEqual(reset);

    // A disable came in since the check.
    expect((await post("disable")).statusCode).toBe(200);
    const disabled = await stored();
    expect(await replacePassword(server.db, account.id, reset.passwordHash, "late")).toBe(false);
    expect(await stored()).toEqual(disabled);

    expect((await post("enable")).statusCode).toBe(200);
    expect(await replacePassword(server.db, account.id, reset.passwordHash, "new")).toBe(true);
    expect(await stored()).toMatchObject({ passwordHash: "new", mustChangePassword: false });
  });

  test("an admin does not reset, disable or delete their own account", async () => {
    const { server, cookie } = await asAdmin();
    const account = await createAccount(server, cookie, {
      username: "zweite.admin",
      displayName: "Zweite Admin",
      role: "admin",
    });
    const second = await firstSignIn(server, account);
    for (const [method, url] of [
      // A reset would end the login that asks for it, before the one-time password is read.
      ["POST", `${URL}/${account.id}/password`],
      ["POST", `${URL}/${account.id}/disable`],
      ["DELETE", `${URL}/${account.id}`],
    ] as const) {
      const response = await call(server, second, method, url);
      expect([response.statusCode, response.json().code], url).toEqual([409, "conflict"]);
    }
    // The login stays, and so does the password: no one-time password replaced it.
    expect(await sessionStatus(server, second)).toBe(200);
    const list = LocalAccountsResponse.parse((await call(server, second, "GET", URL)).json());
    expect(list.accounts.find((entry) => entry.id === account.id)?.mustChangePassword).toBe(false);
    // Another admin can: here the bootstrap admin.
    for (const action of ["password", "disable"]) {
      const response = await call(server, cookie, "POST", `${URL}/${account.id}/${action}`);
      expect(response.statusCode, action).toBe(200);
    }
  });

  test("only an account that never signed in is deleted; another one is disabled instead", async () => {
    const { server, cookie } = await asAdmin();
    const unused = await createAccount(server, cookie, {
      username: "nie.da",
      displayName: "Nie Da",
      role: "keyuser",
      department: "einkauf",
    });
    const used = await createAccount(server, cookie);
    await firstSignIn(server, used);

    const refused = await call(server, cookie, "DELETE", `${URL}/${used.id}`);
    expect([refused.statusCode, refused.json().code]).toEqual([409, "conflict"]);
    expect((await call(server, cookie, "DELETE", `${URL}/${unused.id}`)).statusCode).toBe(204);
    expect((await call(server, cookie, "DELETE", `${URL}/${unused.id}`)).statusCode).toBe(404);

    const list = LocalAccountsResponse.parse((await call(server, cookie, "GET", URL)).json());
    expect(list.accounts.map((account) => account.username)).toEqual(["anna.weber"]);
    // Its role went with it, and the user name is free again.
    expect(
      await server.db.select().from(roleAssignments).where(eq(roleAssignments.userId, unused.id)),
    ).toEqual([]);
    await createAccount(server, cookie, { username: "nie.da", displayName: "Neu", role: "viewer" });
    // The log keeps the deleted account's user name.
    expect(await accountEvents(server, cookie)).toContainEqual(
      expect.objectContaining({ action: "delete", username: "nie.da", deleted: true }),
    );
  });
});

describe("the audit of unused account deletion", () => {
  test("records every remaining direct role once, retaining actual assignment facts and refusal boundaries", async () => {
    const { server, cookie } = await asAdmin();
    const unused = await createAccount(server, cookie, {
      username: "nie.da",
      displayName: "Nie Da",
      role: "keyuser",
      department: "einkauf",
    });
    const used = await createAccount(server, cookie);
    await firstSignIn(server, used);
    for (const role of ["viewer", "expert"]) {
      expect(
        (
          await call(server, cookie, "POST", ROUTES.listRoleAssignments.path, {
            userId: unused.id,
            role,
          })
        ).statusCode,
      ).toBe(201);
    }
    const original = await server.db
      .select()
      .from(roleAssignments)
      .where(eq(roleAssignments.userId, unused.id));
    expect(original).toHaveLength(3);
    const expert = original.find((role) => role.role === "expert");
    expect(expert).toBeDefined();
    // A role already removed through Direct roles must not get another deletion event.
    expect(
      (await call(server, cookie, "DELETE", `${ROUTES.listRoleAssignments.path}/${expert?.id}`))
        .statusCode,
    ).toBe(204);
    expect((await call(server, cookie, "DELETE", `${URL}/${unused.id}`)).statusCode).toBe(204);
    const read = async () => {
      const response = await call(
        server,
        cookie,
        "GET",
        "/api/v1/admin/audit?type=role-assignment-delete",
      );
      expect(response.statusCode).toBe(200);
      return AuditEventsResponse.parse(response.json())
        .events.map(({ actor, transport, origin, roleAssignment }) => ({
          actor,
          transport,
          origin,
          roleAssignment,
        }))
        .sort((a, b) => (a.roleAssignment?.id ?? "").localeCompare(b.roleAssignment?.id ?? ""));
    };
    const [admin] = await server.db.select().from(users).where(eq(users.subject, ADMIN.username));
    expect(await read()).toEqual(
      original
        .map((role) => ({
          actor: { id: admin?.id, displayName: "admin", deleted: false },
          transport: "rest",
          origin: null,
          roleAssignment: {
            id: role.id,
            user: { id: unused.id, displayName: null, deleted: true },
            role: role.role,
            department: role.department,
          },
        }))
        .sort((a, b) => a.roleAssignment.id.localeCompare(b.roleAssignment.id)),
    );
    const events = await read();
    const refused = await call(server, cookie, "DELETE", `${URL}/${used.id}`);
    expect([refused.statusCode, refused.json().code]).toEqual([409, "conflict"]);
    expect((await call(server, cookie, "DELETE", `${URL}/${unused.id}`)).statusCode).toBe(404);
    expect(await read()).toEqual(events);
    expect(
      (await accountEvents(server, cookie)).filter((event) => event.action === "delete"),
    ).toEqual([
      { action: "delete", username: unused.username, account: null, deleted: true, actor: "admin" },
    ]);
    expect(
      await server.db.select().from(roleAssignments).where(eq(roleAssignments.userId, unused.id)),
    ).toEqual([]);
    expect(
      await server.db.select().from(localAccounts).where(eq(localAccounts.userId, unused.id)),
    ).toEqual([]);
    const raw = (await call(server, cookie, "GET", "/api/v1/admin/audit")).body;
    expect(raw).not.toContain(unused.password);
    expect(raw).not.toContain(NEW_PASSWORD);
    expect(raw).not.toContain("scrypt$");
  });

  test("a failed user deletion rolls back removed roles and publishes no deletion events", async () => {
    const { server, cookie } = await asAdmin();
    const account = await createAccount(server, cookie);
    const originalRoles = await server.db
      .select()
      .from(roleAssignments)
      .where(eq(roleAssignments.userId, account.id));
    const originalCredential = await server.db
      .select()
      .from(localAccounts)
      .where(eq(localAccounts.userId, account.id));
    await server.client.exec(`
      CREATE FUNCTION fail_unused_user_delete() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'injected user deletion failure'; END; $$ LANGUAGE plpgsql;
      CREATE TRIGGER fail_unused_user_delete BEFORE DELETE ON users
      FOR EACH ROW EXECUTE FUNCTION fail_unused_user_delete();
    `);
    try {
      const failed = await call(server, cookie, "DELETE", `${URL}/${account.id}`);
      expect([failed.statusCode, failed.json().code]).toEqual([500, "internal_error"]);
      expect(
        await server.db
          .select()
          .from(roleAssignments)
          .where(eq(roleAssignments.userId, account.id)),
      ).toEqual(originalRoles);
      expect(
        await server.db.select().from(localAccounts).where(eq(localAccounts.userId, account.id)),
      ).toEqual(originalCredential);
      const response = await call(server, cookie, "GET", "/api/v1/admin/audit");
      const events = AuditEventsResponse.parse(response.json()).events;
      expect(
        events.filter(
          (event) => event.type === "role-assignment-delete" || event.account?.action === "delete",
        ),
      ).toEqual([]);
    } finally {
      await server.client.exec(
        "DROP TRIGGER fail_unused_user_delete ON users; DROP FUNCTION fail_unused_user_delete();",
      );
    }
    expect((await call(server, cookie, "DELETE", `${URL}/${account.id}`)).statusCode).toBe(204);
  });

  test("a failed audit remains best effort and does not skip the other removed role events", async () => {
    const events: AuditEvent[] = [];
    const { server, cookie } = await asAdmin({
      deps: {
        recordAudit: async (event) => {
          events.push(event);
          if (event.type === "role-assignment-delete") throw new Error("test audit unavailable");
        },
      },
    });
    const account = await createAccount(server, cookie);
    expect(
      (
        await call(server, cookie, "POST", ROUTES.listRoleAssignments.path, {
          userId: account.id,
          role: "expert",
        })
      ).statusCode,
    ).toBe(201);
    const roles = await server.db
      .select()
      .from(roleAssignments)
      .where(eq(roleAssignments.userId, account.id));
    expect((await call(server, cookie, "DELETE", `${URL}/${account.id}`)).statusCode).toBe(204);
    const removed = events.filter(
      (event): event is RoleAssignmentEvent => event.type === "role-assignment-delete",
    );
    expect(removed.map((event) => event.assignmentId).sort()).toEqual(
      roles.map((role) => role.id).sort(),
    );
    expect(
      events.filter((event) => event.type === "local-account" && event.action === "delete"),
    ).toHaveLength(1);
    expect(await server.db.select().from(users).where(eq(users.id, account.id))).toEqual([]);
    const failures = server.logs
      .map((line) => JSON.parse(line))
      .filter((line) => line.msg === "audit record failed");
    expect(failures.map((line) => line.auditType)).toEqual([
      "role-assignment-delete",
      "role-assignment-delete",
    ]);
    expect(JSON.stringify(events)).not.toContain(account.password);
    expect(server.logs.join("\n")).not.toContain(account.password);
  });
});

describe("Konto · Passwort ändern", () => {
  test("the person changes their own password; their other sessions end, this one stays", async () => {
    const { server, cookie } = await asAdmin();
    const account = await createAccount(server, cookie);
    const here = await firstSignIn(server, account);
    const elsewhere = cookieOf(
      await call(server, undefined, "POST", ROUTES.login.path, {
        username: account.username,
        password: NEW_PASSWORD,
      }),
    );
    const change = (body: object, as = here) =>
      call(server, as, "POST", ROUTES.changePassword.path, body);

    const wrong = await change({
      currentPassword: "nicht mein passwort",
      newPassword: "x".repeat(20),
    });
    expect([wrong.statusCode, wrong.json().code]).toEqual([401, "invalid_credentials"]);
    const weak = await change({ currentPassword: NEW_PASSWORD, newPassword: "anna.weber" });
    expect([weak.statusCode, weak.json().details]).toEqual([422, { reason: "too_short" }]);
    const same = await change({ currentPassword: NEW_PASSWORD, newPassword: NEW_PASSWORD });
    expect(same.json().details).toEqual({ reason: "unchanged" });
    expect(await sessionStatus(server, elsewhere)).toBe(200);

    const changed = await change({
      currentPassword: NEW_PASSWORD,
      newPassword: "mein neues langes passwort",
    });
    expect(changed.statusCode).toBe(204);
    expect(await sessionStatus(server, here)).toBe(200);
    expect(await sessionStatus(server, elsewhere)).toBe(401);
    expect(await loginStatus(server, account.username, NEW_PASSWORD)).toEqual([
      401,
      "invalid_credentials",
    ]);
    expect(await loginStatus(server, account.username, "mein neues langes passwort")).toBe(200);
    expect(await accountEvents(server, cookie)).toEqual([
      expect.objectContaining({ action: "create" }),
      expect.objectContaining({ action: "password-change", actor: "Anna Weber" }),
      expect.objectContaining({ action: "password-change", actor: "Anna Weber" }),
    ]);
    expect(server.logs.join("\n")).not.toContain("mein neues langes passwort");
  });

  test("the bootstrap admin and a person without a session have no password to change here", async () => {
    const { server, cookie } = await asAdmin();
    const admin = await call(server, cookie, "POST", ROUTES.changePassword.path, {
      currentPassword: ADMIN.password,
      newPassword: "ein ganz neues passwort",
    });
    expect([admin.statusCode, admin.json().code]).toEqual([404, "not_found"]);
    // The session says so, and the page shows no form.
    const session = (await call(server, cookie, "GET", ROUTES.session.path)).json();
    expect(session.localAccount).toBeUndefined();
    const anonymous = await call(server, undefined, "POST", ROUTES.changePassword.path, {
      currentPassword: "a",
      newPassword: "b",
    });
    expect(anonymous.statusCode).toBe(401);
  });

  test("an account whose role was removed still changes its password", async () => {
    const { server, cookie } = await asAdmin();
    const account = await createAccount(server, cookie);
    const anna = await firstSignIn(server, account);
    await server.db.delete(roleAssignments).where(eq(roleAssignments.userId, account.id));
    const identity = (await call(server, anna, "GET", ROUTES.identitySession.path)).json();
    expect(identity).toMatchObject({ role: null, localAccount: true });
    const changed = await call(server, anna, "POST", ROUTES.changePassword.path, {
      currentPassword: NEW_PASSWORD,
      newPassword: "auch ohne rolle änderbar",
    });
    expect(changed.statusCode).toBe(204);
  });
});

describe("a local account is a user like any other", () => {
  test("roles are direct assignments: a change applies at the next request, tokens follow the role", async () => {
    const { server, cookie } = await asAdmin();
    const account = await createAccount(server, cookie, {
      username: "kai.berg",
      displayName: "Kai Berg",
      role: "keyuser",
      department: "einkauf",
    });
    const kai = await firstSignIn(server, account);
    // A KeyUser's token takes `propose`, never `commit` (ADR-0024).
    const propose = await call(server, kai, "POST", ROUTES.createApiToken.path, {
      name: "MCP",
      scopes: ["read", "propose"],
    });
    expect(propose.statusCode).toBe(201);
    const commit = await call(server, kai, "POST", ROUTES.createApiToken.path, {
      name: "Zu viel",
      scopes: ["commit"],
    });
    expect(commit.statusCode).toBe(400);
    // The admins' pages are closed to it.
    expect((await call(server, kai, "GET", URL)).statusCode).toBe(403);

    // "Direkte Rollen" gives the account a second role like any person.
    const assigned = await call(server, cookie, "POST", ROUTES.listRoleAssignments.path, {
      userId: account.id,
      role: "expert",
    });
    expect(assigned.statusCode).toBe(201);
    expect((await call(server, kai, "GET", ROUTES.session.path)).json()).toMatchObject({
      role: "expert",
      departments: ["org:einkauf"],
    });
    const [listed] = LocalAccountsResponse.parse(
      (await call(server, cookie, "GET", URL)).json(),
    ).accounts;
    expect(listed?.roles).toEqual([
      { role: "keyuser", department: "einkauf" },
      { role: "expert", department: null },
    ]);
  });

  test("an interview invitation can name a local account once it signed in, like any known person", async () => {
    const { server, cookie } = await asAdmin();
    const fresh = await createAccount(server, cookie, {
      username: "noch.nie",
      displayName: "Noch Nie",
      role: "viewer",
    });
    const account = await createAccount(server, cookie);
    await firstSignIn(server, account);
    const known = await call(server, cookie, "GET", ROUTES.listInterviewKnownUsers.path);
    expect(known.statusCode).toBe(200);
    const users = known.json().users as Array<{ id: string; displayName: string | null }>;
    // The user name tells namesakes apart in the picker; the account id is never shown.
    expect(users).toContainEqual({
      id: account.id,
      displayName: "Anna Weber",
      login: "anna.weber",
    });
    // As for a company login: a person who never signed in is not offered yet.
    expect(users.map((user) => user.id)).not.toContain(fresh.id);
  });

  test("the MCP consent page takes a local account's session like any sign-in (ADR-0034)", async () => {
    const { server, cookie } = await asAdmin();
    const account = await createAccount(server, cookie, {
      username: "kai.berg",
      displayName: "Kai Berg",
      role: "keyuser",
      department: "einkauf",
    });
    const kai = await firstSignIn(server, account);
    const registered = await server.app.inject({
      method: "POST",
      url: "/oauth/register",
      payload: { client_name: "Claude", redirect_uris: [REDIRECT] },
    });
    expect(registered.statusCode, registered.body).toBe(201);
    const query = new URLSearchParams({
      response_type: "code",
      client_id: registered.json().client_id as string,
      redirect_uri: REDIRECT,
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
      state: "state-123",
      scope: "read propose",
      resource: "http://localhost:3000/mcp",
    });
    const consent = await call(
      server,
      kai,
      "GET",
      `${ROUTES.oauthAuthorization.path}?${query.toString()}`,
    );
    expect(consent.statusCode, consent.body).toBe(200);
    // A Key-User may give a client read and propose, as with a company login.
    expect(consent.json()).toMatchObject({
      status: "consent",
      client: { name: "Claude" },
      scopes: ["read", "propose"],
    });
  });

  test("the bootstrap admin signs in as before, beside the accounts", async () => {
    const { server, cookie } = await asAdmin();
    await createAccount(server, cookie);
    const response = await call(server, undefined, "POST", ROUTES.login.path, ADMIN);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      user: { id: expect.any(String), displayName: "admin" },
      build: buildInfo(),
      role: "admin",
      departments: [],
      aiAvailable: false,
      aiUses: { documentDrafts: false, processDrafts: false },
      gitHttp: true,
      mcpOAuth: true,
    });
    expect(await loginStatus(server, ADMIN.username, "falsches passwort")).toEqual([
      401,
      "invalid_credentials",
    ]);
    // A different spelling of the admin's user name is not the admin.
    expect(await loginStatus(server, "Admin", ADMIN.password)).toEqual([
      401,
      "invalid_credentials",
    ]);
  });
});

describe("C4V_LOCAL_ACCOUNTS", () => {
  test("auto without a company login: on, and the sign-in methods say so", async () => {
    const server = await startServer();
    const methods = (await call(server, undefined, "GET", ROUTES.authMethods.path)).json();
    expect(methods).toEqual({ local: true, localAccounts: true, oidc: null });
  });

  test("off: no account signs in or is managed, the list explains the setting", async () => {
    const database = await startServer.newDatabase();
    const on = await startServer({ database });
    const cookie = await login(on.app);
    const account = await createAccount(on, cookie);
    const anna = await firstSignIn(on, account);
    const token = (
      await call(on, anna, "POST", ROUTES.createApiToken.path, { name: "Laptop" })
    ).json().token as string;
    await on.app.close();

    // The same data, restarted with local accounts off (as `auto` with OIDC configured).
    const off = await startServer({
      database,
      config: { localAccounts: { setting: "false", enabled: false } },
    });
    const admin = await login(off.app);
    expect((await call(off, undefined, "GET", ROUTES.authMethods.path)).json()).toEqual({
      local: true,
      oidc: null,
    });
    // Startup ended the accounts' sessions and revoked their tokens.
    expect(await sessionStatus(off, anna)).toBe(401);
    const bearer = await off.app.inject({
      method: "GET",
      url: ROUTES.session.path,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(bearer.statusCode).toBe(401);
    expect(await loginStatus(off, account.username, NEW_PASSWORD)).toEqual([
      401,
      "invalid_credentials",
    ]);
    const withNew = await call(off, undefined, "POST", ROUTES.loginWithNewPassword.path, {
      username: account.username,
      password: NEW_PASSWORD,
      newPassword: "ein ganz anderes passwort",
    });
    expect([withNew.statusCode, withNew.json().code]).toEqual([401, "invalid_credentials"]);

    expect((await call(off, admin, "GET", URL)).json()).toEqual({
      enabled: false,
      setting: "false",
      oidc: false,
      accounts: [],
    });
    for (const [method, url, body] of [
      ["POST", URL, { username: "neu.hier", displayName: "Neu Hier", role: "viewer" }],
      ["POST", `${URL}/${account.id}/password`, undefined],
      ["POST", `${URL}/${account.id}/disable`, undefined],
      ["POST", `${URL}/${account.id}/enable`, undefined],
      ["DELETE", `${URL}/${account.id}`, undefined],
    ] as const) {
      const response = await call(off, admin, method, url, body);
      expect([response.statusCode, response.json().code], `${method} ${url}`).toEqual([
        409,
        "local_accounts_disabled",
      ]);
    }
    // The account's row stays: turning the setting on again lets the person sign in.
    expect(await off.db.select().from(localAccounts)).toHaveLength(1);
  });
});

describe("one-time passwords", () => {
  test("are random, 23 characters, from letters and digits that are not mistaken for each other", () => {
    const passwords = new Set(Array.from({ length: 200 }, generateOneTimePassword));
    expect(passwords.size).toBe(200);
    for (const password of passwords) {
      expect(password).toMatch(/^[a-hjkmnp-z2-9]{5}(-[a-hjkmnp-z2-9]{5}){3}$/);
    }
  });
});
