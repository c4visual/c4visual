import { ROUTES } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { createSession } from "../src/auth/sessions.ts";
import { userPreferences, users } from "../src/db/schema.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";

// The audience mode (and the UI language and theme) follow the user, not the browser. The
// preferences live in PostgreSQL (app data, invariant 1), per user, behind
// `GET`/`PUT /api/v1/me/preferences`: session only, for every signed-in user.

const startServer = useTestServer();
const URL = "/api/v1/me/preferences";

function read(server: TestServer, cookie: string) {
  return server.app.inject({ method: "GET", url: URL, headers: { cookie } });
}

function write(server: TestServer, cookie: string, payload: unknown) {
  return server.app.inject({
    method: "PUT",
    url: URL,
    headers: { cookie, "content-type": "application/json" },
    payload: JSON.stringify(payload),
  });
}

/** A second login session of the same user: what another browser holds after its sign-in. */
async function anotherSession(server: TestServer, userId: string): Promise<string> {
  const { token } = await createSession(server.db, { userId, ttlHours: 1 });
  return `c4v_session=${server.app.signCookie(token)}`;
}

describe("user preferences", () => {
  test("nothing stored answers {}: the client then takes the role's default mode", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    const response = await read(server, cookie);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({});
    expect(ROUTES.userPreferences.response.parse(response.json())).toEqual({});
  });

  test("the mode chosen in one session is the user's in another session", async () => {
    const server = await startServer();
    const { cookie, userId } = await sessionFor(server, [{ role: "viewer" }]);
    const saved = await write(server, cookie, { audience: "expert" });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json()).toEqual({ audience: "expert" });
    expect(ROUTES.updateUserPreferences.response.parse(saved.json())).toEqual(saved.json());

    // Another browser: a new sign-in of the same user reads the same mode.
    const other = await anotherSession(server, userId);
    expect((await read(server, other)).json()).toEqual({ audience: "expert" });
    // The first browser reads it too.
    expect((await read(server, cookie)).json()).toEqual({ audience: "expert" });
  });

  test("each user reads and writes only their own", async () => {
    const server = await startServer();
    const keyUser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
    const expert = await sessionFor(server, [{ role: "expert" }]);
    await write(server, keyUser.cookie, { audience: "management", locale: "en" });
    expect((await read(server, expert.cookie)).json()).toEqual({});
    await write(server, expert.cookie, { audience: "keyuser" });
    expect((await read(server, keyUser.cookie)).json()).toEqual({
      audience: "management",
      locale: "en",
    });
    expect(await server.db.select().from(userPreferences)).toHaveLength(2);
  });

  test("PUT replaces the whole set: a field left out is cleared, {} clears every one", async () => {
    const server = await startServer();
    const { cookie, userId } = await sessionFor(server, [{ role: "admin" }]);
    const all = { audience: "keyuser", locale: "en", theme: "dark" };
    expect((await write(server, cookie, all)).json()).toEqual(all);
    expect((await write(server, cookie, { theme: "system" })).json()).toEqual({ theme: "system" });
    expect((await read(server, cookie)).json()).toEqual({ theme: "system" });
    expect((await write(server, cookie, {})).json()).toEqual({});
    expect((await read(server, cookie)).json()).toEqual({});
    // One row per user, its columns null when cleared.
    expect(
      await server.db
        .select({
          audience: userPreferences.audience,
          locale: userPreferences.locale,
          theme: userPreferences.theme,
        })
        .from(userPreferences)
        .where(eq(userPreferences.userId, userId)),
    ).toEqual([{ audience: null, locale: null, theme: null }]);
  });

  test("a signed-in user without a role keeps preferences too", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, []);
    expect((await write(server, cookie, { locale: "en" })).statusCode).toBe(200);
    expect((await read(server, cookie)).json()).toEqual({ locale: "en" });
  });

  test.each([
    ["an unknown audience", { audience: "keyUser" }],
    ["an unknown locale", { locale: "fr" }],
    ["an unknown theme", { theme: "sepia" }],
    ["null for a field", { audience: null }],
    ["an unknown field", { audience: "expert", role: "admin" }],
  ])("refuses %s with 400 and keeps what is stored", async (_case, payload) => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    await write(server, cookie, { audience: "keyuser" });
    const response = await write(server, cookie, payload);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: "bad_request" });
    expect((await read(server, cookie)).json()).toEqual({ audience: "keyuser" });
  });

  test("needs a login session: 401 without one, session_required for an API token", async () => {
    const server = await startServer();
    for (const method of ["GET", "PUT"] as const) {
      const anonymous = await server.app.inject({ method, url: URL, payload: {} });
      expect(anonymous.statusCode, method).toBe(401);
    }
    const { userId } = await sessionFor(server, [{ role: "admin" }]);
    const { token } = await createApiToken(server.db, {
      userId,
      name: "cli",
      expiresInDays: 1,
      scopes: ["read", "propose", "commit"],
    });
    const response = await server.app.inject({
      method: "GET",
      url: URL,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: "session_required" });
  });

  test("are deleted with their user", async () => {
    const server = await startServer();
    const { cookie, userId } = await sessionFor(server, [{ role: "viewer" }]);
    await write(server, cookie, { audience: "expert" });
    await server.db.delete(users).where(eq(users.id, userId));
    expect(await server.db.select().from(userPreferences)).toEqual([]);
  });
});
