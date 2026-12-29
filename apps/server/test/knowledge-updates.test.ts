// The knowledge sources somebody has to look after, in „Zu erledigen“ of the Experts (#663).
import { GitWorkspace } from "@c4visual/workspace";
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { areasOff, knowledgeSources } from "../src/db/schema.ts";
import { useTestServer } from "./helpers.ts";
import { batch, knowledgeWorld, page } from "./knowledge-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });

// The clock stays in the past: a session of the tests ends an hour from the real time.
async function world() {
  const clock = { now: new Date("2024-01-10T09:00:00.000Z") };
  const w = await knowledgeWorld(startServer, { now: () => clock.now });
  const list = async (who = w.expert, scope = "experts") =>
    w.call(who, "GET", `/api/v1/refs/main/waiting?for=${scope}`);
  const waiting = async () =>
    (await list()).json.entries.map(({ kind, ref, name, why, since }: Record<string, string>) => [
      ...[kind, ref, name, why, since?.slice(0, 10)],
    ]);
  const inUse = async (name: string, kind: "files" | "wiki" = "wiki") => {
    const { id } = await w.source(name, "element:erp", kind);
    await w.prepare(id, [batch([page("a")])]);
    await w.use(id);
    return id;
  };
  return { w, clock, list, waiting, inUse };
}

test("a source is named once its last update is longer ago than it allows, whatever the edition of its files is", async () => {
  const { w, clock, waiting, inUse, list } = await world();
  const { id: files } = await w.source("Handbuch", "element:erp", "files");
  const original = { kind: "file" as const, file: "h.pdf", page: 1 };
  await w.prepare(files, [batch([page("a", { original, date: "2014-05-01" })])]);
  await w.use(files);
  const ended = await inUse("Zu Ende");
  await inUse("Wiki");
  const facts = { ...w.FACTS, name: "Handbuch", kind: "files" };
  await w.call(w.expert, "PUT", files, { ...facts, outdatedMonths: 6 });
  await w.call(w.expert, "PUT", ended, { ...w.FACTS, name: "Zu Ende", ended: true });
  // Its page says so at once, but nobody has to do anything: it is the newest there is.
  expect(await waiting()).toEqual([]);
  clock.now = new Date("2024-07-10T09:00:00.000Z");
  const manual = ["update", null, "Handbuch", "outdated", "2024-01-10"];
  expect(await waiting()).toEqual([manual]);
  clock.now = new Date("2025-01-10T09:00:00.000Z");
  // What has no original any more cannot be updated.
  expect(await waiting()).toEqual([manual, ["update", null, "Wiki", "outdated", "2024-01-10"]]);
  expect((await list(w.viewer)).status).toBe(403);
  await w.prepare(files, [batch([page("a", { original, date: "2014-05-01" })])]);
  await w.use(files);
  expect(await waiting()).toHaveLength(1);
});

test("a state nobody has decided on waits, a failed one goes before it, and what somebody uploaded is theirs", async () => {
  const { w, clock, waiting, inUse } = await world();
  const id = await inUse("Wiki");
  const filling = await w.entrance.open(id, { kind: "schedule" }, { uploaded: false });
  await w.entrance.addBatch(filling, 1, batch([page("a")]));
  expect(await waiting()).toEqual([]);
  clock.now = new Date("2024-02-10T09:00:00.000Z");
  await w.entrance.end(filling, "complete");
  expect(await waiting()).toEqual([["update", null, "Wiki", "decide", "2024-02-10"]]);
  await w.use(id);
  expect(await waiting()).toEqual([]);

  const failing = await w.entrance.open(id, { kind: "schedule" }, { uploaded: false });
  await w.entrance.end(failing, "failed", "reader");
  expect(await waiting()).toEqual([["update", null, "Wiki", "failed", "2024-02-10"]]);
  // Long ago as well: one entry for each source, with what matters most.
  clock.now = new Date("2025-06-10T09:00:00.000Z");
  expect(await waiting()).toEqual([["update", null, "Wiki", "failed", "2024-02-10"]]);
  // The next attempt takes its place.
  const next = await w.entrance.open(id, { kind: "schedule" }, { uploaded: false });
  expect(await waiting()).toEqual([["update", null, "Wiki", "outdated", "2024-02-10"]]);
  await w.entrance.end(next, "stopped", "limit-pages");
  expect(await waiting()).toEqual([["update", null, "Wiki", "decide", "2025-06-10"]]);

  const files = (await w.source("Dateien", "element:erp", "files")).id;
  await w.prepare(files, [batch([page("a")])], true);
  expect(await waiting()).toHaveLength(1);
});

