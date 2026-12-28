import {
  KNOWLEDGE_JOBS_PATHS,
  KNOWLEDGE_LEASE_HEADER,
  KNOWLEDGE_VERSION_HEADER,
  type KnowledgeJobOffer,
  type KnowledgeSiteLooked,
} from "@c4visual/api-contract";
import { expect } from "vitest";
import { buildInfo } from "../src/version.ts";
import type { useTestServer } from "./helpers.ts";
import { knowledgeWorld, page } from "./knowledge-world.ts";

// Reading a site (#662, #663) with the test in the place of the knowledge container.

const TOKEN = "knowledge-test-credential-0123456789";
export const START = "https://wiki.example.com/doku/";
export const LOOKED: KnowledgeSiteLooked = {
  title: "Wiki",
  pages: 3,
  onlyQueries: false,
  licences: [],
  pause: 1,
  reservations: true,
  pictureHosts: [],
  mediaWiki: null,
};
export const NOTHING = { pages: [], unread: [], found: [] };

export const read = (
  listed: string,
  change: Parameters<typeof page>[1] = {},
  address = listed,
) => ({
  listed,
  page: {
    ...page(address, {
      original: { kind: "web", url: address },
      title: `Seite ${address.slice(START.length)}`,
    }),
    ...change,
  },
});

export async function siteWorld(
  startServer: ReturnType<typeof useTestServer>,
  options: { hosts?: string[]; limits?: { pages: number }; now?: string } = {},
) {
  let now = new Date(options.now ?? "2026-12-28T08:00:00Z");
  const w = await knowledgeWorld(startServer, {
    container: TOKEN,
    hosts: options.hosts ?? ["wiki.example.com:443"],
    now: () => now,
    ...(options.limits === undefined ? {} : { limits: options.limits }),
  });
  /** A request as the container sends it. */
  const ask = async (url: string, body: unknown, lease?: string) => {
    const isPicture = Buffer.isBuffer(body);
    const answer = await w.server.app.inject({
      method: "POST",
      url,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        [KNOWLEDGE_VERSION_HEADER]: buildInfo().version,
        "content-type": isPicture ? "application/octet-stream" : "application/json",
        ...(lease === undefined ? {} : { [KNOWLEDGE_LEASE_HEADER]: lease }),
      },
      payload: isPicture ? body : JSON.stringify(body),
    });
    return { status: answer.statusCode, json: answer.body === "" ? undefined : answer.json() };
  };
  const { id } = await w.source();
  const site = (method: "GET" | "POST", step = "", body?: unknown, who = w.expert) =>
    w.call(who, method, `${id}/site${step}`, body);
  /** Connects the container; a job that waits is taken. */
  const take = async (lane: "wiki" | "other") => {
    const job: KnowledgeJobOffer = (await ask(KNOWLEDGE_JOBS_PATHS.wait, { lane })).json;
    const at = (path: string, number = 1) =>
      path.replace(":id", job.id).replace(":number", String(number));
    let number = job.next;
    return {
      job,
      next: async (): Promise<string[]> =>
        (await ask(at(KNOWLEDGE_JOBS_PATHS.next), {}, job.lease)).json.addresses,
      nextRaw: () => ask(at(KNOWLEDGE_JOBS_PATHS.next), {}, job.lease),
      batch: async (body: object, again = 0) => {
        const answer = await ask(at(KNOWLEDGE_JOBS_PATHS.batch, number - again), body, job.lease);
        if (answer.status === 200 && again === 0) number++;
        return answer.status === 200 ? "stored" : answer.json.refused;
      },
      picture: async (bytes: Buffer) =>
        (await ask(at(KNOWLEDGE_JOBS_PATHS.picture), bytes, job.lease)).json,
      end: async (body: object = { outcome: "done" }) => {
        const answer = await ask(at(KNOWLEDGE_JOBS_PATHS.end), body, job.lease);
        return answer.status === 200 ? "ended" : answer.json.refused;
      },
    };
  };
  const connect = async () => {
    // Without a job the request would wait for one.
    await w.server.app.knowledgeJobs.addSelfTest(null);
    const { end } = await take("other");
    await end({ outcome: "failed", reason: "error" });
    await w.server.app.knowledgeJobs.endAll();
  };
  const look = async (body: object = LOOKED, start = START, pictures = false) => {
    const asked = await site("POST", "/look", { start, pictures });
    if (asked.status !== 201) throw new Error(JSON.stringify(asked.json));
    const { batch, end } = await take("other");
    expect([await batch(body), await end()]).toEqual(["stored", "ended"]);
    return asked.json.id as string;
  };
  const start = async (pictures = false) => {
    const started = await site("POST", "/start", { look: await look(LOOKED, START, pictures) });
    expect(started.status, JSON.stringify(started.json)).toBe(200);
    return take("wiki");
  };
  await connect();
  return {
    ...{ ...w, id, site, take, look, start, connect },
    progress: async () => (await site("GET")).json.progress,
    state: async () => (await w.call(w.expert, "GET", `${id}/state`)).json,
    now: () => now,
    later: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
}
