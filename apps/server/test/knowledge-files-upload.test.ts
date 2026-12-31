// The files of one upload from the page to the state in use (#661): each on its own, read whole or without a trace, corrected and left out until the
// state is used. The container is a few lines of `fetch` here; its reader has tests of its own (packages/import, apps/knowledge).
import {
  KNOWLEDGE_JOBS_PATHS,
  KNOWLEDGE_LEASE_HEADER,
  KNOWLEDGE_VERSION_HEADER,
  type KnowledgeFile,
  type KnowledgeFilesResponse,
  KnowledgeJobOffer,
} from "@c4visual/api-contract";
import { sql } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import type { Database } from "../src/db/client.ts";
import { knowledgeStateFiles } from "../src/db/schema.ts";
import { KnowledgeFiles } from "../src/knowledge/files.ts";
import { KnowledgeSourceService } from "../src/knowledge/sources.ts";
import { KnowledgeTidy } from "../src/knowledge/tidy.ts";
import { buildInfo } from "../src/version.ts";
import * as files from "./fixtures/pictures.ts";
import { sessionFor, useInflight, useTestServer } from "./helpers.ts";
import { knowledgeWorld } from "./knowledge-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });
const track = useInflight();
const TOKEN = "knowledge-test-credential-0123456789";
const ANSWERS = {
  ...{ basis: "contract", text: "Wartungsvertrag 12", ai: true },
  rightsHolder: "Beispiel ERP AG",
};
const BYTES = "%PDF-1.7";
const PNG = Buffer.from(files.png, "base64");

/** Page `number` of a file as the container hands it out. */
const page = (number: number, more: object = {}) => ({
  ...{ kind: "page", number, below: null, title: `Abschnitt ${number}`, text: `Text ${number}` },
  ...{ tables: 0, lost: [] },
  ...more,
});

async function world(limits: object = {}, now: () => Date = () => new Date()) {
  const w = await knowledgeWorld(startServer, { container: TOKEN, limits, now });
  const { id } = await w.source("Handbuch", "element:erp", "files");
  const address = await w.server.app.listen({ host: "127.0.0.1", port: 0 });
  const headers = {
    authorization: `Bearer ${TOKEN}`,
    [KNOWLEDGE_VERSION_HEADER]: buildInfo().version,
  };
  const post = (path: string, body: object | Uint8Array, lease?: string) =>
    fetch(`${address}${path}`, {
      method: "POST",
      headers: {
        ...headers,
        "content-type":
          body instanceof Uint8Array ? "application/octet-stream" : "application/json",
        ...(lease === undefined ? {} : { [KNOWLEDGE_LEASE_HEADER]: lease }),
      },
      body: body instanceof Uint8Array ? Buffer.from(body) : JSON.stringify(body),
    });
  await post(KNOWLEDGE_JOBS_PATHS.wait, { lane: "none" });
  const file = (name: string, more: object = {}) => ({
    ...{
      name,
      bytes: BYTES.length,
      title: name.replace(".pdf", ""),
      version: null,
      edition: null,
      pictures: true,
    },
    ...more,
  });
  const open = (files: readonly object[], who = w.expert, more: object = {}) =>
    w.call(who, "POST", `${id}/files`, { ...ANSWERS, files, ...more });
  const list = async (who = w.expert) =>
    (await w.call(who, "GET", `${id}/files`)).json as KnowledgeFilesResponse;
  const named = async (name: string) =>
    (await list()).open?.files.find((one) => one.name === name) as KnowledgeFile;
  const place = async (name: string, more: object = {}, who = w.expert) =>
    w.call(who, "POST", `${id}/files/${(await named(name)).id}/place`, {
      ...{ bytes: BYTES.length, pictures: true, copyConfirmed: false },
      ...more,
    });
  /** Sends a file and lets the container take it; answers what that may do next. */
  const send = async (
    name: string,
    more: object = {},
    held?: Awaited<ReturnType<typeof place>>,
  ) => {
    const { json, status } = held ?? (await place(name, more));
    if (status !== 201) throw new Error(JSON.stringify(json));
    const sent = track(
      fetch(`${address}/api/v1/knowledge/uploads/${json.place}`, {
        method: "PUT",
        headers: { cookie: w.expert.cookie, "content-type": "application/octet-stream" },
        body: BYTES,
      }),
    );
    const offered = await (await post(KNOWLEDGE_JOBS_PATHS.wait, { lane: "other" })).json();
    const { id: job, lease, job: what } = KnowledgeJobOffer.parse(offered);
    const to = (path: string) => path.replace(":id", job);
    const input = await fetch(`${address}${to(KNOWLEDGE_JOBS_PATHS.input)}`, {
      headers: { ...headers, [KNOWLEDGE_LEASE_HEADER]: lease },
    });
    await input.text();
    expect((await sent).status).toBe(200);
    return {
      what,
      picture: async (png: Uint8Array) =>
        (await post(to(KNOWLEDGE_JOBS_PATHS.picture), png, lease)).json(),
      batch: async (number: number, body: object) =>
        (await post(to(KNOWLEDGE_JOBS_PATHS.batch).replace(":number", String(number)), body, lease))
          .status,
      end: async (body: object) => (await post(to(KNOWLEDGE_JOBS_PATHS.end), body, lease)).status,
    };
  };
  /** A file that is read to its end. */
  const read = async (name: string, pages: readonly object[], more: object = {}) => {
    const { batch, end } = await send(name, more);
    expect(await batch(1, { pages })).toBe(200);
    expect(await batch(2, { total: pages.length })).toBe(200);
    expect(await end({ outcome: "done" })).toBe(200);
  };
  const change = async (name: string, body: object) => {
    const { id: fileId, title, version, edition } = await named(name);
    return w.call(w.expert, "PUT", `${id}/files/${fileId}`, {
      ...{ title, version, edition, leftOut: false },
      ...body,
    });
  };
  const tree = async (query = "") =>
    (await w.call(w.expert, "GET", `${id}/pages${query}`)).json.pages as {
      key: string;
      title: string;
      children: number;
    }[];
  /** The bytes for a place somebody has got before. */
  const put = async (place: string) =>
    (
      await track(
        fetch(`${address}/api/v1/knowledge/uploads/${place}`, {
          method: "PUT",
          headers: { cookie: w.expert.cookie, "content-type": "application/octet-stream" },
          body: BYTES,
        }),
      )
    ).status;
  return { ...w, id, file, open, list, named, place, put, send, read, change, tree };
}

test("two files come one after the other, and both are in use together, with who confirmed what", async () => {
  const w = await world();
  expect((await w.open([w.file("a.pdf"), w.file("b.pdf", { version: "3" })])).status).toBe(201);
  expect((await w.list()).open?.files.map(({ name, status }) => [name, status])).toEqual([
    ["a.pdf", "waiting"],
    ["b.pdf", "waiting"],
  ]);
  await w.read("a.pdf", [page(1), page(2, { below: 1, title: null })]);
  await w.read("b.pdf", [page(1)]);
  const { open } = await w.list();
  expect(open?.files).toMatchObject([
    { status: "read", pages: 2 },
    { status: "read", pages: 1, version: "3" },
  ]);
  // The page that stands for each file counts, too.
  expect(open?.counts).toEqual({ added: 5, changed: 0, same: 0, gone: 0 });
  expect((await w.use(w.id)).status).toBe(200);
  const top = await w.tree();
  expect(top.map(({ title, children }) => [title, children])).toEqual([
    ["a", 1],
    ["b", 1],
  ]);
  const [chapter] = await w.tree(`?parent=${top[0]?.key}`);
  expect((await w.tree(`?parent=${chapter?.key}`)).map(({ title }) => title)).toEqual([
    "Abschnitt 1, 2",
  ]);
  const { json } = await w.call(w.expert, "GET", w.id);
  expect(json.details).toMatchObject({
    rightsHolder: "Beispiel ERP AG",
    maintenance: { basis: { basis: "contract" } },
  });
  const { confirmed, open: none } = await w.list();
  expect(none).toBeNull();
  expect(confirmed).toMatchObject({
    answers: ANSWERS,
    files: [
      { name: "a.pdf", version: null, edition: null, copyConfirmed: false },
      { name: "b.pdf", version: "3", edition: null, copyConfirmed: false },
    ],
  });
});

test("a file that fails half-way leaves no trace, and the others stay", async () => {
  const w = await world();
  await w.open([w.file("a.pdf"), w.file("b.pdf")]);
  await w.read("a.pdf", [page(1, { lost: [{ code: "link", count: 2 }] })]);
  const { batch, end } = await w.send("b.pdf");
  await batch(1, { pages: [page(1, { lost: [{ code: "link", count: 5 }] }), page(2)] });
  await end({ outcome: "failed", reason: "file-too-slow" });
  expect((await w.list()).open).toMatchObject({
    files: [{ status: "read" }, { status: "failed", reason: "too-slow", pages: 0, page: null }],
    counts: { added: 2 },
  });
  expect((await w.call(w.expert, "GET", `${w.id}/state`)).json).toMatchObject({
    ...{ pages: 2, status: "filling" },
    report: { lost: { link: 2 } },
  });
  // Sent once more it is read from its beginning.
  await w.read("b.pdf", [page(1)]);
  expect(await w.named("b.pdf")).toMatchObject({ status: "read", reason: null, pages: 1 });
  expect((await w.use(w.id)).status).toBe(200);
});

test("a PDF that forbids the copy is read only after somebody has confirmed it for this file", async () => {
  const w = await world();
  await w.open([w.file("a.pdf")]);
  const first = await w.send("a.pdf");
  expect(first.what).toMatchObject({ parameters: { reader: "document", copyAllowed: false } });
  expect(await first.batch(1, { problem: "restricted" })).toBe(200);
  expect(await first.batch(2, { pages: [page(1)] })).toBe(422);
  expect(await first.end({ outcome: "done" })).toBe(200);
  expect(await w.named("a.pdf")).toMatchObject({
    ...{ status: "failed", reason: "restricted", restricted: true, copyConfirmed: false },
  });
  // Nothing to use yet.
  expect((await w.use(w.id)).status).toBe(409);
  const second = await w.send("a.pdf", { copyConfirmed: true });
  expect(second.what).toMatchObject({ parameters: { copyAllowed: true } });
  await second.batch(1, { pages: [page(1)] });
  await second.batch(2, { total: 1 });
  await second.end({ outcome: "done" });
  expect((await w.use(w.id)).status).toBe(200);
  expect((await w.list()).confirmed?.files).toEqual([
    { name: "a.pdf", version: null, edition: null, copyConfirmed: true },
  ]);
});

test("files are used on the basis that was confirmed for them, and with no other one (#1000)", async () => {
  const w = await world();
  await w.open([w.file("a.pdf")]);
  await w.read("a.pdf", [page(1)]);
  const {
    id: state,
    changedAt,
    live,
    answers,
  } = (await w.call(w.expert, "GET", `${w.id}/state`)).json;
  const use = (more: object) =>
    w.call(w.expert, "POST", `${w.id}/state/use`, { state, changedAt, live, answers, ...more });
  const basis = { basis: "consent", text: "Mail vom 1. März" };
  // Also not with the very one that holds: nobody asked for it.
  for (const other of [basis, { basis: ANSWERS.basis, text: ANSWERS.text }])
    expect((await use({ basis: other })).json.code).toBe("knowledge_state_changed");
  expect((await w.list()).confirmed).toBeNull();
  const used = await use({});
  expect(used.status).toBe(200);
  const { basis: stored, text } = used.json.details.maintenance.basis;
  expect((await w.list()).confirmed?.answers).toMatchObject({ basis: stored, text });
  expect({ basis: stored, text }).toEqual({ basis: ANSWERS.basis, text: ANSWERS.text });
});

