// every answer of the server, the web app's shell and assets above all, carries a
// Content-Security-Policy that forbids framing, `X-Content-Type-Options: nosniff` and a
// Referrer-Policy. The values are pinned here literally: a change to the policy shows in this diff.

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { addRoute } from "../src/routes/descriptors.ts";
import {
  CONTENT_SECURITY_POLICY,
  helpContentSecurityPolicy,
  IMAGE_CONTENT_SECURITY_POLICY,
  SECURITY_HEADERS,
} from "../src/web/security-headers.ts";
import { sessionFor, useTestServer } from "./helpers.ts";

const startServer = useTestServer();

const CSP =
  "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; " +
  "form-action 'self'; connect-src 'self'; worker-src 'self'; font-src 'self'; " +
  "img-src 'self' data:; style-src 'self' 'unsafe-inline'";

const EXPECTED = {
  "content-security-policy": CSP,
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
};

const ASSET = "/assets/index-Bx7a9Q2c.js";
const FONT = "/assets/IBMPlexSans-Regular-Latin1-CDDApCn2.woff2";

let base: string;
let webDir: string;

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), "c4v-test-headers-"));
  webDir = join(base, "dist");
  await mkdir(join(webDir, "assets"), { recursive: true });
  await writeFile(join(webDir, "index.html"), "<!doctype html><div id=root></div>\n");
  await writeFile(join(webDir, "favicon.svg"), '<svg xmlns="http://www.w3.org/2000/svg"/>\n');
  await writeFile(join(webDir, "assets", "index-Bx7a9Q2c.js"), "export {};\n");
  await writeFile(join(webDir, "assets", "view.worker-Q1w2E3r4.js"), "self.onmessage = null;\n");
  await writeFile(join(webDir, "assets", "index-C5d6E7f8.css"), "body{margin:0}\n");
  await writeFile(join(webDir, FONT), "wOF2");
});

