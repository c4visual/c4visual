// What the container asks for and takes (#662): allowed hosts only, also after a redirect, and answers within their limits.

import {
  type AddressInfo,
  connect as connectTcp,
  createServer as createTcp,
  type Socket,
} from "node:net";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { describe, expect, onTestFinished, test } from "vitest";
import { WebClient } from "../src/web/client";
import { Pace } from "../src/web/pace";
import { type Answer, inventedSite } from "./invented-site";

const HOST = "https://wiki.example.com";

async function world(
  answer: (path: string) => Answer | undefined,
  times?: { connectMs: number; allMs: number },
) {
  const site = await inventedSite(answer);
  const client = new WebClient({
    hosts: ["wiki.example.com:443", "bilder.example.com:8443"],
    connect: site.connect,
    pace: new Pace({ pauseMs: 0 }),
    agent: "C4visual/1.2.3 (+it@example.com)",
    ...(times === undefined ? {} : { times }),
  });
  const get = (
    address: string,
    more: {
      bytes?: number;
      types?: string[];
      mayFollow?: (to: string) => boolean;
      signal?: AbortSignal;
    } = {},
  ) => client.get(address, { bytes: 1000, signal: AbortSignal.timeout(4000), ...more });
  const why = (...input: Parameters<typeof get>) =>
    get(...input).then(
      ({ status }) => status,
      (error) => error.reason ?? error.name,
    );
  return { ...site, get, why };
}

test("asks for the page and says who it is, and nothing else", async () => {
  const w = await world(() => ({
    body: "<p>ä</p>",
    headers: { "Content-Type": 'Text/HTML; Charset="iso-8859-7"', "Set-Cookie": "a=b" },
  }));
  const answer = await w.get(`${HOST}/a?b=c`);
  expect(answer).toMatchObject({
    status: 200,
    address: `${HOST}/a?b=c`,
    type: "text/html",
    charset: "iso-8859-7",
  });
  expect(answer.body.toString()).toBe("<p>ä</p>");
  await w.get(`${HOST}/b`);
  for (const { headers } of w.asked)
    expect(headers).toEqual({
      host: "wiki.example.com",
      "user-agent": "C4visual/1.2.3 (+it@example.com)",
      accept: expect.any(String),
      "accept-encoding": "gzip, br",
      connection: "close",
    });
});

test("only allowed hosts, by https, without a name or password; nothing else is even connected to", async () => {
  const w = await world(() => ({ body: "x" }));
  for (const [address, reason] of [
    ["http://wiki.example.com/", "address"],
    ["https://u:p@wiki.example.com/", "address"],
    ["ftp://wiki.example.com/", "address"],
    [`${HOST}/${"a".repeat(3000)}`, "address"],
    ["no address", "address"],
    ["https://wiki.example.com:8443/", "host"],
    ["https://bilder.example.com/", "host"],
    ["https://a.wiki.example.com/", "host"],
    ["https://wiki.example.com.evil.example/", "host"],
    ["https://wiki.example.com./", "host"],
    ["https://127.0.0.1/", "host"],
    ["https://0x7f000001/", "host"],
    ["https://[::1]/", "host"],
  ] as const)
    expect(await w.why(address), address).toBe(reason);
  expect(w.opened).toEqual([]);
  expect(await w.why("https://BILDER.example.com:8443/")).toBe(200);
  expect(w.opened).toEqual(["bilder.example.com:8443"]);
});

test("each redirect passes the same rules, and there are few", async () => {
  const to = (location: string): Answer => ({ status: 302, headers: { location } });
  const w = await world((path) => {
    const loop = /^\/loop(\d+)$/.exec(path)?.[1];
    if (loop !== undefined) return to(`/loop${Number(loop) + 1}`);
    return (
      {
        "/a": to("b#oben"),
        "/b": { body: "da" },
        "/http": to("http://wiki.example.com/b"),
        "/inside": to("https://169.254.169.254/"),
        "/away": to("https://evil.example/"),
        "/login": to("https://u:p@wiki.example.com/b"),
      }[path] ?? { status: 404 }
    );
  });
  expect(await w.get(`${HOST}/a`)).toMatchObject({ address: `${HOST}/b`, status: 200 });
  expect(await w.why(`${HOST}/http`)).toBe("address");
  expect(await w.why(`${HOST}/inside`)).toBe("host");
  expect(await w.why(`${HOST}/away`)).toBe("host");
  expect(await w.why(`${HOST}/login`)).toBe("address");
  expect(await w.why(`${HOST}/a`, { mayFollow: () => false })).toBe("elsewhere");
  const before = w.asked.length;
  expect(await w.why(`${HOST}/loop0`)).toBe("redirects");
  expect(w.asked.length - before).toBe(6);
  expect(new Set(w.opened)).toEqual(new Set(["wiki.example.com:443"]));
});

