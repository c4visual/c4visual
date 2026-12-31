// A server that stops (#1060): what others hang on ends first, every wait has a limit, and all of them together stay below the time that Compose and Kubernetes
// give the server. The time is the tests' own.
import { globSync, readFileSync } from "node:fs";
import { type AddressInfo, connect } from "node:net";
import { resolve } from "node:path";
import { Duplex } from "node:stream";
import fastify from "fastify";
import { describe, expect, onTestFinished, test } from "vitest";
import { REPEAT_LIMITS, type RepeatKey, RequestMemory } from "../src/routes/request-memory.ts";
import { STOP_UNTIL, Stopping } from "../src/stopping.ts";
import { TestClock } from "./stop-clock.ts";

const KEY: RepeatKey = { userId: "u1", id: "a", rights: "all", content: "x" };
const never = () => new Promise<never>(() => {});

/** A server with a page that answers when the test says so, and what it did while it stopped. */
async function world(afterClose?: () => Promise<void>) {
  const clock = new TestClock();
  const told: { readonly msg: string; readonly at: number; readonly service?: string }[] = [];
  const done: string[] = [];
  const stream = {
    write: (line: string) => {
      const { msg, level, service } = JSON.parse(line);
      if (level >= 40) told.push({ msg, at: clock.now(), ...(service ? { service } : {}) });
    },
  };
  const app = fastify({ logger: { level: "info", stream } });
  const saves = new RequestMemory();
  const stopping = new Stopping(app, saves, {
    clock,
    afterClose: afterClose ?? (async () => void done.push("database")),
  });
  /** Work that takes `ms`. */
  const takes = (ms: number) => new Promise<void>((over) => clock.after(ms, over));
  let answer = () => {};
  let arrived = () => {};
  const isHere = new Promise<void>((there) => {
    arrived = there;
  });
  app.get("/", () => {
    arrived();
    return new Promise((over) => {
      answer = () => over({ ok: true });
    });
  });
  /** Sends the request and waits until it is there. */
  const ask = async () => {
    const { port } = app.server.address() as AddressInfo;
    const response = fetch(`http://127.0.0.1:${port}/`).then(
      ({ status }) => status,
      () => "cut",
    );
    await isHere;
    return { response, answer: () => answer() };
  };
  const listen = () => app.listen({ port: 0, host: "127.0.0.1" });
  onTestFinished(() => app.server.closeAllConnections());
  return { app, clock, told, done, saves, stopping, takes, ask, listen };
}

describe("a stop with nothing in its way", () => {
  test("takes no time: the services in reverse order, the database last", async () => {
    const { app, clock, told, done, stopping, listen } = await world();
    for (const name of ["one", "two"]) stopping.onStop(name, () => done.push(name));
    stopping.complete();
    await listen();
    await app.close();
    expect(done).toEqual(["two", "one", "database"]);
    expect([clock.now(), clock.isAwaited, told]).toEqual([0, false, []]);
  });

  test("a save that takes 14 seconds ends and is answered, and so is a request", async () => {
    const { app, clock, told, done, saves, stopping, takes, ask, listen } = await world();
    stopping.complete();
    await listen();
    const request = await ask();
    const save = saves.run(KEY, 200, async () => {
      await takes(14_000);
      done.push("save");
      return "saved";
    });
    const closed = app.close();
    await clock.next();
    request.answer();
    await clock.until(closed);
    expect(await save).toBe("saved");
    expect(await request.response).toBe(200);
    expect([done, clock.now(), told]).toEqual([["save", "database"], 14_000, []]);
  });
});