test("title and edition can be corrected, and a file left out, until the state is used", async () => {
  const w = await world();
  await w.open([w.file("a.pdf"), w.file("b.pdf")]);
  await w.read("a.pdf", [page(1)]);
  await w.read("b.pdf", [page(1)]);
  const seen = (await w.call(w.expert, "GET", `${w.id}/state`)).json;
  expect(
    (await w.change("a.pdf", { title: "Handbuch", version: "24.1", edition: "2024-03-01" })).status,
  ).toBe(200);
  expect((await w.change("b.pdf", { leftOut: true })).json.open.counts).toMatchObject({ added: 2 });
  // Whoever still has the old numbers on the screen uses nothing.
  const { id: state, changedAt, live } = seen;
  const late = await w.call(w.expert, "POST", `${w.id}/state/use`, { state, changedAt, live });
  expect(late.json).toMatchObject({ code: "knowledge_state_changed" });
  await w.use(w.id);
  const [top, more] = await w.tree();
  expect([top?.title, more]).toEqual(["Handbuch", undefined]);
  const [below] = await w.tree(`?parent=${top?.key}`);
  const { json } = await w.call(w.viewer, "GET", `${w.id}/pages/${below?.key}`);
  expect(json).toMatchObject({
    version: "24.1",
    date: "2024-03-01",
    outdated: true,
    original: { file: "a.pdf", page: 1 },
  });
});

test("the next edition keeps the addresses of its pages, and a correction leaves the one in use as it is", async () => {
  const w = await world();
  await w.open([w.file("a.pdf")]);
  await w.read("a.pdf", [page(1), page(2)]);
  await w.use(w.id);
  const [top] = await w.tree();
  const before = await w.tree(`?parent=${top?.key}`);
  await w.open([w.file("a.pdf")]);
  // One page put in at the front.
  await w.read(
    "a.pdf",
    [page(1, { title: "Neu", text: "Neu" }), page(2, page(1)), page(3, page(2))].map((one, at) => ({
      ...one,
      number: at + 1,
    })),
  );
  expect((await w.list()).open?.counts).toEqual({ added: 1, changed: 0, same: 3, gone: 0 });
  await w.change("a.pdf", { title: "Zweite Ausgabe", version: "2" });
  expect((await w.tree())[0]?.title).toBe("a");
  await w.use(w.id);
  const [now] = await w.tree();
  expect(now).toMatchObject({ key: top?.key, title: "Zweite Ausgabe" });
  const after = await w.tree(`?parent=${now?.key}`);
  expect(after.slice(1).map(({ key }) => key)).toEqual(before.map(({ key }) => key));
});

test("a scan is not called read, and its pictures go with it", async () => {
  const w = await world();
  await w.open([w.file("scan.pdf")]);
  const { picture, batch, end } = await w.send("scan.pdf");
  const { hash } = (await picture(PNG)) as { hash: string };
  await batch(1, {
    pages: [page(1, { text: `![](picture:${hash})`, lost: [{ code: "scanned", count: 1 }] })],
  });
  await batch(2, { total: 1 });
  await end({ outcome: "done" });
  expect(await w.named("scan.pdf")).toMatchObject({
    ...{ status: "no-text", pages: 1, textless: 1, pictureCount: 1 },
    lost: [{ code: "scanned", count: 1 }],
  });
  const kept = () =>
    w.server.db.execute(sql`select count(*)::int as n from pictures where removed_at is null`);
  expect((await kept()).rows[0]).toEqual({ n: 1 });
  await w.change("scan.pdf", { leftOut: true });
  expect((await kept()).rows[0]).toEqual({ n: 0 });
});

test("headers and footers are said of the file, and on a page only when a mark stood there", async () => {
  const w = await world();
  await w.open([w.file("a.pdf")]);
  await w.read("a.pdf", [
    page(1, { lost: [{ code: "header-footer", count: 1 }] }),
    page(2, { lost: [{ code: "header-marked", count: 1 }] }),
    page(3, { lost: [{ code: "header-footer", count: 1 }] }),
  ]);
  expect((await w.named("a.pdf")).lost).toEqual([
    { code: "header-footer", count: 2 },
    { code: "header-marked", count: 1 },
  ]);
  await w.use(w.id);
  const [top] = await w.tree();
  const pages = await w.tree(`?parent=${top?.key}`);
  const lostOf = async (key: string) =>
    (await w.call(w.viewer, "GET", `${w.id}/pages/${key}`)).json.lost;
  expect(await Promise.all(pages.map(({ key }) => lostOf(key)))).toEqual([
    [],
    [{ code: "header-marked", count: 1 }],
    [],
  ]);
});

test("a limit of the install ends the file and not the others", async () => {
  const w = await world({ pages: 4 });
  await w.open([w.file("a.pdf"), w.file("b.pdf")]);
  await w.read("a.pdf", [page(1)]);
  const { batch } = await w.send("b.pdf");
  expect(await batch(1, { pages: [page(1), page(2)] })).toBe(422);
  expect((await w.list()).open?.files).toMatchObject([
    { status: "read" },
    { status: "failed", reason: "limit-pages" },
  ]);
  expect((await w.use(w.id)).status).toBe(200);
});

test("while a file is being read nothing is corrected, nothing used, and no second one begins", async () => {
  const w = await world();
  await w.open([w.file("a.pdf"), w.file("b.pdf")]);
  await w.read("a.pdf", [page(1)]);
  const { batch } = await w.send("b.pdf");
  await batch(1, { pages: [page(1)] });
  expect((await w.list()).open).toMatchObject({ files: [{}, { status: "reading" }], counts: null });
  expect((await w.change("a.pdf", { leftOut: true })).status).toBe(409);
  expect((await w.use(w.id)).status).toBe(409);
  expect((await w.place("a.pdf")).json).toMatchObject({ code: "knowledge_busy" });
});

test("a container that miscounts or jumps is not believed", async () => {
  const w = await world();
  await w.open([w.file("a.pdf")]);
  const { batch, end } = await w.send("a.pdf");
  expect(await batch(1, { pages: [page(2)] })).toBe(422);
  expect(await batch(1, { pages: [page(1)] })).toBe(200);
  expect(await end({ outcome: "done" })).toBe(422);
  expect(await batch(2, { total: 7 })).toBe(422);
  expect(await batch(2, { total: 1 })).toBe(200);
  expect(await batch(3, { pages: [page(2)] })).toBe(422);
  expect(await end({ outcome: "done" })).toBe(200);
});

test("only the person who chose the files sees them, and only files of a source of files are taken", async () => {
  const w = await world({ files: 2 });
  await w.open([w.file("a.pdf")]);
  const other = await w.another();
  expect((await w.list(other)).open).toBeNull();
  expect((await w.place("a.pdf", {}, other)).status).toBe(404);
  expect((await w.open([w.file("b.pdf")])).json).toMatchObject({ code: "knowledge_state_open" });
  expect((await w.call(w.viewer, "GET", `${w.id}/files`)).status).toBe(403);
  expect((await w.call(await w.token(), "GET", `${w.id}/files`)).status).toBe(403);
  const many = ["a.pdf", "b.pdf", "c.pdf"].map((name) => w.file(name));
  expect((await w.open(many)).json).toMatchObject({
    code: "payload_too_large",
    details: { limit: "maxFiles", maxFiles: 2 },
  });
  expect((await w.open([w.file("a.pdf"), w.file("a.pdf")])).status).toBe(400);
  expect((await w.open([w.file("a.pdf#3")])).status).toBe(400);
  expect((await w.place("a.pdf", { bytes: 2 * 1024 * 1024 })).status).toBe(413);
  const { id: wiki } = await w.source("Wiki");
  const body = { ...ANSWERS, files: [w.file("a.pdf")] };
  expect((await w.call(w.expert, "POST", `${wiki}/files`, body)).status).toBe(409);
});

test("a no on AI for the files holds at once, the other answer once they are in use", async () => {
  const w = await world();
  await w.call(w.expert, "PUT", `${w.id}/ai`, { ai: true });
  await w.call(w.expert, "POST", `${w.id}/files`, {
    ...ANSWERS,
    ai: false,
    files: [w.file("a.pdf")],
  });
  const { json } = await w.call(w.expert, "GET", w.id);
  expect(json).toMatchObject({
    ai: false,
    details: { maintenance: { basis: { basis: "licence" } } },
  });
});

test("a file that a stop of the server left behind bars nothing", async () => {
  const w = await world();
  await w.open([w.file("a.pdf"), w.file("b.pdf")]);
  await w.read("a.pdf", [page(1)]);
  // Its row says so, and the job was never made.
  await w.server.db.execute(
    sql`update knowledge_state_files set status = 'reading' where name = 'b.pdf'`,
  );
  expect(await w.named("b.pdf")).toMatchObject({ status: "failed", reason: "needed-again" });
  expect((await w.change("b.pdf", { leftOut: true })).status).toBe(200);
  expect(await w.named("b.pdf")).toMatchObject({ status: "left-out" });
  expect((await w.use(w.id)).status).toBe(200);
});

test("files in use that were not chosen again, or were not read, are named before they fall away", async () => {
  const w = await world();
  const names = ["a.pdf", "b.pdf", "c.pdf"];
  await w.open(names.map((name) => w.file(name)));
  for (const name of names) await w.read(name, [page(1, { text: `Text von ${name}` })]);
  expect((await w.list()).open?.fallingAway).toEqual([]);
  await w.use(w.id);
  await w.open([w.file("a.pdf"), w.file("b.pdf")]);
  expect((await w.list()).open?.fallingAway).toEqual(names);
  await w.read("a.pdf", [page(1)]);
  const { batch, end } = await w.send("b.pdf");
  await batch(1, { problem: "damaged" });
  await end({ outcome: "done" });
  expect((await w.list()).open?.fallingAway).toEqual(["b.pdf", "c.pdf"]);
});

test("a name with a number sign never meets the page of another file", async () => {
  const w = await world();
  // Page 2 of `a.pdf` is `a.pdf#2`.
  for (const name of ["a.pdf#2", "#1", "a#22"])
    expect((await w.open([w.file("a.pdf"), w.file(name)])).status).toBe(400);
  const others = ["a.pdf", "a.pdf#2.pdf", "C#.pdf"];
  await w.open(others.map((name) => w.file(name)));
  for (const name of others)
    await w.read(name, [page(1, { text: `${name} eins` }), page(2, { text: `${name} zwei` })]);
  expect((await w.list()).open?.counts).toMatchObject({ added: 9 });
  await w.change("a.pdf", { leftOut: true });
  expect((await w.list()).open?.files.map(({ pages }) => pages)).toEqual([0, 2, 2]);
  const top = await w.tree("?prepared=true");
  expect(top.map(({ title }) => title)).toEqual(["a#2.pdf", "C#"]);
});

/** A page of a zip, and a folder in it. */
const entry = (number: number, path: string, above: string | null, more: object = {}) => {
  const { below: _, ...rest } = page(number);
  const title = path.replace(/\/$/, "").split("/").at(-1);
  return { ...rest, kind: "entry", path, above, title, ...more };
};

