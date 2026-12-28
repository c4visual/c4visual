// A reader process that misbehaves, for the tests: built like `reader.mjs`, never part of the image. Its first argument says how.
import { spawnSync } from "node:child_process";
import * as dns from "node:dns";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { createInflate } from "node:zlib";
import { closeOff } from "../../src/reading/closed-off";

closeOff();
const [how = ""] = process.argv.slice(2);
const chunks: Buffer[] = [];
for await (const chunk of process.stdin as AsyncIterable<Buffer>) chunks.push(chunk);
const file = Buffer.concat(chunks);
const say = (value: unknown) => process.stdout.write(`${JSON.stringify(value)}\n`);

/** What an attempt came to: the code of its error, or what it got. */
async function attempt(what: () => unknown): Promise<string> {
  try {
    return `got ${String(await what()).slice(0, 200)}`;
  } catch (error) {
    const { code, name } = error as { readonly code?: string; readonly name: string };
    return code ?? name;
  }
}

switch (how) {
  case "look-around": {
    // The file holds the address of a server and the path of a secret that the tests put there.
    const { url, port, secret } = JSON.parse(file.toString("utf8"));
    say({
      environment: Object.keys(process.env),
      secret: await attempt(() => readFileSync(secret, "utf8")),
      parent: await attempt(() => readFileSync(`/proc/${process.ppid}/environ`, "utf8")),
      itself: await attempt(() => readFileSync("/proc/self/environ", "utf8")),
      folder: await attempt(() => readdirSync(tmpdir())),
      write: await attempt(() => writeFileSync(join(tmpdir(), "left-behind"), "x")),
      process: await attempt(() => spawnSync(process.execPath, ["-v"]).error ?? "started"),
      thread: await attempt(() => new Worker("1", { eval: true })),
      code: await attempt(() => new Function("return 1")()),
      signal: await attempt(() => process.kill(process.ppid, 0)),
      fetch: await attempt(() => fetch(url)),
      http: await attempt(() => http.get(url)),
      connect: await attempt(() => net.connect(port, "127.0.0.1")),
      socket: await attempt(() => new net.Socket().connect(port, "127.0.0.1")),
      listen: await attempt(() => net.createServer().listen(0)),
      name: await attempt(() => dns.promises.lookup("example.invalid")),
      module: await attempt(() => process.getBuiltinModule("node:net")),
    });
    process.stdout.write("end\n");
    break;
  }
  case "unpack": {
    // What a reader without care does with `hostilePdf()`: unpacks the page and keeps it.
    const kept: Buffer[] = [];
    const inner = createInflate();
    const page = createInflate();
    page.on("data", (data: Buffer) => kept.push(Buffer.from(data)));
    for (const stream of [inner, page]) stream.on("error", () => {});
    inner.pipe(page);
    inner.end(file.subarray(file.indexOf("stream\n") + 7));
    break;
  }
  case "endless":
    for (;;) Math.sqrt(2);
  case "chatter":
    for (;;)
      if (!say("x".repeat(100_000))) await new Promise((go) => process.stdout.once("drain", go));
  case "half":
    say({ part: 1 });
    break;
  case "after-the-end":
    process.stdout.write('{"part":1}\nend\n{"part":2}\n');
    break;
  case "no-json":
    process.stdout.write("part one\nend\n");
    break;
  case "error":
    throw new Error("a text of the file");
}
