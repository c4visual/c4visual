// The picture store of documents (ADR-0049 §6): upload, delivery, removal, unused pictures and the
// archive of a version's documents.
import { execFileSync } from "node:child_process";
import { type PictureListKind, ROUTES } from "@c4visual/api-contract";
import { inflateZipEntry, readZipDirectory } from "@c4visual/import";
import { GitWorkspace } from "@c4visual/workspace";
import { eq, sql } from "drizzle-orm";
import Fastify from "fastify";
import { describe, expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import type { Principal } from "../src/auth/permissions.ts";
import { auditEvents, pictures } from "../src/db/schema.ts";
import { type PicturePurpose, PictureService } from "../src/pictures/service.ts";
import { registerPictureRoutes } from "../src/routes/pictures.ts";
import * as files from "./fixtures/pictures.ts";
import { login, sessionFor, type TestServer, useTestServer } from "./helpers.ts";

const startServer = useTestServer();
const URL = "/api/v1/pictures";
const ADMIN_URL = "/api/v1/admin/pictures";
const DAY = 24 * 60 * 60 * 1000;
const author = { name: "Jörg", email: "joerg@example.invalid" };

function call(
  server: TestServer,
  cookie: string,
  method: "GET" | "POST",
  url: string,
  payload?: unknown,
) {
  return server.app.inject({
    method,
    url,
    headers: { cookie, ...(payload === undefined ? {} : { "content-type": "application/json" }) },
    ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
  });
}
async function commit(
  workspace: GitWorkspace,
  ref: string,
  parent: string | null,
  texts: Record<string, string>,
): Promise<string> {
  const result = await workspace.commit({
    ref,
    expectedParent: parent,
    changes: { upsert: new Map(Object.entries(texts)) },
    author,
    message: "x",
  });
  if (result.status !== "committed") throw new Error("not committed");
  return result.commit;
}
const keyuser = (server: TestServer) =>
  sessionFor(server, [{ role: "keyuser", department: "einkauf" }]);

async function uploaded(server: TestServer, cookie: string, data: string): Promise<string> {
  const response = await call(server, cookie, "POST", URL, { data });
  expect(response.statusCode, response.body).toBe(201);
  return ROUTES.uploadPicture.response.parse(response.json()).hash;
}

describe("upload and delivery", () => {
  test("a KeyUser uploads a photo; every reader gets it without its origin", async () => {
    const server = await startServer();
    const { cookie } = await keyuser(server);
    const response = await call(server, cookie, "POST", URL, { data: files.jpeg });
    expect(response.statusCode).toBe(201);
    const picture = response.json();
    expect(picture).toMatchObject({ type: "image/jpeg", width: 16, height: 24 });

    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    const answer = await call(server, viewer.cookie, "GET", `${URL}/${picture.hash}`);
    expect(answer.statusCode).toBe(200);
    expect(answer.headers).toMatchObject({
      "content-type": "image/jpeg",
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-cache",
      etag: `"${picture.hash}"`,
    });
    expect(answer.headers["content-security-policy"]).toContain("sandbox");
    expect(answer.rawPayload).toHaveLength(picture.bytes);
    expect(answer.rawPayload.toString("latin1")).not.toContain("Geheim");
    const read = vi.spyOn(PictureService.prototype, "read");
    const cached = (hash: string) =>
      server.app.inject({
        url: `${URL}/${hash}`,
        headers: { cookie: viewer.cookie, "if-none-match": `"${hash}"` },
      });
    const unchanged = await cached(picture.hash);
    expect([unchanged.statusCode, unchanged.rawPayload.length]).toEqual([304, 0]);
    expect(unchanged.headers).toMatchObject({
      "cache-control": "private, no-cache",
      etag: `"${picture.hash}"`,
    });
    expect((await cached("0".repeat(64))).statusCode).toBe(404);
    // Only the state is asked for, never the bytes.
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
    // Once per content: the same photo without its details is the same picture.
    const again = await uploaded(server, cookie, answer.rawPayload.toString("base64"));
    expect(again).toBe(picture.hash);
    expect(await server.db.select({ hash: pictures.hash }).from(pictures)).toHaveLength(1);
  });

  test("a viewer, an API token, someone without a role and a stranger upload nothing", async () => {
    const server = await startServer();
    const { cookie, userId } = await keyuser(server);
    const hash = await uploaded(server, cookie, files.png);
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    expect((await call(server, viewer.cookie, "POST", URL, { data: files.webp })).statusCode).toBe(
      403,
    );
    const { token } = await createApiToken(server.db, {
      userId,
      name: "t",
      scopes: ["read", "propose"],
      expiresInDays: 1,
    });
    const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    const byToken = await server.app.inject({
      method: "POST",
      url: URL,
      headers,
      payload: { data: files.webp },
    });
    expect(byToken.json()).toMatchObject({ code: "session_required" });
    expect((await server.app.inject({ url: `${URL}/${hash}`, headers })).statusCode).toBe(200);
    // Signed in, but without a role: the right to read the model is missing.
    const nobody = await sessionFor(server, []);
    expect((await call(server, nobody.cookie, "GET", `${URL}/${hash}`)).statusCode).toBe(403);
    expect((await server.app.inject({ url: `${URL}/${hash}` })).statusCode).toBe(401);
  });

  test("refuses other files by their content and says why", async () => {
    const server = await startServer();
    const { cookie } = await keyuser(server);
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString("base64");
    for (const [data, reason] of [
      [svg, "type"],
      [files.gif, "type"],
      [files.webpAnimated, "animated"],
      [files.png.slice(0, 400), "broken"],
    ]) {
      const response = await call(server, cookie, "POST", URL, { data });
      expect(response.statusCode).toBe(422);
      expect(response.json()).toMatchObject({ code: "invalid_picture", details: { reason } });
    }
    expect((await call(server, cookie, "POST", URL, { data: "kein Base64!" })).statusCode).toBe(
      400,
    );
    expect(await server.db.select({ hash: pictures.hash }).from(pictures)).toEqual([]);
  });

  test("the limit of one picture and of all of them", async () => {
    const server = await startServer({
      config: { pictures: { maxBytes: 1400, maxTotalBytes: 1200 } },
    });
    const { cookie } = await keyuser(server);
    const large = await call(server, cookie, "POST", URL, { data: files.jpeg });
    expect(large.statusCode).toBe(413);
    expect(large.json()).toMatchObject({ code: "payload_too_large", details: { maxBytes: 1400 } });

    const sizes = new Map<string, number>();
    for (const data of [files.webp, files.jpegCmyk]) {
      const response = await call(server, cookie, "POST", URL, { data });
      if (response.statusCode === 201) sizes.set(response.json().hash, response.json().bytes);
    }
    const total = [...sizes.values()].reduce((a, b) => a + b, 0);
    expect(total).toBeLessThanOrEqual(1200);
    // Together at once: never more than the limit, whoever comes first.
    const answers = await Promise.all(
      [files.jpegProgressive, files.png, files.jpegGrey].map((data) =>
        call(server, cookie, "POST", URL, { data }),
      ),
    );
    const full = answers.find(({ statusCode }) => statusCode === 409);
    expect(full?.json()).toMatchObject({
      code: "picture_store_full",
      details: { maxTotalBytes: 1200 },
    });
    const rows = await server.db.select({ bytes: pictures.bytes }).from(pictures);
    expect(rows.reduce((sum, { bytes }) => sum + bytes, 0)).toBeLessThanOrEqual(1200);
    // What is stored already needs no room.
    await uploaded(server, cookie, files.webp);
  });
});

describe("removal", () => {
  test("for good: every reader gets 'removed', the content is refused until an admin allows it", async () => {
    const server = await startServer();
    const admin = await login(server.app);
    const { cookie } = await keyuser(server);
    const hash = await uploaded(server, cookie, files.png);
    const remove = { hashes: [hash], mode: "for-good" };
    expect((await call(server, cookie, "POST", `${ADMIN_URL}/remove`, remove)).statusCode).toBe(
      403,
    );
    const removed = await call(server, admin, "POST", `${ADMIN_URL}/remove`, remove);
    expect(removed.json()).toEqual({ removed: [hash], kept: [] });

    const gone = await call(server, cookie, "GET", `${URL}/${hash}`);
    expect(gone.statusCode).toBe(410);
    expect(gone.json()).toMatchObject({ code: "picture_removed" });
    // Without it browsers keep a 410, also after the content is allowed and uploaded again.
    expect(gone.headers["cache-control"]).toBe("private, no-cache");
    const conditional = await server.app.inject({
      url: `${URL}/${hash}`,
      headers: { cookie, "if-none-match": `"${hash}"` },
    });
    expect(conditional.statusCode).toBe(410);
    expect(conditional.json()).toMatchObject({ code: "picture_removed" });
    expect(conditional.headers).toMatchObject({ "cache-control": "private, no-cache" });
    expect(conditional.headers.etag).toBeUndefined();
    const [row] = await server.db.select().from(pictures);
    // Neither the content nor whose it was.
    expect(row).toMatchObject({ hash, content: null, createdBy: null, refused: true });

    const refused = await call(server, cookie, "POST", URL, { data: files.png });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ code: "picture_refused" });
    // An admin is refused as well until the content is allowed again.
    expect((await call(server, admin, "POST", URL, { data: files.png })).statusCode).toBe(409);
    expect((await call(server, cookie, "POST", `${ADMIN_URL}/${hash}/allow`)).statusCode).toBe(403);
    expect((await call(server, admin, "POST", `${ADMIN_URL}/${hash}/allow`)).statusCode).toBe(204);
    // Allowed, not brought back.
    expect((await call(server, cookie, "GET", `${URL}/${hash}`)).statusCode).toBe(410);
    expect(await uploaded(server, cookie, files.png)).toBe(hash);
    expect((await call(server, cookie, "GET", `${URL}/${hash}`)).statusCode).toBe(200);

    const events = await server.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.type, "picture"));
    expect(events.map(({ details }) => details)).toEqual([
      { action: "remove", hash },
      { action: "allow", hash },
    ]);
    const log = await call(server, admin, "GET", "/api/v1/admin/audit?kind=pictures");
    expect(ROUTES.listAuditEvents.response.parse(log.json()).events[0]?.picture).toEqual({
      action: "allow",
      hash,
    });
  });

  test("an unknown picture is not there, and none of it can be removed or allowed", async () => {
    const server = await startServer();
    const admin = await login(server.app);
    const hash = "0".repeat(64);
    const answer = await call(server, admin, "GET", `${URL}/${hash}`);
    expect(answer.json()).toMatchObject({ code: "picture_not_found" });
    for (const mode of ["for-good", "unused"]) {
      const removed = await call(server, admin, "POST", `${ADMIN_URL}/remove`, {
        hashes: [hash],
        mode,
      });
      expect(removed.json()).toEqual({ removed: [], kept: [hash] });
    }
    expect((await call(server, admin, "POST", `${ADMIN_URL}/${hash}/allow`)).statusCode).toBe(404);
    expect((await call(server, admin, "GET", `${URL}/${"x".repeat(64)}`)).statusCode).toBe(400);
  });

  test("the picture of a deleted person stays", async () => {
    const server = await startServer();
    const admin = await login(server.app);
    const { cookie, userId } = await keyuser(server);
    const hash = await uploaded(server, cookie, files.png);
    for (const table of ["sessions", "role_assignments"])
      await server.db.execute(sql`delete from ${sql.identifier(table)} where user_id = ${userId}`);
    await server.db.execute(sql`delete from users where id = ${userId}`);
    const list = (await call(server, admin, "GET", `${ADMIN_URL}?list=all`)).json();
    expect(list.pictures).toMatchObject([{ hash, uploadedBy: null }]);
  });
});

