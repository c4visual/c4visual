// Response compression (app.ts `COMPRESSED_TYPES`): the API's JSON from 1 KiB on, when the
// client accepts br or gzip; never `text/event-stream` or a route that opts out. The model route is
// checked in test/model-routes.test.ts, the git routes in test/git-http.test.ts, the web app's
// files in test/spa.test.ts.
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import type { FastifyInstance } from "fastify";
import { describe, expect, test } from "vitest";
import { COMPRESS_THRESHOLD_BYTES } from "../src/app.ts";
import { addRoute } from "../src/routes/descriptors.ts";
import { useTestServer } from "./helpers.ts";

const startServer = useTestServer({ warm: true });

/** A JSON answer of about `bytes` bytes. */
const jsonOf = (bytes: number) => ({ items: "x".repeat(bytes) });
const LARGE = jsonOf(64 * 1024);
const SMALL = jsonOf(COMPRESS_THRESHOLD_BYTES / 2);
const TEXT = "data: zeile\n\n".repeat(4096);

function probes(app: FastifyInstance): void {
  const probe = (url: string, send: (reply: import("fastify").FastifyReply) => unknown) =>
    addRoute(app, { method: "GET", url, role: "public", tokenScope: "none" }, async (_r, reply) =>
      send(reply),
    );
  probe("/probe/large", () => LARGE);
  probe("/probe/small", () => SMALL);
  probe("/probe/problem", (reply) => reply.type("application/problem+json").send(LARGE));
  probe("/probe/stream", (reply) => reply.type("text/event-stream; charset=utf-8").send(TEXT));
  addRoute(
    app,
    { method: "GET", url: "/probe/opted-out", role: "public", tokenScope: "none" },
    async () => LARGE,
    { compress: false },
  );
}

describe("response compression", () => {
  test("compresses JSON from the threshold on, with the encoding the client prefers", async () => {
    const server = await startServer({ routes: probes });
    const plain = await server.app.inject({ method: "GET", url: "/probe/large" });
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(plain.json()).toEqual(LARGE);

    const gzip = await server.app.inject({
      method: "GET",
      url: "/probe/large",
      headers: { "accept-encoding": "gzip" },
    });
    expect(gzip.statusCode).toBe(200);
    expect(gzip.headers["content-encoding"]).toBe("gzip");
    expect(gzip.headers.vary).toMatch(/accept-encoding/i);
    // The security headers stay on a compressed answer.
    expect(gzip.headers["x-content-type-options"]).toBe("nosniff");
    expect(gzip.rawPayload.length).toBeLessThan(plain.rawPayload.length / 10);
    expect(JSON.parse(gunzipSync(gzip.rawPayload).toString("utf8"))).toEqual(LARGE);

    for (const url of ["/probe/large", "/probe/problem"]) {
      const brotli = await server.app.inject({
        method: "GET",
        url,
        headers: { "accept-encoding": "gzip, deflate, br, zstd" },
      });
      expect(brotli.headers["content-encoding"], url).toBe("br");
      expect(JSON.parse(brotliDecompressSync(brotli.rawPayload).toString("utf8"))).toEqual(LARGE);
    }
  });

  test("leaves small JSON, event streams, opted-out routes and identity clients alone", async () => {
    const server = await startServer({ routes: probes });
    for (const [url, accept] of [
      ["/probe/small", "gzip, br"],
      ["/probe/stream", "gzip, br"],
      ["/probe/opted-out", "gzip, br"],
      ["/probe/large", "identity"],
      ["/probe/large", "deflate"],
    ] as const) {
      const response = await server.app.inject({
        method: "GET",
        url,
        headers: { "accept-encoding": accept },
      });
      expect(response.statusCode, url).toBe(200);
      expect(response.headers["content-encoding"], `${url} ${accept}`).toBeUndefined();
    }
  });
});
