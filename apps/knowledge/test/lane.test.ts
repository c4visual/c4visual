// One loop of the container against a fake server: a job from start to end, and what it does when the server refuses, is
// away or takes the job back.
import { createHash } from "node:crypto";
import {
  KNOWLEDGE_LEASE_HEADER,
  KNOWLEDGE_TIMES,
  KNOWLEDGE_VERSION_HEADER,
  type KnowledgeRefusal,
} from "@c4visual/api-contract";
import { expect, onTestFinished, test, vi } from "vitest";
import { selfTestPicture } from "../src/jobs/self-test";
import { type LaneOptions, PAUSES as REAL_PAUSES, runLane } from "../src/lane";
import { createLog } from "../src/log";
import { Refused, ServerClient, Unavailable } from "../src/server-client";
import { type Answer, type Asked, fakeServer } from "./fake-server";

const TOKEN = "container-test-credential-0123456789";
const JOB = "11111111-1111-4111-8111-111111111111";
const LEASE = "22222222-2222-4222-8222-222222222222";
const CHALLENGE = "c".repeat(64);
const HASH = "a".repeat(64);
const PAUSES = { refused: 20, first: 1, longest: 5 };

const offer = (next = 1) => ({
  id: JOB,
  lease: LEASE,
  next,
  job: { kind: "self-test", parameters: { challenge: CHALLENGE, batches: 3 } },
});
const refusal = (status: number, refused: KnowledgeRefusal["refused"], more = {}): Answer => ({
  status,
  body: { refused, ...more },
});
const nameOf = (asked: Asked) =>
  asked.url.replace(`/internal/knowledge/jobs/`, "").replace(JOB, "*");

/** Runs the lane until `done` says so, with the answers of a well-behaved server unless `answer` has another one. */
async function run(options: {
  readonly answer?: (name: string, asked: Asked) => Answer | null | undefined;
  readonly done: (names: readonly string[]) => boolean;
  readonly next?: number;
  readonly renewMs?: number;
}) {
  const stop = new AbortController();
  onTestFinished(() => stop.abort());
  let given = false;
  const names: string[] = [];
  const server = await fakeServer((asked) => {
    const name = nameOf(asked);
    names.push(name);
    const special = options.answer?.(name, asked);
    if (options.done(names)) stop.abort();
    if (special !== undefined) return special;
    if (name === "wait") {
      if (given) return { status: 204 };
      given = true;
      return { body: offer(options.next) };
    }
    return { body: name === "*/pictures" ? { hash: HASH } : {} };
  });
  const lines: string[] = [];
  await runLane({
    lane: "other",
    site: undefined as never,
    alone: (work) => work(),
    client: new ServerClient({ serverUrl: server.url, token: TOKEN, version: "1.2.3" }),
    log: createLog((line) => lines.push(line)),
    signal: stop.signal,
    alive: () => {},
    pauses: PAUSES,
    ...(options.renewMs === undefined ? {} : { renewMs: options.renewMs }),
  });
  return { names, asked: server.asked, log: lines.join("") };
}

/** The lane has ended its job and asks for the next. */
const nextAsked = (names: readonly string[]) =>
  names.length > 1 && names.at(-1) === "wait" && names.some((name) => name !== "wait");