describe("a connection that wants nothing more", () => {
  test("ends with the answer it was waiting for, without the time a browser would keep it", async () => {
    const { app, clock, told, stopping, ask, listen } = await world();
    stopping.complete();
    await listen();
    const request = await ask();
    const closed = app.close();
    await clock.next(100);
    request.answer();
    await closed;
    expect(await request.response).toBe(200);
    expect([clock.now(), told]).toEqual([100, []]);
  });

  // A slow line: Node takes a connection for idle as soon as it has the whole answer, long before it has gone out.
  test("never takes the answer with it that is still on its way to somebody else", async () => {
    const { app, clock, told, stopping, ask, listen } = await world();
    const size = 1_000_000;
    app.get("/large", async () => "x".repeat(size));
    stopping.complete();
    await listen();
    let got = 0;
    let goOn = () => {};
    const slow = new Duplex({
      read() {},
      write(chunk, _encoding, taken) {
        got += chunk.length;
        goOn = taken;
      },
    });
    app.server.emit("connection", slow);
    slow.push("GET /large HTTP/1.1\r\nHost: x\r\n\r\n");
    const request = await ask();
    while (got === 0) await new Promise((done) => setImmediate(done));
    const closed = app.close();
    await clock.next(100);
    request.answer();
    expect(await request.response).toBe(200);
    await clock.next(5000);
    expect(slow.destroyed).toBe(false);
    let isClosed = false;
    closed.then(() => {
      isClosed = true;
    });
    while (!isClosed) {
      goOn();
      await new Promise((done) => setImmediate(done));
    }
    expect(got).toBeGreaterThan(size);
    expect(told).toEqual([]);
  });

  test("is gone with everything it asked for when it breaks, also what waited behind another answer", async () => {
    const { app, clock, told, stopping, listen } = await world();
    stopping.complete();
    await listen();
    let asked = 0;
    const all = new Promise<void>((there) => {
      app.server.on("request", () => {
        if (++asked === 20) there();
      });
    });
    const socket = connect((app.server.address() as AddressInfo).port, "127.0.0.1");
    socket.write("GET / HTTP/1.1\r\nHost: x\r\n\r\n".repeat(20));
    await all;
    const closed = app.close();
    await clock.next(100);
    socket.destroy();
    await closed;
    expect([clock.now(), told]).toEqual([100, []]);
  });

  test("ends at once when it never asked for anything", async () => {
    const { app, clock, told, stopping, listen } = await world();
    stopping.complete();
    await listen();
    const socket = connect((app.server.address() as AddressInfo).port, "127.0.0.1");
    await new Promise((there) => app.server.once("connection", there));
    await clock.until(app.close());
    expect([clock.now(), told]).toEqual([10, []]);
    socket.destroy();
  });
});

describe("a save that began before the stop and hangs", () => {
  test("what other requests hang on ends before the wait, and nobody waits for that or stumbles over it", async () => {
    const { app, clock, told, done, saves, stopping } = await world();
    stopping.first(() => {
      throw new Error("no reports");
    });
    stopping.first(never);
    stopping.first(() => done.push("drafts"));
    stopping.complete();
    await app.ready();
    saves.run(KEY, 200, never).catch(() => {});
    const closed = app.close();
    await clock.next(1000);
    expect(done).toEqual(["drafts"]);
    expect(told).toEqual([{ msg: "open work was not ended at the stop", at: 0 }]);
    await clock.until(closed);
    expect(done).toEqual(["drafts", "database"]);
  });

  test("is waited for as long as there is time, with a line in the log each time", async () => {
    const { app, clock, told, done, saves, stopping } = await world();
    stopping.onStop("mail", () => done.push("mail"));
    stopping.complete();
    await app.ready();
    saves.run(KEY, 200, never).catch(() => {});
    await clock.until(app.close());
    const msg = "stopping although saves still run";
    expect(told).toEqual([
      { msg, at: STOP_UNTIL.requests },
      { msg, at: STOP_UNTIL.lateSaves },
      { msg, at: STOP_UNTIL.lastSaves },
    ]);
    expect(done).toEqual(["mail", "database"]);
    // Nothing begins any more.
    await expect(saves.run({ ...KEY, id: "b" }, 200, async () => 1)).rejects.toThrow("stopping");
  });
});

test("a request that hangs is cut, and one save that began late still has its time", async () => {
  const { app, clock, told, done, saves, stopping, takes, ask, listen } = await world();
  stopping.onStop("mail", () => done.push("mail"));
  stopping.complete();
  await listen();
  const request = await ask();
  const closed = app.close();
  while (clock.now() < 17_000) await clock.next(17_000);
  const save = saves.run(KEY, 200, async () => {
    await takes(4000);
    done.push("save");
  });
  await clock.until(closed);
  await save;
  expect(await request.response).toBe("cut");
  expect(told).toEqual([{ msg: "stopping although requests are still open", at: 18_000 }]);
  // Later than the cut, and no wait was given up for it.
  expect(clock.now()).toBe(21_000);
  expect(done).toEqual(["save", "mail", "database"]);
});

