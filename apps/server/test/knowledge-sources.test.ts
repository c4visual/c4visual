// Who reads and maintains knowledge sources (ADR-0053 §6, §8): roles, the answer on AI, pictures, audit.
import { execFileSync } from "node:child_process";
import { KNOWLEDGE_JOBS_PATHS, KNOWLEDGE_VERSION_HEADER } from "@c4visual/api-contract";
import { eq, sql } from "drizzle-orm";
import { expect, test } from "vitest";
import { knowledgeSources, users } from "../src/db/schema.ts";
import { pageKey } from "../src/knowledge/entrance.ts";
import { buildInfo } from "../src/version.ts";
import * as files from "./fixtures/pictures.ts";
import { refsMovedOutside } from "./git-seed.ts";
import { login, sessionFor, useTestServer } from "./helpers.ts";
import { batch, KNOWLEDGE_URL, knowledgeWorld, page } from "./knowledge-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });
const LIST = `${KNOWLEDGE_URL}?ref=main&element=element:erp`;

test("an Expert names a source of a system or module; nothing comes in before both questions are answered", async () => {
  const w = await knowledgeWorld(startServer);
  const body = { ...w.FACTS, name: "Wiki", ref: "main", element: "element:erp.pps" };
  const made = await w.call(w.expert, "POST", KNOWLEDGE_URL, body);
  expect(made.json).toMatchObject({
    ai: false,
    details: { live: null, maintenance: { basis: null, aiAnswer: null, open: null } },
  });
  const { id } = made.json;
  await expect(w.entrance.open(id, w.by(), { uploaded: false })).rejects.toMatchObject({
    code: "knowledge_answers_missing",
  });
  const opened = () => w.entrance.open(id, w.by(), { uploaded: false });
  const basis = (text: string) =>
    w.call(w.expert, "PUT", `${id}/basis`, { basis: "contract", text });
  expect((await basis("  ")).status).toBe(400);
  expect((await basis("Vertrag 4711")).json.details.maintenance.basis).toMatchObject({
    basis: "contract",
    text: "Vertrag 4711",
  });
  // The second one too: its "no" is an answer, not a silence.
  await expect(opened()).rejects.toMatchObject({ code: "knowledge_answers_missing" });
  await w.call(w.expert, "PUT", `${id}/ai`, { ai: false });
  await opened();
  const changed = await w.call(w.expert, "PUT", id, { ...w.FACTS, name: "Hilfe", ended: true });
  expect(changed.json).toMatchObject({ name: "Hilfe", details: { ended: true } });

  for (const [change, code] of [
    [{ element: "element:gibtsnicht" }, "element_not_found"],
    [{ element: "org:muster" }, "element_not_found"],
    [{ ref: "scenario/gibtsnicht" }, "ref_not_found"],
  ] as const)
    expect((await w.call(w.expert, "POST", KNOWLEDGE_URL, { ...body, ...change })).json.code).toBe(
      code,
    );
  expect((await w.call(w.viewer, "POST", KNOWLEDGE_URL, body)).status).toBe(403);
  expect((await w.call(await w.token(), "POST", KNOWLEDGE_URL, body)).json.code).toBe(
    "session_required",
  );
});

test("a system has 20 sources at most, and a deleted one makes room", async () => {
  const w = await knowledgeWorld(startServer);
  const body = { ...w.FACTS, ref: "main", element: "element:erp" };
  const make = (name: string) => w.call(w.expert, "POST", KNOWLEDGE_URL, { ...body, name });
  const first = await make("erste");
  const { ref: _, ...row } = body;
  await w.server.db
    .insert(knowledgeSources)
    .values(
      Array.from({ length: 19 }, (_, at) => ({ ...row, name: `Q${at}`, createdAt: new Date() })),
    );
  expect((await make("zu viel")).json.code).toBe("knowledge_sources_full");
  expect((await w.call(w.expert, "DELETE", first.json.id)).status).toBe(204);
  expect((await make("passt")).status).toBe(201);
});

