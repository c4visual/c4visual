// Word files on their way to becoming documents (ADR-0049): who sees an import, what of it is kept and
// until when, and that nothing reaches the picture store before the import is saved.
import { ROUTES, WORD_IMPORT_LIMITS, type WordImportFileText } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { importFixture } from "../../../packages/import/test/import-fixtures.ts";
import {
  drawing,
  p,
  r,
  type WordInput,
  wordFile,
} from "../../../packages/import/test/word-fixtures.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import {
  auditEvents,
  pictures,
  users,
  wordImportFiles,
  wordImportPictures,
  wordImports,
} from "../src/db/schema.ts";
import { ApiProblem } from "../src/errors.ts";
import * as files from "./fixtures/pictures.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";

const startServer = useTestServer({ warm: true });
const URL = "/api/v1/word-imports";
const HOUR = 60 * 60 * 1000;

function call(
  server: TestServer,
  cookie: string,
  method: "GET" | "POST" | "DELETE",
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

const keyuser = (server: TestServer) =>
  sessionFor(server, [{ role: "keyuser", department: "einkauf" }]);

/** A Word file with a photo and a drawing, whose places in the text say which is which. */
const WITH_PICTURES: WordInput = {
  body:
    p("Bestellung anlegen") +
    p(drawing("foto", { alt: "Foto" })) +
    p(r("Maske: ") + drawing("maske")),
  links: { foto: ["image", "media/foto.jpg"], maske: ["image", "media/maske.png"] },
  parts: {
    "word/media/foto.jpg": new Uint8Array(Buffer.from(files.jpeg, "base64")),
    "word/media/maske.png": new Uint8Array(Buffer.from(files.png, "base64")),
  },
};

const body = (input: WordInput | Uint8Array, name = "Bestellung.docx") => ({
  name,
  data: Buffer.from(input instanceof Uint8Array ? input : wordFile(input)).toString("base64"),
});

async function opened(server: TestServer, cookie: string): Promise<string> {
  const response = await call(server, cookie, "POST", URL);
  expect(response.statusCode, response.body).toBe(201);
  return ROUTES.createWordImport.response.parse(response.json()).id;
}

async function added(
  server: TestServer,
  cookie: string,
  id: string,
  input: WordInput = WITH_PICTURES,
  name?: string,
): Promise<WordImportFileText> {
  const response = await call(server, cookie, "POST", `${URL}/${id}/files`, body(input, name));
  expect(response.statusCode, response.body).toBe(201);
  return ROUTES.addWordImportFile.response.parse(response.json());
}

/** What the database holds of all imports, and of the picture store. */
async function kept({ db }: TestServer) {
  return {
    imports: await db.$count(wordImports),
    files: await db.$count(wordImportFiles),
    importPictures: await db.$count(wordImportPictures),
    stored: await db.$count(pictures),
  };
}

const NOTHING = { imports: 0, files: 0, importPictures: 0, stored: 0 };

describe("one person's import", () => {
  test("a password in a link's address is not stored, and a page of an older version still reads the answer", async () => {
    const server = await startServer();
    const { cookie, userId } = await keyuser(server);
    const id = await opened(server, cookie);
    const link = `<w:hyperlink r:id="a">${r("Portal")}</w:hyperlink>`;
    const links = { a: ["hyperlink", "https://erika:geheim@example.com/x"] } as const;
    const file = await added(server, cookie, id, { body: p(link), links });
    // Beside `lost`, whose kinds an open page of 0.6.2 has as a closed list.
    const losses = { lost: [], laterLost: [{ kind: "link_sign_in", count: 1 }] };
    expect(file).toMatchObject({ markdown: "[Portal](https://example.com/x)\n", ...losses });
    const one = await call(server, cookie, "GET", `${URL}/${id}/files/${file.id}`);
    expect(one.json()).toMatchObject(losses);
    const all = await call(server, cookie, "GET", `${URL}/${id}`);
    expect(all.json().files).toMatchObject([losses]);
    const [stored] = await server.db.select().from(wordImportFiles);
    expect(stored).toMatchObject({ lost: [{ kind: "link_sign_in", count: 1 }] });
    expect(stored?.markdown).not.toContain("geheim");
    await server.app.wordImports.save({ userId }, id, async ({ take }) => {
      expect(await take([file.id])).toMatchObject([losses]);
    });
  });

  test("a KeyUser brings in a file and gets its text, its cleaned pictures and the file back", async () => {
    const server = await startServer();
    const { cookie } = await keyuser(server);
    const id = await opened(server, cookie);
    const file = await added(server, cookie, id, WITH_PICTURES, "Übung „neu“.docx");
    const [photo, mask] = file.pictures;
    expect(photo).toMatchObject({ type: "image/jpeg", width: 16, height: 24 });
    expect(mask).toMatchObject({ type: "image/png", width: 24, height: 16 });
    expect(file).toMatchObject({
      name: "Übung „neu“.docx",
      markdown: `Bestellung anlegen\n\n![Foto](picture:${photo?.hash})\n\nMaske: ![](picture:${mask?.hash})\n`,
      lost: [],
    });

    const { markdown, ...summary } = file;
    const all = ROUTES.wordImport.response.parse(
      (await call(server, cookie, "GET", `${URL}/${id}`)).json(),
    );
    expect(all.files).toEqual([summary]);
    const one = await call(server, cookie, "GET", `${URL}/${id}/files/${file.id}`);
    expect(one.json()).toEqual({ ...summary, markdown });

    const picture = await call(server, cookie, "GET", `${URL}/${id}/pictures/${photo?.hash}`);
    expect(picture.statusCode).toBe(200);
    expect(picture.headers).toMatchObject({
      "content-type": "image/jpeg",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    });
    expect(picture.headers["content-security-policy"]).toContain("sandbox");
    expect(picture.rawPayload).toHaveLength(photo?.bytes ?? 0);
    // Without the place and the device the photo came with.
    expect(picture.rawPayload.toString("latin1")).not.toContain("Geheim");

    const original = await call(server, cookie, "GET", `${URL}/${id}/files/${file.id}/original`);
    expect(original.rawPayload.equals(wordFile(WITH_PICTURES))).toBe(true);
    expect(original.headers["content-disposition"]).toBe(
      "attachment; filename=\"_bung__neu_.docx\"; filename*=UTF-8''%C3%9Cbung%20%E2%80%9Eneu%E2%80%9C.docx",
    );
    // Nothing of it is in the picture store, and the log names neither the file nor its text.
    expect(await kept(server)).toEqual({ imports: 1, files: 1, importPictures: 2, stored: 0 });
    expect(server.logs.join("")).not.toMatch(/bung|Bestellung/);
  });

  test("for everyone else it does not exist, an admin included", async () => {
    const server = await startServer();
    const { cookie } = await keyuser(server);
    const id = await opened(server, cookie);
    const {
      id: file,
      pictures: [picture],
    } = await added(server, cookie, id);
    const paths = [
      ["GET", ""],
      ["GET", `/files/${file}`],
      ["GET", `/files/${file}/original`],
      ["GET", `/pictures/${picture?.hash}`],
      ["POST", "/files"],
      ["DELETE", ""],
    ] as const;
    for (const other of [await keyuser(server), await sessionFor(server, [{ role: "admin" }])])
      for (const [method, path] of paths) {
        const payload = method === "POST" ? body(WITH_PICTURES) : undefined;
        const answer = await call(server, other.cookie, method, `${URL}/${id}${path}`, payload);
        expect(answer.statusCode, `${method} ${path}`).toBe(404);
        expect(answer.json()).toMatchObject({ code: "word_import_not_found" });
      }
    // Nor through another import of the same person.
    const second = await opened(server, cookie);
    for (const path of [`/files/${file}`, `/files/${file}/original`, `/pictures/${picture?.hash}`])
      expect((await call(server, cookie, "GET", `${URL}/${second}${path}`)).statusCode).toBe(404);
    expect((await call(server, cookie, "GET", `${URL}/${id}`)).statusCode).toBe(200);
  });

  test("a viewer, a stranger and an API token open none; an Expert and an admin do", async () => {
    const server = await startServer();
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    expect((await call(server, viewer.cookie, "POST", URL)).statusCode).toBe(403);
    expect((await server.app.inject({ method: "POST", url: URL })).statusCode).toBe(401);
    const { cookie, userId } = await keyuser(server);
    const id = await opened(server, cookie);
    const { token } = await createApiToken(server.db, {
      userId,
      name: "t",
      scopes: ["read", "propose"],
      expiresInDays: 1,
    });
    const headers = { authorization: `Bearer ${token}` };
    for (const [method, url] of [
      ["POST", URL],
      ["GET", `${URL}/${id}`],
    ] as const)
      expect((await server.app.inject({ method, url, headers })).json()).toMatchObject({
        code: "session_required",
      });
    for (const role of ["expert", "admin"] as const)
      await opened(server, (await sessionFor(server, [{ role }])).cookie);
  });
});

describe("files that are refused", () => {
  test("say why, and nothing of them is kept", async () => {
    const server = await startServer({ config: { upload: { maxBytes: 200_000, maxFiles: 5 } } });
    const { cookie } = await keyuser(server);
    const id = await opened(server, cookie);
    // A page need not read a file that is larger.
    expect((await call(server, cookie, "POST", URL)).json()).toMatchObject({
      maxFileBytes: 200_000,
    });
    const refused = async (data: Uint8Array) => {
      const answer = await call(server, cookie, "POST", `${URL}/${id}/files`, body(data));
      return [answer.statusCode, answer.json().code, answer.json().details];
    };
    for (const [data, reason] of [
      [importFixture("word-97.doc"), "old_format"],
      [importFixture("word-encrypted.docx"), "encrypted"],
      [importFixture("excel.xlsx"), "not_word"],
      [importFixture("word.docx").subarray(0, 20_000), "damaged"],
      [wordFile({ body: p("x"), parts: { "word/vbaProject.bin": "x" } }), "macros"],
      [wordFile({ body: "" }), "empty"],
      [
        wordFile({ body: p("x"), parts: { "word/leer.bin": new Uint8Array(2_000_000) } }),
        "unpacked_too_large",
      ],
      [wordFile({ body: p("x".repeat(1024 * 1024)) }), "text_too_long"],
    ] as const)
      expect(await refused(data), reason).toEqual([422, "invalid_word_file", { reason }]);
    expect(await refused(new Uint8Array(200_001))).toEqual([
      413,
      "payload_too_large",
      { limit: "maxBytes", maxBytes: 200_000, maxFiles: 5 },
    ]);
    expect(await kept(server)).toEqual({ ...NOTHING, imports: 2 });
  });

  test("while too many others are read, the answer says to try again", async () => {
    const readWord = async () => {
      throw new ApiProblem("service_unavailable", "The reader of imported files is unavailable", {
        dependency: "import_reader",
        reason: "overloaded",
        retryable: true,
      });
    };
    const server = await startServer({ deps: { readWord } });
    const { cookie } = await keyuser(server);
    const id = await opened(server, cookie);
    const answer = await call(server, cookie, "POST", `${URL}/${id}/files`, body({ body: p("x") }));
    expect([answer.statusCode, answer.json().code, answer.json().details]).toEqual([
      503,
      "service_unavailable",
      { dependency: "import_reader", reason: "overloaded", retryable: true },
    ]);
  });

  test("a name that is none", async () => {
    const server = await startServer();
    const { cookie } = await keyuser(server);
    const id = await opened(server, cookie);
    for (const name of ["", "a\u0000b", "x".repeat(256)]) {
      const payload = { ...body({ body: p("x") }), name };
      const answer = await call(server, cookie, "POST", `${URL}/${id}/files`, payload);
      expect(answer.statusCode).toBe(400);
    }
  });

  test("more than an import, or all of them, may hold", async () => {
    const small = {
      files: 2,
      bytes: 1_000_000,
      personBytes: 2_000_000,
      totalBytes: 2_000_000,
      open: 3,
    };
    const text = { body: p("x") };
    const size = wordFile(text).byteLength + 2;
    for (const [limits, details] of [
      [small, { limit: "files", max: 2 }],
      [
        { ...small, files: 9, bytes: 2.5 * size },
        { limit: "bytes", max: 2.5 * size },
      ],
      [
        { ...small, files: 9, personBytes: 2.5 * size },
        { limit: "person", max: 2.5 * size },
      ],
      [
        { ...small, files: 9, totalBytes: 2.5 * size },
        { limit: "total", max: 2.5 * size },
      ],
    ] as const) {
      const server = await startServer({ deps: { wordImportLimits: limits } });
      const { cookie } = await keyuser(server);
      const id = await opened(server, cookie);
      await added(server, cookie, id, text);
      await added(server, cookie, id, text);
      const answer = await call(server, cookie, "POST", `${URL}/${id}/files`, body(text));
      expect(answer.statusCode).toBe(409);
      expect(answer.json()).toMatchObject({ code: "word_import_full", details });
      expect(await server.db.$count(wordImportFiles)).toBe(2);
      if (details.limit !== "total" && details.limit !== "person") continue;
      // A second import of the same person takes none either; one of another person only when all are full.
      const again = await opened(server, cookie);
      const more = await call(server, cookie, "POST", `${URL}/${again}/files`, body(text));
      expect(more.json()).toMatchObject({ details });
      const other = await keyuser(server);
      const second = await opened(server, other.cookie);
      const theirs = await call(server, other.cookie, "POST", `${URL}/${second}/files`, body(text));
      if (details.limit === "total") expect(theirs.json()).toMatchObject({ details });
      else expect(theirs.statusCode).toBe(201);
    }
  });
});

describe("what is kept, and how long", () => {
  test("discarding deletes everything, and no picture ever was in the store", async () => {
    const server = await startServer();
    const { cookie } = await keyuser(server);
    const id = await opened(server, cookie);
    const {
      pictures: [picture],
    } = await added(server, cookie, id);
    expect(await kept(server)).toMatchObject({ files: 1, importPictures: 2, stored: 0 });
    expect((await call(server, cookie, "DELETE", `${URL}/${id}`)).statusCode).toBe(204);
    expect(await kept(server)).toEqual(NOTHING);
    for (const url of [`${URL}/${id}`, `${URL}/${id}/pictures/${picture?.hash}`])
      expect((await call(server, cookie, "GET", url)).statusCode).toBe(404);
    expect(
      (await call(server, cookie, "GET", `/api/v1/pictures/${picture?.hash}`)).json(),
    ).toMatchObject({ code: "picture_not_found" });
  });

  test("after 24 hours at the latest it is deleted, and before that it can no longer be read", async () => {
    let now = Date.parse("2026-12-26T08:00:00Z");
    const server = await startServer({ deps: { now: () => new Date(now) } });
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    const id = await opened(server, cookie);
    await added(server, cookie, id);
    const { expiresAt } = (await call(server, cookie, "GET", `${URL}/${id}`)).json();
    const over = Date.parse(expiresAt);
    // The prune comes every half hour: even one that just missed it is in time.
    expect(over + HOUR / 2 - now).toBeLessThan(WORD_IMPORT_LIMITS.hours * HOUR);
    now = over - 1;
    expect(await server.app.wordImports.prune()).toBe(0);
    const { userId } =
      (await server.db.select({ userId: wordImports.createdBy }).from(wordImports))[0] ?? {};
    now = over;
    await expect(server.app.wordImports.get({ userId: userId ?? "" }, id)).rejects.toMatchObject({
      code: "word_import_not_found",
    });
    expect(await server.app.wordImports.prune()).toBe(1);
    expect(await kept(server)).toEqual(NOTHING);
  });

  test("a start after a long stop deletes what is over", async () => {
    const database = await startServer.newDatabase();
    const first = await startServer({ database });
    const { userId } = await keyuser(first);
    const old = new Date("2026-01-01T00:00:00Z");
    await database.db
      .insert(wordImports)
      .values({ createdBy: userId, createdAt: old, expiresAt: old });
    const second = await startServer({ database });
    await second.app.ready();
    expect(await kept(second)).toEqual(NOTHING);
  });

  test("a fourth import discards the person's oldest, and it goes with the person", async () => {
    let now = Date.now();
    const server = await startServer({ deps: { now: () => new Date(now++) } });
    const [one, two] = [await keyuser(server), await keyuser(server)];
    const others = await opened(server, two.cookie);
    const ids: string[] = [];
    for (let count = 0; count <= WORD_IMPORT_LIMITS.open; count++)
      ids.push(await opened(server, one.cookie));
    const left = (await server.db.select({ id: wordImports.id }).from(wordImports)).map(
      ({ id }) => id,
    );
    expect(left.sort()).toEqual([others, ...ids.slice(1)].sort());
    await server.db.delete(users).where(eq(users.id, one.userId));
    expect(await kept(server)).toMatchObject({ imports: 1 });
  });
});

describe("saving", () => {
  test("puts the pictures into the store, hands over the texts and deletes the rest", async () => {
    const server = await startServer();
    const { cookie, userId } = await keyuser(server);
    const id = await opened(server, cookie);
    const one = await added(server, cookie, id);
    const two = await added(server, cookie, id, { body: p("Nur Text") }, "Zwei.docx");
    const saved = await server.app.wordImports.save({ userId }, id, async (save) => {
      expect(save.files).toEqual([one, two]);
      expect(await save.take([one.id])).toEqual([one]);
      // Already there: what is written now names them.
      expect(await server.db.$count(pictures)).toBe(2);
      await save.done([one.id]);
      return "geschrieben";
    });
    expect(saved).toBe("geschrieben");
    // The other file is still to be saved, and only its room counts.
    expect(await kept(server)).toEqual({ imports: 1, files: 1, importPictures: 0, stored: 2 });
    const [row] = await server.db.select({ bytes: wordImports.bytes }).from(wordImports);
    expect(row?.bytes).toBe(two.bytes + Buffer.byteLength(two.markdown));
    await server.app.wordImports.save({ userId }, id, ({ done }) => done([two.id]));
    expect(await kept(server)).toEqual({ ...NOTHING, stored: 2 });
    for (const { hash, bytes, type } of one.pictures) {
      const picture = await call(server, cookie, "GET", `/api/v1/pictures/${hash}`);
      expect(picture.headers["content-type"]).toBe(type);
      expect(picture.rawPayload).toHaveLength(bytes);
    }
    await expect(
      server.app.wordImports.save({ userId }, id, async () => "zweimal"),
    ).rejects.toMatchObject({ code: "word_import_not_found" });
  });

  test("a picture an admin removed for good is left out and listed, whenever that was", async () => {
    const server = await startServer();
    const { cookie, userId } = await keyuser(server);
    const admin = await sessionFor(server, [{ role: "admin" }]);
    const removed = async (data: string) => {
      const upload = await call(server, cookie, "POST", "/api/v1/pictures", { data });
      const { hash } = upload.json();
      const payload = { hashes: [hash], mode: "for-good" };
      await call(server, admin.cookie, "POST", "/api/v1/admin/pictures/remove", payload);
      return hash;
    };
    await removed(files.jpeg);
    const id = await opened(server, cookie);
    const file = await added(server, cookie, id);
    const [mask] = file.pictures;
    expect(file.pictures).toHaveLength(1);
    expect(file.markdown).toBe(`Bestellung anlegen\n\nMaske: ![](picture:${mask?.hash})\n`);
    expect(file.lost).toEqual([{ kind: "picture_removed", count: 1 }]);
    expect(await server.db.$count(wordImportPictures)).toBe(1);

    // The other one goes between reading and saving.
    expect(await removed(files.png)).toBe(mask?.hash);
    await server.app.wordImports.save({ userId }, id, async ({ take }) => {
      const [text] = await take([file.id]);
      expect(text).toMatchObject({
        markdown: "Bestellung anlegen\n\nMaske:\n",
        pictures: [],
        lost: [{ kind: "picture_removed", count: 2 }],
      });
    });
    const stored = await server.db.select({ content: pictures.content }).from(pictures);
    expect(stored).toEqual([{ content: null }, { content: null }]);
  });

  test("a file that was nothing but such a picture is refused, and the import keeps it", async () => {
    const server = await startServer();
    const { cookie, userId } = await keyuser(server);
    const admin = await sessionFor(server, [{ role: "admin" }]);
    const id = await opened(server, cookie);
    const scan = await added(server, cookie, id, {
      body: p(drawing("foto")),
      links: { foto: ["image", "media/foto.jpg"] },
      parts: { "word/media/foto.jpg": new Uint8Array(Buffer.from(files.jpeg, "base64")) },
    });
    const { hash } = (
      await call(server, cookie, "POST", "/api/v1/pictures", { data: files.jpeg })
    ).json();
    expect(scan.markdown).toBe(`![](picture:${hash})\n`);
    await call(server, admin.cookie, "POST", "/api/v1/admin/pictures/remove", {
      hashes: [hash],
      mode: "for-good",
    });
    await expect(
      server.app.wordImports.save({ userId }, id, ({ take }) => take([scan.id])),
    ).rejects.toMatchObject({ code: "invalid_word_file", details: { reason: "empty" } });
    expect(await kept(server)).toMatchObject({ imports: 1, files: 1 });
  });

  test("a picture that two files show is there once and stays until the last of them goes", async () => {
    const server = await startServer();
    const { cookie, userId } = await keyuser(server);
    const id = await opened(server, cookie);
    const one = await added(server, cookie, id);
    const photo = one.pictures[0];
    const two = await added(
      server,
      cookie,
      id,
      {
        body: p("Prüfen") + p(drawing("logo", { alt: "Logo" })),
        links: { logo: ["image", "media/logo.jpg"] },
        parts: { "word/media/logo.jpg": new Uint8Array(Buffer.from(files.jpeg, "base64")) },
      },
      "Zwei.docx",
    );
    if (photo === undefined) throw new Error("no picture");
    expect(two.pictures).toEqual([photo]);
    const held = async () => {
      const [row] = await server.db.select({ bytes: wordImports.bytes }).from(wordImports);
      const rows = await server.db
        .select({ hash: wordImportPictures.hash })
        .from(wordImportPictures);
      return { bytes: row?.bytes, pictures: rows.map(({ hash }) => hash).sort() };
    };
    const bytesOf = (file: WordImportFileText) => file.bytes + Buffer.byteLength(file.markdown);
    const all = one.pictures.reduce((sum, { bytes }) => sum + bytes, 0);
    // Its bytes count once.
    expect(await held()).toEqual({
      bytes: bytesOf(one) + bytesOf(two) + all,
      pictures: one.pictures.map(({ hash }) => hash).sort(),
    });

    await server.app.wordImports.save({ userId }, id, ({ done }) => done([one.id]));
    expect(await held()).toEqual({ bytes: bytesOf(two) + photo.bytes, pictures: [photo.hash] });
    // The first file never put it into the store, so the second one must still bring it.
    expect(await kept(server)).toMatchObject({ files: 1, stored: 0 });
    await server.app.wordImports.save({ userId }, id, async ({ take }) => {
      expect(await take([two.id])).toEqual([two]);
    });
    const stored = await call(server, cookie, "GET", `/api/v1/pictures/${photo.hash}`);
    expect([stored.statusCode, stored.rawPayload.length]).toEqual([200, photo.bytes]);

    // Another file, so that the import outlives the last one that shows it.
    const rest = await added(server, cookie, id, { body: p("Nur Text") }, "Drei.docx");
    const removed = await call(server, cookie, "DELETE", `${URL}/${id}/files/${two.id}`);
    expect(removed.statusCode, removed.body).toBe(204);
    expect(await held()).toEqual({ bytes: bytesOf(rest), pictures: [] });
  });

  test("one that fails keeps the import, and a full store takes none of its pictures", async () => {
    const maxTotalBytes = Buffer.from(files.jpeg, "base64").length;
    const server = await startServer({
      config: { pictures: { maxBytes: 1024 * 1024, maxTotalBytes } },
    });
    const { cookie, userId } = await keyuser(server);
    const id = await opened(server, cookie);
    await added(server, cookie, id);
    let written = 0;
    const write = async () => void written++;
    const save = server.app.wordImports.save({ userId }, id, async ({ files: all, take }) => {
      await take(all.map((file) => file.id));
      written++;
    });
    // The first picture would fit alone.
    await expect(save).rejects.toMatchObject({ code: "picture_store_full" });
    expect(written).toBe(0);
    expect(await kept(server)).toEqual({ imports: 1, files: 1, importPictures: 2, stored: 0 });

    const text = await opened(server, cookie);
    const kept1 = await added(server, cookie, text, { body: p("x") });
    const failing = server.app.wordImports.save({ userId }, text, async () => {
      // While it is saved it is neither saved again nor discarded.
      await expect(server.app.wordImports.save({ userId }, text, write)).rejects.toMatchObject({
        code: "conflict",
      });
      expect((await call(server, cookie, "DELETE", `${URL}/${text}`)).statusCode).toBe(409);
      const file = `${URL}/${text}/files/${kept1.id}`;
      expect((await call(server, cookie, "DELETE", file)).statusCode).toBe(409);
      throw new Error("no proposal");
    });
    await expect(failing).rejects.toThrow("no proposal");
    expect(await kept(server)).toMatchObject({ imports: 2, files: 2 });
    await server.app.wordImports.save({ userId }, text, write);
    expect(written).toBe(1);
  });

  test("a picture that is gone from the import stops the save: a text never names one that is missing", async () => {
    const server = await startServer();
    const { cookie, userId } = await keyuser(server);
    const id = await opened(server, cookie);
    const file = await added(server, cookie, id);
    const mask = file.pictures[1]?.hash as string;
    const save = server.app.wordImports.save({ userId }, id, async ({ take }) => {
      await server.db.delete(wordImportPictures).where(eq(wordImportPictures.hash, mask));
      return take([file.id]);
    });
    await expect(save).rejects.toThrow("a picture of the import is gone");
    // Nor when it was gone before the save.
    const again = server.app.wordImports.save({ userId }, id, ({ take }) => take([file.id]));
    await expect(again).rejects.toThrow("a picture of the import is gone");
    expect(await kept(server)).toEqual({ imports: 1, files: 1, importPictures: 1, stored: 0 });
  });

  test("another person cannot save it", async () => {
    const server = await startServer();
    const { cookie } = await keyuser(server);
    const id = await opened(server, cookie);
    const other = await keyuser(server);
    await expect(
      server.app.wordImports.save({ userId: other.userId }, id, async () => "x"),
    ).rejects.toMatchObject({ code: "word_import_not_found" });
    expect(await server.db.$count(auditEvents, eq(auditEvents.type, "picture"))).toBe(0);
  });
});