test("a service that hangs leaves time to those after it", async () => {
  const { app, clock, told, done, stopping, takes } = await world();
  stopping.onStop("mirror", async () => {
    await takes(3000);
    done.push("mirror");
  });
  stopping.onStop("mail", never);
  stopping.complete();
  await app.ready();
  await clock.until(app.close());
  expect(told).toEqual([
    { msg: "stopping although a service still works", at: 11_750, service: "mail" },
  ]);
  expect(done).toEqual(["mirror", "database"]);
});

test("a service whose stop fails keeps nobody else from stopping, and the stop says so at its end", async () => {
  const { app, done, stopping } = await world();
  stopping.onStop("mail", () => done.push("mail"));
  stopping.onStop("mirror", async () => {
    throw new Error("no mirror");
  });
  stopping.complete();
  await app.ready();
  await expect(app.close()).rejects.toThrow("no mirror");
  expect(done).toEqual(["mail", "database"]);
});

test("everything hangs, with many services: the server is through at its last number, and tells of each", async () => {
  const { app, clock, told, saves, stopping, ask, listen } = await world(never);
  const begun: number[] = [];
  for (let service = 0; service < 40; service++) {
    stopping.onStop(`service ${service}`, () => {
      begun.push(service);
      return never();
    });
  }
  stopping.complete();
  await listen();
  const request = await ask();
  saves.run(KEY, 200, never).catch(() => {});
  await clock.until(app.close());
  expect(clock.now()).toBe(STOP_UNTIL.database);
  // Each is told to stop, also when no time is left.
  expect(begun).toHaveLength(40);
  expect(told.filter(({ service }) => service !== undefined)).toHaveLength(40);
  expect(told.at(-1)?.msg).toBe("stopping although the database is not closed yet");
  expect(await request.response).toBe("cut");
});

describe("nobody adds a wait unseen", () => {
  const root = resolve(import.meta.dirname, "../../..");
  const read = (file: string) => readFileSync(resolve(root, file), "utf8");
  const sources = globSync("apps/server/src/**/*.ts", { cwd: root })
    .map((file) => file.replaceAll("\\", "/").replace("apps/server/src/", ""))
    .filter((file) => file !== "stopping.ts")
    .sort();

  test("only `Stopping` has hooks for the stop, so whatever takes its time there has a limit", () => {
    expect(sources.length).toBeGreaterThan(100);
    const found = sources.filter((file) =>
      /["'`](preClose|onClose)["'`]|\.onClose\(/.test(read(`apps/server/src/${file}`)),
    );
    // The load monitor only ends its timer.
    expect(found).toEqual(["load-monitor.ts"]);
    expect(read("apps/server/src/load-monitor.ts")).toContain(`
    app.addHook("onClose", (_instance, done) => {
      this.stop();
      unsubscribe("child_process", this.spawned);
      done();
    });
`);
  });

  test("its wait for late saves comes before every service: nothing is registered after it", () => {
    expect(read("apps/server/src/app.ts")).toMatch(
      /\n {2}stopping\.complete\(\);\n {2}return app;/,
    );
  });

  test("the whole time is three seconds below what Compose and Kubernetes give, each part after the one before", () => {
    const times = Object.values(STOP_UNTIL);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(new Set(times).size).toBe(times.length);
    expect(REPEAT_LIMITS.stopMs).toBeLessThan(10_000);
    const given = [
      ...["compose.yaml", "compose.quickstart.yaml"].map((file) => {
        const [, server = ""] = read(file).split(/^ {2}c4visual:$/m);
        return /^ {4}stop_grace_period: (\d+)s$/m.exec(server.split(/^ {2}\w+:$/m)[0] ?? "")?.[1];
      }),
      /terminationGracePeriodSeconds: (\d+)/.exec(
        read("deploy/kubernetes/base/c4visual.yaml"),
      )?.[1],
    ];
    expect(given).toHaveLength(3);
    for (const seconds of given)
      expect(Math.max(...times) + 3000).toBeLessThanOrEqual(Number(seconds) * 1000);
  });
});