test("an answer within its limits, packed or not", async () => {
  const html = { "content-type": "text/html" };
  const answers: Record<string, Answer> = {
    "/gzip": { headers: { ...html, "content-encoding": "gzip" }, body: gzipSync("da") },
    "/br": { headers: { ...html, "content-encoding": "br" }, body: brotliCompressSync("da") },
    // 1 MB in a few bytes.
    "/bomb": {
      headers: { ...html, "content-encoding": "gzip" },
      body: gzipSync("a".repeat(2 ** 20)),
    },
    "/broken": {
      headers: { ...html, "content-encoding": "gzip" },
      body: gzipSync("a".repeat(500)).subarray(0, 12),
    },
    "/odd": { headers: { ...html, "content-encoding": "zstd" }, body: "x" },
    "/big": { headers: { "content-type": "text/html" }, body: "a".repeat(1001) },
    "/said": { headers: { ...html, "content-length": "5000000" }, body: "a", isBroken: true },
    "/cut": { headers: { ...html, "content-length": "500" }, body: "a", isBroken: true },
    "/pdf": { headers: { "content-type": "application/pdf" }, body: "a" },
    "/none": { headers: {}, body: "a" },
    "/gone": {
      status: 404,
      headers: { "content-type": "application/json" },
      body: "a".repeat(5000),
    },
  };
  const w = await world((path) => answers[path]);
  for (const path of ["/gzip", "/br"])
    expect((await w.get(HOST + path)).body.toString(), path).toBe("da");
  const types = ["text/html"];
  for (const [path, reason] of [
    ["/bomb", "too-large"],
    ["/broken", "encoding"],
    ["/odd", "encoding"],
    ["/big", "too-large"],
    ["/said", "too-large"],
    ["/cut", "connection"],
    ["/pdf", "type"],
    ["/none", "type"],
    ["/gone", 404],
  ] as const)
    expect(await w.why(HOST + path, { types }), path).toBe(reason);
});

test("a site that does not answer, or never ends, costs its time and no more", async () => {
  const w = await world(
    (path) =>
      path === "/silent"
        ? undefined
        : { headers: { "content-type": "text/html", "content-length": "10" }, body: "" },
    {
      connectMs: 1000,
      allMs: 40,
    },
  );
  expect(await w.why(`${HOST}/silent`)).toBe("too-slow");
  const stop = AbortSignal.timeout(10);
  // Stopped by us, which is no fault of the site.
  expect(await w.why(`${HOST}/silent`, { signal: stop })).toBe("TimeoutError");
});

test("one request after the other, with the pause between their starts", async () => {
  let now = 0;
  const wait = async (ms: number) => {
    now += ms;
  };
  const pace = new Pace({ pauseMs: 1000, now: () => now, wait });
  const { signal } = new AbortController();
  const order: string[] = [];
  const work = (name: string, takes: number) =>
    pace.run(async () => {
      order.push(`${name} at ${now}`);
      now += takes;
    }, signal);
  await Promise.all([work("a", 100), work("b", 3000), work("c", 0)]);
  expect(order).toEqual(["a at 0", "b at 1000", "c at 4000"]);
  // From the last request on, not only from the next.
  pace.atLeast(5000);
  pace.atLeast(10);
  await work("d", 0);
  pace.rest(20_000);
  await Promise.all([work("e", 0), work("f", 0)]);
  expect(order.slice(3)).toEqual(["d at 9000", "e at 29000", "f at 34000"]);
  await expect(pace.run(() => Promise.reject(new Error("x")), signal)).rejects.toThrow("x");
  await work("g", 0);
  expect(order).toHaveLength(7);
});