test("a zip keeps its folders, slides and chapters their order, and a page of a zip its address by its path", async () => {
  const w = await world();
  await w.open([w.file("wiki.zip"), w.file("folien.pptx"), w.file("anleitung.docx")]);
  const wiki = [
    entry(1, "lager/", null, { text: "" }),
    entry(2, "lager/platz.html", "lager/", { text: "Platz" }),
    entry(3, "start.html", null, { text: "Start" }),
  ];
  const { batch, end } = await w.send("wiki.zip");
  const lost = [{ code: "documents-inside", count: 2 }];
  expect(await batch(1, { pages: wiki.slice(0, 1), lost })).toBe(200);
  // What is missing in the file is said once.
  expect(await batch(2, { pages: wiki.slice(1), lost })).toBe(422);
  expect(await batch(2, { pages: wiki.slice(1) })).toBe(200);
  await batch(3, { total: 3 });
  await end({ outcome: "done" });
  await w.read("folien.pptx", [
    page(1, { kind: "slide", text: "" }),
    page(2, { kind: "slide", title: null, text: "", lost: [{ code: "scanned", count: 1 }] }),
  ]);
  await w.read("anleitung.docx", [
    page(1, { kind: "chapter", title: null }),
    page(2, { kind: "chapter" }),
  ]);
  expect((await w.list()).open?.files).toMatchObject([
    { pages: 3, textless: 0, lost },
    // The first is only a title, the second only a picture.
    { pages: 2, textless: 1 },
    { pages: 2, textless: 0 },
  ]);
  await w.use(w.id);
  const [top, slides, word] = await w.tree();
  const inside = await w.tree(`?parent=${top?.key}`);
  expect(inside.map(({ title, children }) => [title, children])).toEqual([
    ["lager", 1],
    ["start.html", 0],
  ]);
  const original = async (parent: string | undefined, at: number) => {
    const key = (await w.tree(`?parent=${parent}`))[at]?.key;
    return (await w.call(w.viewer, "GET", `${w.id}/pages/${key}`)).json.original;
  };
  expect(await original(inside[0]?.key, 0)).toEqual({
    ...{ kind: "file", file: "wiki.zip", path: "lager/platz.html" },
  });
  expect(await original(slides?.key, 1)).toEqual({ kind: "file", file: "folien.pptx", slide: 2 });
  expect(await original(word?.key, 1)).toEqual({ kind: "file", file: "anleitung.docx" });
  expect((await w.tree(`?parent=${word?.key}`)).map(({ title }) => title)).toEqual([
    "anleitung, 1",
    "Abschnitt 2",
  ]);

  // The next edition has a page before it, and another text on it: its path says that it is the same.
  await w.open([w.file("wiki.zip")]);
  await w.read("wiki.zip", [
    entry(1, "aktuelles.html", null, { text: "Neu" }),
    entry(2, "lager/", null, { text: "" }),
    entry(3, "lager/platz.html", "lager/", { text: "Ganz anders" }),
  ]);
  await w.change("wiki.zip", { title: "Wiki", version: "2" });
  await w.use(w.id);
  const [again] = await w.tree();
  const now = await w.tree(`?parent=${again?.key}`);
  expect(now.map(({ key }) => key)).toEqual([expect.any(String), inside[0]?.key]);
  expect(await original(now[1]?.key, 0)).toMatchObject({ path: "lager/platz.html" });
});

test("a file in use can stay without being sent again: with its pages, its picture, its addresses and its day", async () => {
  const w = await world();
  await w.open([w.file("a.pdf", { version: "3" }), w.file("b.pdf"), w.file("c.pdf")]);
  const { picture, batch, end } = await w.send("a.pdf");
  const { hash } = (await picture(PNG)) as { hash: string };
  await batch(1, { pages: [page(1, { text: `Maske\n\n![](picture:${hash})` })] });
  await batch(2, { total: 1 });
  await end({ outcome: "done" });
  await w.read("b.pdf", [page(1, { text: "Alt" })]);
  await w.read("c.pdf", [page(1, { text: "Weg damit" })]);
  await w.use(w.id);
  await w.server.db.execute(sql`update knowledge_state_pages set read_at = '2026-01-02'`);
  const before = await w.tree();
  const { inUse, open: none } = await w.list();
  expect(none).toBeNull();
  expect(inUse).toMatchObject([
    { name: "a.pdf", version: "3" },
    { name: "b.pdf" },
    { name: "c.pdf" },
  ]);

  expect((await w.open([], w.expert, { stay: ["d.pdf"] })).status).toBe(409);
  expect((await w.open([], w.expert, { stay: [] })).status).toBe(400);
  expect((await w.open([w.file("a.pdf")], w.expert, { stay: ["a.pdf"] })).status).toBe(400);
  expect(
    (await w.open([w.file("b.pdf"), w.file("n.pdf")], w.expert, { stay: ["a.pdf"] })).status,
  ).toBe(201);
  await w.read("b.pdf", [page(1, { text: "Neu" })]);
  await w.read("n.pdf", [page(1, { text: "Noch eine" })]);
  const { open } = await w.list();
  expect(open).toMatchObject({
    files: [
      { name: "a.pdf", status: "kept", version: "3", pages: 1, pictureCount: 1 },
      { name: "b.pdf", status: "read" },
      { name: "n.pdf", status: "read" },
    ],
    fallingAway: ["c.pdf"],
    counts: { added: 2, changed: 1, same: 3, gone: 2 },
  });
  await w.use(w.id);
  const after = await w.tree();
  expect(after.map(({ title }) => title)).toEqual(["a", "b", "n"]);
  expect(after.slice(0, 2).map(({ key }) => key)).toEqual(before.slice(0, 2).map(({ key }) => key));
  const [kept] = await w.tree(`?parent=${after[0]?.key}`);
  const { json } = await w.call(w.viewer, "GET", `${w.id}/pages/${kept?.key}`);
  expect(json).toMatchObject({ readAt: expect.stringMatching(/^2026-01-0[12]/) });
  expect(json.text).toContain(hash);
  expect((await w.list()).confirmed?.files).toHaveLength(3);
});

test("only pages that nobody has any more are remembered as gone: none of a file that stays or is replaced", async () => {
  const w = await world();
  // A title that only says the number of its page would prove nothing (#663).
  const two = (one: string, other: string) => [
    page(1, { title: "Anmelden", text: one }),
    page(2, { title: "Buchen", text: other }),
  ];
  await w.open(["a.pdf", "b.pdf", "c.pdf"].map((name) => w.file(name)));
  for (const name of ["a.pdf", "b.pdf", "c.pdf"])
    await w.read(name, two(`${name} eins`, `${name} zwei`));
  await w.use(w.id);
  const keysOf = async (at: number) => {
    const top = (await w.tree())[at]?.key as string;
    return [top, ...(await w.tree(`?parent=${top}`)).map(({ key }) => key)];
  };
  const [a, b, c] = [await keysOf(0), await keysOf(1), await keysOf(2)];
  const gone = async () =>
    (
      await w.server.db.execute(sql`select address from knowledge_gone_pages order by address`)
    ).rows.map(({ address }) => address);
  // The new edition of b has another text on both pages, c is not chosen again.
  await w.open([w.file("b.pdf")], w.expert, { stay: ["a.pdf"] });
  await w.read("b.pdf", two("ganz neu", "auch neu"));
  await w.use(w.id);
  expect([await keysOf(0), await keysOf(1)]).toEqual([a, b]);
  expect(await gone()).toEqual([...c].sort());
  // Brought in once more it is not gone any longer.
  await w.open([w.file("c.pdf")], w.expert, { stay: ["a.pdf", "b.pdf"] });
  await w.read("c.pdf", [page(1, { text: "c.pdf eins" })]);
  await w.use(w.id);
  expect([await keysOf(0), await keysOf(1)]).toEqual([a, b]);
  expect((await gone()).filter((address) => [...a, ...b].includes(address as string))).toEqual([]);
});

test("a file that stays can still be left out, and taking one away needs no new file", async () => {
  const w = await world();
  await w.open([w.file("a.pdf"), w.file("b.pdf")]);
  for (const name of ["a.pdf", "b.pdf"]) await w.read(name, [page(1, { text: name })]);
  await w.use(w.id);
  await w.open([], w.expert, { stay: ["a.pdf", "b.pdf"] });
  expect((await w.list()).open?.counts).toEqual({ added: 0, changed: 0, same: 4, gone: 0 });
  await w.change("a.pdf", { leftOut: true });
  expect(await w.named("a.pdf")).toMatchObject({ status: "left-out", pages: 0 });
  expect((await w.call(w.expert, "GET", `${w.id}/state`)).json).toMatchObject({
    ...{ pages: 2, report: { same: 2 } },
  });
  expect((await w.use(w.id)).status).toBe(200);
  expect((await w.tree()).map(({ title }) => title)).toEqual(["b"]);
  // And once more from there.
  await w.open([], w.expert, { stay: ["b.pdf"] });
  expect((await w.list()).open?.files).toMatchObject([{ name: "b.pdf", status: "kept" }]);
});

test("a correction keeps to the limit of all texts: over it nothing of it is kept, and one that adds nothing goes through", async () => {
  // A page has six bytes.
  const w = await world({ textBytes: 8 });
  const texts = async () =>
    (
      await w.server.db.execute(sql`
        select text_bytes::int as counted, (select sum(bytes)::int from knowledge_pages) as there
        from knowledge_totals`)
    ).rows;
  await w.open([w.file("a.pdf")]);
  await w.read("a.pdf", [page(1)]);
  // No other state has these pages, so they are written in place of the old ones.
  expect((await w.change("a.pdf", { version: "1" })).status).toBe(200);
  expect(await texts()).toEqual([{ counted: 6, there: 6 }]);
  expect((await w.use(w.id)).status).toBe(200);
  // The state in use keeps its own from now on, so there would be twelve bytes.
  expect((await w.open([], w.expert, { stay: ["a.pdf"] })).status).toBe(201);
  const refused = await w.change("a.pdf", { version: "2", title: "Neu" });
  expect([refused.status, refused.json.code]).toEqual([409, "knowledge_texts_full"]);
  expect(await texts()).toEqual([{ counted: 6, there: 6 }]);
  expect(await w.named("a.pdf")).toMatchObject({ version: "1", title: "a", status: "kept" });
  // Without a change of what stands on its pages there is nothing to write.
  expect((await w.change("a.pdf", {})).status).toBe(200);
  expect((await w.use(w.id)).status).toBe(200);
});

test("the words of a prepared file: only what somebody changed is written, against what they saw (#1047)", async () => {
  const w = await world();
  await w.open([w.file("a.pdf", { title: "Anleitung" })]);
  await w.read("a.pdf", [page(1)]);
  const seen = { title: "Anleitung", version: null, edition: null };
  const words = async () => {
    const { title, version, edition } = await w.named("a.pdf");
    return { title, version, edition };
  };
  const say = async (body: object) =>
    (await w.change("a.pdf", { ...seen, was: seen, ...body })).json.code;
  // The other window of the same person.
  expect(await say({ title: "Handbuch" })).toBeUndefined();
  expect(await say({ version: "8" })).toBeUndefined();
  expect(await words()).toEqual({ title: "Handbuch", version: "8", edition: null });
  expect(await say({ title: "Betriebsanleitung" })).toBe("changed_meanwhile");
  expect((await words()).title).toBe("Handbuch");
  const now = await words();
  expect(await say({ ...now, title: "Betriebsanleitung", was: now })).toBeUndefined();
  // Whoever leaves it out says nothing about its words.
  expect(await say({ leftOut: true })).toBeUndefined();
  expect(await words()).toEqual({ ...now, title: "Betriebsanleitung" });
  // A page from before does not say what it saw: all three are taken, as before.
  expect((await w.change("a.pdf", seen)).json.code).toBeUndefined();
  expect(await words()).toEqual(seen);
});