afterAll(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

type Method = "GET" | "HEAD" | "POST" | "DELETE";

async function expectSecurityHeaders(
  app: FastifyInstance,
  method: Method,
  url: string,
  status: number,
  headers: Record<string, string> = {},
) {
  const response = await app.inject({ method, url, headers });
  expect(response.statusCode, `${method} ${url}`).toBe(status);
  expect(response.headers, `${method} ${url}`).toMatchObject(EXPECTED);
  return response;
}

describe("the policy", () => {
  test("is the pinned one", () => {
    expect(CONTENT_SECURITY_POLICY).toBe(CSP);
    expect(SECURITY_HEADERS).toEqual(EXPECTED);
  });

  test("forbids framing, plugins, other origins, inline scripts and eval", () => {
    const directives = new Map(
      CSP.split("; ").map((directive) => {
        const [name = "", ...sources] = directive.split(" ");
        return [name, sources];
      }),
    );
    expect(directives.get("frame-ancestors")).toEqual(["'none'"]);
    expect(directives.get("object-src")).toEqual(["'none'"]);
    // Scripts fall back to default-src: own files only.
    expect(directives.has("script-src")).toBe(false);
    expect(directives.get("default-src")).toEqual(["'self'"]);
    expect(directives.get("connect-src")).toEqual(["'self'"]);
    expect(directives.get("worker-src")).toEqual(["'self'"]);
    expect(directives.get("font-src")).toEqual(["'self'"]);
    expect(CSP).not.toMatch(/unsafe-eval|blob:|\*|https?:/);
  });
});

describe("with the built web app", () => {
  const withWeb = () => startServer({ config: { webDir } });

  test("the app shell, for / and every deep link", async () => {
    const { app } = await withWeb();
    for (const url of ["/", "/login?returnTo=%2F", "/r/main/landscape", "/r/main/process/o2c"]) {
      const response = await expectSecurityHeaders(app, "GET", url, 200);
      expect(response.headers["content-type"]).toMatch(/^text\/html/);
    }
    await expectSecurityHeaders(app, "HEAD", "/r/main/landscape", 200);
  });

  test("/assets/*: scripts, the view worker (its own policy), stylesheets and fonts", async () => {
    const { app } = await withWeb();
    const script = await expectSecurityHeaders(app, "GET", ASSET, 200);
    expect(script.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    await expectSecurityHeaders(app, "GET", "/assets/view.worker-Q1w2E3r4.js", 200);
    await expectSecurityHeaders(app, "GET", "/assets/index-C5d6E7f8.css", 200);
    // The bundled IBM Plex files (ADR-0019), typed as what they are (nosniff).
    const font = await expectSecurityHeaders(app, "GET", FONT, 200);
    expect(font.headers["content-type"]).toBe("font/woff2");
    await expectSecurityHeaders(app, "HEAD", ASSET, 200);
    // Revalidation keeps them too.
    await expectSecurityHeaders(app, "GET", ASSET, 304, {
      "if-none-match": String(script.headers.etag),
    });
  });

  test("the other build files and a missing asset", async () => {
    const { app } = await withWeb();
    await expectSecurityHeaders(app, "GET", "/favicon.svg", 200);
    await expectSecurityHeaders(app, "GET", "/assets/index-old.js", 404);
  });
});

describe("the API and the MCP endpoint", () => {
  test("success, refusals and errors", async () => {
    const server = await startServer();
    const { app } = server;
    await expectSecurityHeaders(app, "GET", "/api/v1/health", 200);
    await expectSecurityHeaders(app, "GET", "/api/v1/refs", 401);
    await expectSecurityHeaders(app, "GET", "/api/v1/nope", 404);
    await expectSecurityHeaders(app, "POST", "/api/v1/auth/login", 400, {
      "content-type": "application/json",
    });
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    await expectSecurityHeaders(app, "GET", "/api/v1/refs", 200, { cookie });
    await expectSecurityHeaders(app, "GET", "/mcp", 405, { cookie });
    // Without a web app, app routes are the JSON 404, with the same headers.
    await expectSecurityHeaders(app, "GET", "/r/main/landscape", 404);
  });
});

describe("a route's own policy", () => {
  test("only the stricter image policy (the company logo) replaces the app's", async () => {
    const { app } = await startServer({
      routes: (instance) => {
        const route = (url: string) =>
          ({ method: "GET", url, role: "public", tokenScope: "none" }) as const;
        addRoute(instance, route("/api/v1/test/image"), async (_request, reply) =>
          reply.header("content-security-policy", IMAGE_CONTENT_SECURITY_POLICY).send("ok"),
        );
        addRoute(instance, route("/api/v1/test/lax"), async (_request, reply) =>
          reply.header("content-security-policy", "default-src *").send("ok"),
        );
      },
    });
    const image = await app.inject({ method: "GET", url: "/api/v1/test/image" });
    expect(image.headers["content-security-policy"]).toBe(IMAGE_CONTENT_SECURITY_POLICY);
    expect(image.headers["x-content-type-options"]).toBe("nosniff");
    const lax = await app.inject({ method: "GET", url: "/api/v1/test/lax" });
    expect(lax.headers).toMatchObject(EXPECTED);
  });
});

describe("the help's policy", () => {
  const HASH = "'sha256-La1r0VSk0Po4KFI0duEKhmPu+u0I416JW3oONqtdf4M='";

  test("adds only the build's inline-script hashes to the app's policy, never unsafe-inline", () => {
    expect(helpContentSecurityPolicy([HASH])).toBe(`${CSP}; script-src 'self' ${HASH}`);
    for (const bad of ["'unsafe-inline'", "'sha256-short='", "https://example.com", "*"])
      expect(() => helpContentSecurityPolicy([HASH, bad]), bad).toThrow("hash");
  });

  test("a route may set it, but not a policy that only looks like it", async () => {
    const { app } = await startServer({
      routes: (instance) => {
        const route = (url: string) =>
          ({ method: "GET", url, role: "public", tokenScope: "none" }) as const;
        addRoute(instance, route("/api/v1/test/help"), async (_request, reply) =>
          reply.header("content-security-policy", helpContentSecurityPolicy([HASH])).send("ok"),
        );
        addRoute(instance, route("/api/v1/test/forged"), async (_request, reply) =>
          reply
            .header("content-security-policy", `${CSP}; script-src 'self' 'unsafe-inline'`)
            .send("ok"),
        );
      },
    });
    const help = await app.inject({ method: "GET", url: "/api/v1/test/help" });
    expect(help.headers["content-security-policy"]).toBe(helpContentSecurityPolicy([HASH]));
    const forged = await app.inject({ method: "GET", url: "/api/v1/test/forged" });
    expect(forged.headers).toMatchObject(EXPECTED);
  });
});