test("with 'no' a token learns the name and nothing else; a change holds with the next request", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  const state = await w.entrance.open(id, w.by(), { uploaded: false });
  const added = await w.entrance.addPicture(state, Buffer.from(files.png, "base64"));
  if (!("hash" in added)) throw new Error("not stored");
  await w.entrance.addBatch(
    state,
    1,
    batch([
      page("a", {
        text: `![x](picture:${added.hash}) [b](page:${pageKey("b")}) [c](page:${pageKey("c")})`,
      }),
      page("b"),
    ]),
  );
  await w.entrance.end(state, "complete");
  await w.use(id);

  const token = await w.token();
  const content = [`${id}/pages`, `${id}/pages/${pageKey("a")}`, `${id}/pictures/${added.hash}`];
  // By its address alone nobody gets a picture of a source, and nobody learns that it is there.
  const address = `/api/v1/pictures/${added.hash}`;
  for (const who of [token, w.expert])
    expect((await w.call(who, "GET", address)).json.code).toBe("picture_not_found");
  for (const url of content) {
    expect((await w.call(token, "GET", url)).json.code).toBe("knowledge_not_for_ai");
    expect((await w.call(w.viewer, "GET", url)).status).toBe(200);
  }
  expect((await w.call(token, "GET", LIST)).json.sources).toEqual([
    { id, element: "element:erp", name: "Wiki", ai: false, details: null },
  ]);
  // By its id, as the address of a page has it: the same as in the list.
  expect((await w.call(token, "GET", id)).json).toEqual({
    id,
    element: "element:erp",
    name: "Wiki",
    ai: false,
    details: null,
  });
  const read = await w.call(w.viewer, "GET", `${id}/pages/${pageKey("a")}`);
  expect(read.json).toMatchObject({
    links: [{ page: pageKey("b"), key: pageKey("b") }],
    above: [],
    children: 0,
  });
  const [picture] = read.json.pictures;
  expect(picture).toMatchObject({
    hash: added.hash,
    state: "stored",
    url: `${KNOWLEDGE_URL}/${id}/pictures/${added.hash}`,
  });
  expect(picture.width).toBeGreaterThan(0);
  expect((await w.call(w.viewer, "GET", picture.url)).status).toBe(200);

  await w.call(w.expert, "PUT", `${id}/ai`, { ai: true });
  for (const url of content) expect((await w.call(token, "GET", url)).status).toBe(200);
  // Not even then does a token see what is prepared.
  await w.prepare(id, [batch([page("neu")])]);
  expect((await w.call(token, "GET", `${id}/pages?prepared=true`)).status).toBe(404);
  expect((await w.call(token, "GET", LIST)).json.sources[0].details.maintenance).toBeNull();
  await w.call(w.expert, "PUT", `${id}/ai`, { ai: false });
  for (const url of content)
    expect((await w.call(token, "GET", url)).json.code).toBe("knowledge_not_for_ai");
});

test("the same picture in a document is the company's own there, and stays closed in the source", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  const state = await w.entrance.open(id, w.by(), { uploaded: false });
  const added = await w.entrance.addPicture(state, Buffer.from(files.png, "base64"));
  if (!("hash" in added)) throw new Error("not stored");
  const text = `![x](picture:${added.hash})`;
  await w.entrance.addBatch(state, 1, batch([page("a", { text })]));
  await w.entrance.end(state, "complete");
  await w.use(id);
  await w.call(w.expert, "POST", "/api/v1/pictures", { data: files.png });
  const token = await w.token();
  expect((await w.call(token, "GET", `/api/v1/pictures/${added.hash}`)).status).toBe(200);
  expect((await w.call(token, "GET", `${id}/pictures/${added.hash}`)).json.code).toBe(
    "knowledge_not_for_ai",
  );
  expect((await w.call(w.viewer, "GET", `${id}/pictures/${added.hash}`)).status).toBe(200);
});

test("a page says of a picture an admin removed for good that it was removed", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  const state = await w.entrance.open(id, w.by(), { uploaded: false });
  const added = await w.entrance.addPicture(state, Buffer.from(files.png, "base64"));
  if (!("hash" in added)) throw new Error("not stored");
  await w.entrance.addBatch(state, 1, batch([page("a", { text: `![x](picture:${added.hash})` })]));
  await w.entrance.end(state, "complete");
  const prepared = await w.call(w.expert, "GET", `${id}/pages/${pageKey("a")}?prepared=true`);
  expect((await w.call(w.expert, "GET", prepared.json.pictures[0].url)).status).toBe(200);
  await w.use(id);
  const admin = { cookie: await login(w.server.app) };
  const removed = await w.call(admin, "POST", "/api/v1/admin/pictures/remove", {
    hashes: [added.hash],
    mode: "for-good",
    purpose: "knowledge",
  });
  expect(removed.status).toBe(200);
  const read = await w.call(w.viewer, "GET", `${id}/pages/${pageKey("a")}`);
  expect(read.json.pictures).toEqual([{ hash: added.hash, state: "removed" }]);
});