/** Corrects a file in use as the page does: with what it showed before. */
const corrector = (w: Awaited<ReturnType<typeof world>>) => {
  const inUse = async (name: string) => {
    const file = (await w.list()).inUse.find((one) => one.name === name);
    if (file?.id === undefined) throw new Error(`${name} is not in use`);
    const { id, title, version, edition } = file;
    return { id, words: { title, version, edition } };
  };
  const correct = async (
    name: string,
    body: object,
    who: Parameters<typeof w.call>[0] = w.expert,
  ) => {
    const { id, words } = await inUse(name);
    return w.call(who, "PUT", `${w.id}/files/${id}`, {
      ...{ ...words, leftOut: false, was: words },
      ...body,
    });
  };
  return { inUse, correct };
};

test("a file in use is corrected without being sent again: pages, hits and AI clients say it at once, and addresses stay", async () => {
  const w = await world();
  const { correct } = corrector(w);
  await w.open([w.file("a.pdf", { title: "Zwischentitel" }), w.file("b.pdf", { version: "9" })]);
  await w.read("a.pdf", [page(1, { text: "Die Wareneingangsmaske" }), page(2)]);
  await w.read("b.pdf", [page(1)]);
  await w.use(w.id);
  const [top, other] = await w.tree();
  const before = await w.tree(`?parent=${top?.key}`);
  const search = async (text: string) =>
    (
      await w.call(w.viewer, "POST", "/api/v1/knowledge/search", {
        ...{ queries: [text], layers: ["pages"], element: "element:erp" },
      })
    ).json;
  // A hit without a version of its own has that of the source.
  expect((await search("Wareneingangsmaske")).pages.hits).toMatchObject([{ version: "24" }]);
  expect((await search("Zwischentitel")).pages.hits).toMatchObject([{ key: top?.key }]);
  const passages = async () =>
    (await w.server.db.execute(sql`select id from search_passages order by id`)).rows as {
      id: string;
    }[];
  const had = await passages();
  // Not the person who brought it in, but one who maintains sources all the same.
  const words = { title: "Benutzerhandbuch", version: "7.2", edition: "2020-03-01" };
  const colleague = await sessionFor(w.server, [{ role: "expert" }]);
  const answer = await correct("a.pdf", words, colleague);
  expect([answer.status, answer.json.inUse]).toMatchObject([200, [words, { version: "9" }]]);

  expect(await w.tree()).toMatchObject([
    { key: top?.key, title: "Benutzerhandbuch" },
    { key: other?.key, title: "b" },
  ]);
  expect(await w.tree(`?parent=${top?.key}`)).toEqual(before);
  const key = before[0]?.key;
  const { json } = await w.call(w.viewer, "GET", `${w.id}/pages/${key}`);
  expect(json).toMatchObject({ version: "7.2", date: "2020-03-01", outdated: true });
  expect(json.above).toMatchObject([{ key: top?.key, title: "Benutzerhandbuch" }]);
  // The next search finds the page by its new title already, and nothing else was made again.
  expect((await search("Benutzerhandbuch")).pages.hits).toMatchObject([{ key: top?.key }]);
  expect((await search("Zwischentitel")).pages.hits).toEqual([]);
  expect((await search("Wareneingangsmaske")).pages.hits).toMatchObject([
    { key, version: "7.2", date: "2020-03-01" },
  ]);
  const now = new Set((await passages()).map(({ id }) => id));
  expect(had.filter(({ id }) => !now.has(id))).toHaveLength(1);
  const read = await w.call(
    await w.token(),
    "POST",
    "/mcp?lang=en",
    {
      ...{ jsonrpc: "2.0", id: 1, method: "tools/call" },
      params: { name: "get_knowledge_page", arguments: { source: w.id, page: key } },
    },
    { accept: "application/json, text/event-stream" },
  );
  expect(read.raw.body).toContain("7.2");
  // Recorded as every change of a source is: which one, never a file or a word of it.
  const audit = await w.server.db.execute(
    sql`select actor_id, details::text as details from audit_events where details::text like '%correct-file%'`,
  );
  expect(audit.rows).toMatchObject([{ actor_id: colleague.userId }]);
  expect(JSON.stringify(audit.rows)).not.toMatch(/a\.pdf|Benutzerhandbuch|7\.2/);
  // The same once more is no change.
  await correct("a.pdf", {});
  const { rows } = await w.server.db.execute(
    sql`select count(*)::int as count from audit_events where details::text like '%correct-file%'`,
  );
  expect(rows).toEqual([{ count: 1 }]);
});

test("a file in use is corrected by those who maintain sources, in a session, and never over the words of another", async () => {
  const w = await world();
  const { inUse, correct } = corrector(w);
  await w.open([w.file("a.pdf")]);
  await w.read("a.pdf", [page(1)]);
  await w.use(w.id);
  const keyuser = await sessionFor(w.server, [{ role: "keyuser", department: "einkauf" }]);
  expect((await correct("a.pdf", { version: "1" }, w.viewer)).status).toBe(403);
  expect((await correct("a.pdf", { version: "1" }, keyuser)).status).toBe(403);
  expect((await correct("a.pdf", { version: "1" }, await w.token())).status).toBe(403);
  const { id, words } = await inUse("a.pdf");
  expect((await correct("a.pdf", { version: "1" })).status).toBe(200);
  // Two had the dialog open: the second one is told, and nothing is written.
  const late = await correct("a.pdf", { version: "2", was: words });
  expect(late).toMatchObject({ status: 409, json: { code: "conflict" } });
  const { was: _, ...without } = { ...words, was: words };
  const blind = await w.call(w.expert, "PUT", `${w.id}/files/${id}`, {
    ...{ ...without, version: "3", leftOut: false },
  });
  expect(blind.status).toBe(409);
  expect((await correct("a.pdf", { leftOut: true })).status).toBe(409);
  expect((await inUse("a.pdf")).words.version).toBe("1");
  // Once another edition has taken its place, nobody corrects that one by mistake.
  await w.open([w.file("a.pdf")]);
  await w.read("a.pdf", [page(1)]);
  await w.use(w.id);
  const gone = await w.call(w.expert, "PUT", `${w.id}/files/${id}`, {
    ...{ ...words, title: "Alt", leftOut: false, was: words },
  });
  expect(gone.status).toBe(404);
  expect((await w.tree())[0]?.title).toBe("a");
});

test("a correction goes along into a prepared state that keeps the file, but for what was changed there", async () => {
  const w = await world();
  const { correct } = corrector(w);
  await w.open([w.file("a.pdf"), w.file("b.pdf"), w.file("c.pdf")]);
  for (const name of ["a.pdf", "b.pdf", "c.pdf"]) await w.read(name, [page(1)]);
  await w.use(w.id);
  await w.open([w.file("c.pdf", { title: "Neue Ausgabe" })], w.expert, {
    stay: ["a.pdf", "b.pdf"],
  });
  await w.read("c.pdf", [page(1)]);
  await w.change("b.pdf", { title: "Eigener Titel" });
  const seen = (await w.call(w.expert, "GET", `${w.id}/state`)).json;
  for (const name of ["a.pdf", "b.pdf", "c.pdf"])
    expect((await correct(name, { title: `Buch ${name}`, version: "5" })).status).toBe(200);
  const { open, inUse } = await w.list();
  expect(inUse).toMatchObject([
    { title: "Buch a.pdf", version: "5" },
    { title: "Buch b.pdf", version: "5" },
    { title: "Buch c.pdf", version: "5" },
  ]);
  expect(open?.files).toMatchObject([
    { title: "Buch a.pdf", version: "5", status: "kept" },
    { title: "Eigener Titel", version: "5", status: "kept" },
    // Sent anew: another edition with words of its own.
    { title: "Neue Ausgabe", version: null, status: "read" },
  ]);
  expect(open?.counts).toMatchObject({ added: 0, gone: 0 });
  // Whoever looked at it before looks once more.
  const { id: state, changedAt, live } = seen;
  const late = await w.call(w.expert, "POST", `${w.id}/state/use`, { state, changedAt, live });
  expect(late.json).toMatchObject({ code: "knowledge_state_changed" });
  await w.use(w.id);
  const tops = await w.tree();
  expect(tops.map(({ title }) => title)).toEqual(["Buch a.pdf", "Eigener Titel", "Neue Ausgabe"]);
  const versions = [];
  for (const { key } of tops) {
    const [below] = await w.tree(`?parent=${key}`);
    versions.push((await w.call(w.viewer, "GET", `${w.id}/pages/${below?.key}`)).json.version);
  }
  // The third one is the new edition, though its page has the same text: it names no version, as before.
  expect(versions).toEqual(["5", "5", null]);
});

test("while a new edition with the same text is prepared, a correction leaves that as it is, and the one in use stays in the search", async () => {
  const w = await world();
  const { inUse, correct } = corrector(w);
  await w.open([w.file("a.pdf")]);
  await w.read("a.pdf", [page(1, { text: "Wareneingangsmaske" }), page(2)]);
  await w.use(w.id);
  const found = async () =>
    (
      await w.call(w.viewer, "POST", "/api/v1/knowledge/search", {
        ...{ queries: ["Wareneingangsmaske"], layers: ["pages"], element: "element:erp" },
      })
    ).json.pages.hits;
  expect(await found()).toHaveLength(1);
  await w.open([w.file("a.pdf")]);
  await w.read("a.pdf", [page(1, { text: "Wareneingangsmaske" }), page(2)]);
  // Made before the correction: what the search has of the pages in use hangs on their rows.
  const rowsOf = async (status: string) =>
    (
      await w.server.db.execute(sql`
        select k.id, k.version, k.title, k.text from knowledge_state_pages p
        join knowledge_states s on s.id = p.state join knowledge_pages k on k.id = p.page
        where s.status = ${status} order by p.key`)
    ).rows as { id: string; version: string | null }[];
  const [live, prepared] = [await rowsOf("live"), await rowsOf("filling")];
  expect(prepared.map(({ id }) => id)).toEqual(live.map(({ id }) => id));
  const { words } = await inUse("a.pdf");
  expect((await correct("a.pdf", { version: "7.2" })).status).toBe(200);
  expect(await rowsOf("live")).toEqual(live.map((row) => ({ ...row, version: "7.2" })));
  const now = await rowsOf("filling");
  expect(now.map(({ id: _, ...row }) => row)).toEqual(prepared.map(({ id: _, ...row }) => row));
  expect(await found()).toMatchObject([{ version: "7.2" }]);
  // The bytes of the copies are counted, once.
  const { rows } = await w.server.db.execute(sql`
    select (select text_bytes from knowledge_totals)::int as counted, sum(bytes)::int as there from knowledge_pages`);
  expect(rows[0]?.counted).toBe(rows[0]?.there);
  // The answer was lost and the person tries again with what they saw before: that is no change of somebody else.
  expect((await correct("a.pdf", { version: "7.2", was: words })).status).toBe(200);
});

