// The warm-up of test/helpers.ts' `useTestServer`: one set of options, `warm` and
// `compiles` (with `compileInProcess` beside them for the files whose pool warm-up does not fit a
// hook), and one database hook, `useTestDatabases().recycle()`. Its after-hook waits for the
// route handlers still running before it removes the repositories, and it closes a
// listening app's open connections. And `useTestServer().recycle()`, which hands a
// `beforeAll` arrangement's database back to the first test. And the git runner of the
// repository a test server opens itself.
import { existsSync, openAsBlob } from "node:fs";
import { mkdir } from "node:fs/promises";
import { connect } from "node:net";
import { type GitRunner, type GitStartOptions, processGitRunner } from "@c4visual/workspace";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, inject, test } from "vitest";
import { addRoute } from "../src/routes/descriptors.ts";
import { unflushed } from "./git-seed.ts";
import {
  eventually,
  login,
  sessionFor,
  type TestDatabases,
  type TestServer,
  type UseTestServerOptions,
  useTestServer,
} from "./helpers.ts";

const startServer = useTestServer({ warm: true, compiles: true });

/**
 * The transaction id that a database booted from the migrated data directory, with nothing run on
 * it, hands out first: a database that served the warm-up app (its startup's writes and
 * `recycle()`'s emptying) hands out a higher one.
 */
let untouchedTxid = 0;
beforeAll(async () => {
  const client = await PGlite.create({ loadDataDir: await openAsBlob(inject("migratedDatabase")) });
  untouchedTxid = await currentTxid(client);
  await client.close();
});

async function currentTxid(client: PGlite): Promise<number> {
  const { rows } = await client.query<{ txid: string }>("select txid_current()::text as txid");
  return Number(rows[0]?.txid);
}

/** The app tables that hold rows. */
async function filledTables(client: PGlite): Promise<string[]> {
  const { rows } = await client.query<{ name: string }>(
    "select quote_ident(tablename) as name from pg_tables where schemaname = 'public' order by 1",
  );
  const filled: string[] = [];
  for (const { name } of rows) {
    const { rows: count } = await client.query<{ n: number }>(
      `select count(*)::int as n from ${name}`,
    );
    if ((count[0]?.n ?? 0) > 0) filled.push(name);
  }
  return filled;
}

describe("useTestServer({ warm, compiles })", () => {
  test("the first test gets the warm-up app's database back empty, and its server gets ready", async () => {
    const server = await startServer();
    // The warm-up app got ready on this database (its transactions ran here, not on another
    // database), and its startup wrote the AI settings' row (as this server's does below):
    // `recycle()` emptied it again.
    expect(untouchedTxid).toBeGreaterThan(0);
    expect(await currentTxid(server.client)).toBeGreaterThan(untouchedTxid);
    expect(await filledTables(server.client)).toEqual([]);
    await server.app.ready();
    expect(await filledTables(server.client)).toEqual(["ai_settings"]);
    await login(server.app);
  });

  test("the next test's database is empty again", async () => {
    const server = await startServer();
    expect(await filledTables(server.client)).toEqual([]);
  });

  test("one set of options and one database hook", () => {
    const options: UseTestServerOptions = { warm: true, compiles: true, compileInProcess: true };
    // @ts-expect-error the option is `warm`, not `warmApp`.
    const merged: UseTestServerOptions = { warmApp: true };
    // There is no `idle()`; `recycle()` is the one hook.
    const hooks: Array<keyof TestDatabases> = ["recycle"];
    // @ts-expect-error
    hooks.push("idle");
    expect([options, merged, hooks]).toBeDefined();
  });
});

describe("useTestServer().recycle() after a beforeAll arrangement", () => {
  // As the interview files arrange their start state once: a server of its own, rows
  // written through it, then `recycle()` instead of only closing its app.
  let arranged: TestServer | undefined;
  let closed = false;
  beforeAll(async () => {
    arranged = await startServer({
      routes: (app) => {
        app.addHook("onClose", async () => {
          closed = true;
        });
      },
    });
    await sessionFor(arranged, [{ role: "admin" }]);
    expect(await filledTables(arranged.client)).not.toEqual([]);
    await startServer.recycle();
  });

  test("the first test gets the arrangement's pooled database back, empty, and boots no other", async () => {
    expect(closed).toBe(true);
    const server = await startServer();
    // The earlier tests left one idle database, which the arrangement took: without `recycle()`
    // this test would get a newly booted one.
    expect(server.client).toBe(arranged?.client);
    expect(await filledTables(server.client)).toEqual([]);
  });
});

