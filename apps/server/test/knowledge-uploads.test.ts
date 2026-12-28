// The route for the bytes of a file (#661, #664): only for whoever got the place, only raw bytes, and what opens the prepared state runs
// when the file begins to come. Over real connections, because the bytes pass through.
import { randomBytes } from "node:crypto";
import { request } from "node:http";
import {
  KNOWLEDGE_JOBS_PATHS,
  KNOWLEDGE_LEASE_HEADER,
  KNOWLEDGE_VERSION_HEADER,
  KnowledgeJobOffer,
  KnowledgeUploadResponse,
} from "@c4visual/api-contract";
import { expect, test } from "vitest";
import { knowledgeJobs } from "../src/db/schema.ts";
import { ApiProblem } from "../src/errors.ts";
import { type FilePlace, requirePlace } from "../src/knowledge-jobs/file-passage.ts";
import { buildInfo } from "../src/version.ts";
import { sessionFor, useInflight, useTestServer } from "./helpers.ts";

const startServer = useTestServer({ warm: true });
const track = useInflight();
const TOKEN = "knowledge-test-credential-0123456789";

/** A server that listens, a container that has asked once, and an Expert. */
async function world() {
  const server = await startServer({ config: { knowledgeContainer: { token: TOKEN, hosts: [] } } });
  const address = await server.app.listen({ host: "127.0.0.1", port: 0 });
  const headers = {
    authorization: `Bearer ${TOKEN}`,
    [KNOWLEDGE_VERSION_HEADER]: buildInfo().version,
  };
  const wait = (lane: string) =>
    fetch(`${address}${KNOWLEDGE_JOBS_PATHS.wait}`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ lane }),
    });
  await wait("none");
  const expert = await sessionFor(server, [{ role: "expert" }]);
  const place = (bytes: number, more: Partial<FilePlace> = {}) =>
    requirePlace(server.app.knowledgeFiles, {
      parameters: { bytes, reader: "probe" },
      ...{ maxBytes: 1024 * 1024, by: expert.userId, ...more },
    });
  const send = (to: string, body: Buffer | string, more: Record<string, string> = {}) =>
    fetch(`${address}/api/v1/knowledge/uploads/${to}`, {
      method: "PUT",
      headers: { cookie: expert.cookie, "content-type": "application/octet-stream", ...more },
      body: body as string,
    });
  /** Takes the next job and asks for its file. */
  const ask = async (signal: AbortSignal | null = null) => {
    const { id, lease } = KnowledgeJobOffer.parse(await (await wait("other")).json());
    const answer = await fetch(`${address}${KNOWLEDGE_JOBS_PATHS.input.replace(":id", id)}`, {
      headers: { ...headers, [KNOWLEDGE_LEASE_HEADER]: lease },
      signal,
    });
    return { id, answer };
  };
  const receive = async () => {
    const { id, answer } = await ask();
    return { id, file: Buffer.from(await answer.arrayBuffer()) };
  };
  return { ask, server, address, expert, place, send, receive };
}

test("the bytes reach the container as they are, and the prepared state opens when they begin to come", async () => {
  const { server, place, send, receive } = await world();
  const file = randomBytes(300_000);
  let opened = 0;
  const state = crypto.randomUUID();
  const mine = await place(file.length, {
    subject: async () => {
      opened++;
      return state;
    },
  });
  expect(opened).toBe(0);
  const sent = track(send(mine, file));
  const received = await receive();
  expect(received.file.equals(file)).toBe(true);
  const answer = await sent;
  expect(answer.status).toBe(200);
  expect(KnowledgeUploadResponse.parse(await answer.json())).toEqual({
    job: received.id,
    lost: false,
  });
  expect(opened).toBe(1);
  expect(await server.db.select().from(knowledgeJobs)).toMatchObject([{ subject: state }]);
});

test("a place belongs to one person and to raw bytes", async () => {
  const { server, place, send } = await world();
  const mine = await place(4);
  const code = async (answer: Response) => [
    answer.status,
    ((await answer.json()) as { readonly code: string }).code,
  ];
  const other = await sessionFor(server, [{ role: "expert" }]);
  expect(await code(await send(mine, "file", { cookie: other.cookie }))).toEqual([
    404,
    "not_found",
  ]);
  const keyuser = await sessionFor(server, [{ role: "keyuser", department: "einkauf" }]);
  expect((await send(mine, "file", { cookie: keyuser.cookie })).status).toBe(403);
  expect(await code(await send(mine, "{}", { "content-type": "application/json" }))).toEqual([
    415,
    "unsupported_media_type",
  ]);
  expect((await send(crypto.randomUUID(), "file")).status).toBe(404);
  // None of them has used it up.
  await expect(place(4)).rejects.toMatchObject({ code: "knowledge_busy" });
});

test("what refuses to open the state is the answer, no job begins, and the place is free", async () => {
  const { server, place, send } = await world();
  const mine = await place(4, {
    subject: async () => {
      throw new ApiProblem("knowledge_state_open", "The source has a prepared state");
    },
  });
  const answer = await send(mine, "file");
  expect([answer.status, await answer.json()]).toMatchObject([
    409,
    { code: "knowledge_state_open" },
  ]);
  expect(await server.db.select().from(knowledgeJobs)).toEqual([]);
  await place(4);
});

test("the sender hears that the file was lost, though most of it was still to come", async () => {
  const { place, send, ask } = await world();
  // Far more than the connections hold on the way.
  const file = Buffer.alloc(20 * 1024 * 1024);
  const sent = track(send(await place(file.length, { maxBytes: file.length }), file));
  const gone = new AbortController();
  const { id, answer } = await ask(gone.signal);
  await answer.body?.getReader().read();
  gone.abort();
  const heard = await sent;
  expect([heard.status, await heard.json()]).toEqual([200, { job: id, lost: true }]);
});

test("a file longer than promised is lost, and the sender hears it", async () => {
  const { place, send, receive } = await world();
  const sent = track(send(await place(1000), Buffer.alloc(200_000)));
  await receive().catch(() => "broken off");
  expect(await (await sent).json()).toMatchObject({ lost: true });
});

test("a sender that breaks off leaves a job that says so", async () => {
  const { server, address, expert, place } = await world();
  const mine = await place(100_000);
  const upload = request(`${address}/api/v1/knowledge/uploads/${mine}`, {
    method: "PUT",
    headers: {
      cookie: expert.cookie,
      "content-type": "application/octet-stream",
      "content-length": "100000",
    },
  });
  upload.on("error", () => {});
  upload.write(Buffer.alloc(1000));
  await expect.poll(() => server.db.select().from(knowledgeJobs)).toHaveLength(1);
  upload.destroy();
  await expect
    .poll(() => server.db.select().from(knowledgeJobs))
    .toMatchObject([{ status: "failed", reason: "file-needed-again" }]);
});

test("the small request before it hears why there is no place", async () => {
  const { place } = await world();
  await expect(place(11, { maxBytes: 10 })).rejects.toMatchObject({
    code: "payload_too_large",
    details: { maxBytes: 10 },
  });
  await place(10, { maxBytes: 10 });
  await expect(place(1)).rejects.toMatchObject({ code: "knowledge_busy" });
});