test("what a prepared state changes is right again after a correction, and nothing is called changed because of it", async () => {
  // A comparison of the two states is kept for a minute (#805).
  let ahead = 0;
  const w = await world({}, () => new Date(Date.now() + ahead));
  const { correct } = corrector(w);
  await w.open([w.file("a.pdf"), w.file("b.pdf")]);
  for (const name of ["a.pdf", "b.pdf"]) await w.read(name, [page(1), page(2)]);
  await w.use(w.id);
  await w.open([w.file("b.pdf")], w.expert, { stay: ["a.pdf"] });
  await w.read("b.pdf", [page(1), page(2, { text: "Neu" })]);
  const changed = async () =>
    (await w.call(w.expert, "GET", `${w.id}/state/changes?what=changed`)).json.pages.map(
      ({ title }: { title: string }) => title,
    );
  const counts = async () => (await w.list()).open?.counts;
  expect(await changed()).toEqual(["Abschnitt 2"]);

  // The file that stays takes the words along: at once, since its state has changed.
  await correct("a.pdf", { title: "Handbuch", version: "7.2", edition: "2026-03-01" });
  expect(await changed()).toEqual(["Abschnitt 2"]);
  // Of the one that is new only the title counts, and no page below it is another one because of the version.
  await correct("b.pdf", { version: "7.2" });
  ahead += 61_000;
  expect(await changed()).toEqual(["Abschnitt 2"]);
  expect(await counts()).toMatchObject({ added: 0, changed: 1, gone: 0 });

  // With another title the new edition would bring the old one back: said a minute later at the latest, until the person has corrected it there, too.
  await correct("b.pdf", { title: "Einkauf" });
  ahead += 61_000;
  expect(await changed()).toEqual(["b", "Abschnitt 2"]);
  await w.change("b.pdf", { title: "Einkauf" });
  expect(await changed()).toEqual(["Abschnitt 2"]);
  expect(await counts()).toMatchObject({ added: 0, changed: 1, gone: 0 });
});

test("a place from before does not bring in a file that was left out since", async () => {
  const w = await world();
  await w.open([w.file("a.pdf"), w.file("b.pdf")]);
  const { json } = await w.place("a.pdf");
  expect((await w.change("a.pdf", { leftOut: true })).status).toBe(200);
  expect(await w.put(json.place)).toBeGreaterThanOrEqual(400);
  expect(await w.named("a.pdf")).toMatchObject({ status: "left-out", pages: 0 });
  // Nobody waits for a file that does not come: the next one has a place at once, and so has this one when somebody wants it after all.
  await w.read("b.pdf", [page(1)]);
  await w.read("a.pdf", [page(1)], { leftOut: true });
  expect(await w.named("a.pdf")).toMatchObject({ status: "read", pages: 1 });
});

test("the start of the reading looks itself whether the file was left out since the place was given", async () => {
  const w = await world();
  await w.open([w.file("a.pdf")]);
  const { id: file } = await w.named("a.pdf");
  const request = { bytes: 1, pictures: true, copyConfirmed: false };
  const files = new KnowledgeFiles({
    ...{ db: w.server.db, entrance: w.entrance, held: async () => new Set<string>() },
    ...{ pictures: { drop: async () => {} }, recordAudit: async () => {} },
    limits: { files: 10, fileBytes: 1, textBytes: 1, pictureBytes: 2 ** 30 },
  });
  const before = await files.sending(w.expert, w.id, file, request);
  await w.change("a.pdf", { leftOut: true });
  await expect(before.begin()).rejects.toMatchObject({ code: "conflict" });
  expect((await w.named("a.pdf")).status).toBe("left-out");
  // Asked for after that it is wanted after all.
  await (await files.sending(w.expert, w.id, file, request)).begin();
  expect((await w.list()).open?.files[0]?.reason).toBe("needed-again");
});

test("a request from a page that does not know yet that the file was left out gets no place", async () => {
  const w = await world();
  await w.open([w.file("a.pdf")]);
  await w.change("a.pdf", { leftOut: true });
  expect(await w.place("a.pdf", { leftOut: false })).toMatchObject({
    ...{ status: 409, json: { code: "conflict" } },
  });
  expect((await w.place("a.pdf", { leftOut: true })).status).toBe(201);
});

test.each(["refused", "used", "deleted"] as const)(
  "after the state was %s a place from before brings nothing in, and keeps nobody waiting",
  async (how) => {
    const w = await world();
    await w.open([w.file("a.pdf"), w.file("b.pdf")]);
    await w.read("a.pdf", [page(1)]);
    const { json } = await w.place("b.pdf");
    const state = (await w.list()).open?.state;
    const { status } = await (how === "refused"
      ? w.call(w.expert, "POST", `${w.id}/state/refuse`, { state })
      : how === "used"
        ? w.use(w.id)
        : w.call(w.expert, "DELETE", w.id));
    expect(status).toBeLessThan(300);
    expect(await w.put(json.place)).toBe(404);
    const other = await w.source("Zweites", "element:erp", "files");
    const opened = await w.call(w.expert, "POST", `${other.id}/files`, {
      ...{ ...ANSWERS, files: [w.file("c.pdf")] },
    });
    const { id } = opened.json.open.files[0];
    const next = await w.call(w.expert, "POST", `${other.id}/files/${id}/place`, {
      ...{ bytes: BYTES.length, pictures: true, copyConfirmed: false },
    });
    expect(next.status).toBe(201);
  },
);

test("another title and a page taken out while a place is held change nothing about the file that comes", async () => {
  const w = await world();
  await w.open([w.file("a.pdf"), w.file("b.pdf")]);
  await w.read("a.pdf", [page(1), page(2)]);
  const held = await w.place("b.pdf");
  await w.change("b.pdf", { title: "Handbuch" });
  const [top] = await w.tree("?prepared=true");
  const [first] = await w.tree(`?prepared=true&parent=${top?.key}`);
  await w.call(w.expert, "DELETE", `${w.id}/pages/${first?.key}?prepared=true`);
  const { batch, end } = await w.send("b.pdf", {}, held);
  await batch(1, { pages: [page(1)] });
  await batch(2, { total: 1 });
  await end({ outcome: "done" });
  expect((await w.list()).open?.files).toMatchObject([
    { name: "a.pdf", status: "read" },
    { name: "b.pdf", status: "read", title: "Handbuch", pages: 1 },
  ]);
  expect((await w.tree("?prepared=true")).map(({ title }) => title)).toEqual(["a", "Handbuch"]);
  expect(await w.tree(`?prepared=true&parent=${top?.key}`)).toHaveLength(1);
});

/** All that the database has of the prepared state, but for its day. */
async function everything(w: Awaited<ReturnType<typeof world>>) {
  const rows = async (query: ReturnType<typeof sql>) => (await w.server.db.execute(query)).rows;
  const open = sql`(select id from knowledge_states where status = 'filling')`;
  return {
    pages: await rows(sql`
      select p.key, p.address, p.parent, p.below, p.position, p.children, p.read_at, k.reference, k.text
      from knowledge_state_pages p join knowledge_pages k on k.id = p.page where p.state = ${open} order by p.key`),
    files: await rows(sql`
      select to_jsonb(f) - 'reason' as row from knowledge_state_files f where f.state = ${open} order by f.position`),
    pictures: await rows(sql`
      select hash from knowledge_state_pictures where state = ${open} order by hash`),
    state: await rows(sql`
      select pages, bytes, picture_bytes, slow_pages, report from knowledge_states where id = ${open}`),
    texts: await rows(sql`
      select text_bytes::int as counted, (select sum(bytes)::int from knowledge_pages) as there from knowledge_totals`),
  };
}

const asideIn = async (w: Awaited<ReturnType<typeof world>>) =>
  (await w.server.db.execute(sql`select 1 from knowledge_state_pages where key like '% %'`)).rows
    .length;

/** A prepared state with a file in it that has a picture, a page that lacks something and one below another. */
async function withRead(limits: object = {}) {
  const w = await world(limits);
  await w.open([w.file("a.pdf", { version: "3" }), w.file("b.pdf")]);
  const { picture, batch, end } = await w.send("a.pdf");
  const { hash } = (await picture(PNG)) as { hash: string };
  await batch(1, {
    pages: [
      page(1, { text: `Alt ![](picture:${hash})`, lost: [{ code: "link", count: 2 }] }),
      page(2, { below: 1, text: "Alt" }),
    ],
  });
  await batch(2, { total: 2 });
  await end({ outcome: "done" });
  await w.read("b.pdf", [page(1)]);
  return { ...w, hash };
}

test.each([
  ["breaks off", { outcome: "failed", reason: "file-needed-again" }, "needed-again"],
  ["is too slow", { outcome: "failed", reason: "file-too-slow" }, "too-slow"],
] as const)(
  "when a file that should replace one that was read %s, the one before is there as it was, and the row says why",
  async (_, how, reason) => {
    const w = await withRead();
    const before = await everything(w);
    // One that gets no place has begun nothing.
    expect((await w.place("a.pdf", { bytes: 10 ** 9 })).status).toBe(413);
    expect(await everything(w)).toEqual(before);
    const { batch, end } = await w.send("a.pdf", { pictures: false, bytes: BYTES.length });
    await batch(1, { pages: [page(1, { text: "Neu", lost: [{ code: "link", count: 9 }] })] });
    expect(await asideIn(w)).toBe(3);
    await end(how);
    expect(await everything(w)).toEqual(before);
    expect(await w.named("a.pdf")).toMatchObject({ status: "read", reason, pages: 2 });
    // It can be used as it is.
    expect((await w.use(w.id)).status).toBe(200);
    expect(await asideIn(w)).toBe(0);
  },
);

test("a file that the reader refuses does not take the place of the one before either, and its confirmation is for itself", async () => {
  const w = await withRead();
  const before = await everything(w);
  const first = await w.send("a.pdf");
  await first.batch(1, { problem: "restricted" });
  await first.end({ outcome: "done" });
  expect(await everything(w)).toEqual(before);
  expect(await w.named("a.pdf")).toMatchObject({
    ...{ status: "read", reason: "restricted", restricted: false, copyConfirmed: false },
  });
  await w.read("a.pdf", [page(1, { text: "Neu" })], { copyConfirmed: true });
  expect(await w.named("a.pdf")).toMatchObject({ status: "read", reason: null, pages: 1 });
  await w.use(w.id);
  expect((await w.list()).confirmed?.files).toMatchObject([
    { name: "a.pdf", copyConfirmed: true },
    { name: "b.pdf", copyConfirmed: false },
  ]);
});

test("once it is read to its end only the new one is there, as if there had never been another", async () => {
  const w = await withRead();
  await w.read("a.pdf", [page(1, { text: "Neu", lost: [{ code: "link", count: 1 }] })]);
  const other = await world();
  await other.open([other.file("a.pdf", { version: "3" }), other.file("b.pdf")]);
  await other.read("a.pdf", [page(1, { text: "Neu", lost: [{ code: "link", count: 1 }] })]);
  await other.read("b.pdf", [page(1)]);
  const plain = ({ pages, files, ...rest }: Awaited<ReturnType<typeof everything>>) => ({
    ...rest,
    pages: pages.map(({ read_at: _, ...one }) => one),
    files: files.map(({ row }) => ({ ...(row as object), id: 0, state: 0 })),
  });
  const byText = (one: object) => JSON.stringify(one);
  const [mine, theirs] = [plain(await everything(w)), plain(await everything(other))];
  expect(mine).toEqual(theirs);
  expect(mine.pages.map(byText)).toHaveLength(4);
  const kept = await w.server.db.execute(sql`select 1 from pictures where removed_at is null`);
  expect(kept.rows).toHaveLength(0);
});

test("while the next one is read nobody sees or counts the one before", async () => {
  const w = await withRead();
  const { batch } = await w.send("a.pdf");
  await batch(1, { pages: [page(1, { text: "Neu" })] });
  const tops = await w.tree("?prepared=true");
  expect(tops.map(({ title }) => title)).toEqual(["a", "b"]);
  expect((await w.tree(`?prepared=true&parent=${tops[0]?.key}`)).map(({ title }) => title)).toEqual(
    ["Abschnitt 1"],
  );
  expect((await w.call(w.expert, "GET", `${w.id}/state`)).json).toMatchObject({
    ...{ pages: 4, report: { lost: {} } },
  });
  expect((await w.list()).open).toMatchObject({
    ...{ counts: null, files: [{ status: "reading", pages: 1 }, { status: "read" }] },
  });
});

