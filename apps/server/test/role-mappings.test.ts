import { ROUTES } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import { roleMappings, users } from "../src/db/schema.ts";
import { login, sessionFor, type TestServer, useTestServer } from "./helpers.ts";

const startServer = useTestServer();
const URL = "/api/v1/admin/role-mappings";

async function asAdmin(): Promise<{ server: TestServer; cookie: string }> {
  const server = await startServer();
  return { server, cookie: await login(server.app) };
}

function create(server: TestServer, cookie: string, payload: object | undefined) {
  return server.app.inject({ method: "POST", url: URL, headers: { cookie }, payload });
}

describe("role mapping routes", () => {
  test("create, list sorted and delete mappings", async () => {
    const { server, cookie } = await asAdmin();
    const created = [];
    for (const payload of [
      { group: "vertrieb-keyusers", role: "keyuser", department: "vertrieb" },
      { group: " architects ", role: "expert" },
      { group: "einkauf-keyusers", role: "keyuser", department: "einkauf" },
      { group: "architects", role: "admin", department: null },
    ]) {
      const response = await create(server, cookie, payload);
      expect(response.statusCode, JSON.stringify(payload)).toBe(201);
      // The answer is what the contract promises: a UUID id, an ISO date, a department id or null.
      expect(ROUTES.createRoleMapping.response.parse(response.json())).toEqual(response.json());
      created.push(response.json());
    }
    expect(created[1]).toEqual({
      id: expect.any(String),
      group: "architects",
      role: "expert",
      department: null,
      createdAt: expect.any(String),
    });

    const list = await server.app.inject({ method: "GET", url: URL, headers: { cookie } });
    expect(list.statusCode).toBe(200);
    expect(ROUTES.listRoleMappings.response.parse(list.json())).toEqual(list.json());
    expect(
      list.json().mappings.map((m: { group: string; role: string }) => `${m.group}:${m.role}`),
    ).toEqual([
      "architects:admin",
      "architects:expert",
      "einkauf-keyusers:keyuser",
      "vertrieb-keyusers:keyuser",
    ]);

    const deleted = await server.app.inject({
      method: "DELETE",
      url: `${URL}/${created[0].id}`,
      headers: { cookie },
    });
    expect(deleted.statusCode).toBe(204);
    expect(deleted.body).toBe("");
    expect(await server.db.select().from(roleMappings)).toHaveLength(3);
    const again = await server.app.inject({
      method: "DELETE",
      url: `${URL}/${created[0].id}`,
      headers: { cookie },
    });
    expect(again.statusCode).toBe(404);
  });

  test("accepts a department id off the lower_snake_case convention and keeps it as given", async () => {
    // lower_snake_case is a convention, not a rule: only the web dialog checks it.
    const { server, cookie } = await asAdmin();
    const payload = { group: "einkauf-keyusers", role: "keyuser", department: "Einkauf" };
    const response = await create(server, cookie, payload);
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ department: "Einkauf" });
    const list = await server.app.inject({ method: "GET", url: URL, headers: { cookie } });
    expect(list.json().mappings).toMatchObject([{ department: "Einkauf" }]);
  });

  test.each([
    ["a keyuser without a department", { group: "g", role: "keyuser" }],
    ["a department on an expert", { group: "g", role: "expert", department: "einkauf" }],
    ["an invalid department id", { group: "g", role: "keyuser", department: "../catalog" }],
    ["a department with a hyphen", { group: "g", role: "keyuser", department: "ein-kauf" }],
    ["an unknown role", { group: "g", role: "root" }],
    ["an empty group", { group: "  ", role: "viewer" }],
    ["a missing group", { role: "viewer" }],
    ["no body", undefined],
  ])("rejects %s with 400", async (_case, payload) => {
    const { server, cookie } = await asAdmin();
    const response = await create(server, cookie, payload);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: "bad_request" });
    expect(await server.db.select().from(roleMappings)).toHaveLength(0);
  });

  test("rejects a duplicate with 409", async () => {
    const { server, cookie } = await asAdmin();
    const payload = { group: "architects", role: "expert" };
    expect((await create(server, cookie, payload)).statusCode).toBe(201);
    const duplicate = await create(server, cookie, payload);
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json()).toMatchObject({ code: "conflict" });
  });

  test("answers 404 for an id that is not a UUID", async () => {
    const { server, cookie } = await asAdmin();
    const response = await server.app.inject({
      method: "DELETE",
      url: `${URL}/nope`,
      headers: { cookie },
    });
    expect(response.statusCode).toBe(404);
  });

  test("is admin-only", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    for (const request of [
      { method: "GET" as const, url: URL },
      { method: "POST" as const, url: URL, payload: { group: "g", role: "admin" } },
      { method: "DELETE" as const, url: `${URL}/00000000-0000-0000-0000-000000000000` },
    ]) {
      const response = await server.app.inject({ ...request, headers: { cookie } });
      expect(response.statusCode, request.method).toBe(403);
    }
    expect((await server.app.inject({ method: "GET", url: URL })).statusCode).toBe(401);
  });

  test("applies a new mapping to users already logged in", async () => {
    const { server, cookie } = await asAdmin();
    const member = await sessionFor(server, []);
    await server.db.update(users).set({ groups: ["late-group"] });
    const before = await server.app.inject({
      method: "GET",
      url: "/api/v1/session",
      headers: { cookie: member.cookie },
    });
    expect(before.statusCode).toBe(403);
    await create(server, cookie, { group: "late-group", role: "keyuser", department: "einkauf" });
    const after = await server.app.inject({
      method: "GET",
      url: "/api/v1/session",
      headers: { cookie: member.cookie },
    });
    expect(after.json()).toMatchObject({ role: "keyuser", departments: ["org:einkauf"] });
  });
});