test("a manual of 2014 brought in today may be out of date at once, a page without an edition not yet", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source("Handbuch", "element:erp", "files");
  const original = { kind: "file" as const, file: "handbuch.pdf", page: 1 };
  await w.prepare(id, [
    batch([page("a", { original, date: "2014-05-01" }), page("b", { original })]),
  ]);
  await w.use(id);
  const outdated = async (reference: string) =>
    (await w.call(w.viewer, "GET", `${id}/pages/${pageKey(reference)}`)).json.outdated;
  expect([await outdated("a"), await outdated("b")]).toEqual([true, false]);
  // Each source has a time of its own; without a word it is twelve months.
  const facts = { ...w.FACTS, kind: "files", name: "Handbuch" };
  expect((await w.call(w.expert, "PUT", id, facts)).json.details.outdatedMonths).toBe(12);
  expect((await w.call(w.expert, "PUT", id, { ...facts, outdatedMonths: 121 })).status).toBe(400);
  await w.server.db.execute(
    sql`update knowledge_pages set date = now() - interval '20 months' where reference = 'a'`,
  );
  expect(await outdated("a")).toBe(true);
  await w.call(w.expert, "PUT", id, { ...facts, outdatedMonths: 24 });
  expect(await outdated("a")).toBe(false);
});

test("a file nobody brought in again keeps the day it was brought in, a page of a wiki gets the day it was found unchanged", async () => {
  let now = new Date("2026-01-10T09:00:00.000Z");
  const w = await knowledgeWorld(startServer, { now: () => now });
  const readAt = async (kind: "files" | "wiki") => {
    now = new Date("2026-01-10T09:00:00.000Z");
    const { id } = await w.source(kind, "element:erp", kind);
    await w.prepare(id, [batch([page("a")])]);
    await w.use(id);
    now = new Date("2026-03-10T09:00:00.000Z");
    await w.prepare(id, [batch([page("b")], { stays: [{ reference: "a" }] })]);
    await w.use(id);
    return (await w.call(w.viewer, "GET", `${id}/pages/${pageKey("a")}`)).json.readAt.slice(0, 10);
  };
  expect([await readAt("files"), await readAt("wiki")]).toEqual(["2026-01-10", "2026-03-10"]);
});

test("readers see what is in use only, and the demo company nothing", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  await w.prepare(id, [batch([page("a")])]);
  const list = async (who: typeof w.expert, url = LIST) =>
    (await w.call(who, "GET", url)).json.sources;
  expect((await list(w.viewer))[0].details).toMatchObject({ live: null, maintenance: null });
  expect((await list(w.expert))[0].details.maintenance.open).toMatchObject({
    status: "complete",
    visible: true,
  });
  expect((await w.call(w.viewer, "GET", `${id}/state`)).status).toBe(403);
  await w.use(id);
  expect((await list(w.viewer))[0].details.live).toMatchObject({ pages: 1 });
  // The demo company has the same system, and shows nothing of the install's own.
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", w.server.repoPath, ...args], { encoding: "utf8" }).trim();
  git("update-ref", "refs/demo/main", git("rev-parse", "refs/heads/main"));
  refsMovedOutside(w.server.repoPath);
  expect(await list(w.viewer, LIST.replace("main", "demo/main"))).toEqual([]);
  for (const ref of ["scenario/gibtsnicht", "demo/gibtsnicht"])
    expect((await w.call(w.viewer, "GET", LIST.replace("main", ref))).json.code).toBe(
      "ref_not_found",
    );
  // A module has those of its system, a system those of its modules, another system neither.
  const names = async (element: string) =>
    (await list(w.viewer, LIST.replace("element:erp", element))).map(
      ({ name }: { name: string }) => name,
    );
  await w.source("Handbuch PPS", "element:erp.pps");
  expect(await names("element:erp.pps")).toEqual(["Handbuch PPS", "Wiki"]);
  expect(await names("element:erp")).toEqual(["Handbuch PPS", "Wiki"]);
  expect(await names("element:er")).toEqual([]);
});

test("a level with many pages comes in parts", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  const pages = (from: number, count: number) =>
    Array.from({ length: count }, (_, at) => page(`p${from + at}`, { position: (from + at) % 7 }));
  await w.prepare(id, [batch(pages(0, 100)), batch(pages(100, 100)), batch(pages(200, 50))]);
  await w.use(id);
  const first = (await w.call(w.viewer, "GET", `${id}/pages`)).json;
  expect(first.pages).toHaveLength(200);
  const second = (await w.call(w.viewer, "GET", `${id}/pages?after=${first.next}`)).json;
  expect([second.pages.length, second.next]).toEqual([50, null]);
  const keys = [...first.pages, ...second.pages].map(({ key }) => key);
  expect(new Set(keys).size).toBe(250);
  expect((await w.call(w.viewer, "GET", `${id}/pages?after=1`)).status).toBe(400);
});