describe("unused pictures", () => {
  test("only those that no current version names, 30 days after the last upload", async () => {
    let now = new Date();
    const server = await startServer({ deps: { now: () => now } });
    await server.app.ready();
    const admin = await login(server.app);
    const { cookie } = await keyuser(server);
    // The sign-ins are of today, the uploads of 30 days ago.
    now = new Date(now.getTime() - 30 * DAY);
    const { gif: _gif, webpAnimated: _animated, ...drawn } = files;
    const hash: Record<string, string> = {};
    for (const [name, data] of Object.entries(drawn))
      hash[name] = await uploaded(server, cookie, data);
    const named = (name: string) => `![x](picture:${hash[name]})\n`;

    const workspace = await GitWorkspace.open(server.repoPath);
    const base = { "catalog/org.c4v": 'company muster "Muster" { }\n' };
    const old = await commit(workspace, "main", null, {
      ...base,
      "catalog/alt.md": named("jpegGrey"),
    });
    // The old version of `main` alone does not count.
    await commit(workspace, "main", old, { "catalog/alt.md": named("jpeg") });
    const git = (...args: string[]) => execFileSync("git", ["-C", server.repoPath, ...args]);
    const on = async (ref: string, picture: string) => {
      const texts = { ...base, "catalog/neu.md": named(picture) };
      git("update-ref", ref, await commit(workspace, "scenario/tmp", null, texts));
      git("update-ref", "-d", "refs/heads/scenario/tmp");
    };
    await on("refs/heads/scenario/erp", "webp");
    await on("refs/heads/proposal/7", "webpAlpha");
    await on("refs/tags/snapshot/abnahme", "pngPalette");
    await on("refs/demo/main", "webpLossless");
    await on("refs/archive/proposal/3", "jpegCmyk");

    const list = async (kind: string) => {
      const answer = await call(server, admin, "GET", `${ADMIN_URL}?list=${kind}`);
      expect(answer.statusCode, `${answer.body} ${server.logs.slice(-3).join("\n")}`).toBe(200);
      return ROUTES.listPictures.response.parse(answer.json());
    };
    expect((await list("unused")).pictures).toEqual([]);
    now = new Date(now.getTime() + 15 * DAY);
    // A second upload: a draft may name it.
    await uploaded(server, cookie, files.jpegProgressive);
    now = new Date(now.getTime() + 15 * DAY);
    const unused = await list("unused");
    const names = (rows: readonly { hash: string }[]) =>
      rows.map((row) => Object.keys(hash).find((name) => hash[name] === row.hash)).sort();
    expect(names(unused.pictures)).toEqual(["jpegCmyk", "jpegGrey", "png", "pngRotated"]);
    expect(unused.store).toMatchObject({ count: 10, unused: { count: 4 } });
    const all = await list("all");
    expect(all.pictures.find((row) => row.hash === hash.jpeg)).toMatchObject({
      uses: ["catalog/alt.md"],
      useCount: 1,
    });

    // Tidying up takes the unused ones only, whatever is asked for, and refuses nothing later.
    const asked = [hash.png, hash.jpeg, hash.jpegProgressive];
    const done = await call(server, admin, "POST", `${ADMIN_URL}/remove`, {
      hashes: asked,
      mode: "unused",
    });
    expect(done.json()).toEqual({ removed: [hash.png], kept: [hash.jpeg, hash.jpegProgressive] });
    expect((await call(server, cookie, "GET", `${URL}/${hash.png}`)).statusCode).toBe(410);
    const [removed] = (await list("removed")).pictures;
    expect(removed).toMatchObject({ hash: hash.png, removed: { refused: false } });
    expect(await uploaded(server, cookie, files.png)).toBe(hash.png);
    expect((await list("removed")).total).toBe(0);
  });
});