test("no state comes into use with the file before in it, whoever asks and whenever", async () => {
  const w = await withRead();
  const seen = async () => {
    const { json } = await w.call(w.expert, "GET", `${w.id}/state`);
    return {
      ...{ state: json.id, changedAt: json.changedAt, live: json.live },
      answers: json.answers,
    };
  };
  const use = async () =>
    (await w.call(w.expert, "POST", `${w.id}/state/use`, await seen())).status;
  const { batch, end } = await w.send("a.pdf");
  expect([await use(), await asideIn(w)]).toEqual([409, 3]);
  await batch(1, { pages: [page(1, { text: "Neu" })] });
  expect([await use(), await asideIn(w)]).toEqual([409, 3]);
  // The server stops: there is no job any more, and nobody has looked at the files since.
  await w.server.db.execute(sql`delete from knowledge_jobs`);
  expect([await use(), await asideIn(w)]).toEqual([409, 3]);
  await w.list();
  expect([await use(), await asideIn(w)]).toEqual([200, 0]);
  expect(await end({ outcome: "done" })).toBeGreaterThanOrEqual(400);
  const [top] = await w.tree();
  expect(await w.tree(`?parent=${top?.key}`)).toHaveLength(1);
  const [chapter] = await w.tree(`?parent=${top?.key}`);
  const { text } = (await w.call(w.viewer, "GET", `${w.id}/pages/${chapter?.key}`)).json;
  expect(text).toContain("Alt");
});

test("after a stop of the server the first look at the files brings the one before back, once for everybody who looks", async () => {
  const w = await withRead();
  const before = await everything(w);
  const { batch } = await w.send("a.pdf");
  await batch(1, { pages: [page(1, { text: "Neu" })] });
  await w.server.db.execute(sql`delete from knowledge_jobs`);
  const looks = await Promise.all([w.list(), w.list(), w.list()]);
  for (const { open } of looks) {
    expect(open?.files[0]).toMatchObject({ status: "read", reason: "needed-again", pages: 2 });
    expect(open?.counts).toMatchObject({ added: 5 });
  }
  expect(await everything(w)).toEqual(before);
  // Another look finds nothing to do.
  const { changedAt } = looks[2]?.open ?? {};
  expect((await w.list()).open?.changedAt).toBe(changedAt);
});

test("a look at the files asks again under the lock whether somebody reads one by now", async () => {
  const w = await withRead();
  const { batch } = await w.send("a.pdf");
  await batch(1, { pages: [page(1, { text: "Neu" })] });
  const { state } = (await w.list()).open ?? { state: "" };
  const files = new KnowledgeFiles({
    ...{ db: w.server.db, entrance: w.entrance },
    // Before the lock it looks as if nobody did.
    held: async (tx) => new Set(tx === undefined ? [] : [state]),
    ...{ pictures: { drop: async () => {} }, recordAudit: async () => {} },
    limits: { files: 10, fileBytes: 1, textBytes: 1, pictureBytes: 2 ** 30 },
  });
  const { open } = await files.list(w.expert, w.id);
  expect(open?.files[0]?.status).toBe("reading");
  expect(await asideIn(w)).toBe(3);
});

test("nobody ends what is filled without a job, as the demo does it", async () => {
  const w = await world();
  await w.open([w.file("a.pdf")]);
  const { id: file } = await w.named("a.pdf");
  const { state } = (await w.list()).open ?? { state: "" };
  const files = new KnowledgeFiles({
    ...{ db: w.server.db, entrance: w.entrance, held: async () => new Set<string>() },
    ...{ pictures: { drop: async () => {} }, recordAudit: async () => {} },
    limits: { files: 10, fileBytes: 1, textBytes: 1, pictureBytes: 2 ** 30 },
  });
  const statusNow = async () => (await files.list(w.expert, w.id)).open?.files[0]?.status;
  const request = { bytes: 1, pictures: true, copyConfirmed: false };
  await files.fillHere(state, async () => {
    await (await files.sending(w.expert, w.id, file, request)).begin();
    expect(await statusNow()).toBe("reading");
  });
  expect(await statusNow()).toBe("failed");
});

test("a file that a former version left behind while it was read ends as it did there", async () => {
  const w = await withRead();
  await w.server.db.execute(sql`
    update knowledge_state_files set status = 'reading', report = null,
      before = '{"lastBatch":0,"slowPages":0,"report":{"added":0,"changed":0,"same":0,"gone":0,"removed":0,"samePlace":0,"lost":{},"unread":{},"unreadExamples":[],"samePlaces":[],"picturesGone":0,"picturesGoneFrom":[]}}'
    where name = 'a.pdf'`);
  expect(await w.named("a.pdf")).toMatchObject({ status: "failed", reason: "needed-again" });
  expect((await w.tree("?prepared=true")).map(({ title }) => title)).toEqual(["b"]);
});

test("a file that was read is not used while another one has a place to come in its stead", async () => {
  const w = await withRead();
  const held = await w.place("a.pdf");
  expect((await w.use(w.id)).json).toMatchObject({ code: "knowledge_state_changed" });
  const { batch, end } = await w.send("a.pdf", {}, held);
  await batch(1, { pages: [page(1, { text: "Neu" })] });
  await batch(2, { total: 1 });
  await end({ outcome: "done" });
  expect((await w.use(w.id)).status).toBe(200);
});

test("for the limits of pages, texts and pictures of a state the file before counts no more", async () => {
  // Three files of pages: six bytes each and no more than fits once.
  const w = await world({ pages: 4, textBytes: 20, pictureBytes: Math.ceil(PNG.length * 1.5) });
  await w.open([w.file("a.pdf")]);
  const read = async (color: string, texts: readonly string[]) => {
    const { picture, batch, end } = await w.send("a.pdf");
    const { hash } = (await picture(Buffer.from(color, "base64"))) as { hash: string };
    expect(hash).toEqual(expect.any(String));
    const pages = texts.map((text, at) => page(at + 1, { text }));
    expect(await batch(1, { pages })).toBe(200);
    expect(await batch(2, { total: pages.length })).toBe(200);
    expect(await end({ outcome: "done" })).toBe(200);
  };
  await read(files.png, ["111111", "222222", "333333"]);
  await read(files.png, ["444444", "555555", "666666"]);
  expect(await w.named("a.pdf")).toMatchObject({ status: "read", pages: 3 });
  const { texts, state } = await everything(w);
  expect(texts).toEqual([{ counted: 18, there: 18 }]);
  expect(state).toMatchObject([{ pages: 4 }]);
  // One that does not fit by itself is refused, and the one before stays.
  const { batch } = await w.send("a.pdf");
  expect(await batch(1, { pages: [page(1, { text: "7".repeat(21) })] })).toBe(422);
  expect(await w.named("a.pdf")).toMatchObject({ status: "read", reason: "limit-text", pages: 3 });
});

/** The bytes of all texts, as they are counted and as they are there. */
const textsOf = async (w: Awaited<ReturnType<typeof world>>) => (await everything(w)).texts[0];

test.each(["read to its end", "broken off"] as const)(
  "bytes of a page that was taken out while its file is replaced are taken off the limit of all texts only once: %s",
  async (how) => {
    const w = await world({ textBytes: 20 });
    await w.open([w.file("a.pdf")]);
    // Ten bytes stand on both, and go with both.
    await w.read("a.pdf", [page(1, { text: "0123456789" })]);
    const { batch, end } = await w.send("a.pdf");
    expect(await batch(1, { pages: [page(1, { text: "0123456789" })] })).toBe(200);
    const [top] = await w.tree("?prepared=true");
    const [first] = await w.tree(`?prepared=true&parent=${top?.key}`);
    await w.call(w.expert, "DELETE", `${w.id}/pages/${first?.key}?prepared=true`);
    expect(await textsOf(w)).toEqual({ counted: 0, there: 0 });
    // There is room for twenty and for no more.
    expect(await batch(2, { pages: [page(2, { text: "N".repeat(20) })] })).toBe(200);
    if (how === "read to its end") {
      await batch(3, { total: 2 });
      await end({ outcome: "done" });
      expect(await textsOf(w)).toEqual({ counted: 20, there: 20 });
    } else {
      expect(await batch(3, { pages: [page(3, { text: "x" })] })).toBe(422);
      expect(await w.named("a.pdf")).toMatchObject({ status: "read", reason: "limit-text" });
      expect(await textsOf(w)).toEqual({ counted: 0, there: 0 });
    }
  },
);

test("a page that another state has as well does not make room for the file that replaces its own", async () => {
  const w = await world({ textBytes: 20 });
  await w.open([w.file("a.pdf")]);
  await w.read("a.pdf", [page(1, { text: "0123456789" })]);
  await w.use(w.id);
  // It stays as it is in use, so its pages are those of both states.
  await w.open([], w.expert, { stay: ["a.pdf"] });
  const { batch } = await w.send("a.pdf");
  expect(await batch(1, { pages: [page(1, { text: "N".repeat(10) })] })).toBe(200);
  expect(await textsOf(w)).toEqual({ counted: 20, there: 20 });
  expect(await batch(2, { pages: [page(2, { text: "x" })] })).toBe(422);
  expect(await w.named("a.pdf")).toMatchObject({ status: "kept", reason: "limit-text" });
  expect(await textsOf(w)).toEqual({ counted: 10, there: 10 });
});

test("a page that both files have makes no room either, also when no other state has it any more", async () => {
  const w = await world({ textBytes: 30 });
  const { correct } = corrector(w);
  await w.open([w.file("a.pdf")]);
  await w.read("a.pdf", [page(1, { text: "0123456789" })]);
  await w.use(w.id);
  await w.open([], w.expert, { stay: ["a.pdf"] });
  const { batch } = await w.send("a.pdf");
  // The same page: one row stands in both places.
  expect(await batch(1, { pages: [page(1, { text: "0123456789" })] })).toBe(200);
  // With this the one in use has a row of its own, and this state the other one alone.
  expect((await correct("a.pdf", { version: "5" })).status).toBe(200);
  expect(await textsOf(w)).toEqual({ counted: 20, there: 20 });
  expect(await batch(2, { pages: [page(2, { text: "N".repeat(20) })] })).toBe(422);
});

test("a file that 0.6.6 left behind while it was replaced is there again", async () => {
  const w = await withRead();
  const before = await everything(w);
  const { batch } = await w.send("a.pdf");
  await batch(1, { pages: [page(1, { text: "Neu" })] });
  await w.server.db.execute(sql`delete from knowledge_jobs`);
  // That version wrote the bytes of the texts down as well.
  await w.server.db.execute(sql`
    update knowledge_state_files set before = jsonb_set(before, '{old,textBytes}', '12') where before is not null`);
  expect(await w.named("a.pdf")).toMatchObject({ status: "read", reason: "needed-again" });
  expect(await everything(w)).toEqual(before);
});

