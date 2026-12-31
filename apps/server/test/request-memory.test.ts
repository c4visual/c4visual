import http from "node:http";
import type { AddressInfo } from "node:net";
import { ImportPreview, REPEAT_HEADER, RequestOutcome } from "@c4visual/api-contract";
import { readImportFile } from "@c4visual/import";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, onTestFinished, test, vi } from "vitest";
import { table, xlsx } from "../../../packages/import/test/import-fixtures.ts";
import { roleAssignments } from "../src/db/schema.ts";
import { ApiProblem } from "../src/errors.ts";
import type { AppDependencies } from "../src/index.ts";
import { ProposalService } from "../src/proposals/proposal-service.ts";
import { REPEAT_LIMITS, type RepeatKey, RequestMemory } from "../src/routes/request-memory.ts";
import { STOP_UNTIL } from "../src/stopping.ts";
import { useSeededRepository } from "./git-seed.ts";
import { eventually, sessionFor, useTestServer } from "./helpers.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";
import { TestClock } from "./stop-clock.ts";

// A save whose answer got lost (#939): the same id saves once, and `requestOutcome` tells how it ended.

const uuid = (at: number) => `00000000-0000-4000-8000-${String(at).padStart(12, "0")}`;
const keyOf = (at: number, more: Partial<RepeatKey> = {}): RepeatKey => ({
  userId: "anna",
  id: uuid(at),
  rights: "expert",
  content: "file",
  ...more,
});
/** A save that ends when the test says so. */
const gate = <T>() => Promise.withResolvers<T>();

