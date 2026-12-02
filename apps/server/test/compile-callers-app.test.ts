import { compile } from "@c4visual/engine";
import { describe, expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import type { CompilePoolOptions } from "../src/model/compile-pool.ts";
import type { CompileFunction } from "../src/model/model-service.ts";
import { writeCommits } from "./git-seed.ts";
import { sessionFor, userWith, useSharedRepository, useTestServer } from "./helpers.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The per-caller limit of the compile pool from the request to the pool, in the real app:
// `buildApp` gives its pools `caller: compileCallers.current` and registers the callers' hooks,
// and the access-control hook (src/auth/access.ts) names the user of a session and of an API
// token. test/compile-pool-callers.test.ts tests the pool with a hand-set caller and
// `CompileCallers` beside a stand-in for that hook; without either line of the app, or without a
// `userId` from the real hook, the limit would be off and nothing there would fail.

// The options of every pool this file's process builds, the app's among them: the only place
// the app's `caller` can be read from, since a pool never tells who a task runs for.
const built = vi.hoisted(() => ({ options: [] as CompilePoolOptions[] }));
vi.mock("../src/model/compile-pool.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/model/compile-pool.ts")>();
  class RecordedPool extends actual.CompilePool {
    constructor(options: CompilePoolOptions) {
      super(options);
      built.options.push(options);
    }
  }
  return { ...actual, CompilePool: RecordedPool };
});

// The routes compile on the test's thread (below), which the hook warms.
const startServer = useTestServer({ warm: true, compiles: true, compileInProcess: true });

const AUTHOR = { name: "Test", email: "test@example.com" };
const files = (name: string) => ({
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/systems.c4v": `system erp "${name}" {\n  category erp\n}\n`,
});

// Two commits: each server compiles a commit once, so each request below needs its own.
const repository = useSharedRepository(async (workspace, repoPath) => {
  await writeCommits(repoPath, [
    { ref: "main", parent: null, files: files("ERP"), author: AUTHOR, message: "initial" },
    {
      ref: "scenario/erp-2027",
      parent: null,
      files: files("ERP 2027"),
      author: AUTHOR,
      message: "scenario",
    },
  ]);
  return { workspace };
});

/**
 * A server that builds a pool of its own and compiles on the test's thread; `callers` gets, per
 * compile, the caller the app's pool would read at that moment (`CompilePoolOptions.caller`).
 */
async function server() {
  const { repoPath, seeded } = repository();
  const callers: (string | undefined)[] = [];
  const before = built.options.length;
  /** The `caller` option of the pool the app built. */
  const appCaller = (): (() => string | undefined) => {
    const [options, ...more] = built.options.slice(before);
    if (options?.caller === undefined || more.length > 0)
      throw new Error("the app built not exactly one pool with a caller");
    return options.caller;
  };
  const recording: CompileFunction = async (compiled) => {
    callers.push(appCaller()());
    return compile(compiled);
  };
  const started = await startServer({
    config: { repoPath, compileWorkers: 2 },
    // `interviewPool: undefined` instead of the file's shared pool: the app then builds its own
    // pool from its own options (it starts no worker, nothing here uses it).
    deps: { workspace: seeded.workspace, compile: recording, interviewPool: undefined },
  });
  return { ...started, callers, appCaller };
}

describe("the compile pool's caller in the app", () => {
  test("a compile runs for the user of its request's session or API token; outside a request for nobody", async () => {
    const started = await server();
    const { app, db, callers, appCaller } = started;
    const viewer = await sessionFor(started, [{ role: "viewer" }]);
    const bySession = await app.inject({
      method: "GET",
      url: "/api/v1/refs/main/model",
      headers: { cookie: viewer.cookie },
    });
    expect(bySession.statusCode).toBe(200);
    expect(callers).toEqual([viewer.userId]);

    // The finding's caller: a KeyUser with a read-scope token.
    const keyUser = await userWith(started, [{ role: "keyuser", department: "einkauf" }]);
    const { token } = await createApiToken(db, {
      userId: keyUser,
      name: "reader",
      expiresInDays: 1,
      scopes: ["read"],
    });
    const byToken = await app.inject({
      method: "GET",
      url: "/api/v1/refs/scenario%2Ferp-2027/model",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(byToken.statusCode).toBe(200);
    expect(callers).toEqual([viewer.userId, keyUser]);

    // Startup and schedules run outside a request: nobody's work, never held back.
    expect(appCaller()()).toBeUndefined();
  });
});