test("a picture of an archived scenario is in use: it is there when the scenario is restored", async () => {
  const start = new Date();
  let now = start;
  const server = await startServer({ deps: { now: () => now } });
  await server.app.ready();
  const { cookie } = await sessionFor(server, [{ role: "admin" }]);
  now = new Date(start.getTime() - 40 * DAY);
  const hashes = [
    await uploaded(server, cookie, files.png),
    await uploaded(server, cookie, files.jpeg),
  ];
  now = start;
  const workspace = await GitWorkspace.open(server.repoPath);
  const main = await commit(workspace, "main", null, {
    "catalog/org.c4v": 'company muster "Muster" { }\n',
  });
  const git = (...args: string[]) => execFileSync("git", ["-C", server.repoPath, ...args]);
  const archive = async () => {
    const archived = await call(server, cookie, "POST", "/api/v1/scenarios/erp/archive");
    expect(archived.statusCode, archived.body).toBe(200);
    return archived.json();
  };
  // The same name twice: each archive has a picture of its own.
  const archives = [];
  for (const hash of hashes) {
    git("update-ref", "refs/heads/scenario/erp", main);
    await commit(workspace, "scenario/erp", main, { "catalog/a.md": `![x](picture:${hash})\n` });
    archives.push(await archive());
  }
  const unused = await call(server, cookie, "GET", `${ADMIN_URL}?list=unused`);
  expect(ROUTES.listPictures.response.parse(unused.json()).pictures).toEqual([]);
  const tidied = await call(server, cookie, "POST", `${ADMIN_URL}/remove`, {
    hashes,
    mode: "unused",
  });
  expect(tidied.json()).toEqual({ removed: [], kept: hashes });

  const [{ archiveRef, commit: expectedCommit }] = archives;
  const restored = await call(server, cookie, "POST", "/api/v1/scenarios/erp/restore", {
    archiveRef,
    expectedCommit,
  });
  expect(restored.statusCode, restored.body).toBeLessThan(300);
  expect((await call(server, cookie, "GET", `${URL}/${hashes[0]}`)).statusCode).toBe(200);
});

