// the server serves the built web app (apps/web/dist) next to the API: hashed assets
// cached for a year, the app shell for every other GET so deep links survive a reload, and the
// API's JSON 404 untouched.

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { sessionFor, useTestServer } from "./helpers.ts";

const startServer = useTestServer();

const INDEX_HTML = '<!doctype html><html><body><div id="root"></div></body></html>\n';
const APP_JS = 'console.log("c4visual");\n';
/** Large enough for the API's response compression, which the web app's files skip. */
const LARGE_JS = APP_JS.repeat(4096);
const FAVICON = '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n';
const IMMUTABLE = "public, max-age=31536000, immutable";
/** The hash source of a help page's inline script, as the docs build lists it. */
const SCRIPT_HASH = "'sha256-DQUgNM9X0iH2019NkUxeBvnBoEoRKkHBc/I0iLqPNPA='";

let base: string;
let webDir: string;

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), "c4v-test-web-"));
  webDir = join(base, "dist");
  await mkdir(join(webDir, "assets"), { recursive: true });
  await writeFile(join(webDir, "index.html"), INDEX_HTML);
  await writeFile(join(webDir, "favicon.svg"), FAVICON);
  await mkdir(join(webDir, "help", "use"), { recursive: true });
  await mkdir(join(webDir, "help", "de"), { recursive: true });
  await mkdir(join(webDir, "help", "assets"), { recursive: true });
  await writeFile(
    join(webDir, "help", "index.html"),
    '<!doctype html><html lang="en"><h1>Help home</h1></html>',
  );
  await writeFile(
    join(webDir, "help", "de", "index.html"),
    '<!doctype html><html lang="de"><h1>Hilfe</h1></html>',
  );
  await writeFile(
    join(webDir, "help", "use", "read-the-architecture.html"),
    '<!doctype html><html lang="en"><h1>Guide for readers</h1></html>',
  );
  await writeFile(join(webDir, "help", "assets", "app.Ab12Cd34.js"), APP_JS);
  await writeFile(join(webDir, "help", "favicon.svg"), FAVICON);
  await writeFile(
    join(webDir, "help", "manifest.json"),
    JSON.stringify({
      version: 2,
      files: [
        "assets/app.Ab12Cd34.js",
        "de/index.html",
        "favicon.svg",
        "index.html",
        "use/read-the-architecture.html",
      ],
      scriptHashes: [SCRIPT_HASH],
    }),
  );
  await writeFile(join(webDir, "help", "not-listed.html"), "UNLISTED PRIVATE FILE");
  await writeFile(join(webDir, "LICENSE.txt"), "MIT License\nCopyright fixture\n");
  await writeFile(
    join(webDir, "THIRD-PARTY-NOTICES.txt"),
    "C4visual third-party notices\nFixture licence\n",
  );
  await writeFile(join(webDir, "assets", "index-Bx7a9Q2c.js"), APP_JS);
  await writeFile(join(webDir, "assets", "vendor-Ck3m8Z1p.js"), LARGE_JS);
  await writeFile(join(webDir, "assets", ".hidden"), "dotfile\n");
  // Next to the build, not inside it: must never be served.
  await writeFile(join(base, "secret.txt"), "outside the web root\n");
});

