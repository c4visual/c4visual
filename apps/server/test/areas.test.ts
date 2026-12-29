// Areas that are switched off (ADR-0055): everything is on until somebody switches it off, the session tells the app, and nothing on the server is refused.
import { AREAS, ROUTES } from "@c4visual/api-contract";
import { expect, test } from "vitest";
import { areasOff } from "../src/db/schema.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { KNOWLEDGE_URL, knowledgeWorld } from "./knowledge-world.ts";

const startServer = useTestServer({ compiles: true });

test("the session names what is off, in one order and without what this version does not know", async () => {
  const server = await startServer();
  const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
  const read = async () =>
    (
      await server.app.inject({ method: "GET", url: "/api/v1/session", headers: { cookie } })
    ).json();
  // The table is empty after the migration, so an upgraded install shows what it showed.
  expect(await read()).not.toHaveProperty("areasOff");
  await server.db
    .insert(areasOff)
    .values([{ area: "knowledge" }, { area: "of_a_later_version" }, { area: "kpis" }]);
  expect((await read()).areasOff).toEqual(["kpis", "knowledge"]);
  await server.db.delete(areasOff);
  expect(await read()).not.toHaveProperty("areasOff");
});

test("whoever has no role learns nothing of it", async () => {
  const server = await startServer();
  await server.db.insert(areasOff).values([{ area: "knowledge" }]);
  const { cookie } = await sessionFor(server, []);
  const url = ROUTES.identitySession.path;
  const identity = await server.app.inject({ method: "GET", url, headers: { cookie } });
  expect(identity.statusCode).toBe(200);
  expect(identity.json()).not.toHaveProperty("areasOff");
});

test("it is no security: every route answers as before", async () => {
  const w = await knowledgeWorld(startServer, {
    files: {
      "catalog/mehr.c4v": 'capability vertrieb "Vertrieb"\n',
    },
  });
  await w.source("Handbuch");
  const urls = [
    ROUTES.listProcessComments.path,
    `${KNOWLEDGE_URL}?ref=main&element=element:erp`,
    "/api/v1/refs/main/model",
    "/api/v1/refs/main/diagnostics",
  ];
  const ask = () =>
    Promise.all(
      urls.map(async (url) => {
        const { raw } = await w.call(w.viewer, "GET", url);
        expect(raw.statusCode, url).toBe(200);
        return raw.body;
      }),
    );
  const before = await ask();
  expect(before.join()).toMatch(/Handbuch.*capability:vertrieb/s);
  await w.server.db.insert(areasOff).values(AREAS.map((area) => ({ area })));
  expect(await ask()).toEqual(before);
});
