import { readImportFile } from "@c4visual/import";
import { expect, test } from "vitest";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { TEMPLATE_WORKSPACE } from "./import-template-model.ts";

const seeded = useSeededRepository([
  { ref: "main", parent: null, files: Object.fromEntries(TEMPLATE_WORKSPACE) },
]);
const startServer = useTestServer({ warm: true, compiles: true });

test.each(["viewer", "keyuser"] as const)(
  "%s exports the same current catalog through the existing read route",
  async (role) => {
    const { repoPath, workspace } = seeded().shared;
    const server = await startServer({ config: { repoPath }, deps: { workspace } });
    const { cookie } = await sessionFor(server, [
      role === "keyuser" ? { role, department: "it" } : { role },
    ]);
    const head = await workspace.resolve("main");
    for (const format of ["xlsx", "csv"] as const) {
      const response = await server.app.inject({
        method: "GET",
        url: `/api/v1/refs/main/import/template?format=${format}&locale=en${format === "csv" ? "&content=systems" : ""}`,
        headers: { cookie },
      });
      expect(response.statusCode).toBe(200);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.headers["content-disposition"]).toContain(`.${format}`);
      const file = readImportFile(
        { name: `catalog.${format}`, data: new Uint8Array(response.rawPayload) },
        { maxBytes: 10 * 1024 * 1024, maxFiles: 1000 },
      );
      expect(file.sheets[0]?.rows.length).toBeGreaterThan(1);
    }
    expect(await workspace.resolve("main")).toBe(head);
  },
);

test("catalog read still requires a role/session or a read-scoped token", async () => {
  const { repoPath, workspace } = seeded().shared;
  const server = await startServer({ config: { repoPath }, deps: { workspace } });
  const url = "/api/v1/refs/main/import/template?format=xlsx&locale=en";
  const anonymous = await server.app.inject({ method: "GET", url });
  expect(anonymous.statusCode).toBe(401);
  const roleless = await sessionFor(server, []);
  const denied = await server.app.inject({
    method: "GET",
    url,
    headers: { cookie: roleless.cookie },
  });
  expect(denied.statusCode).toBe(403);
  const reader = await sessionFor(server, [{ role: "viewer" }]);
  const expert = await sessionFor(server, [{ role: "expert" }]);
  for (const scopes of [["read"], ["propose"]]) {
    const created = await server.app.inject({
      method: "POST",
      url: "/api/v1/api-tokens",
      headers: { cookie: scopes[0] === "read" ? reader.cookie : expert.cookie },
      payload: { name: "Catalog export", scopes },
    });
    expect(created.statusCode).toBe(201);
    const token = created.json().token;
    const response = await server.app.inject({
      method: "GET",
      url,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.statusCode).toBe(scopes[0] === "read" ? 200 : 403);
  }
});