describe("the memory of saves", () => {
  test("the same id runs once: meanwhile, and after the end", async () => {
    const memory = new RequestMemory();
    const { promise, resolve } = gate<string>();
    let runs = 0;
    const work = () => {
      runs++;
      return promise;
    };
    const both = [memory.run(keyOf(1), 201, work), memory.run(keyOf(1), 201, work)];
    expect(await memory.outcome(keyOf(1), 0)).toEqual({ state: "running" });
    resolve("#1");
    expect(await Promise.all(both)).toEqual(["#1", "#1"]);
    expect(await memory.run(keyOf(1), 201, work)).toBe("#1");
    expect(await memory.outcome(keyOf(1))).toEqual({ state: "ended", status: 201, body: "#1" });
    expect(runs).toBe(1);
    // Another click is another save.
    await memory.run(keyOf(2), 201, work);
    expect(runs).toBe(2);
  });

  test("a refusal is told again, and a failure without its reason", async () => {
    const memory = new RequestMemory();
    const refused = () => Promise.reject(new ApiProblem("ref_changed", "moved", { preview: 1 }));
    const body = { code: "ref_changed", message: "moved", details: { preview: 1 } };
    await expect(memory.run(keyOf(1), 200, refused)).rejects.toMatchObject(body);
    await expect(memory.run(keyOf(1), 200, refused)).rejects.toMatchObject({ status: 409, body });
    expect(await memory.outcome(keyOf(1))).toEqual({ state: "ended", status: 409, body });
    const broken = () => Promise.reject(new Error("disk full at /srv/repo"));
    await expect(memory.run(keyOf(2), 200, broken)).rejects.toThrow("disk full");
    const outcome = await memory.outcome(keyOf(2));
    expect(outcome).toMatchObject({ status: 500, body: { code: "internal_error" } });
    expect(JSON.stringify(outcome)).not.toContain("disk");
  });

  test("a save that throws at once has ended too", async () => {
    let now = 0;
    const memory = new RequestMemory(() => now);
    const refused = (): Promise<string> => {
      throw new ApiProblem("invalid_changes", "nothing to do");
    };
    const code = "invalid_changes";
    await expect(memory.run(keyOf(1), 200, refused)).rejects.toMatchObject({ code });
    await expect(memory.run(keyOf(1), 200, refused)).rejects.toMatchObject({ body: { code } });
    expect(await memory.outcome(keyOf(1), 0)).toMatchObject({ state: "ended", status: 422 });
    now = REPEAT_LIMITS.keptMs;
    expect(await memory.outcome(keyOf(1), 0)).toBeUndefined();
  });

  test("a save without an answer (204) is told again as well", async () => {
    const memory = new RequestMemory();
    let runs = 0;
    const work = async () => {
      runs++;
    };
    for (let time = 0; time < 2; time++)
      expect(await memory.run(keyOf(1), 204, work)).toBeUndefined();
    expect(runs).toBe(1);
    expect(await memory.outcome(keyOf(1))).toEqual({ state: "ended", status: 204 });
  });

  test("another content, another person and changed rights get no answer", async () => {
    const memory = new RequestMemory();
    await memory.run(keyOf(1), 200, async () => "saved");
    const work = async () => "second";
    for (const other of [{ content: "another file" }, { rights: "viewer" }])
      await expect(memory.run(keyOf(1, other), 200, work)).rejects.toMatchObject({
        code: "conflict",
      });
    expect(await memory.outcome(keyOf(1, { rights: "viewer" }))).toBeUndefined();
    expect(await memory.outcome(keyOf(1, { userId: "ben" }))).toBeUndefined();
    // Ben's own save may have any id.
    expect(await memory.run(keyOf(1, { userId: "ben" }), 200, work)).toBe("second");
  });

  test("it forgets after its time, and the oldest when a person has too many", async () => {
    let now = 0;
    const memory = new RequestMemory(() => now);
    for (let at = 0; at <= REPEAT_LIMITS.perPerson; at++)
      await memory.run(keyOf(at), 200, async () => at);
    expect(await memory.outcome(keyOf(0))).toBeUndefined();
    expect(await memory.outcome(keyOf(1))).toMatchObject({ body: 1 });
    now = REPEAT_LIMITS.keptMs;
    expect(await memory.outcome(keyOf(1))).toBeUndefined();
  });

  test("a save that runs is always known, however many run: once, and a server that stops waits (#1003)", async () => {
    const memory = new RequestMemory();
    const [others, extra] = [gate<string>(), gate<string>()];
    const many = REPEAT_LIMITS.all + 1;
    const running = Array.from({ length: many }, (_, at) =>
      memory.run(keyOf(at), 200, () => others.promise),
    );
    let runs = 0;
    const save = () =>
      memory.run(keyOf(9999), 201, () => {
        runs++;
        return extra.promise;
      });
    const both = [save(), save()];
    expect(await memory.outcome(keyOf(9999), 0)).toEqual({ state: "running" });
    others.resolve("saved");
    await Promise.all(running);
    let hasSettled = false;
    const settled = memory.settled().then(() => {
      hasSettled = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(hasSettled).toBe(false);
    extra.resolve("the last one");
    expect(await Promise.all(both)).toEqual(["the last one", "the last one"]);
    await settled;
    expect(runs).toBe(1);
    // Its answer is kept, though more than the limit ended before it.
    expect(await memory.run(keyOf(9999), 201, async () => "second")).toBe("the last one");
  });

  test("the one that ended first is forgotten first, not the one that began first (#1003)", async () => {
    const memory = new RequestMemory();
    const long = gate<string>();
    const first = memory.run(keyOf(0), 200, () => long.promise);
    for (let at = 1; at < REPEAT_LIMITS.perPerson; at++)
      await memory.run(keyOf(at), 200, async () => at);
    long.resolve("the long one");
    await first;
    // One more than there is room for.
    await memory.run(keyOf(REPEAT_LIMITS.perPerson), 200, async () => "one more");
    expect(await memory.outcome(keyOf(0))).toMatchObject({ body: "the long one" });
    expect(await memory.outcome(keyOf(1))).toBeUndefined();
    expect(await memory.outcome(keyOf(2))).toMatchObject({ body: 2 });
  });

  test("who waits for a save is told its end, also when it is forgotten the same moment", async () => {
    const memory = new RequestMemory();
    const all = gate<string>();
    const runs = Array.from({ length: REPEAT_LIMITS.perPerson + 5 }, (_, at) =>
      memory.run(keyOf(at), 200, () => all.promise),
    );
    const asked = memory.outcome(keyOf(0));
    all.resolve("saved");
    await Promise.all(runs);
    expect(await asked).toEqual({ state: "ended", status: 200, body: "saved" });
    expect(await memory.outcome(keyOf(0))).toBeUndefined();
  });

  test("the limit of an answer counts bytes, and an answer that is none still ends the save (#1003)", async () => {
    const memory = new RequestMemory();
    const chinese = "界".repeat(REPEAT_LIMITS.answerBytes / 2);
    expect(await memory.run(keyOf(1), 200, async () => chinese)).toBe(chinese);
    expect(await memory.outcome(keyOf(1))).toEqual({ state: "ended", status: 200 });
    const circle: { self?: unknown } = {};
    circle.self = circle;
    for (const [at, odd] of [circle, 10n, Symbol("started")].entries()) {
      expect(await memory.run(keyOf(10 + at), 200, async () => odd)).toBe(odd);
      expect(await memory.outcome(keyOf(10 + at))).toEqual({ state: "ended", status: 200 });
    }
    await memory.settled();
  });

  test("an answer that is too large is not kept, and still nothing runs twice", async () => {
    const memory = new RequestMemory();
    const large = "a".repeat(REPEAT_LIMITS.answerBytes);
    expect(await memory.run(keyOf(1), 200, async () => large)).toBe(large);
    // It came in: told apart from every refusal (#1022), with the status and code it always had.
    await expect(memory.run(keyOf(1), 200, async () => "second")).rejects.toMatchObject({
      ...{ code: "conflict", statusCode: 409, details: { reason: "answered" } },
    });
    await expect(
      memory.run(keyOf(1, { content: "another file" }), 200, async () => "second"),
    ).rejects.toMatchObject({ code: "conflict", details: undefined });
  });

  test("what was kept goes after its time, also when nobody saves or asks any more (#1022)", async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const forgotten = vi.spyOn(Map.prototype, "delete");
    onTestFinished(() => forgotten.mockRestore());
    const memory = new RequestMemory();
    await memory.run(keyOf(1), 200, async () => "first");
    await vi.advanceTimersByTimeAsync(REPEAT_LIMITS.keptMs / 2);
    await memory.run(keyOf(2), 200, async () => "second");
    forgotten.mockClear();
    // The timers of the test are in maps, too.
    const gone = () =>
      forgotten.mock.calls.map(([name]) => name).filter((name) => typeof name === "string");
    await vi.advanceTimersByTimeAsync(REPEAT_LIMITS.keptMs / 2 - 1);
    expect(gone()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(gone()).toEqual([`anna ${uuid(1)}`]);
    await vi.advanceTimersByTimeAsync(REPEAT_LIMITS.keptMs / 2);
    expect(gone()).toEqual([`anna ${uuid(1)}`, `anna ${uuid(2)}`]);
    // Nothing is left to wait for.
    expect(vi.getTimerCount()).toBe(0);
  });

  test("the timer keeps no server alive, and a clock that stands still or goes back does not make it run hot", async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    let time = 1_000_000_000;
    const memory = new RequestMemory(() => time);
    const timers = vi.spyOn(globalThis, "setTimeout");
    onTestFinished(() => timers.mockRestore());
    await memory.run(keyOf(1), 200, async () => "first");
    const timer = timers.mock.results.at(-1)?.value as NodeJS.Timeout;
    expect(timer.hasRef()).toBe(false);
    timers.mockClear();
    time -= 60 * 60_000;
    await vi.advanceTimersByTimeAsync(REPEAT_LIMITS.keptMs * 3);
    expect(timers.mock.calls.length).toBeLessThanOrEqual(3);
    memory.close();
    expect(vi.getTimerCount()).toBe(0);
  });

  test("a server that stops waits for a save, not for ever, and then lets none begin (#1022)", async () => {
    const memory = new RequestMemory();
    const hangs = gate<string>();
    const save = memory.run(keyOf(1), 200, () => hangs.promise);
    expect(await memory.settled(20)).toBe(1);
    hangs.resolve("done");
    expect(await memory.settled(20)).toBe(0);
    expect(await save).toBe("done");
    memory.close();
    let runs = 0;
    const late = memory.run(keyOf(2), 200, async () => ++runs);
    await expect(late).rejects.toMatchObject({ code: "service_unavailable" });
    expect(runs).toBe(0);
  });
});

const seeded = useSeededRepository([
  {
    ref: "main",
    parent: null,
    files: {
      "c4visual.json": WORKSPACE_CONFIG,
      "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n  owner it\n}\n',
      "departments/it/it.c4v": 'department it "IT" {}\n',
    },
  },
]);
const startServer = useTestServer({ warm: true, compiles: true });
const LIST = xlsx([
  {
    name: "Systeme",
    data: table([
      ["ID", "Name", "Kategorie"],
      ["plm", "PLM", "PLM"],
    ]),
  },
]);

const open: http.Server[] = [];
afterEach(() => {
  for (const proxy of open.splice(0)) {
    proxy.closeAllConnections();
    proxy.close();
  }
});

/** A proxy that tears the connection of a save, or answers in the server's place, as soon as `cut` resolves. */
async function proxyTo(port: number, how: "torn" | 504, cut: () => Promise<unknown>) {
  const proxy = http.createServer((request, response) => {
    const { url: path, method, headers } = request;
    const upstream = http.request({ host: "127.0.0.1", port, path, method, headers }, (answer) => {
      response.writeHead(answer.statusCode ?? 500, answer.headers);
      answer.pipe(response);
    });
    upstream.on("error", () => {});
    request.pipe(upstream);
    if (method !== "POST" || path?.endsWith("/preview")) return;
    void cut().then(() => {
      upstream.destroy();
      if (how === "torn") response.destroy();
      else response.writeHead(how, { "content-type": "text/html" }).end("<h1>Time-out</h1>");
    });
  });
  open.push(proxy);
  await new Promise<void>((done) => proxy.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
}

/** A server behind such a proxy, with a list that was checked. The save waits in it until `goOn`. */
async function behindProxy(
  how: "torn" | 504,
  deps: Pick<AppDependencies, "afterClose" | "stopClock"> = {},
) {
  const { repoPath, workspace } = await seeded().copy();
  const [arrived, goOn] = [gate<void>(), gate<void>()];
  let reads = 0;
  const server = await startServer({
    config: { repoPath },
    deps: {
      ...deps,
      workspace,
      readImport: async (file, limits) => {
        // The first one is the preview's.
        if (++reads > 1) {
          arrived.resolve();
          await goOn.promise;
        }
        return readImportFile(file, limits);
      },
    },
  });
  const { cookie, userId } = await sessionFor(server, [{ role: "expert" }]);
  await server.app.listen({ port: 0, host: "127.0.0.1" });
  const { port } = server.app.server.address() as AddressInfo;
  const base = await proxyTo(port, how, () => arrived.promise);
  const file = { name: "liste.xlsx", data: Buffer.from(LIST).toString("base64") };
  const send = (path: string, body: object, id?: string) =>
    fetch(`${base}/api/v1/refs/main/import${path}`, {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/json",
        ...(id === undefined ? {} : { [REPEAT_HEADER]: id }),
      },
      body: JSON.stringify({ file, ...body }),
    });
  const seen = ImportPreview.parse(await (await send("/preview", {})).json());
  const saved = {
    commit: { expectedHead: seen.baseCommit, planHash: seen.plan?.planHash },
    proposal: { base: seen.baseCommit, title: "Liste" },
  };
  const ask = async (id: string) => {
    const response = await fetch(`${base}/api/v1/requests/${id}`, { headers: { cookie } });
    return { status: response.status, body: await response.json() };
  };
  const proposals = async () => {
    const answer = await server.app.inject({ url: "/api/v1/proposals", headers: { cookie } });
    return answer.json().proposals.length as number;
  };
  return {
    server,
    workspace,
    userId,
    cookie,
    file,
    send,
    saved,
    ask,
    proposals,
    arrived: arrived.promise,
    goOn: goOn.resolve,
    seen,
  };
}

describe("a proxy cuts the answer of a spreadsheet import off", () => {
  test("a torn connection and the same request again: one proposal, and its number", async () => {
    const { send, saved, ask, proposals, goOn } = await behindProxy("torn");
    const id = uuid(1);
    // As Chromium does it by itself when the connection had been used before.
    for (let time = 0; time < 2; time++)
      await expect(send("/proposals", saved.proposal, id)).rejects.toThrow("fetch failed");
    goOn();
    const { status, body } = await ask(id);
    expect(status).toBe(200);
    expect(RequestOutcome.parse(body)).toMatchObject({
      state: "ended",
      status: 201,
      body: { number: 1, title: "Liste" },
    });
    expect(await proposals()).toBe(1);
  });

  test("a time-out page: the changes are in main, and the page can say so", async () => {
    const { send, saved, ask, goOn, workspace, userId, server, cookie, file } =
      await behindProxy(504);
    const id = uuid(2);
    expect((await send("", saved.commit, id)).status).toBe(504);
    goOn();
    const { body } = await ask(id);
    expect(body).toMatchObject({ state: "ended", status: 200, body: { ref: "main" } });
    expect(body).toMatchObject({ body: { commit: await workspace.resolve("main") } });
    // Another content under the same id is refused, and an id nobody used is not known.
    const other = await server.app.inject({
      method: "POST",
      url: "/api/v1/refs/main/import",
      headers: { cookie, [REPEAT_HEADER]: id },
      payload: { file, ...saved.commit, message: "Something else" },
    });
    expect(other.json()).toMatchObject({ code: "conflict" });
    expect((await ask(uuid(3))).status).toBe(404);
    // Whose role changed meanwhile gets no answer.
    await server.db
      .update(roleAssignments)
      .set({ role: "viewer" })
      .where(eq(roleAssignments.userId, userId));
    expect((await ask(id)).status).toBe(404);
  });

  test("a server that stops lets the save end that nobody waits for", async () => {
    const { send, saved, goOn, workspace, server, seen } = await behindProxy("torn");
    await expect(send("", saved.commit, uuid(4))).rejects.toThrow("fetch failed");
    const closed = server.app.close();
    goOn();
    await closed;
    expect(await workspace.resolve("main")).not.toBe(seen.baseCommit);
  });

  test("also one whose request was still on its way in: it ends before anything it needs closes, the database last (#1022)", async () => {
    let atTheEnd: string | null | undefined;
    // One of the many that stop in between.
    const stopped = vi.spyOn(ProposalService.prototype, "stop");
    onTestFinished(() => stopped.mockRestore());
    const world = await behindProxy("torn", {
      afterClose: async () => {
        atTheEnd = await world.workspace.resolve("main");
      },
    });
    const { server, cookie, file, saved, seen, arrived, goOn } = world;
    const body = JSON.stringify({ file, ...saved.commit });
    const { port } = server.app.server.address() as AddressInfo;
    const request = http.request({
      ...{ host: "127.0.0.1", port, method: "POST", path: "/api/v1/refs/main/import" },
      headers: {
        ...{ cookie, "content-type": "application/json", [REPEAT_HEADER]: uuid(5) },
        "content-length": Buffer.byteLength(body),
      },
    });
    request.on("error", () => {});
    const isComing = new Promise((done) => server.app.server.once("request", done));
    request.write(body.slice(0, 10));
    await isComing;
    const closed = server.app.close();
    // The server has begun to stop, with no save it knows of.
    await new Promise((done) => setTimeout(done, 20));
    request.end(body.slice(10));
    await arrived;
    request.destroy();
    await new Promise((done) => setTimeout(done, 20));
    expect(stopped).not.toHaveBeenCalled();
    expect(atTheEnd).toBeUndefined();
    goOn();
    await closed;
    expect(stopped).toHaveBeenCalled();
    expect(atTheEnd).toBe(await world.workspace.resolve("main"));
    expect(atTheEnd).not.toBe(seen.baseCommit);
  });

  test("a save that hangs from before the stop does not keep the server open: the log tells of it, and the database closes (#1060)", async () => {
    const clock = new TestClock();
    let hasClosed = false;
    const { send, saved, goOn, arrived, server, workspace, seen } = await behindProxy("torn", {
      stopClock: clock,
      afterClose: async () => {
        hasClosed = true;
      },
    });
    await expect(send("", saved.commit, uuid(6))).rejects.toThrow("fetch failed");
    await arrived;
    const knowledge = vi.spyOn(server.app.knowledgeJobs, "close");
    const closed = server.app.close();
    await eventually(async () => knowledge.mock.calls.length > 0);
    // Each time it waits for the save; what lies between needs no time of this clock.
    for (const at of [STOP_UNTIL.requests, STOP_UNTIL.lateSaves, STOP_UNTIL.lastSaves]) {
      expect(hasClosed).toBe(false);
      await clock.reach(at);
    }
    await closed;
    expect(hasClosed).toBe(true);
    const warnings = server.logs
      .map((line) => JSON.parse(line))
      .filter(({ msg }) => msg.startsWith("stopping"));
    const told = "stopping although saves still run";
    expect(warnings.map(({ msg, running }) => [msg, running])).toEqual(Array(3).fill([told, 1]));
    expect(await workspace.resolve("main")).toBe(seen.baseCommit);
    goOn();
    await server.app.requestMemory?.settled();
  });
});
