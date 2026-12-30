// A file on its way through the server into the container (ADR-0053 §8, #661): a place first, then one stream from end to end, never
// a second time, and what every kind of stop leaves behind. The container is a few lines of `fetch` here.
import { createHash, randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import {
  KNOWLEDGE_JOBS_PATHS,
  KNOWLEDGE_LEASE_HEADER,
  KNOWLEDGE_VERSION_HEADER,
  KnowledgeJobOffer,
} from "@c4visual/api-contract";
import { expect, test, vi } from "vitest";
import { knowledgeJobs } from "../src/db/schema.ts";
import { FilePassages } from "../src/knowledge-jobs/file-passage.ts";
import { buildInfo } from "../src/version.ts";
import { sessionFor, type TestServer, useInflight, useTestServer } from "./helpers.ts";
import { eventually } from "./waiting.ts";

const startServer = useTestServer({ warm: true });
const track = useInflight();
const TOKEN = "knowledge-test-credential-0123456789";
const KIB = 1024;
const MAX = 100 * KIB * KIB;

/** A file for the reader `probe`. */
const probe = (bytes: number, by: string | null = null, maxBytes = MAX) => ({
  parameters: { bytes, reader: "probe" as const },
  ...{ maxBytes, by },
});

/** A server that listens, with a container that has asked once. */
async function connected() {
  const server = await startServer({ config: { knowledgeContainer: { token: TOKEN, hosts: [] } } });
  const address = await server.app.listen({ host: "127.0.0.1", port: 0 });
  const ask = (path: string, body?: object, lease?: string, signal?: AbortSignal) =>
    fetch(`${address}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        authorization: `Bearer ${TOKEN}`,
        [KNOWLEDGE_VERSION_HEADER]: buildInfo().version,
        ...(lease === undefined ? {} : { [KNOWLEDGE_LEASE_HEADER]: lease }),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(signal === undefined ? {} : { signal }),
    });
  await ask(KNOWLEDGE_JOBS_PATHS.wait, { lane: "none" });
  const take = async () => {
    const response = await ask(KNOWLEDGE_JOBS_PATHS.wait, { lane: "other" });
    const { id, lease, job } = KnowledgeJobOffer.parse(await response.json());
    const to = (path: string, body?: object, signal?: AbortSignal) =>
      ask(path.replace(":id", id).replace(":number", "1"), body, lease, signal);
    return { id, job, to };
  };
  const files = server.app.knowledgeFiles;
  const place = async (bytes: number, by: string | null = null) => {
    const answer = await files.place(probe(bytes, by));
    if (!("place" in answer)) throw new Error(`no place: ${answer.none}`);
    return answer.place;
  };
  return { server, files, take, place };
}

const jobOf = async (server: TestServer) => {
  const [job] = await server.db.select().from(knowledgeJobs);
  return job;
};
const chunksOf = (file: Buffer) =>
  Readable.from(
    (function* () {
      for (let at = 0; at < file.length; at += 64 * KIB) yield file.subarray(at, at + 64 * KIB);
    })(),
  );

test("a file passes through once; the upload ends with its last byte, the job when it is read", async () => {
  const { server, files, take, place } = await connected();
  const file = randomBytes(700 * KIB);
  const sent = track(files.send(await place(file.length), null, chunksOf(file)));
  const { id, job, to } = await take();
  expect(job).toEqual({ kind: "file", parameters: { bytes: file.length, reader: "probe" } });
  const received = Buffer.from(await (await to(KNOWLEDGE_JOBS_PATHS.input)).arrayBuffer());
  expect(received.equals(file)).toBe(true);
  expect(await sent).toEqual({ job: id, lost: false });
  expect((await jobOf(server))?.status).toBe("running");
  // Nobody has kept it.
  const again = await to(KNOWLEDGE_JOBS_PATHS.input);
  expect([again.status, await again.json()]).toEqual([409, { refused: "no-input" }]);
  const sha256 = createHash("sha256").update(file).digest("hex");
  const wrong = await to(KNOWLEDGE_JOBS_PATHS.batch, { bytes: file.length + 1, sha256 });
  expect(await wrong.json()).toEqual({ refused: "batch" });
  expect((await to(KNOWLEDGE_JOBS_PATHS.batch, { bytes: file.length, sha256 })).status).toBe(200);
  expect((await to(KNOWLEDGE_JOBS_PATHS.end, { outcome: "done" })).status).toBe(200);
  expect(await jobOf(server)).toMatchObject({ status: "done", kept: { sha256 } });
});

test("a place is asked for first, and there is one in the whole install", async () => {
  const { server, files, take, place } = await connected();
  const ask = (bytes: number) => files.place(probe(bytes));
  expect(await ask(MAX + 1)).toEqual({ none: "too-large" });
  const both = await Promise.all([ask(4), ask(4)]);
  expect(both.filter((answer) => "place" in answer)).toHaveLength(1);
  expect(both.filter((answer) => "none" in answer)).toEqual([{ none: "busy" }]);
  const [{ place: mine }] = both.filter((answer) => "place" in answer) as [{ place: string }];
  // Not with another person's place, nor with one that never was.
  expect(await files.send(mine, "somebody else", Readable.from([]))).toBeNull();
  expect(await files.send("none", null, Readable.from([]))).toBeNull();
  const sent = track(files.send(mine, null, Readable.from([Buffer.from("file")])));
  const { to } = await take();
  await (await to(KNOWLEDGE_JOBS_PATHS.input)).arrayBuffer();
  await sent;
  // The upload is over, reading goes on: still no place.
  expect(await ask(4)).toEqual({ none: "busy" });
  await to(KNOWLEDGE_JOBS_PATHS.end, { outcome: "failed", reason: "file-too-large" });
  expect(await jobOf(server)).toMatchObject({ status: "failed", reason: "file-too-large" });
  await place(4);
});

test("without a container there is no place", async () => {
  const server = await startServer({ config: { knowledgeContainer: { token: TOKEN, hosts: [] } } });
  await server.app.ready();
  expect(await server.app.knowledgeFiles.place(probe(1))).toEqual({
    none: "no-container",
  });
});

test("a slow receiver holds the sender back: the file never stands in the server", async () => {
  const { files, take, place } = await connected();
  const total = 40 * KIB * KIB;
  let produced = 0;
  const file = Readable.from(
    (function* () {
      const chunk = Buffer.alloc(64 * KIB);
      for (; produced < total; produced += chunk.length) yield chunk;
    })(),
  );
  const sent = track(files.send(await place(total), null, file));
  const { to } = await take();
  const response = await to(KNOWLEDGE_JOBS_PATHS.input);
  const reader = response.body?.getReader();
  await reader?.read();
  // What the sockets of both sides hold, and no more.
  let before = -1;
  await eventually(async () => {
    const isStill = produced === before;
    before = produced;
    await new Promise((resolve) => setTimeout(resolve, 60));
    return isStill;
  });
  expect(produced).toBeLessThan(total / 4);
  await reader?.cancel();
  expect((await sent)?.lost).toBe(true);
});

test.each([
  ["shorter than promised", 5, () => Readable.from([Buffer.from("abcd")])],
  ["longer than promised", 3, () => Readable.from([Buffer.from("abcd")])],
  [
    "broken off by its sender",
    8,
    () =>
      Readable.from(
        (async function* () {
          yield Buffer.from("abcd");
          throw new Error("gone");
        })(),
      ),
  ],
])("a file %s ends its job at once, and the container notices", async (_name, bytes, file) => {
  const { server, files, take, place } = await connected();
  const sent = track(files.send(await place(bytes), null, file()));
  const { to } = await take();
  // Wrong from the first byte on it is refused, later the answer breaks off; it never looks whole.
  const response = await to(KNOWLEDGE_JOBS_PATHS.input);
  const received = await response.arrayBuffer().then(
    () => (response.ok ? "whole" : "refused"),
    () => "broken off",
  );
  expect(received).not.toBe("whole");
  expect((await sent)?.lost).toBe(true);
  expect(await jobOf(server)).toMatchObject({ status: "failed", reason: "file-needed-again" });
  await place(4);
});

test("the container dies while it receives: the job ends at once and is never given out again", async () => {
  const { server, files, take, place } = await connected();
  const file = new Readable({ read() {} });
  file.push(Buffer.alloc(KIB));
  const sent = track(files.send(await place(4 * KIB), null, file));
  const { to } = await take();
  const gone = new AbortController();
  const response = await to(KNOWLEDGE_JOBS_PATHS.input, undefined, gone.signal);
  await response.body?.getReader().read();
  gone.abort();
  expect((await sent)?.lost).toBe(true);
  expect(await jobOf(server)).toMatchObject({ status: "failed", reason: "file-needed-again" });
});

test("a sender who leaves before anybody has asked for the file ends its job, too", async () => {
  const { server, files, place } = await connected();
  const file = new Readable({ read() {} });
  const sent = track(files.send(await place(4), null, file));
  await eventually(async () => (await jobOf(server)) !== undefined);
  file.destroy();
  expect((await sent)?.lost).toBe(true);
  expect(await jobOf(server)).toMatchObject({ status: "failed", reason: "file-needed-again" });
});

test("the server stops in the middle of a file without waiting for it", async () => {
  const { server, files, take, place } = await connected();
  const file = new Readable({ read() {} });
  file.push(Buffer.alloc(KIB));
  const sent = track(files.send(await place(4 * KIB), null, file));
  const { to } = await take();
  const receiving = track(
    (await to(KNOWLEDGE_JOBS_PATHS.input)).arrayBuffer().catch(() => "cut off"),
  );
  const started = performance.now();
  await server.app.close();
  expect(performance.now() - started).toBeLessThan(2000);
  expect(await receiving).toBe("cut off");
  expect((await sent)?.lost).toBe(true);
});

test("nobody waits for ever: a place, a fetch and a silent sender have their time", async () => {
  const { server } = await connected();
  const files = new FilePassages({
    jobs: server.app.knowledgeJobs,
    state: async () => ({ state: "connected" }),
    closing: new AbortController().signal,
    times: { place: 40, fetch: 40, idle: 40 },
  });
  const place = async () => {
    const answer = await files.place(probe(4));
    return "place" in answer ? answer.place : null;
  };
  const unused = await place();
  expect(await place()).toBeNull();
  await eventually(async () => (await place()) !== null);
  expect(await files.send(unused ?? "", null, Readable.from([]))).toBeNull();
  // Nobody fetches it.
  await eventually(async () => {
    const mine = await place();
    if (mine === null) return false;
    const sent = await files.send(mine, null, new Readable({ read() {} }));
    expect(sent?.lost).toBe(true);
    return true;
  });
  // The sender or the server was gone before it began: nobody waits for what has happened already.
  const slow = new FilePassages({
    jobs: server.app.knowledgeJobs,
    state: async () => ({ state: "connected" }),
    closing: new AbortController().signal,
  });
  const early = await slow.place(probe(4));
  const left = new Readable({ read() {} });
  left.destroy();
  const started = performance.now();
  expect((await slow.send("place" in early ? early.place : "", null, left))?.lost).toBe(true);
  expect(performance.now() - started).toBeLessThan(2000);
  // Fetched, and then not a byte.
  const mine = await place();
  const add = vi.spyOn(server.app.knowledgeJobs, "add");
  const sent = track(files.send(mine ?? "", null, new Readable({ read() {} })));
  await eventually(() => add.mock.settledResults[0]?.type === "fulfilled");
  const job = String(add.mock.settledResults[0]?.value);
  const receiving = files.fetch(job, async (file) => {
    for await (const _chunk of file);
  });
  await expect(receiving).rejects.toThrow("silent");
  expect((await sent)?.lost).toBe(true);
});

test("neither a sender who drips nor a container that stops at the last byte keeps the place", async () => {
  const { server } = await connected();
  const files = new FilePassages({
    jobs: server.app.knowledgeJobs,
    state: async () => ({ state: "connected" }),
    closing: new AbortController().signal,
    times: { idle: 60, rate: 1000 },
  });
  const add = vi.spyOn(server.app.knowledgeJobs, "add");
  const passes = async (file: Readable, receiver: Parameters<FilePassages["fetch"]>[1]) => {
    add.mockClear();
    const answer = await files.place(probe(1000));
    if (!("place" in answer)) throw new Error(answer.none);
    const sent = track(files.send(answer.place, null, file));
    await eventually(() => add.mock.settledResults[0]?.type === "fulfilled");
    const fetched = files.fetch(String(add.mock.settledResults[0]?.value), receiver);
    return { sent, fetched };
  };
  // A byte every 20 ms is never silent, and never done.
  const drip = new Readable({ read() {} });
  const dripping = setInterval(() => drip.push("x"), 20);
  const slow = await passes(drip, async (file) => {
    for await (const _chunk of file);
  });
  await expect(slow.fetched).rejects.toThrow("too slow");
  clearInterval(dripping);
  expect((await slow.sent)?.lost).toBe(true);

  const stuck = await passes(
    Readable.from([Buffer.alloc(1000)]),
    (file, cut) =>
      new Promise((_resolve, reject) => {
        file.resume();
        cut.addEventListener("abort", () => reject(new Error("cut")));
      }),
  );
  await expect(stuck.fetched).rejects.toThrow("cut");
  expect((await stuck.sent)?.lost).toBe(true);
  expect(await files.place(probe(1))).toHaveProperty("place");
});

test("a state that takes for ever to open does not keep the place", async () => {
  const { server } = await connected();
  const files = new FilePassages({
    jobs: server.app.knowledgeJobs,
    state: async () => ({ state: "connected" }),
    closing: new AbortController().signal,
    times: { fetch: 40 },
  });
  const opened = Promise.withResolvers<string>();
  const answer = await files.place({ ...probe(4), subject: () => opened.promise });
  const sent = track(
    files.send("place" in answer ? answer.place : "", null, Readable.from([Buffer.from("file")])),
  );
  await eventually(async () => "place" in (await files.place(probe(4))));
  // It opens after all: its job ends at once, so that the state learns of it.
  opened.resolve(crypto.randomUUID());
  expect((await sent)?.lost).toBe(true);
  expect(await jobOf(server)).toMatchObject({ status: "failed", reason: "file-needed-again" });
});

test("letting go of a place concerns the one it was given for, and never a file that is on its way", async () => {
  const { files, take } = await connected();
  const ask = (of: readonly string[]) => files.place({ ...probe(4), of });
  const first = await ask(["state one", "file one"]);
  files.release("state two");
  files.release("file two");
  expect(await ask(["state two", "file two"])).toEqual({ none: "busy" });
  files.release("file one");
  // The place that was let go of is none any more, and the next one has its own.
  if (!("place" in first)) throw new Error("no place");
  expect(await files.send(first.place, null, Readable.from([]))).toBeNull();
  const second = await ask(["state two", "file two"]);
  if (!("place" in second)) throw new Error("no place");
  const sent = track(files.send(second.place, null, Readable.from([Buffer.from("file")])));
  files.release("state two");
  files.release("file two");
  const { to } = await take();
  expect(await (await to(KNOWLEDGE_JOBS_PATHS.input)).text()).toBe("file");
  expect(await sent).toMatchObject({ lost: false });
  await to(KNOWLEDGE_JOBS_PATHS.end, { outcome: "done" });
});

test("whoever asks for a place for the same file again does not wait for the one they have, and nobody else gets it", async () => {
  const server = await connected();
  const { userId: id } = await sessionFor(server.server, [{ role: "expert" }]);
  const ask = (by: string | null, of: readonly string[]) =>
    server.files.place({ ...probe(4, by), of });
  const first = await ask(id, ["state", "file"]);
  expect(await ask(null, ["state", "file"])).toEqual({ none: "busy" });
  expect(await ask(id, ["state", "another file"])).toEqual({ none: "busy" });
  const second = await ask(id, ["state", "file"]);
  if (!("place" in first) || !("place" in second)) throw new Error("no place");
  expect(await server.files.send(first.place, id, Readable.from([]))).toBeNull();
  // Once its bytes come it is taken, also for the same person.
  const sent = track(server.files.send(second.place, id, Readable.from([Buffer.from("file")])));
  expect(await ask(id, ["state", "file"])).toEqual({ none: "busy" });
  const { to } = await server.take();
  await (await to(KNOWLEDGE_JOBS_PATHS.input)).arrayBuffer();
  expect(await sent).toMatchObject({ lost: false });
  await to(KNOWLEDGE_JOBS_PATHS.end, { outcome: "done" });
});