describe("useTestServer's after-hook", () => {
  /** What the handler that outlived its test saw when it finished; unset until then. */
  let outlived: { readonly repository: boolean; readonly database: boolean } | undefined;

  test("a test ends while its request is still running", async () => {
    let repoPath = "";
    let started = false;
    let closed = () => {};
    const closing = new Promise<void>((resolve) => {
      closed = resolve;
    });
    const server = await startServer({
      routes: (app) => {
        app.addHook("onClose", async () => closed());
        // Still running when the after-hook closes the app, as the request of a timed-out test.
        const route = { method: "GET", url: "/test/outlives-its-test", role: "public" } as const;
        addRoute(app, { ...route, tokenScope: "none" }, async () => {
          started = true;
          await closing;
          await new Promise((resolve) => setTimeout(resolve, 50));
          const { rows } = await server.client.query<{ one: number }>("select 1 as one");
          outlived = { repository: existsSync(repoPath), database: rows[0]?.one === 1 };
          return { ok: true };
        });
      },
    });
    repoPath = server.repoPath;
    await mkdir(repoPath);
    void server.app.inject({ method: "GET", url: "/test/outlives-its-test" }).catch(() => {});
    // The handler runs, and waits for the app's close, which comes with the after-hook.
    await eventually(() => started);
    expect(outlived).toBeUndefined();
  });

  test("the handler finished before the repository was removed and the database emptied", () => {
    expect(outlived).toEqual({ repository: true, database: true });
  });
});

describe("useTestServer's close of a listening app", () => {
  test("a client still sending its request does not hold the close", async () => {
    const server = await startServer();
    const { port } = new URL(await server.app.listen({ host: "127.0.0.1", port: 0 }));
    // As the client of a test that timed out: headers and half of the body, then nothing. The
    // connection is busy, not idle, so `close()` alone would wait for it.
    const socket = connect({ host: "127.0.0.1", port: Number(port) });
    socket.on("error", () => {});
    const socketClosed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
    await new Promise<void>((resolve) => socket.once("connect", () => resolve()));
    socket.write(
      "POST /api/v1/auth/login HTTP/1.1\r\nHost: 127.0.0.1\r\n" +
        "Content-Type: application/json\r\nContent-Length: 100\r\n\r\n{",
    );
    // The server took the request (it is reading the body) before the close starts.
    await eventually(() => server.logs.some((line) => line.includes("/api/v1/auth/login")));
    try {
      await startServer.recycle();
      await socketClosed;
      expect(socket.destroyed).toBe(true);
    } finally {
      socket.destroy();
    }
  });
});

describe("the repository a test server opens itself", () => {
  test("its git processes come from deps.gitRunner, as the unflushed ones of every test server do", async () => {
    const seen: { command: string; fsync: string | undefined }[] = [];
    const note = (args: readonly string[], options?: GitStartOptions) =>
      void seen.push({ command: args[0] ?? "", fsync: options?.env?.GIT_TEST_FSYNC });
    const recording: GitRunner = {
      run: (binary, gitDir, args, options) => {
        note(args, options);
        return processGitRunner.run(binary, gitDir, args, options);
      },
      start: (binary, gitDir, args, options) => {
        note(args, options);
        return processGitRunner.start(binary, gitDir, args, options);
      },
    };
    const server = await startServer({ deps: { gitRunner: unflushed(recording) } });
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    // The session reads main's `defaultLocale`: the first read creates the repository.
    const response = await server.app.inject({ url: "/api/v1/session", headers: { cookie } });
    expect(response.statusCode).toBe(200);
    expect(seen[0]).toEqual({ command: "init", fsync: "false" });
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.every((call) => call.fsync === "false")).toBe(true);
    expect(existsSync(server.repoPath)).toBe(true);
  });
});