describe("the archive of a version's documents", () => {
  test("more than one zip file holds is refused before the first byte", async () => {
    const server = await startServer();
    await server.app.ready();
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    const hashes = [
      await uploaded(server, cookie, files.png),
      await uploaded(server, cookie, files.jpeg),
    ];
    // Two pictures as large as the column can say.
    await server.db.update(pictures).set({ bytes: 2 ** 31 - 1 });
    await commit(await GitWorkspace.open(server.repoPath), "main", null, {
      "catalog/org.c4v": 'company muster "Muster" { }\n',
      "catalog/a.md": hashes.map((hash) => `![x](picture:${hash})\n`).join(""),
    });
    const answer = await call(server, cookie, "GET", "/api/v1/refs/main/documents/archive");
    expect(answer.statusCode, answer.body).toBe(413);
    expect(answer.json()).toMatchObject({ code: "payload_too_large" });
  });

  test("HEAD reads no picture, GET reads each", async () => {
    const hash = "a".repeat(64);
    let reads = 0;
    const app = Fastify();
    registerPictureRoutes(app, {
      limits: { maxBytes: 1, maxTotalBytes: 1 },
      models: {
        resolve: async () => "1".repeat(40),
        readDocuments: async () => [],
        committedAt: async () => new Date(0),
        documentTexts: async function* () {
          yield { path: "catalog/a.md", text: `![x](picture:${hash})` };
        },
      } as never,
      pictures: {
        describe: async () => new Map([[hash, { type: "image/png", bytes: 1, removed: false }]]),
        read: async () => {
          reads++;
          return { state: "stored", type: "image/png", content: new Uint8Array(1) };
        },
      } as never,
    });
    const url = "/api/v1/refs/main/documents/archive";
    expect((await app.inject({ method: "HEAD", url })).statusCode).toBe(200);
    await new Promise((resolve) => setImmediate(resolve));
    expect(reads).toBe(0);
    expect((await app.inject({ url })).rawPayload.length).toBeGreaterThan(100);
    expect(reads).toBe(1);
    await app.close();
  });

  test("names what it leaves out: an unreadable text and the second of two case twins", async () => {
    const server = await startServer();
    await server.app.ready();
    const parts = [
      "commit refs/heads/main\ncommitter J <j@example.invalid> 1767225600 +0000\ndata 1\nx\n",
    ].map((part) => Buffer.from(part));
    for (const [path, text] of [
      ["catalog/Pruefung.md", Buffer.from("eins")],
      ["catalog/latin1.md", Buffer.from("Schlüssel", "latin1")],
      ["catalog/pruefung.md", Buffer.from("zwei")],
    ] as const)
      parts.push(
        Buffer.from(`M 100644 inline ${path}\ndata ${text.length}\n`),
        text,
        Buffer.from("\n"),
      );
    parts.push(Buffer.from("\ndone\n"));
    execFileSync(
      "git",
      ["-C", server.repoPath, "-c", "core.ignorecase=false", "fast-import", "--quiet", "--done"],
      {
        input: Buffer.concat(parts),
      },
    );
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const zip = (
      await call(server, expert.cookie, "GET", "/api/v1/refs/main/documents/archive?locale=de")
    ).rawPayload;
    const entries = readZipDirectory(zip);
    expect(entries.map(({ name }) => name)).toEqual(["catalog/Pruefung.md", "left-out.txt"]);
    const note = Buffer.from(inflateZipEntry(zip, entries[1] as never)).toString();
    expect(note).toMatch(/^Diese Dateien fehlen im Archiv/);
    expect(note).toContain("\n\ncatalog/latin1.md\ncatalog/pruefung.md\n");
  });

  test("holds the texts with working links, a shared picture once, and names a removed one", async () => {
    const server = await startServer();
    const admin = await login(server.app);
    const { cookie } = await keyuser(server);
    const png = await uploaded(server, cookie, files.png);
    const jpeg = await uploaded(server, cookie, files.jpeg);
    const gone = await uploaded(server, cookie, files.webp);
    const never = "f".repeat(64);
    await call(server, admin, "POST", `${ADMIN_URL}/remove`, { hashes: [gone], mode: "for-good" });
    const workspace = await GitWorkspace.open(server.repoPath);
    const text = "departments/einkauf/texte/bestellen – prüfen.md";
    await commit(workspace, "main", null, {
      "catalog/org.c4v": 'company muster "Muster" { }\n',
      "catalog/erp.md": `# ERP\n\n![Maske](picture:${png} "Titel")\n`,
      [text]: `![a](picture:${png}) ![b](picture:${jpeg})\n\n![Kundin [1]](picture:${gone}) ![](picture:${never})\n\n\`![c](picture:${png})\`\n`,
    });
    const url = "/api/v1/refs/main/documents/archive";
    expect((await call(server, cookie, "GET", url)).statusCode).toBe(403);
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const answer = await call(server, expert.cookie, "GET", `${url}?locale=en`);
    expect(answer.statusCode).toBe(200);
    expect(answer.headers).toMatchObject({
      "content-type": "application/zip",
      "content-disposition": 'attachment; filename="c4visual-documents-main.zip"',
    });
    const zip = answer.rawPayload;
    const entries = new Map<string, Buffer>();
    for (const entry of readZipDirectory(zip))
      entries.set(entry.name, Buffer.from(inflateZipEntry(zip, entry)));
    expect([...entries.keys()].sort()).toEqual(
      ["catalog/erp.md", text, `pictures/${jpeg}.jpg`, `pictures/${png}.png`].sort(),
    );
    expect(entries.get("catalog/erp.md")?.toString()).toBe(
      `# ERP\n\n![Maske](../pictures/${png}.png "Titel")\n`,
    );
    expect(entries.get(text)?.toString()).toBe(
      `![a](../../../pictures/${png}.png) ![b](../../../pictures/${jpeg}.jpg)\n\n` +
        `*[Picture removed: Kundin [1]]* *[Picture missing]*\n\n\`![c](picture:${png})\`\n`,
    );
    const stored = await call(server, cookie, "GET", `${URL}/${png}`);
    expect(entries.get(`pictures/${png}.png`)?.equals(stored.rawPayload)).toBe(true);

    const german = await call(server, expert.cookie, "GET", `${url}?locale=de`);
    const [first] = readZipDirectory(german.rawPayload).filter(({ name }) => name === text);
    expect(Buffer.from(inflateZipEntry(german.rawPayload, first as never)).toString()).toContain(
      "*[Bild entfernt: Kundin [1]]* *[Bild fehlt]*",
    );
    const head = await server.app.inject({
      method: "HEAD",
      url,
      headers: { cookie: expert.cookie },
    });
    expect(head.statusCode).toBe(200);
    expect(head.headers["content-type"]).toBe("application/zip");
    expect(head.rawPayload).toHaveLength(0);
    // Its size is not known, and it is not 0.
    expect(head.headers["content-length"]).toBeUndefined();
    const missing = await call(
      server,
      expert.cookie,
      "GET",
      "/api/v1/refs/scenario%2Fx/documents/archive",
    );
    expect(missing.json()).toMatchObject({ code: "ref_not_found" });
  });
});

