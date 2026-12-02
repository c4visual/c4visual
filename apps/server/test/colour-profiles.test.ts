import { ROUTES } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { auditEvents, colourProfiles } from "../src/db/schema.ts";
import { login, sessionFor, type TestServer, useTestServer } from "./helpers.ts";

// ADR-0039: the colour profiles of „Einfärben nach“ are app settings in PostgreSQL. Every reading
// role lists them; only an admin, from a session, saves, renames, deletes or picks the company
// default; „Standard“ is built in and never changes. Every write records one audit event with
// the name only.

const startServer = useTestServer();
const LIST = "/api/v1/colour-profiles";
const ADMIN_URL = "/api/v1/admin/colour-profiles";
const DEFAULT_URL = "/api/v1/admin/colour-profile-default";

function call(
  server: TestServer,
  cookie: string,
  method: "GET" | "POST" | "PUT" | "DELETE",
  url: string,
  payload?: unknown,
) {
  return server.app.inject({
    method,
    url,
    headers: {
      cookie,
      ...(payload === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
  });
}

async function asAdmin(): Promise<{ server: TestServer; cookie: string }> {
  const server = await startServer();
  return { server, cookie: await login(server.app) };
}

describe("colour profile routes", () => {
  test("an admin creates, renames, recolours and deletes a profile; the list follows", async () => {
    const { server, cookie } = await asAdmin();
    expect((await call(server, cookie, "GET", LIST)).json()).toEqual({
      defaultProfile: "standard",
      profiles: [],
    });

    const created = await call(server, cookie, "POST", ADMIN_URL, {
      name: " Cloud-Strategie ",
      colours: { hosting: { saas: "red", on_premises: "green" } },
    });
    expect(created.statusCode, created.body).toBe(201);
    const profile = ROUTES.createColourProfile.response.parse(created.json());
    expect(profile).toMatchObject({
      name: "Cloud-Strategie",
      colours: { hosting: { saas: "red", on_premises: "green" } },
    });

    // Duplicating is a create with the copy's colours under a new name.
    const copy = await call(server, cookie, "POST", ADMIN_URL, {
      name: "Auslauf",
      colours: profile.colours,
    });
    expect(copy.statusCode).toBe(201);

    const updated = await call(server, cookie, "PUT", `${ADMIN_URL}/${profile.id}`, {
      name: "Cloud zuerst",
      colours: { hosting: { saas: "red" }, criticality: { critical: "violet" } },
    });
    expect(updated.statusCode, updated.body).toBe(200);
    expect(updated.json()).toMatchObject({
      id: profile.id,
      name: "Cloud zuerst",
      colours: { hosting: { saas: "red" }, criticality: { critical: "violet" } },
    });

    const list = ROUTES.listColourProfiles.response.parse(
      (await call(server, cookie, "GET", LIST)).json(),
    );
    expect(list.profiles.map((p) => p.name)).toEqual(["Auslauf", "Cloud zuerst"]);

    const deleted = await call(server, cookie, "DELETE", `${ADMIN_URL}/${profile.id}`);
    expect(deleted.statusCode).toBe(204);
    expect(
      (await call(server, cookie, "DELETE", `${ADMIN_URL}/${profile.id}`)).json(),
    ).toMatchObject({ code: "not_found" });
    expect(await server.db.select().from(colourProfiles)).toHaveLength(1);
  });

  test("names are unique without case, and „Standard“ is taken", async () => {
    const { server, cookie } = await asAdmin();
    const first = await call(server, cookie, "POST", ADMIN_URL, { name: "Cloud", colours: {} });
    const second = await call(server, cookie, "POST", ADMIN_URL, {
      name: "Strategie",
      colours: {},
    });
    for (const name of ["cloud", "CLOUD", "Standard", "standard"]) {
      const response = await call(server, cookie, "POST", ADMIN_URL, { name, colours: {} });
      expect(response.statusCode, name).toBe(409);
      expect(response.json().code).toBe("conflict");
    }
    const rename = await call(server, cookie, "PUT", `${ADMIN_URL}/${second.json().id}`, {
      name: "Cloud",
      colours: {},
    });
    expect(rename.json().code).toBe("conflict");
    // Its own name in another case is no conflict.
    const own = await call(server, cookie, "PUT", `${ADMIN_URL}/${first.json().id}`, {
      name: "CLOUD",
      colours: {},
    });
    expect(own.statusCode).toBe(200);
  });

  test("„Standard“ cannot be changed or deleted; free colour values are refused", async () => {
    const { server, cookie } = await asAdmin();
    const change = await call(server, cookie, "PUT", `${ADMIN_URL}/standard`, {
      name: "Mein Standard",
      colours: { hosting: { saas: "red" } },
    });
    expect(change.statusCode).toBe(409);
    expect(change.json().code).toBe("conflict");
    const remove = await call(server, cookie, "DELETE", `${ADMIN_URL}/standard`);
    expect(remove.statusCode).toBe(409);
    const hex = await call(server, cookie, "POST", ADMIN_URL, {
      name: "Hex",
      colours: { hosting: { saas: "#ff0000" } },
    });
    expect(hex.statusCode).toBe(400);
    expect(await server.db.select().from(colourProfiles)).toEqual([]);
  });

  test("the company default switches between profiles and back to „Standard“", async () => {
    const { server, cookie } = await asAdmin();
    const a = (await call(server, cookie, "POST", ADMIN_URL, { name: "A", colours: {} })).json();
    const b = (await call(server, cookie, "POST", ADMIN_URL, { name: "B", colours: {} })).json();

    const toA = await call(server, cookie, "PUT", DEFAULT_URL, { profile: a.id });
    expect(toA.statusCode, toA.body).toBe(200);
    expect(toA.json().defaultProfile).toBe(a.id);
    const toB = await call(server, cookie, "PUT", DEFAULT_URL, { profile: b.id });
    expect(toB.json().defaultProfile).toBe(b.id);
    const defaults = await server.db.select().from(colourProfiles);
    expect(defaults.filter((row) => row.isDefault).map((row) => row.id)).toEqual([b.id]);

    const unknown = await call(server, cookie, "PUT", DEFAULT_URL, {
      profile: "0b6a7f8e-2f5e-4d9a-9a52-3f1d2c4b5a69",
    });
    expect(unknown.json().code).toBe("not_found");
    // A refused switch leaves the default as it was.
    expect((await call(server, cookie, "GET", LIST)).json().defaultProfile).toBe(b.id);

    // Deleting the default makes „Standard“ the default again.
    await call(server, cookie, "DELETE", `${ADMIN_URL}/${b.id}`);
    expect((await call(server, cookie, "GET", LIST)).json().defaultProfile).toBe("standard");
    await call(server, cookie, "PUT", DEFAULT_URL, { profile: a.id });
    const back = await call(server, cookie, "PUT", DEFAULT_URL, { profile: "standard" });
    expect(back.json().defaultProfile).toBe("standard");
  });

  test("every reading role lists them; only admins write, and only from a session", async () => {
    const { server, cookie } = await asAdmin();
    const saved = (
      await call(server, cookie, "POST", ADMIN_URL, {
        name: "Cloud",
        colours: { hosting: { saas: "red" } },
      })
    ).json();
    await call(server, cookie, "PUT", DEFAULT_URL, { profile: saved.id });

    for (const grants of [
      [{ role: "viewer" as const }],
      [{ role: "keyuser" as const, department: "vertrieb" }],
      [{ role: "expert" as const }],
    ]) {
      const other = await sessionFor(server, grants);
      const read = await call(server, other.cookie, "GET", LIST);
      expect(read.statusCode, grants[0]?.role).toBe(200);
      expect(read.json()).toMatchObject({
        defaultProfile: saved.id,
        profiles: [{ name: "Cloud" }],
      });
      const writes = [
        call(server, other.cookie, "POST", ADMIN_URL, { name: "Mine", colours: {} }),
        call(server, other.cookie, "PUT", `${ADMIN_URL}/${saved.id}`, { name: "X", colours: {} }),
        call(server, other.cookie, "DELETE", `${ADMIN_URL}/${saved.id}`),
        call(server, other.cookie, "PUT", DEFAULT_URL, { profile: "standard" }),
      ];
      for (const response of await Promise.all(writes)) {
        expect(response.statusCode, grants[0]?.role).toBe(403);
        expect(response.json().code).toBe("forbidden");
      }
    }

    // An admin's API token reads with `read`, but writes nothing (session only).
    const admin = await sessionFor(server, [{ role: "admin" }]);
    const { token } = await createApiToken(server.db, {
      userId: admin.userId,
      name: "cli",
      expiresInDays: 1,
      scopes: ["read", "propose", "commit"],
    });
    const bearer = { authorization: `Bearer ${token}` };
    const tokenRead = await server.app.inject({ method: "GET", url: LIST, headers: bearer });
    expect(tokenRead.statusCode).toBe(200);
    const tokenWrite = await server.app.inject({
      method: "POST",
      url: ADMIN_URL,
      headers: { ...bearer, "content-type": "application/json" },
      payload: JSON.stringify({ name: "Token", colours: {} }),
    });
    expect(tokenWrite.statusCode).toBe(403);
    expect(tokenWrite.json().code).toBe("session_required");
    expect((await call(server, cookie, "GET", LIST)).json().profiles).toHaveLength(1);
  });

  test("each write records one audit event with the action, id and name, never the colours", async () => {
    const { server, cookie } = await asAdmin();
    const saved = (
      await call(server, cookie, "POST", ADMIN_URL, {
        name: "Cloud",
        colours: { hosting: { saas: "red" } },
      })
    ).json();
    await call(server, cookie, "PUT", `${ADMIN_URL}/${saved.id}`, {
      name: "Cloud zuerst",
      colours: { hosting: { saas: "pink" } },
    });
    await call(server, cookie, "PUT", DEFAULT_URL, { profile: saved.id });
    await call(server, cookie, "PUT", DEFAULT_URL, { profile: "standard" });
    await call(server, cookie, "DELETE", `${ADMIN_URL}/${saved.id}`);

    const rows = (await server.db.select().from(auditEvents)).filter(
      (row) => row.type === "colour-profile",
    );
    expect(rows.map((row) => row.details)).toEqual([
      { action: "create", profileId: saved.id, name: "Cloud" },
      { action: "update", profileId: saved.id, name: "Cloud zuerst" },
      { action: "default", profileId: saved.id, name: "Cloud zuerst" },
      { action: "default", profileId: "standard", name: "Standard" },
      { action: "delete", profileId: saved.id, name: "Cloud zuerst" },
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/saas|pink|red/);

    const log = await call(server, cookie, "GET", "/api/v1/admin/audit?kind=colour-profiles");
    expect(log.statusCode, log.body).toBe(200);
    const events = ROUTES.listAuditEvents.response.parse(log.json()).events;
    expect(events.map((event) => event.colourProfile)).toEqual([
      { action: "delete", id: saved.id, name: "Cloud zuerst" },
      { action: "default", id: "standard", name: "Standard" },
      { action: "default", id: saved.id, name: "Cloud zuerst" },
      { action: "update", id: saved.id, name: "Cloud zuerst" },
      { action: "create", id: saved.id, name: "Cloud" },
    ]);
  });

  test("the profile picked beside „Einfärben nach“ is a preference of the user", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    const url = "/api/v1/me/preferences";
    const id = "0b6a7f8e-2f5e-4d9a-9a52-3f1d2c4b5a69";
    const saved = await call(server, cookie, "PUT", url, {
      audience: "management",
      colourProfile: id,
    });
    expect(saved.json()).toEqual({ audience: "management", colourProfile: id });
    expect((await call(server, cookie, "GET", url)).json()).toEqual({
      audience: "management",
      colourProfile: id,
    });
    const standard = await call(server, cookie, "PUT", url, { colourProfile: "standard" });
    expect(standard.json()).toEqual({ colourProfile: "standard" });
    expect((await call(server, cookie, "PUT", url, { colourProfile: "cloud" })).statusCode).toBe(
      400,
    );
  });
});