test("a stop ends a pause at once, and what waits behind it", async () => {
  const pace = new Pace({ pauseMs: 60_000 });
  const stop = new AbortController();
  await pace.run(async () => {}, stop.signal);
  const waiting = [1, 2].map(() =>
    pace.run(async () => "asked", stop.signal).catch((error) => error.name),
  );
  setTimeout(() => stop.abort(), 5);
  expect(await Promise.all(waiting)).toEqual(["AbortError", "AbortError"]);
});

describe("what a hostile site answers", () => {
  /** Says exactly these bytes to every request. */
  async function raw(
    answer: string | ((socket: Socket) => void),
    times = { connectMs: 1000, allMs: 1000 },
  ) {
    const server = createTcp((socket) => {
      socket.on("error", () => {});
      socket.once("data", () =>
        typeof answer === "string" ? socket.write(answer) : answer(socket),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    onTestFinished(() => void server.close());
    const { port } = server.address() as AddressInfo;
    const client = new WebClient({
      ...{ hosts: ["wiki.example.com:443"], agent: "a", times, pace: new Pace({ pauseMs: 0 }) },
      connect: async () => connectTcp({ port, host: "127.0.0.1" }),
    });
    return client.get(`${HOST}/`, { bytes: 1000, signal: AbortSignal.timeout(4000) }).then(
      ({ status, body }) => `${status} ${body}`,
      (error) => error.reason,
    );
  }
  const ok = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nda";

  test("another protocol, hints before the answer, a second one behind it", async () => {
    const start = performance.now();
    expect(await raw("HTTP/1.1 101 X\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n")).toBe(
      "connection",
    );
    expect(performance.now() - start).toBeLessThan(900);
    expect(await raw(`HTTP/1.1 103 X\r\nLink: </a>\r\n\r\n${ok}`)).toBe("200 da");
    expect(await raw(`${ok}HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nböse`)).toBe("200 da");
  });

  test("two lengths, or a length and pieces", async () => {
    expect(await raw("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nContent-Length: 3\r\n\r\nda")).toBe(
      "connection",
    );
    expect(
      await raw(
        "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n",
      ),
    ).toBe("connection");
  });

  test("a packed answer that never ends and holds nothing is broken off by what has come", async () => {
    // An empty block of `deflate`, again and again.
    const empty = Buffer.from([0, 0, 0, 0xff, 0xff]);
    for (const status of ["200 OK", "500 X"]) {
      let sent = 0;
      await raw((socket) => {
        socket.write(`HTTP/1.1 ${status}\r\nContent-Encoding: gzip\r\n\r\n`);
        socket.write(gzipSync("").subarray(0, 10));
        const more = () => {
          for (let round = 0; round < 100 && !socket.destroyed; round++) {
            sent += 5000;
            if (!socket.write(Buffer.alloc(5000, empty))) return socket.once("drain", more);
          }
          if (!socket.destroyed) setImmediate(more);
        };
        more();
      });
      expect(sent, status).toBeLessThan(20_000_000);
    }
  });
});

test("our own stop is never the site's fault, also while a mistake of the site arrives", async () => {
  const stop = new AbortController();
  const w = await world(() => {
    setTimeout(() => stop.abort(), 20);
    return { status: 500, headers: { "content-length": "100000" }, body: "a", isOpen: true };
  });
  expect(await w.why(`${HOST}/`, { signal: stop.signal })).toBe("AbortError");
});

test("an address in a header is read as UTF-8 when it is that", async () => {
  const w = await world((path) =>
    path === "/a"
      ? { status: 302, headers: { location: Buffer.from("/bücher").toString("latin1") } }
      : { body: "da" },
  );
  expect((await w.get(`${HOST}/a`)).address).toBe(`${HOST}/b%C3%BCcher`);
});

test("a chain of redirects does not wait for ever behind long pauses", async () => {
  const site = await inventedSite((path) => ({ status: 302, headers: { location: `${path}x` } }));
  let now = 0;
  const pace = new Pace({
    pauseMs: 240_000,
    now: () => now,
    wait: async (ms) => {
      now += ms;
    },
  });
  const client = new WebClient({
    hosts: ["wiki.example.com:443"],
    connect: site.connect,
    pace,
    agent: "a",
  });
  const asked = client.get(`${HOST}/a`, { bytes: 10, signal: AbortSignal.timeout(4000) });
  await expect(asked).rejects.toMatchObject({ reason: "redirects" });
  expect(now).toBeLessThanOrEqual(240_000);
});