describe("two purposes", () => {
  // The next purpose brings its own migration; until then the table knows only `document`.
  const OTHER = "other" as PicturePurpose;
  const ROOM = 1024 * 1024;

  async function twoShelves() {
    const server = await startServer();
    await server.db.execute(
      sql`alter table pictures drop constraint if exists pictures_purpose_check`,
    );
    const { userId } = await keyuser(server);
    const uses = { document: new Map<string, string[]>(), other: new Map<string, string[]>() };
    const shelves = {
      document: { maxTotalBytes: ROOM, uses: async () => uses.document },
      other: { maxTotalBytes: ROOM, uses: async () => uses.other },
    };
    let now = new Date();
    const store = new PictureService({
      db: server.db,
      maxBytes: ROOM,
      shelves,
      recordAudit: async () => {},
      log: { info: () => {}, error: () => {} },
      now: () => now,
    });
    const person = { userId } as Principal;
    return {
      store,
      shelves,
      uses,
      later: (days: number) => {
        now = new Date(now.getTime() + days * DAY);
      },
      add: (data: string, purpose?: PicturePurpose) =>
        store.add(person, Buffer.from(data, "base64"), purpose),
      listed: async (list: PictureListKind, purpose?: PicturePurpose) => {
        const { pictures: rows, store: part } = await store.list({ list }, purpose);
        return { hashes: rows.map(({ hash }) => hash), part };
      },
      remove: (mode: "for-good" | "unused", hashes: string[], purpose?: PicturePurpose) =>
        store.remove(person, "rest", { mode, hashes }, purpose),
      allow: (hash: string, purpose?: PicturePurpose) => store.allow(person, "rest", hash, purpose),
    };
  }

  test("each has its own total and list", async () => {
    const { shelves, add, listed } = await twoShelves();
    const own = await add(files.png);
    const foreign = await add(files.webp, OTHER);
    shelves.document.maxTotalBytes = own.bytes;
    // Full for the documents, and there is room for the other one.
    await expect(add(files.jpeg)).rejects.toMatchObject({
      code: "picture_store_full",
      details: { maxTotalBytes: own.bytes },
    });
    const { hash: second } = await add(files.jpeg, OTHER);
    expect(await listed("all")).toEqual({
      hashes: [own.hash],
      part: {
        count: 1,
        bytes: own.bytes,
        maxTotalBytes: own.bytes,
        maxPictureBytes: ROOM,
        unused: { count: 0, bytes: 0 },
      },
    });
    const other = await listed("all", OTHER);
    expect(other.hashes.sort()).toEqual([foreign.hash, second].sort());
    expect(other.part).toMatchObject({ count: 2, maxTotalBytes: ROOM });
  });

  test("removing and allowing stay on their own shelf", async () => {
    const { later, add, listed, remove, allow } = await twoShelves();
    const { hash: own } = await add(files.png);
    const { hash: foreign } = await add(files.webp, OTHER);
    later(30);
    expect((await listed("unused")).hashes).toEqual([own]);
    expect(await remove("for-good", [foreign])).toEqual({ removed: [], kept: [foreign] });
    expect(await remove("unused", [own, foreign])).toEqual({ removed: [own], kept: [foreign] });
    expect(await remove("for-good", [own, foreign], OTHER)).toEqual({
      removed: [foreign],
      kept: [own],
    });
    expect((await listed("removed")).hashes).toEqual([own]);
    expect((await listed("removed", OTHER)).hashes).toEqual([foreign]);
    // Removed for good is refused for both, and allowed again from its own list.
    await expect(add(files.webp)).rejects.toMatchObject({ code: "picture_refused" });
    await expect(allow(foreign)).rejects.toMatchObject({ code: "picture_not_found" });
    await allow(foreign, OTHER);
    expect((await add(files.webp, OTHER)).hash).toBe(foreign);
  });

  test("a picture that any text shows is in use", async () => {
    const { uses, later, add, listed, remove } = await twoShelves();
    const { hash: own } = await add(files.png);
    const { hash: foreign } = await add(files.webp, OTHER);
    uses.other.set(own, ["page"]);
    uses.document.set(foreign, ["catalog/a.md"]);
    later(30);
    expect((await listed("unused")).hashes).toEqual([]);
    expect((await listed("unused", OTHER)).hashes).toEqual([]);
    expect(await remove("unused", [own])).toEqual({ removed: [], kept: [own] });
    expect(await remove("unused", [foreign], OTHER)).toEqual({ removed: [], kept: [foreign] });
  });

  test("the documents take over what is stored for something else, under their own limit", async () => {
    const { store, shelves, add, listed } = await twoShelves();
    const { hash, bytes } = await add(files.png, OTHER);
    shelves.document.maxTotalBytes = bytes - 1;
    await expect(add(files.png)).rejects.toMatchObject({ code: "picture_store_full" });
    expect((await listed("all", OTHER)).hashes).toEqual([hash]);
    // Room for exactly this one: what the other shelf holds does not count.
    shelves.document.maxTotalBytes = bytes;
    await add(files.png);
    expect((await listed("all", OTHER)).part).toMatchObject({ count: 0, bytes: 0 });
    // It stays theirs when it comes in for something else again.
    await add(files.png, OTHER);
    expect(await listed("all")).toMatchObject({ hashes: [hash], part: { count: 1, bytes } });
    expect(await store.read(hash)).toMatchObject({ state: "stored" });
  });
});