afterAll(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const withWeb = () => startServer({ config: { webDir } });

describe("the built web app", () => {
  test("serves hashed assets with immutable one-year caching, without a session", async () => {
    const { app } = await withWeb();
    const response = await app.inject({ method: "GET", url: "/assets/index-Bx7a9Q2c.js" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toMatch(/^text\/javascript|^application\/javascript/);
    expect(response.headers["cache-control"]).toBe(IMMUTABLE);
    expect(response.headers.etag).toEqual(expect.any(String));
    expect(response.body).toBe(APP_JS);

    // Revalidation with the ETag.
    const again = await app.inject({
      method: "GET",
      url: "/assets/index-Bx7a9Q2c.js",
      headers: { "if-none-match": String(response.headers.etag) },
    });
    expect(again.statusCode).toBe(304);

    const head = await app.inject({ method: "HEAD", url: "/assets/index-Bx7a9Q2c.js" });
    expect(head.statusCode).toBe(200);
    expect(head.headers["cache-control"]).toBe(IMMUTABLE);
    expect(head.body).toBe("");
  });

  test("assets go out uncompressed, also to a client that accepts gzip", async () => {
    const { app } = await withWeb();
    const response = await app.inject({
      method: "GET",
      url: "/assets/vendor-Ck3m8Z1p.js",
      headers: { "accept-encoding": "gzip, br" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-encoding"]).toBeUndefined();
    expect(response.body).toBe(LARGE_JS);
  });

  test("a missing asset is a JSON 404, never the app shell and never cached", async () => {
    const { app } = await withWeb();
    const response = await app.inject({ method: "GET", url: "/assets/index-old.js" });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ code: "not_found", message: "Not found" });
    expect(response.headers["cache-control"]).toBeUndefined();
  });

  test.each([
    "/r/scenario%2Ferp-2027/process/x",
    "/r/main/e/element%3Aerp.pps",
    "/r/main/landscape?audience=management",
    "/login?returnTo=%2Fr%2Fmain%2Flandscape",
    "/",
    "/apis",
    "/mcpx/y",
  ])("deep link %s gets index.html, revalidated on every load", async (url) => {
    const { app } = await withWeb();
    const response = await app.inject({ method: "GET", url });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toMatch(/^text\/html/);
    expect(response.headers["cache-control"]).toBe("no-cache");
    expect(response.body).toBe(INDEX_HTML);
  });

  test("HEAD of a deep link answers like GET, without a body", async () => {
    const { app } = await withWeb();
    const response = await app.inject({ method: "HEAD", url: "/r/main/process/o2c" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toMatch(/^text\/html/);
    expect(response.body).toBe("");
  });

  test("top-level build files are served as themselves", async () => {
    const { app } = await withWeb();
    const response = await app.inject({ method: "GET", url: "/favicon.svg" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toMatch(/^image\/svg\+xml/);
    expect(response.headers["cache-control"]).toBe("no-cache");
    expect(response.body).toBe(FAVICON);
  });

  test.each([
    ["GET", "/api/v1/nope"],
    ["GET", "/api"],
    ["GET", "/api/v1/refs/main/nope"],
    ["GET", "/mcp/nope"],
    ["GET", "/git"],
    ["GET", "/git/c4visual.git/HEAD"],
    ["GET", "/git/other.git/info/refs?service=git-upload-pack"],
    // MCP sign-in (ADR-0034) serves its metadata; other well-known paths are no app page.
    ["GET", "/.well-known/openid-configuration"],
    ["GET", "/.well-known/oauth-protected-resource/other"],
    ["POST", "/r/main/landscape"],
    ["DELETE", "/"],
  ])("%s %s keeps the JSON 404", async (method, url) => {
    const { app } = await withWeb();
    const response = await app.inject({ method: method as "GET", url });
    expect(response.statusCode).toBe(404);
    expect(response.headers["content-type"]).toMatch(/^application\/json/);
    expect(response.json()).toEqual({ code: "not_found", message: "Not found" });
  });

  test("API routes and their role checks are unaffected", async () => {
    const server = await withWeb();
    const anonymous = await server.app.inject({ method: "GET", url: "/api/v1/refs" });
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json()).toMatchObject({ code: "unauthenticated" });
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    const refs = await server.app.inject({
      method: "GET",
      url: "/api/v1/refs",
      headers: { cookie },
    });
    expect(refs.statusCode).toBe(200);
    expect(refs.json()).toEqual({ refs: [] });
  });

  test("serves nothing outside the build and no dotfiles, whatever the raw path", async () => {
    // Over a real socket: inject() would normalize `.` and `%2e%2e` segments before routing.
    const { app } = await withWeb();
    const address = await app.listen({ host: "127.0.0.1", port: 0 });
    const { port } = new URL(address);
    const paths = [
      "/assets/../secret.txt",
      "/assets/..%2fsecret.txt",
      "/assets/..%2f..%2fsecret.txt",
      "/assets/%2e%2e/secret.txt",
      "/assets/%2e%2e%2fsecret.txt",
      "/assets/..%5csecret.txt",
      "/assets/./index-Bx7a9Q2c.js",
      "/assets//index-Bx7a9Q2c.js",
      "/assets/.hidden",
      "/assets/",
    ];
    for (const path of paths) {
      const response = await rawGet(port, path);
      expect(response.body, path).not.toContain("outside the web root");
      expect(response.body, path).not.toContain("dotfile");
      expect(response.body, path).not.toBe(INDEX_HTML);
      expect([400, 403, 404], path).toContain(response.status);
      expect(response.cacheControl, path).not.toBe(IMMUTABLE);
    }
    // Not a file of the build: an app route like any other.
    const secret = await rawGet(port, "/secret.txt");
    expect(secret).toMatchObject({ status: 200, body: INDEX_HTML });
  });
});

/** A GET with the path exactly as given (node:http does not normalize it). */
function rawGet(
  port: string,
  path: string,
): Promise<{ status: number; body: string; cacheControl: string | undefined }> {
  return new Promise((resolve, reject) => {
    const request = get({ host: "127.0.0.1", port: Number(port), path }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => {
        body += chunk;
      });
      response.on("end", () =>
        resolve({
          status: response.statusCode ?? 0,
          body,
          cacheControl: response.headers["cache-control"],
        }),
      );
    });
    request.on("error", reject);
  });
}

describe("without a built web app", () => {
  test("the server starts, warns once, and answers app routes with the JSON 404", async () => {
    const server = await startServer({ config: { webDir: join(base, "missing") } });
    await server.app.ready();
    const warnings = server.logs
      .map((line) => JSON.parse(line) as { level: number; msg: string; webDir?: string })
      .filter((entry) => entry.level === 40 && entry.msg.startsWith("web app not built"));
    expect(warnings).toEqual([expect.objectContaining({ webDir: join(base, "missing") })]);

    for (const url of ["/", "/r/main/landscape", "/assets/index-Bx7a9Q2c.js"]) {
      const response = await server.app.inject({ method: "GET", url });
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ code: "not_found", message: "Not found" });
    }
    const health = await server.app.inject({ method: "GET", url: "/api/v1/health" });
    expect(health.statusCode).toBe(200);
  });

  test("a folder without index.html counts as missing", async () => {
    const server = await startServer({ config: { webDir: join(webDir, "assets") } });
    const response = await server.app.inject({ method: "GET", url: "/r/main/landscape" });
    expect(response.statusCode).toBe(404);
    expect(server.logs.some((line) => line.includes("web app not built"))).toBe(true);
  });
});

test.each([
  ["LICENSE.txt", "MIT License\nCopyright fixture\n"],
  ["THIRD-PARTY-NOTICES.txt", "C4visual third-party notices\nFixture licence\n"],
])("%s is a public plain-text file, never the SPA fallback", async (name, text) => {
  const { app } = await withWeb();
  const response = await app.inject({ method: "GET", url: `/${name}` });
  expect(response.statusCode).toBe(200);
  expect(response.headers["content-type"]).toMatch(/^text\/plain/);
  expect(response.headers["cache-control"]).toBe("no-cache");
  expect(response.body).toBe(text);
  expect(response.body).not.toContain(INDEX_HTML);
});

describe("the help: the documentation site", () => {
  test("pages answer under clean URLs with revalidation and the help's script hashes, never the SPA", async () => {
    const { app } = await withWeb();
    for (const [url, text] of [
      ["/help/", "Help home"],
      ["/help/index.html", "Help home"],
      ["/help/de/", "Hilfe"],
      ["/help/use/read-the-architecture", "Guide for readers"],
      ["/help/use/read-the-architecture.html", "Guide for readers"],
    ]) {
      const response = await app.inject({ method: "GET", url });
      expect(response.statusCode, url).toBe(200);
      expect(response.headers["content-type"]).toMatch(/^text\/html/);
      expect(response.headers["cache-control"]).toBe("no-cache");
      expect(response.headers["x-content-type-options"]).toBe("nosniff");
      const policy = String(response.headers["content-security-policy"]);
      expect(policy.endsWith(`; script-src 'self' ${SCRIPT_HASH}`), policy).toBe(true);
      expect(policy.split("; script-src")[1]).not.toContain("unsafe-inline");
      expect(response.body).toContain(text);
      expect(response.body).not.toContain('id="root"');
    }
    const redirect = await app.inject({ method: "GET", url: "/help" });
    expect(redirect.statusCode).toBe(302);
    expect(redirect.headers.location).toBe("/help/");
    const asset = await app.inject({ method: "GET", url: "/help/assets/app.Ab12Cd34.js" });
    expect(asset.headers["cache-control"]).toBe(IMMUTABLE);
    expect(asset.headers["content-security-policy"]).not.toContain("script-src");
    const icon = await app.inject({ method: "GET", url: "/help/favicon.svg" });
    expect(icon.headers["content-type"]).toMatch(/^image\/svg\+xml/);
    const head = await app.inject({ method: "HEAD", url: "/help/use/read-the-architecture" });
    expect(head.statusCode).toBe(200);
    expect(head.body).toBe("");
    const html = await app.inject({ method: "GET", url: "/help/use/read-the-architecture" });
    const cached = await app.inject({
      method: "GET",
      url: "/help/use/read-the-architecture",
      headers: { "if-none-match": String(html.headers.etag) },
    });
    expect(cached.statusCode).toBe(304);
  });

  test("unknown, unlisted, internal and traversal names are real404s, not HTML fallbacks", async () => {
    const { app } = await withWeb();
    // Inject normalizes dot segments before the handler; raw node:http preserves the attack URL.
    const port = new URL(await app.listen({ host: "127.0.0.1", port: 0 })).port;
    for (const url of [
      "/help/missing.html",
      "/help/use/missing",
      "/help/not-listed.html",
      "/help/not-listed",
      "/help/manifest.json",
      "/help/process/private.html",
      "/help/CLAUDE.md",
      "/help/../secret.txt",
      "/help/%2e%2e/secret.txt",
      "/help/use%2fread-the-architecture",
      "/help/use/..%5c..%5csecret.txt",
    ]) {
      const response = await rawGet(port, url);
      expect(response.status, url).toBe(404);
      expect(JSON.parse(response.body), url).toEqual({ code: "not_found", message: "Not found" });
      expect(response.body).not.toContain("UNLISTED PRIVATE FILE");
      expect(response.body).not.toContain("outside the web root");
    }
    const post = await app.inject({ method: "POST", url: "/help/index.html" });
    expect(post.statusCode).toBe(404);
  });

  test("an unsafe manifest cannot nominate arbitrary files", async () => {
    const bad = join(base, "bad-help");
    await mkdir(join(bad, "help"), { recursive: true });
    await writeFile(join(bad, "index.html"), INDEX_HTML);
    await writeFile(join(bad, "help", "index.html"), "PRIVATE INVALID MANIFEST");
    await writeFile(
      join(bad, "help", "manifest.json"),
      JSON.stringify({ version: 2, files: ["index.html", "../../secret.txt"], scriptHashes: [] }),
    );
    const server = await startServer({ config: { webDir: bad } });
    const response = await server.app.inject({ method: "GET", url: "/help/" });
    expect(response.statusCode).toBe(404);
    expect(response.body).not.toContain("PRIVATE INVALID MANIFEST");
  });
});