test("the weekly mail and the departments do not count it, and a source without a system is named once", async () => {
  const { w, clock, list, waiting, inUse } = await world();
  const id = await inUse("Wiki");
  clock.now = new Date("2025-06-10T09:00:00.000Z");
  expect(await waiting()).toHaveLength(1);
  const person = { role: "expert", departments: [], via: "session" } as const;
  const mail = (await w.server.app.waiting.everything())(person);
  expect([mail.counts.size, mail.ids, mail.open]).toEqual([0, [], undefined]);
  expect((await list(w.expert, "org:einkauf")).json.entries).toEqual([]);

  await w.server.db
    .update(knowledgeSources)
    .set({ element: "element:weg" })
    .where(eq(knowledgeSources.id, id));
  expect((await waiting()).map(([kind]: string[]) => kind)).toEqual(["knowledge"]);
});

test("whoever maintains sources sees a failed update at its system, and says once that it was seen", async () => {
  const { w, waiting, inUse } = await world();
  const id = await inUse("Wiki");
  const failing = await w.entrance.open(id, { kind: "schedule" }, { uploaded: false });
  await w.entrance.end(failing, "failed", "reader");
  const maintenance = async (who = w.expert) =>
    (await w.call(who, "GET", id)).json.details.maintenance;
  const failed = { id: failing, reason: "reader", at: "2024-01-10T09:00:00.000Z" };
  expect(await maintenance()).toMatchObject({ open: null, failed });
  expect(await maintenance(w.viewer)).toBeNull();
  const seen = (who = w.expert) => w.call(who, "POST", `${id}/state/refuse`, { state: failing });
  expect((await seen(w.viewer)).status).toBe(403);
  expect((await seen()).status).toBe(204);
  expect((await seen()).json.code).toBe("knowledge_state_changed");
  expect(await maintenance()).toMatchObject({ open: null, failed: null });
  expect(await waiting()).toEqual([]);
  // What is in use is not touched by it, and never refused this way.
  expect(await w.titles(id)).toEqual(["Seite a"]);
  const { live } = (await w.call(w.expert, "GET", id)).json.details;
  const other = await w.call(w.expert, "POST", `${id}/state/refuse`, { state: live.state });
  expect(other.json.code).toBe("knowledge_state_changed");

  // A source that has ended has no next attempt.
  const again = await w.entrance.open(id, { kind: "schedule" }, { uploaded: false });
  await w.entrance.end(again, "failed", "reader");
  expect(await waiting()).toHaveLength(1);
  await w.call(w.expert, "PUT", id, { ...w.FACTS, name: "Wiki", ended: true });
  expect(await waiting()).toEqual([]);

  // What a person uploaded is theirs to see to: it is told at the system and nowhere else.
  const files = (await w.source("Dateien", "element:erp", "files")).id;
  const upload = await w.entrance.open(files, w.by(), { uploaded: true });
  await w.entrance.end(upload, "failed", "reader");
  const told = (await w.call(w.expert, "GET", files)).json.details.maintenance.failed;
  expect(told).toMatchObject({ id: upload, reason: "reader" });
  expect(await waiting()).toEqual([]);
});

test("an entry names a version that has the system, first the open one", async () => {
  const { w, clock, inUse } = await world();
  await inUse("Wiki");
  const scenario = await w.call(w.expert, "POST", "/api/v1/scenarios", {
    name: "neu",
    from: "main",
  });
  expect(scenario.status).toBe(201);
  const workspace = await GitWorkspace.open(w.server.repoPath);
  const without = async () => {
    const parent = (await workspace.resolve("main")) as string;
    await workspace.commit({
      ref: "main",
      expectedParent: parent,
      changes: {
        upsert: new Map([["catalog/systems.c4v", 'system mes "MES" { category mes }\n']]),
      },
      author: { name: "Jörg", email: "joerg@example.invalid" },
      message: "x",
    });
  };
  clock.now = new Date("2025-06-10T09:00:00.000Z");
  const versionIn = async (ref: string) =>
    (
      await w.call(w.expert, "GET", `/api/v1/refs/${encodeURIComponent(ref)}/waiting?for=experts`)
    ).json.entries.map(({ version }: { version: string }) => version);
  expect([await versionIn("main"), await versionIn("scenario/neu")]).toEqual([
    ["main"],
    ["scenario/neu"],
  ]);
  await without();
  expect(await versionIn("main")).toEqual(["scenario/neu"]);
});

test("with „Wissen zu Systemen“ switched off no source waits for anybody, in the list and for the mail (ADR-0055)", async () => {
  const { w, clock, list, waiting, inUse } = await world();
  await inUse("Wiki");
  await inUse("Ohne System");
  await w.server.db
    .update(knowledgeSources)
    .set({ element: "element:fort" })
    .where(eq(knowledgeSources.name, "Ohne System"));
  clock.now = new Date("2025-01-10T09:00:00.000Z");
  const all = await waiting();
  expect(all.map(([kind]: string[]) => kind).sort()).toEqual(["knowledge", "update"]);
  await w.server.db.insert(areasOff).values([{ area: "knowledge" }]);
  expect(await waiting()).toEqual([]);
  // Nothing has to be looked up, so nobody reads that something is still being looked up.
  expect((await list()).json.complete).toBe(true);
  await w.server.db.delete(areasOff);
  expect(await waiting()).toEqual(all);
});