test("a deleted source is gone for everyone at once", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  await w.prepare(id, [batch([page("a")])]);
  await w.use(id);
  expect((await w.call(w.expert, "DELETE", id)).status).toBe(204);
  for (const url of [`${id}/pages`, `${id}/pages/${pageKey("a")}`])
    expect((await w.call(w.viewer, "GET", url)).status).toBe(404);
  expect((await w.call(w.viewer, "GET", LIST)).json.sources).toEqual([]);
  expect((await w.call(w.expert, "DELETE", id)).status).toBe(404);
});

test("the audit log names the source and never a page; the answers keep the name of who gave them", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  await w.server.db
    .update(users)
    .set({ displayName: "Eva Beispiel" })
    .where(eq(users.id, w.expert.userId));
  await w.call(w.expert, "PUT", `${id}/ai`, { ai: true });
  await w.prepare(id, [batch([page("geheim")])]);
  await w.use(id);
  const state = await w.prepare(id, [batch([page("b")])]);
  await w.call(w.expert, "POST", `${id}/state/refuse`, { state });
  const admin = { cookie: await login(w.server.app) };
  const log = await w.call(admin, "GET", "/api/v1/admin/audit?kind=knowledge");
  expect(
    log.json.events.map((event: { knowledgeSource: { action: string } }) => event.knowledgeSource),
  ).toEqual(
    ["refuse", "use", "ai-yes", "ai-no", "basis", "create"].map((action) => ({
      action,
      source: id,
      element: "element:erp",
      name: "Wiki",
    })),
  );
  expect(JSON.stringify(log.json)).not.toContain("geheim");

  await w.server.db.delete(users).where(eq(users.id, w.expert.userId));
  const [source] = (await w.call(admin, "GET", LIST)).json.sources;
  expect(source.details.maintenance.aiAnswer.by).toBe("Eva Beispiel");
});

test("on what basis a copy is kept, and who answered, only those see who maintain sources", async () => {
  const w = await knowledgeWorld(startServer);
  await w.server.db
    .update(users)
    .set({ displayName: "Eva Beispiel" })
    .where(eq(users.id, w.expert.userId));
  const { id } = await w.source();
  const text = "Vertrag 4711 mit Herrn Beispiel";
  await w.call(w.expert, "PUT", `${id}/basis`, { basis: "contract", text });
  await w.call(w.expert, "PUT", `${id}/ai`, { ai: true });
  const keyuser = await sessionFor(w.server, [{ role: "keyuser", department: "einkauf" }]);
  const admin = { cookie: await login(w.server.app) };
  // An Expert's own token too, also with a "yes" on AI.
  for (const who of [w.viewer, keyuser, await w.token(), await w.token(w.viewer.userId)]) {
    const { json, raw } = await w.call(who, "GET", LIST);
    expect(json.sources[0].details).toMatchObject({ licence: "CC BY 4.0", maintenance: null });
    for (const secret of ["4711", "contract", "Eva Beispiel"])
      expect(raw.body).not.toContain(secret);
  }
  for (const who of [w.expert, admin]) {
    const { maintenance } = (await w.call(who, "GET", LIST)).json.sources[0].details;
    expect(maintenance).toMatchObject({
      basis: { basis: "contract", text, by: "Eva Beispiel" },
      aiAnswer: { by: "Eva Beispiel" },
    });
  }
});

test("whoever maintains sources learns whether the container is there, nobody else does", async () => {
  const credential = "knowledge-test-credential-0123456789";
  const w = await knowledgeWorld(startServer, { container: credential });
  const seen = async (who: Parameters<typeof w.call>[0]) =>
    (await w.call(who, "GET", LIST)).json.container;
  expect(await seen(w.expert)).toBe(false);
  await w.server.app.inject({
    method: "POST",
    url: KNOWLEDGE_JOBS_PATHS.wait,
    headers: {
      authorization: `Bearer ${credential}`,
      [KNOWLEDGE_VERSION_HEADER]: buildInfo().version,
    },
    payload: { lane: "none" },
  });
  expect(await seen(w.expert)).toBe(true);
  expect(await seen(w.viewer)).toBeUndefined();
  expect(await seen(await w.token())).toBeUndefined();
});