test("a new edition that shares pictures with the one before is held to the limit of pictures like any other file", async () => {
  const [one, two] = [PNG, Buffer.from(files.jpeg, "base64")];
  // Each fits by itself as it is stored, and not both.
  const w = await world({ pictureBytes: 1400 });
  await w.open([w.file("a.pdf"), w.file("c.pdf")]);
  const send = async (...shown: Buffer[]) => {
    const { picture, batch, end } = await w.send("a.pdf");
    const hashes: string[] = [];
    for (const file of shown) hashes.push(((await picture(file)) as { hash: string }).hash);
    const text = ["Bilder", ...hashes.map((hash) => `![](picture:${hash})`)].join(" ");
    await batch(1, { pages: [page(1, { text })] });
    await batch(2, { total: 1 });
    await end({ outcome: "done" });
  };
  await send(one);
  expect(await w.named("a.pdf")).toMatchObject({ status: "read", reason: null });
  const before = await everything(w);
  await send(one, two);
  expect(await w.named("a.pdf")).toMatchObject({ status: "read", reason: "limit-pictures" });
  expect(await everything(w)).toEqual(before);
  // The other one takes its place, although both together would be too many.
  await send(two);
  expect(await w.named("a.pdf")).toMatchObject({ status: "read", reason: null });
  await w.read("c.pdf", [page(1)]);
  expect((await w.use(w.id)).status).toBe(200);
  expect((await w.open([w.file("c.pdf")], w.expert, { stay: ["a.pdf"] })).status).toBe(201);
});

test.each(["read to its end", "broken off"] as const)(
  "a page taken out for good while the next one is read is in neither of them, and counts once: %s",
  async (how) => {
    const w = await withRead();
    await w.read("a.pdf", [page(1, { text: "Bleibt" }), page(2, { text: "Geheim" })]);
    const { batch, end } = await w.send("a.pdf");
    await batch(1, { pages: [page(1, { text: "Geheim" }), page(2, { text: "Neu" })] });
    const [top] = await w.tree("?prepared=true");
    const [first] = await w.tree(`?prepared=true&parent=${top?.key}`);
    const gone = await w.call(w.expert, "DELETE", `${w.id}/pages/${first?.key}?prepared=true`);
    expect(gone.status).toBe(204);
    const { rows } = await w.server.db.execute(
      sql`select 1 from knowledge_pages where text = 'Geheim'`,
    );
    expect(rows).toEqual([]);
    // Both files with their own page and one more each.
    const state = async () => (await w.call(w.expert, "GET", `${w.id}/state`)).json;
    expect(await state()).toMatchObject({ pages: 4, report: { removed: 1 } });
    if (how === "broken off") await end({ outcome: "failed", reason: "file-needed-again" });
    else {
      await batch(2, { total: 2 });
      await end({ outcome: "done" });
    }
    expect(await state()).toMatchObject({ pages: 4, report: { removed: 1 } });
    expect(await w.tree(`?prepared=true&parent=${top?.key}`)).toHaveLength(1);
    expect((await w.use(w.id)).status).toBe(200);
  },
);

test.each(["read to its end", "broken off"] as const)(
  "a page taken out of the state in use while its place in the prepared one is read anew is named there: %s",
  async (how) => {
    const w = await world();
    const files = () => [w.file("a.pdf"), w.file("b.pdf")];
    await w.open(files());
    for (const name of ["a.pdf", "b.pdf"])
      await w.read(name, [page(1), page(2, { text: `Geheim ${name}` })]);
    await w.use(w.id);
    await w.open(files());
    for (const name of ["a.pdf", "b.pdf"]) await w.read(name, [page(1), page(2)]);
    const { batch, end } = await w.send("a.pdf");
    // This one has nothing there yet, or never will.
    await batch(1, { pages: [page(1)] });
    for (const top of await w.tree()) {
      const [, second] = await w.tree(`?parent=${top.key}`);
      await w.call(w.expert, "DELETE", `${w.id}/pages/${second?.key}`);
    }
    const named = async () => {
      const { status, json } = await w.call(w.expert, "GET", `${w.id}/state`);
      expect(status).toBe(200);
      const { samePlace, samePlaces } = json.report;
      expect(samePlaces).toHaveLength(samePlace);
      return samePlaces.map(({ original }: { original: { file: string } }) => original.file).sort();
    };
    expect(await named()).toEqual(["b.pdf"]);
    if (how === "broken off") await end({ outcome: "failed", reason: "file-needed-again" });
    else {
      await batch(2, { total: 1 });
      await end({ outcome: "done" });
    }
    expect(await named()).toEqual(how === "broken off" ? ["a.pdf", "b.pdf"] : ["b.pdf"]);
    // With a file the places in it go.
    await w.change("b.pdf", { leftOut: true });
    expect(await named()).toEqual(how === "broken off" ? ["a.pdf"] : []);
    await w.change("a.pdf", { leftOut: true });
    expect(await named()).toEqual([]);
  },
);

test("a source that is deleted while a file is replaced leaves no page", async () => {
  const w = await withRead();
  const { batch } = await w.send("a.pdf");
  await batch(1, { pages: [page(1, { text: "Neu" })] });
  expect((await w.call(w.expert, "DELETE", w.id)).status).toBe(204);
  await w.server.db.execute(sql`delete from knowledge_jobs`);
  await new KnowledgeTidy({ db: w.server.db, pictures: { drop: async () => {} } }).run();
  const { rows } = await w.server.db.execute(sql`select 1 from knowledge_pages`);
  expect(rows).toEqual([]);
});

test("a correction of the file in use reaches the one that would stay, also while another one is read in its place", async () => {
  const w = await withRead();
  const { correct } = corrector(w);
  await w.use(w.id);
  await w.open([], w.expert, { stay: ["a.pdf", "b.pdf"] });
  const { batch, end } = await w.send("a.pdf");
  await batch(1, { pages: [page(1, { text: "Neu" })] });
  expect((await correct("a.pdf", { title: "Handbuch", version: "5" })).status).toBe(200);
  await end({ outcome: "failed", reason: "file-needed-again" });
  expect(await w.named("a.pdf")).toMatchObject({
    ...{ status: "kept", title: "Handbuch", version: "5", reason: "needed-again" },
  });
  const [top] = await w.tree("?prepared=true");
  expect(top?.title).toBe("Handbuch");
  const { json } = await w.call(w.expert, "GET", `${w.id}/pages/${top?.key}?prepared=true`);
  expect(json).toMatchObject({ version: "5" });
});

describe("the answers that hold are the ones that were seen (#943)", () => {
  /** One file that is read, prepared with `answers`; whatever is said later is newer. */
  async function prepared(answers: object = {}) {
    let at = Date.now();
    const w = await world({}, () => new Date(at));
    await w.open([w.file("a.pdf")], w.expert, answers);
    await w.read("a.pdf", [page(1)]);
    at += 1000;
    const seen = async () => (await w.call(w.expert, "GET", `${w.id}/state`)).json;
    const useAs = async ({ id, changedAt, live, answers }: Awaited<ReturnType<typeof seen>>) =>
      w.call(w.expert, "POST", `${w.id}/state/use`, { state: id, changedAt, live, answers });
    const source = async () => (await w.call(w.expert, "GET", w.id)).json;
    const put = async (what: string, body: object) =>
      expect((await w.call(w.expert, "PUT", `${w.id}${what}`, body)).status).toBe(200);
    return { ...w, seen, useAs, source, put, later: () => (at += 1000) };
  }
  const OTHER = { basis: "consent", text: "Schreiben vom 3. Mai" } as const;

  test.each([
    { was: false, later: true },
    { was: true, later: false },
  ])("prepared with $was for AI, and $later was said since", async ({ was, later }) => {
    const w = await prepared({ ai: was });
    const old = await w.seen();
    await w.put("/ai", { ai: later });
    // A „no“ holds at once, whatever waits; a „yes“ too, for what is there.
    expect((await w.source()).ai).toBe(later);
    expect(await w.useAs(old)).toMatchObject({
      status: 409,
      json: { code: "knowledge_answers_changed" },
    });
    expect((await w.source()).details.live).toBeNull();
    expect((await w.list()).confirmed).toBeNull();
    const now = await w.seen();
    expect(now.answers).toEqual({ ...ANSWERS, ai: later });
    expect((await w.list()).open?.answers).toEqual(now.answers);
    expect((await w.useAs(now)).status).toBe(200);
    expect((await w.source()).ai).toBe(later);
    expect((await w.list()).confirmed?.answers).toEqual(now.answers);
  });

  test("the basis with its text, and who holds the rights", async () => {
    const w = await prepared();
    const first = await w.seen();
    await w.put("/basis", OTHER);
    const second = await w.seen();
    expect(second.answers).toEqual({ ...ANSWERS, ...OTHER });
    const { name, details } = await w.source();
    const { kind, publisher, licence, version, language, responsible, ended, rightsHolder } =
      details;
    const facts = { name, kind, publisher, licence, version, language, responsible, ended };
    // Another fact of the source is no word about who holds the rights of these files.
    await w.put("", { ...facts, version: "25", rightsHolder });
    expect((await w.seen()).answers).toEqual(second.answers);
    await w.put("", { ...facts, rightsHolder: "Neue Beispiel AG" });
    for (const old of [first, second])
      expect((await w.useAs(old)).json.code).toBe("knowledge_answers_changed");
    const last = await w.seen();
    expect(last.answers).toEqual({ ...ANSWERS, ...OTHER, rightsHolder: "Neue Beispiel AG" });
    expect((await w.useAs(last)).status).toBe(200);
    expect((await w.list()).confirmed?.answers).toEqual(last.answers);
    expect((await w.source()).details).toMatchObject({
      rightsHolder: "Neue Beispiel AG",
      maintenance: { basis: { basis: OTHER.basis, text: OTHER.text } },
    });
  });

  test("a page that does not say what it showed uses nothing, also when nothing changed", async () => {
    const w = await prepared();
    const { answers: _, ...seen } = await w.seen();
    expect((await w.useAs(seen)).json.code).toBe("knowledge_answers_changed");
    expect((await w.source()).details.live).toBeNull();
  });

  test("an answer that was changed and changed back is the one that was seen", async () => {
    const w = await prepared();
    const seen = await w.seen();
    await w.put("/ai", { ai: false });
    w.later();
    await w.put("/ai", { ai: true });
    expect((await w.useAs(seen)).status).toBe(200);
    expect((await w.list()).confirmed?.answers.ai).toBe(true);
  });

  test("files that stay come under the answers that were seen, too", async () => {
    const w = await prepared();
    expect((await w.useAs(await w.seen())).status).toBe(200);
    w.later();
    await w.open([], w.expert, { stay: ["a.pdf"], ai: false });
    w.later();
    const old = await w.seen();
    await w.put("/ai", { ai: true });
    expect((await w.useAs(old)).json.code).toBe("knowledge_answers_changed");
    const now = await w.seen();
    expect((await w.useAs(now)).status).toBe(200);
    expect((await w.list()).confirmed?.answers).toEqual({ ...ANSWERS, ai: true });
  });
});