test("a self-test: three batches, the picture before the one that names it, then the end", async () => {
  const { names, asked, log } = await run({ done: nextAsked });
  expect(names).toEqual([
    "wait",
    "*/batches/1",
    "*/batches/2",
    "*/pictures",
    "*/batches/3",
    "*/end",
    "wait",
  ]);
  const answerOf = (number: number) =>
    createHash("sha256").update(`${CHALLENGE}:${number}`).digest("hex");
  expect(JSON.parse(String(asked[1]?.body))).toEqual({ answer: answerOf(1), picture: null });
  expect(JSON.parse(String(asked[4]?.body))).toEqual({ answer: answerOf(3), picture: HASH });
  expect(asked[3]?.body.equals(selfTestPicture())).toBe(true);
  for (const { headers } of asked) {
    expect(headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(headers[KNOWLEDGE_VERSION_HEADER]).toBe("1.2.3");
  }
  for (const { headers } of asked.slice(1, 6)) expect(headers[KNOWLEDGE_LEASE_HEADER]).toBe(LEASE);
  expect(asked[0]?.headers[KNOWLEDGE_LEASE_HEADER]).toBeUndefined();
  expect(log).not.toContain(TOKEN);
});

test("a job given out again goes on after the last stored batch", async () => {
  const { names } = await run({ next: 3, done: nextAsked });
  expect(names).toEqual(["wait", "*/pictures", "*/batches/3", "*/end", "wait"]);
});

test("while the server is away the same batch is sent again until it is taken", async () => {
  let failures = 0;
  const { names } = await run({
    done: nextAsked,
    answer: (name) => {
      if (name !== "*/batches/1" || failures === 3) return undefined;
      failures += 1;
      return failures === 1 ? refusal(503, "closing") : { status: 500, body: "?" };
    },
  });
  expect(names.filter((name) => name === "*/batches/1")).toHaveLength(4);
  expect(names).toContain("*/end");
});

test("a picture whose answer got lost is sent again, and only then", async () => {
  let lost = 0;
  const { names } = await run({
    done: nextAsked,
    answer: (name) =>
      name === "*/pictures" && lost++ < 2 ? { status: 502, body: "?" } : undefined,
  });
  expect(names.filter((name) => name === "*/pictures")).toHaveLength(3);
  expect(names.slice(-3)).toEqual(["*/batches/3", "*/end", "wait"]);
});

test("a job that is not ours any more is dropped without another word about it", async () => {
  const { names, log } = await run({
    done: nextAsked,
    answer: (name) => (name === "*/batches/2" ? refusal(409, "lease-lost") : undefined),
  });
  expect(names).toEqual(["wait", "*/batches/1", "*/batches/2", "wait"]);
  expect(log).toContain("not ours any more");
});

test("the lease is renewed beside the work, and its loss ends the work", async () => {
  let renewed = 0;
  const { names } = await run({
    renewMs: 5,
    done: nextAsked,
    answer: (name) => {
      // The batch never gets an answer: only the renewal says that the job is gone.
      if (name === "*/batches/1") return null;
      if (name !== "*/renew") return undefined;
      renewed += 1;
      return renewed < 3 ? undefined : refusal(409, "lease-lost");
    },
  });
  expect(names.filter((name) => name === "*/renew")).toHaveLength(3);
  expect(names).not.toContain("*/end");
});

/**
 * The pages for admins say „Gerade kein Kontakt“ after two waits without a request (`KNOWLEDGE_QUIET_MS` of the server): however long something takes here, the
 * server hears of it before.
 */
test.each([
  ["a file of 2,000 pages is read", { kind: "file", parameters: { reader: "probe", bytes: 1 } }],
  ["a site wants long pauses between two pages", { kind: "site", parameters: {} }],
  ["there is no job, and the search model starts", null],
] as const)("for ten minutes %s: a sign of life at least every 25 seconds", async (_what, job) => {
  vi.useFakeTimers();
  const stop = new AbortController();
  onTestFinished(() => {
    stop.abort();
    vi.useRealTimers();
  });
  const signs = [Date.now()];
  const never = () => new Promise<never>(() => {});
  let isGiven = false;
  const client = {
    wait: async () => {
      signs.push(Date.now());
      if (job !== null && !isGiven) {
        isGiven = true;
        return { id: JOB, lease: LEASE, next: 1, job };
      }
      // As the server holds it open.
      await new Promise((resolve) => setTimeout(resolve, KNOWLEDGE_TIMES.wait));
      return null;
    },
    renew: async () => void signs.push(Date.now()),
    // The work itself says nothing all the time.
    ...{ next: never, input: never, picture: never, batch: never, end: never },
  } as unknown as LaneOptions["client"];
  void runLane({
    ...{ lane: "other", client, signal: stop.signal, alive: () => {}, pauses: PAUSES },
    log: createLog(() => {}),
    alone: never,
    site: new Proxy({}, { get: () => never }) as LaneOptions["site"],
  });
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  signs.push(Date.now());
  const gaps = signs.slice(1).map((at, index) => at - (signs[index] as number));
  expect(signs.length).toBeGreaterThan(20);
  expect(Math.max(...gaps)).toBeLessThanOrEqual(KNOWLEDGE_TIMES.wait);
});

/** For so long after its start the server says that it waits for the container (`KNOWLEDGE_AWAITED_MS`): one that is there asks well before. */
test.each([
  ["away", new Unavailable("test")],
  ["of another version", new Refused({ refused: "version" })],
] as const)(
  "while the server is %s it is asked at least every 20 seconds",
  async (_what, answer) => {
    vi.useFakeTimers();
    const stop = new AbortController();
    onTestFinished(() => {
      stop.abort();
      vi.useRealTimers();
    });
    const asked: number[] = [];
    const wait = async () => {
      asked.push(Date.now());
      throw answer;
    };
    void runLane({
      ...{ lane: "other", signal: stop.signal, alive: () => {}, pauses: REAL_PAUSES },
      client: { wait } as unknown as LaneOptions["client"],
      log: createLog(() => {}),
      alone: () => new Promise<never>(() => {}),
      site: {} as LaneOptions["site"],
    });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    const gaps = asked.slice(1).map((at, index) => at - (asked[index] as number));
    expect(gaps.length).toBeGreaterThan(20);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(20_000);
  },
);

test.each([
  ["a refused batch", refusal(422, "batch"), "refused"],
  [
    "a body the server does not read",
    { status: 413, body: { code: "payload_too_large" } },
    "refused",
  ],
])("%s ends the job with a fixed reason", async (_name, answer, reason) => {
  const { names, asked } = await run({
    done: nextAsked,
    answer: (name) => (name === "*/batches/1" ? answer : undefined),
  });
  expect(names).toEqual(["wait", "*/batches/1", "*/end", "wait"]);
  expect(JSON.parse(String(asked[2]?.body))).toEqual({ outcome: "failed", reason });
});

test("a picture the server does not take ends the self-test", async () => {
  const { asked } = await run({
    next: 3,
    done: nextAsked,
    answer: (name) => (name === "*/pictures" ? { body: { lost: "broken" } } : undefined),
  });
  expect(JSON.parse(String(asked[2]?.body))).toEqual({ outcome: "failed", reason: "error" });
});

test("a refused credential or version is said once, with what to do, and asked again later", async () => {
  const waits = (count: number) => (names: readonly string[]) => names.length === count;
  const version = await run({
    done: waits(3),
    answer: () => refusal(409, "version", { server: "1.2.4" }),
  });
  expect(version.log.match(/until both are updated/g)).toHaveLength(1);
  expect(version.log).toContain('"serverVersion":"1.2.4"');
  const credential = await run({ done: waits(3), answer: () => refusal(401, "credential") });
  expect(credential.log.match(/C4V_KNOWLEDGE_TOKEN/g)).toHaveLength(1);
});

test("the credential follows no redirect", async () => {
  const elsewhere = await fakeServer(() => ({ status: 204 }));
  await run({
    done: (names) => names.length === 2,
    answer: () => ({ status: 307, headers: { location: `${elsewhere.url}/internal` } }),
  });
  expect(elsewhere.asked).toEqual([]);
});

test("a server that is gone without an answer or a reset is asked again after 35 s, not only when the page calls it lost", async () => {
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const limits: number[] = [];
  // A thousand times faster.
  const spy = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    limits.push(ms);
    return timeout(ms === 35_000 ? 35 : ms);
  });
  onTestFinished(() => spy.mockRestore());
  let waits = 0;
  const { names, log } = await run({
    answer: (name) => (name === "wait" && ++waits === 1 ? null : undefined),
    done: (all) => all.includes("*/end"),
  });
  expect(names.slice(0, 2)).toEqual(["wait", "wait"]);
  expect(names.at(-1)).toBe("*/end");
  expect(log).toContain("the server is not available, trying again");
  // Only the request that waits for a job is cut that short: pictures and batches keep their minute.
  expect(limits.slice(0, 2)).toEqual([35_000, 35_000]);
  expect(new Set(limits.slice(2, names.length))).toEqual(new Set([60_000]));
});
