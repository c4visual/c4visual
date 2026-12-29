// Areas that are switched off (ADR-0055): everything is on until somebody switches it off, the session tells the app, and nothing on the server is refused.
import { AREAS, ROUTES, SWITCHABLE_AREAS } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { areaStates, readAreasOff } from "../src/areas/areas.ts";
import { areasOff, elementComments } from "../src/db/schema.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { batch, KNOWLEDGE_URL, knowledgeWorld, page } from "./knowledge-world.ts";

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

test("an admin switches an area in a login session: numbers, session, audit, and nothing is deleted", async () => {
  const w = await knowledgeWorld(startServer, {
    files: {
      "catalog/strom.c4v":
        'valueStream o2c "Order-to-Cash" {\n  stage a "A" { }\n  stage b "B" { }\n}\n',
    },
  });
  const admin = await sessionFor(w.server, [{ role: "admin" }]);
  const url = ROUTES.areas.path;
  const put = (who: Parameters<typeof w.call>[0], area: string, body: unknown) =>
    w.call(who, "PUT", `${url}/${area}`, body);
  await w.server.db.insert(elementComments).values(
    (["open", "open", "done"] as const).map((state) => ({
      ...{ elementKey: "process:o2c", kind: "note" as const, state, body: "x" },
      ...{ author: admin.userId, commit: "c", fingerprint: "f" },
    })),
  );
  await w.server.db
    .update(elementComments)
    .set({ deletedAt: new Date() })
    .where(eq(elementComments.id, 2));

  const { json } = await w.call(admin, "GET", url);
  expect(json.areas.map(({ area }: { area: string }) => area)).toEqual([...SWITCHABLE_AREAS]);
  const of = (answer: { areas: { area: string }[] }, area: string) =>
    answer.areas.find((one) => one.area === area);
  expect(of(json, "valueStreams")).toEqual({
    ...{ area: "valueStreams", on: true, offSince: null, counts: { valueStreams: 1, stages: 2 } },
  });
  expect(of(json, "processComments")).toMatchObject({ counts: { comments: 2, openComments: 1 } });

  expect((await put(admin, "valueStreams", { on: false })).status).toBe(204);
  const off = await w.call(admin, "GET", url);
  expect(off.json.instructionWarnings).toBe("automatic");
  expect(of(off.json, "valueStreams")).toMatchObject({ on: false, offSince: expect.any(String) });
  // The second click of another admin is no second change.
  await put(admin, "valueStreams", { on: false });
  const session = await w.call(w.viewer, "GET", ROUTES.session.path);
  expect(session.json.areasOff).toEqual(["valueStreams"]);
  expect((await w.call(w.viewer, "GET", "/api/v1/refs/main/model")).raw.body).toContain("o2c");
  await put(admin, "valueStreams", { on: true });
  const on = await w.call(admin, "GET", url);
  expect(of(on.json, "valueStreams")).toEqual(of(json, "valueStreams"));
  const audit = await w.call(admin, "GET", `${ROUTES.listAuditEvents.path}?kind=areas`);
  expect(audit.json.events ?? audit.json.entries).toMatchObject([
    {
      type: "area-switch",
      actor: { id: admin.userId },
      areaSwitch: { area: "valueStreams", on: true },
    },
    { type: "area-switch", areaSwitch: { area: "valueStreams", on: false } },
  ]);

  // Nobody else, no token, no area without a switch.
  for (const who of [w.viewer, w.expert]) {
    expect((await w.call(who, "GET", url)).status).toBe(403);
    expect((await put(who, "valueStreams", { on: false })).status).toBe(403);
  }
  const token = await w.token(admin.userId);
  expect((await w.call(token, "GET", url)).json.code).toBe("session_required");
  expect((await put(token, "valueStreams", { on: false })).json.code).toBe("session_required");
  expect((await put(admin, "sign-in", { on: false })).status).toBe(400);
  for (const area of AREAS.filter((one) => !(SWITCHABLE_AREAS as readonly string[]).includes(one)))
    expect((await put(admin, area, { on: false })).status, area).toBe(404);
  expect(await readAreasOff(w.server.db)).toEqual([]);
});

test("the numbers of knowledge are the sources and the pages in use, without tables", async () => {
  const w = await knowledgeWorld(startServer);
  const manual = await w.source("Handbuch");
  await w.prepare(manual.id, [batch([page("a"), page("b")])]);
  await w.use(manual.id);
  // One that is only prepared, one that is deleted, and a dictionary, whose tables are no pages.
  await w.prepare(manual.id, [batch([page("a"), page("b"), page("c")])]);
  const gone = await w.source("Alt");
  await w.call(w.expert, "DELETE", gone.id);
  const list = await w.source("Tabellen", "element:erp", "dictionary");
  const state = await w.entrance.open(list.id, w.by(), { uploaded: true });
  const column = { name: "NR", type: "int", key: true, description: null };
  const names = { database: null, schema: "dbo", name: "KOPF" };
  await w.entrance.addTables(state, 1, { tables: [{ ...names, columns: [column] }] });
  await w.entrance.addTables(state, 2, {
    ...{ unread: {}, unreadExamples: [], cut: 0, ignoredColumns: [], ignoredSheets: [] },
  });
  await w.entrance.end(state, "complete");
  await w.use(list.id);
  const { areas } = await areaStates(
    w.server.db,
    () => w.server.app.models.getCompiled("main"),
    AREAS,
  );
  expect(areas.find(({ area }) => area === "knowledge")?.counts).toEqual({ sources: 2, pages: 2 });
});

test("without a readable main the page still switches, and says that it knows no numbers", async () => {
  const { areas, instructionWarnings } = await areaStates((await startServer()).db, async () => {
    throw new Error("no main");
  });
  expect(instructionWarnings).toBeNull();
  expect(areas.find(({ area }) => area === "valueStreams")).toMatchObject({
    on: true,
    counts: null,
  });
});