test("while a file is read anew nothing is marked and nothing compared; what comes back is as before (#936)", async () => {
  const w = await world();
  await w.open([w.file("a.pdf")]);
  await w.read("a.pdf", [page(1), page(2)]);
  expect((await w.use(w.id)).status).toBe(200);
  await w.open([w.file("a.pdf")]);
  await w.read("a.pdf", [page(1), page(2, { text: "Text 2, geändert" })]);
  type Marked = { key: string; title: string; change?: string; inside?: object };
  const marks = async () => {
    const [top] = (await w.tree("?prepared=true")) as Marked[];
    const below = (await w.tree(`?prepared=true&parent=${top?.key}`)) as Marked[];
    return { top: top?.inside, below: below.map(({ title, change }) => [title, change]) };
  };
  const inUse = (key: string) => w.call(w.expert, "GET", `${w.id}/state/pages/${key}/in-use`);
  const marked = {
    top: { added: 0, changed: 1 },
    below: [
      ["Abschnitt 1", undefined],
      ["Abschnitt 2", "changed"],
    ],
  };
  expect(await marks()).toEqual(marked);
  const [top] = await w.tree("?prepared=true");
  const [, changed] = await w.tree(`?prepared=true&parent=${top?.key}`);
  const compared = (await inUse(changed?.key ?? "")).json;
  expect(compared.before).toMatch(/^[0-9a-f]{32}$/);

  // Its successor comes: neither marks nor something to compare with, whatever of either is there.
  const again = await w.send("a.pdf");
  await again.batch(1, { pages: [page(1), page(2, { text: "Text 2, noch einmal anders" })] });
  const during = await marks();
  expect(during.top).toBeUndefined();
  expect(during.below.map(([, change]) => change).filter(Boolean)).toEqual([]);
  const asked = await inUse(changed?.key ?? "");
  expect(asked.status === 404 || asked.json.before === null).toBe(true);

  // It breaks off: the pages from before are back, with their marks and the page they are compared with.
  await again.end({ outcome: "failed", reason: "file-needed-again" });
  expect(await marks()).toEqual(marked);
  expect((await inUse(changed?.key ?? "")).json).toEqual(compared);

  // And one that says what is in use changes nothing any more.
  await w.read("a.pdf", [page(1), page(2)]);
  expect((await marks()).top).toBeUndefined();
});

// The page asks „Neuen Stand verwenden“ with several answers and sends the moment they agree on (#998). That is enough only because of two rules of the server, which these two tests hold.

test("whatever changes in a prepared state of files moves its moment, or an older question could use it", async () => {
  let at = Date.now();
  // No two of them at once.
  const w = await world({}, () => new Date(++at));
  const { correct } = corrector(w);
  const moment = async () => (await w.list()).open?.changedAt ?? "";
  const moves = async (what: string, change: () => Promise<unknown>) => {
    const before = await moment();
    await change();
    expect([what, (await moment()) > before]).toEqual([what, true]);
  };
  const names = ["a.pdf", "b.pdf", "c.pdf"];
  await w.open(names.map((name) => w.file(name)));
  for (const name of names) await w.read(name, [page(1), page(2, { text: `Geheim ${name}` })]);
  await w.use(w.id);
  await w.open([w.file("b.pdf"), w.file("c.pdf")], w.expert, { stay: ["a.pdf"] });

  let sent = {} as Awaited<ReturnType<typeof w.send>>;
  await moves("bytes begin", async () => {
    sent = await w.send("b.pdf");
  });
  await moves("pages come", () => sent.batch(1, { pages: [page(1), page(2)] }));
  await sent.batch(2, { total: 2 });
  await moves("read to its end", () => sent.end({ outcome: "done" }));
  await moves("other words", () => w.change("b.pdf", { title: "Neu" }));
  await moves("the file in use is corrected, and this one stays as it is", () =>
    correct("a.pdf", { version: "5" }),
  );
  await moves("replaced, and it breaks off", async () => {
    const { end } = await w.send("b.pdf");
    await end({ outcome: "failed", reason: "file-needed-again" });
  });
  await moves("a stop is tidied up", async () => {
    await w.send("b.pdf");
    await w.server.db.execute(sql`delete from knowledge_jobs`);
  });
  const second = async (query: string) => {
    const top = (await w.tree(`?${query}`)).find(({ title }) => title !== "a");
    return (await w.tree(`?${query}&parent=${top?.key}`))[1]?.key;
  };
  await moves(
    "a page is taken out of the one in use, and another stands in its place here",
    async () => {
      await w.call(w.expert, "DELETE", `${w.id}/pages/${await second("")}`);
    },
  );
  await moves("a page is taken out", async () => {
    const key = await second("prepared=true");
    await w.call(w.expert, "DELETE", `${w.id}/pages/${key}?prepared=true`);
  });
  await moves("left out", () => w.change("c.pdf", { leftOut: true }));
});

/** The database, but `change` is through before anybody reads the files of a state. */
function changing(db: Database, change: () => Promise<unknown>): Database {
  let isDone = false;
  const late = (query: object): object =>
    new Proxy(query, {
      get(target, name) {
        const value = Reflect.get(target, name);
        if (typeof value !== "function") return value;
        if (name !== "then") return (...args: unknown[]) => late(value.apply(target, args));
        return async (...args: unknown[]) => {
          if (!isDone) {
            isDone = true;
            await change();
          }
          return value.apply(target, args);
        };
      },
    });
  return new Proxy(db, {
    get(target, name) {
      if (name !== "select") return Reflect.get(target, name);
      return (...args: Parameters<Database["select"]>) => {
        const query = target.select(...args);
        const from = query.from.bind(query);
        return Object.assign(query, {
          from: (table: typeof knowledgeStateFiles) =>
            table === knowledgeStateFiles ? late(from(table)) : from(table),
        });
      };
    },
  });
}

test("the list of files names the moment from before them: when they changed while it was read, it is refused", async () => {
  const w = await world();
  await w.open([w.file("a.pdf"), w.file("b.pdf")]);
  for (const name of ["a.pdf", "b.pdf"]) await w.read(name, [page(1)]);
  const files = new KnowledgeFiles({
    db: changing(w.server.db, () => w.change("b.pdf", { leftOut: true })),
    ...{ entrance: w.entrance, held: async () => new Set<string>() },
    ...{ pictures: { drop: async () => {} }, recordAudit: async () => {} },
    limits: { files: 10, fileBytes: 1, textBytes: 1, pictureBytes: 1 },
  });
  const { open } = await files.list(w.expert, w.id);
  // It has the files of the later moment.
  expect(open?.files.map(({ status }) => status)).toEqual(["read", "left-out"]);
  const { answers, live } = (await w.call(w.expert, "GET", `${w.id}/state`)).json;
  const used = await w.call(w.expert, "POST", `${w.id}/state/use`, {
    ...{ state: open?.state, changedAt: open?.changedAt, live, answers },
  });
  expect(used.json).toMatchObject({ code: "knowledge_state_changed" });
});

describe("a „Nein“ on AI is saved with what it is said for (#999)", () => {
  const LIST = { basis: "own-database", text: "Auszug vom Dezember" } as const;
  /** Files in use with „Ja“, an empty dictionary with „Ja“, and what the audit log says of them. */
  async function world999() {
    const w = await world();
    await w.open([w.file("a.pdf")]);
    await w.read("a.pdf", [page(1)]);
    expect((await w.use(w.id)).status).toBe(200);
    const tables = (await w.source("Tabellen", "element:erp", "dictionary")).id;
    expect((await w.call(w.expert, "PUT", `${tables}/ai`, { ai: true })).status).toBe(200);
    const says = async (id: string) => (await w.call(w.expert, "GET", id)).json;
    const place = (ai: boolean, bytes = 4) =>
      w.call(w.expert, "POST", `${tables}/dictionary`, { ...LIST, ai, bytes });
    const admin = await sessionFor(w.server, [{ role: "admin" }]);
    const nos = async () => {
      const { json } = await w.call(admin, "GET", "/api/v1/admin/audit?kind=knowledge&limit=100");
      const events = json.events as { knowledgeSource: { action: string } }[];
      return events.filter(({ knowledgeSource: { action } }) => action === "ai-no").length;
    };
    return { ...w, tables, says, listPlace: place, nos };
  }
  /** The entry in the audit log is the last thing that is saved: when it fails, all of it has to go. */
  const failOnce = () =>
    vi
      .spyOn(KnowledgeSourceService.prototype as unknown as { record(): Promise<void> }, "record")
      .mockRejectedValueOnce(new Error("the connection is gone"));

  test("files: both or neither, and the same can be done again", async () => {
    const w = await world999();
    const before = await w.nos();
    const spy = failOnce();
    expect((await w.open([w.file("b.pdf")], w.expert, { ai: false })).status).toBe(500);
    spy.mockRestore();
    expect([(await w.says(w.id)).ai, (await w.list()).open, await w.nos()]).toEqual([
      ...[true, null, before],
    ]);
    expect((await w.open([w.file("b.pdf")], w.expert, { ai: false })).status).toBe(201);
    expect([(await w.says(w.id)).ai, (await w.list()).open?.answers.ai, await w.nos()]).toEqual([
      ...[false, false, before + 1],
    ]);
  });

  test("files that cannot be prepared say nothing, and a „Ja“ holds only once they are used", async () => {
    const w = await world999();
    const before = await w.nos();
    const stay = ["gibt-es-nicht.pdf"];
    expect((await w.open([], w.expert, { ai: false, stay })).status).toBe(409);
    expect([(await w.says(w.id)).ai, await w.nos()]).toEqual([true, before]);
    expect((await w.call(w.expert, "PUT", `${w.id}/ai`, { ai: false })).status).toBe(200);
    expect((await w.open([w.file("b.pdf")], w.expert, { ai: true })).status).toBe(201);
    expect((await w.says(w.id)).ai).toBe(false);
  });

  test("a dictionary: the „Nein“ is saved first, and stands also when the file never comes", async () => {
    const w = await world999();
    const before = await w.nos();
    expect((await w.listPlace(false)).status).toBe(201);
    const { ai, details } = await w.says(w.tables);
    expect([ai, details.maintenance.open, await w.nos()]).toEqual([false, null, before + 1]);
  });

  test("a dictionary: without the „Nein“ there is no place, and the next one need not wait for it", async () => {
    const w = await world999();
    const before = await w.nos();
    const spy = failOnce();
    expect((await w.listPlace(false)).status).toBe(500);
    spy.mockRestore();
    expect([(await w.says(w.tables)).ai, await w.nos()]).toEqual([true, before]);
    expect((await w.listPlace(false)).status).toBe(201);
    expect((await w.says(w.tables)).ai).toBe(false);
  });

  test("said by itself before (#1045): it stands when a state waits, and with the files it is one entry", async () => {
    const w = await world999();
    const before = await w.nos();
    const say = () => w.call(w.expert, "PUT", `${w.id}/ai`, { ai: false, seen: true });
    const { basis, text } = (await w.says(w.id)).details.maintenance.basis;
    const { rightsHolder } = (await w.says(w.id)).details;
    const no = { ai: false, seen: { basis: { basis, text }, ai: false, rightsHolder } };
    // Somebody else has prepared a state meanwhile.
    const other = await w.another();
    expect((await w.open([w.file("b.pdf")], other)).status).toBe(201);
    expect((await say()).status).toBe(200);
    expect((await w.open([w.file("c.pdf")], w.expert, no)).json.code).toBe("knowledge_state_open");
    expect([(await w.says(w.id)).ai, await w.nos()]).toEqual([false, before + 1]);
    const state = (await w.list(other)).open?.state;
    const refused = await w.call(other, "POST", `${w.id}/state/refuse`, { state });
    expect(refused.status).toBe(204);
    expect((await w.open([w.file("c.pdf")], w.expert, no)).status).toBe(201);
    expect([(await w.list()).open?.answers.ai, await w.nos()]).toEqual([false, before + 1]);
  });

  test("a dictionary: what is refused says nothing, and neither does a „Ja“ before the list is used", async () => {
    const w = await world999();
    const before = await w.nos();
    expect((await w.listPlace(false, 2 ** 40)).status).toBe(413);
    // Somebody else's file is on its way.
    const other = await w.another();
    await w.open([w.file("b.pdf")], other);
    const row = (await w.list(other)).open?.files[0]?.id;
    const body = { bytes: BYTES.length, pictures: true, copyConfirmed: false };
    expect((await w.call(other, "POST", `${w.id}/files/${row}/place`, body)).status).toBe(201);
    expect((await w.listPlace(false)).json.code).toBe("knowledge_busy");
    expect([(await w.says(w.tables)).ai, await w.nos()]).toEqual([true, before]);
  });
});
