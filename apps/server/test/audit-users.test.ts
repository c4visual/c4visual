import { randomUUID } from "node:crypto";
import { AuditUsersResponse, ROUTES } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { insertAuditEvent } from "../src/audit/store.ts";
import { users } from "../src/db/schema.ts";
import type { RefUpdateEvent } from "../src/write/audit.ts";
import { login, sessionFor, type TestServer, useTestServer } from "./helpers.ts";

// The people of the audit page's PERSON filter: `GET /api/v1/admin/users`, admins only,
// from a session only, every user and every deleted actor, sorted by name.

const startServer = useTestServer();
const URL = ROUTES.listAuditUsers.path;

async function named(server: TestServer, userId: string, displayName: string | null) {
  await server.db.update(users).set({ displayName }).where(eq(users.id, userId));
}

function refUpdate(actor: string): RefUpdateEvent {
  return {
    type: "ref-update",
    actor: { userId: actor, tokenId: null, transport: "rest" },
    origin: "editor",
    ref: "main",
    old: "a".repeat(40),
    new: "b".repeat(40),
    paths: ["catalog/systems.c4v"],
  };
}

describe("GET /api/v1/admin/users", () => {
  test("every user and every deleted actor once, by name, the deleted ones last", async () => {
    const server = await startServer();
    const cookie = await login(server.app);
    const [admin] = await server.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.subject, "admin"));
    if (!admin) throw new Error("no local admin");
    await named(server, admin.id, "Zoe Admin");
    const { userId: anna } = await sessionFor(server, []);
    await named(server, anna, "Änne Weber");
    const { userId: ben } = await sessionFor(server, [{ role: "expert" }]);
    await named(server, ben, "ben Bauer");
    const { userId: nameless } = await sessionFor(server, []);
    await named(server, nameless, null);
    // Two events of one actor who no longer exists, one of a user who does, one of the server.
    const gone = randomUUID();
    await insertAuditEvent(server.db, refUpdate(gone));
    await insertAuditEvent(server.db, refUpdate(gone));
    await insertAuditEvent(server.db, refUpdate(anna));
    await insertAuditEvent(server.db, { ...refUpdate(anna), actor: null });

    const response = await server.app.inject({ url: URL, headers: { cookie } });
    expect(response.statusCode, response.body).toBe(200);
    expect(AuditUsersResponse.parse(response.json())).toEqual({
      users: [
        // Case and accents do not count: Änne before ben before Zoe.
        { id: anna, displayName: "Änne Weber", deleted: false },
        { id: ben, displayName: "ben Bauer", deleted: false },
        { id: admin.id, displayName: "Zoe Admin", deleted: false },
        { id: nameless, displayName: null, deleted: false },
        { id: gone, displayName: null, deleted: true },
      ],
    });
  });

  test("admins only, from a session only: a viewer is refused, a token too", async () => {
    const server = await startServer();
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    const asViewer = await server.app.inject({ url: URL, headers: { cookie: viewer.cookie } });
    expect([asViewer.statusCode, asViewer.json().code]).toEqual([403, "forbidden"]);

    const admin = await sessionFor(server, [{ role: "admin" }]);
    const created = await server.app.inject({
      method: "POST",
      url: "/api/v1/api-tokens",
      headers: { cookie: admin.cookie },
      payload: { name: "all", scopes: ["read", "propose", "commit"] },
    });
    const { token } = created.json() as { token: string };
    const asToken = await server.app.inject({
      url: URL,
      headers: { authorization: `Bearer ${token}` },
    });
    expect([asToken.statusCode, asToken.json().code]).toEqual([403, "session_required"]);
    expect((await server.app.inject({ url: URL })).statusCode).toBe(401);
  });
});
