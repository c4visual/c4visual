import { LOGIN_MAX_FAILURES, ROUTES } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import type { LocalAdmin } from "../src/auth/local-admin.ts";
import { LOGIN_MAX_WAITING } from "../src/auth/login-throttle.ts";
import type { AuditEvent } from "../src/write/audit.ts";
import { ADMIN, login, useTestServer } from "./helpers.ts";
import { eventually } from "./waiting.ts";

const startServer = useTestServer({ warm: true });
const CURRENT = "four randomly chosen words";
const NEXT = "another four random words";

describe("local accounts share the login throttle (ADR-0038)", () => {
  test("both sign-ins and own password checks share the failure window; another address still signs in", async () => {
    let time = Date.UTC(2026, 10, 15);
    const server = await startServer({ deps: { now: () => new Date(time) } });
    const adminCookie = await login(server.app);
    const created = await server.app.inject({
      method: "POST",
      url: ROUTES.createLocalAccount.path,
      headers: { cookie: adminCookie },
      payload: { username: "test.person", displayName: "Test Person", role: "viewer" },
    });
    expect(created.statusCode).toBe(201);
    const { password } = created.json() as { password: string };
    const signed = await server.app.inject({
      method: "POST",
      url: ROUTES.loginWithNewPassword.path,
      payload: { username: "test.person", password, newPassword: CURRENT },
    });
    expect(signed.statusCode).toBe(200);
    const cookie = signed.cookies.map(({ name, value }) => `${name}=${value}`).join("; ");
    const from = (url: string, payload: object, address = "203.0.113.7") =>
      server.app.inject({
        method: "POST",
        url,
        payload,
        remoteAddress: address,
        headers: { cookie },
      });
    const tries = [
      [ROUTES.login.path, { username: "test.person", password: "wrong password" }],
      [
        ROUTES.loginWithNewPassword.path,
        { username: "test.person", password: "wrong password", newPassword: NEXT },
      ],
      [ROUTES.changePassword.path, { currentPassword: "wrong password", newPassword: NEXT }],
    ] as const;
    for (let index = 0; index < LOGIN_MAX_FAILURES; index += 1) {
      const attempt = tries[index % tries.length];
      if (!attempt) throw new Error("missing attempt");
      const response = await from(attempt[0], attempt[1]);
      expect([response.statusCode, response.json().code]).toEqual([401, "invalid_credentials"]);
    }
    for (const attempt of tries) {
      const response = await from(attempt[0], attempt[1]);
      expect([response.statusCode, response.json().code, response.headers["retry-after"]]).toEqual([
        429,
        "too_many_attempts",
        "600",
      ]);
    }
    const other = await from(
      ROUTES.login.path,
      { username: "test.person", password: CURRENT },
      "198.51.100.8",
    );
    expect(other.statusCode).toBe(200);
    time += 600_000;
    expect(
      (await from(ROUTES.login.path, { username: "test.person", password: CURRENT })).statusCode,
    ).toBe(200);
  });

  // A success must not clear its address's window: one's own correct password (here a check
  // that changes nothing and answers 422) does not reset the count of guesses at the admin's password.
  test("an IPv6 /64 shares one failure window; another /64 still signs in", async () => {
    const server = await startServer();
    const signIn = async (address: string, password: string) =>
      (
        await server.app.inject({
          method: "POST",
          url: ROUTES.login.path,
          payload: { username: ADMIN.username, password },
          remoteAddress: address,
        })
      ).statusCode;
    for (let index = 0; index < LOGIN_MAX_FAILURES; index += 1) {
      expect(await signIn(`2001:db8:1:2::${index + 1}`, "wrong password")).toBe(401);
    }
    expect(await signIn("2001:db8:1:2:ffff::1", ADMIN.password)).toBe(429);
    expect(await signIn("2001:db8:1:3::1", ADMIN.password)).toBe(200);
  });

  test("a correct own password does not reset the address's failures at another account", async () => {
    const server = await startServer();
    const adminCookie = await login(server.app);
    const created = await server.app.inject({
      method: "POST",
      url: ROUTES.createLocalAccount.path,
      headers: { cookie: adminCookie },
      payload: { username: "test.person", displayName: "Test Person", role: "viewer" },
    });
    expect(created.statusCode).toBe(201);
    const { password } = created.json() as { password: string };
    const signed = await server.app.inject({
      method: "POST",
      url: ROUTES.loginWithNewPassword.path,
      payload: { username: "test.person", password, newPassword: CURRENT },
    });
    expect(signed.statusCode).toBe(200);
    const cookie = signed.cookies.map(({ name, value }) => `${name}=${value}`).join("; ");
    const address = "203.0.113.7";
    const guessAdmin = () =>
      server.app.inject({
        method: "POST",
        url: ROUTES.login.path,
        payload: { username: ADMIN.username, password: "wrong password" },
        remoteAddress: address,
      });
    for (let index = 0; index < LOGIN_MAX_FAILURES - 1; index += 1) {
      expect((await guessAdmin()).statusCode).toBe(401);
    }
    const own = await server.app.inject({
      method: "POST",
      url: ROUTES.changePassword.path,
      payload: { currentPassword: CURRENT, newPassword: "x" },
      remoteAddress: address,
      headers: { cookie },
    });
    expect([own.statusCode, own.json().details]).toEqual([422, { reason: "too_short" }]);
    // The nine failures still count: the window's tenth is checked, the next guess is refused.
    expect((await guessAdmin()).statusCode).toBe(401);
    const refused = await guessAdmin();
    expect([refused.statusCode, refused.json().code]).toEqual([429, "too_many_attempts"]);
  });

  test("a one-time password starts no session or sign-in audit; replacing it records the account sign-in", async () => {
    const events: AuditEvent[] = [];
    const server = await startServer({
      signInAudit: true,
      deps: {
        recordAudit: async (event) => {
          events.push(event);
        },
      },
    });
    const adminCookie = await login(server.app);
    const created = await server.app.inject({
      method: "POST",
      url: ROUTES.createLocalAccount.path,
      headers: { cookie: adminCookie },
      payload: { username: "test.person", displayName: "Test Person", role: "viewer" },
    });
    expect(created.statusCode).toBe(201);
    const { account, password } = created.json() as { account: { id: string }; password: string };
    const loginEvents = () => events.filter((event) => event.type === "login");
    const before = loginEvents().length;
    const challenged = await server.app.inject({
      method: "POST",
      url: ROUTES.login.path,
      payload: { username: "test.person", password },
    });
    expect([challenged.statusCode, challenged.json().code]).toEqual([
      403,
      "password_change_required",
    ]);
    expect(challenged.cookies).toEqual([]);
    expect(loginEvents()).toHaveLength(before);
    const signed = await server.app.inject({
      method: "POST",
      url: ROUTES.loginWithNewPassword.path,
      payload: { username: "test.person", password, newPassword: CURRENT },
    });
    expect(signed.statusCode).toBe(200);
    expect(loginEvents().at(-1)).toEqual({
      type: "login",
      actor: { userId: account.id, tokenId: null, transport: "rest" },
      method: "local",
    });
    expect(loginEvents()).toHaveLength(before + 1);
  });

  test("create/reset hashes and all credential checks queue behind the same held verification and refuse overflow", async () => {
    let hold = false;
    let release: (() => void) | undefined;
    const admin: LocalAdmin = {
      username: ADMIN.username,
      verify: async () => {
        if (hold)
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        return true;
      },
    };
    const server = await startServer({ deps: { localAdmin: admin } });
    const adminCookie = await login(server.app);
    const created = await server.app.inject({
      method: "POST",
      url: ROUTES.createLocalAccount.path,
      headers: { cookie: adminCookie },
      payload: { username: "test.person", displayName: "Test Person", role: "viewer" },
    });
    expect(created.statusCode).toBe(201);
    const { account, password } = created.json() as { account: { id: string }; password: string };
    const signed = await server.app.inject({
      method: "POST",
      url: ROUTES.loginWithNewPassword.path,
      payload: { username: "test.person", password, newPassword: CURRENT },
    });
    expect(signed.statusCode).toBe(200);
    const userCookie = signed.cookies.map(({ name, value }) => `${name}=${value}`).join("; ");
    hold = true;
    const held = server.app
      .inject({
        method: "POST",
        url: ROUTES.login.path,
        payload: { username: ADMIN.username, password: ADMIN.password },
      })
      .then((answer) => answer);
    await eventually(() => release !== undefined);
    const answers: number[] = [];
    const queued = Array.from({ length: LOGIN_MAX_WAITING + 1 }, (_, index) =>
      server.app
        .inject({
          method: "POST",
          url: ROUTES.createLocalAccount.path,
          headers: { cookie: adminCookie },
          payload: {
            username: `queued.person.${index}`,
            displayName: "Queued Person",
            role: "viewer",
          },
        })
        .then((answer) => {
          answers.push(answer.statusCode);
          return answer;
        }),
    );
    try {
      await eventually(() => answers.length === 1);
      expect(answers).toEqual([429]);
      for (const [url, payload, cookie] of [
        [ROUTES.resetLocalAccountPassword.path.replace(":id", account.id), undefined, adminCookie],
        [ROUTES.changePassword.path, { currentPassword: CURRENT, newPassword: NEXT }, userCookie],
        [ROUTES.login.path, { username: "test.person", password: CURRENT }, undefined],
        [
          ROUTES.loginWithNewPassword.path,
          { username: "test.person", password: CURRENT, newPassword: NEXT },
          undefined,
        ],
      ] as const) {
        const response = await server.app.inject({
          method: "POST",
          url,
          ...(cookie ? { headers: { cookie } } : {}),
          ...(payload ? { payload } : {}),
        });
        expect([
          response.statusCode,
          response.json().code,
          response.headers["retry-after"],
        ]).toEqual([429, "too_many_attempts", "1"]);
      }
    } finally {
      hold = false;
      release?.();
    }
    expect((await held).statusCode).toBe(200);
    const finished = await Promise.all(queued);
    expect(finished.filter((answer) => answer.statusCode === 201)).toHaveLength(LOGIN_MAX_WAITING);
    expect(finished.filter((answer) => answer.statusCode === 429)).toHaveLength(1);
  });
});
