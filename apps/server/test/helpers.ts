import { randomUUID } from "node:crypto";
import { tracingChannel } from "node:diagnostics_channel";
import { openAsBlob } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyOperations, compile } from "@c4visual/engine";
import { readImportFile } from "@c4visual/import";
import { type FileSet, GitWorkspace } from "@c4visual/workspace";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, expect, inject } from "vitest";
import { databaseAudit } from "../src/audit/store.ts";
import type { ScryptParams } from "../src/auth/password.ts";
import type { Role } from "../src/auth/roles.ts";
import { createSession } from "../src/auth/sessions.ts";
import { BRANDING_OFF, KNOWLEDGE_CONTAINER_OFF, MAIL_OFF, MIRROR_OFF } from "../src/config.ts";
import { roleAssignments, users } from "../src/db/schema.ts";
import { type AppDependencies, buildApp, type Config } from "../src/index.ts";
import { compareDiagramPairs } from "../src/model/compare-diagram-pairs.ts";
import { CompilePool } from "../src/model/compile-pool.ts";
import { diagramBranches, diagramNodes } from "../src/model/diagram-nodes.ts";
import { engineVersion } from "../src/model/engine-version.ts";
import type { RecordAudit } from "../src/write/audit.ts";
import { readWordWithCleanPictures } from "../src/write/word-reader.ts";
import { answeringRepeats } from "./answering-repeats.ts";
import type { MigrationBefore } from "./database.setup.ts";
import { unflushed } from "./git-seed.ts";

export { eventually, useInflight } from "./waiting.ts";

export const ADMIN = { username: "admin", password: "correct horse battery staple" } as const;
export const SESSION_SECRET = "test-session-secret-0123456789abcdef";
/** Cheap scrypt cost so tests stay fast; production uses DEFAULT_SCRYPT_PARAMS. */
export const FAST_SCRYPT: ScryptParams = { ln: 10, r: 8, p: 1 };

export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    host: "127.0.0.1",
    port: 0,
    publicUrl: "http://localhost:3000",
    logLevel: "info",
    trustProxy: [],
    databaseUrl: "postgres://unused@localhost/unused",
    session: { secret: SESSION_SECRET, ttlHours: 12 },
    localAdmin: { username: ADMIN.username, password: ADMIN.password },
    oidc: null,
    // `C4V_LOCAL_ACCOUNTS=auto` (ADR-0038), as `loadConfig` applies it: on without OIDC, never
    // in a public demo.
    localAccounts: {
      setting: "auto",
      enabled: (overrides.oidc ?? null) === null && (overrides.publicDemo ?? null) === null,
    },
    // A placeholder: an app that gets ready opens (creates) its repository, so a test that
    // readies one without `useTestServer` passes a repoPath of its own and removes it.
    repoPath: join(tmpdir(), "c4v-test-unused-repo"),
    upload: { maxBytes: 20 * 1024 * 1024, maxFiles: 2000 },
    pictures: { maxBytes: 10 * 1024 * 1024, maxTotalBytes: 2000 * 1024 * 1024 },
    knowledge: {
      pages: 20_000,
      textBytes: 250 * 1024 * 1024,
      pictureBytes: 1000 * 1024 * 1024,
      allPictureBytes: 3000 * 1024 * 1024,
      dictionaryBytes: 100 * 1024 * 1024,
      dictionaryColumns: 1_000_000,
      fileBytes: 100 * 1024 * 1024,
      files: 200,
      zip: { files: 50_000, unpackedBytes: 1024 * 1024 * 1024 },
    },
    compileWorkers: 1,
    compileWorkerMemoryMb: null,
    compileCache: { keepNewest: 100, maxAgeDays: 7 },
    // No web app by default (the server logs a warning); test/spa.test.ts builds its own.
    webDir: join(tmpdir(), "c4v-test-no-web-app"),
    // The checkout's demo layer (test/demo.test.ts loads it).
    demoDir: fileURLToPath(new URL("../../../examples/demo-company-layer", import.meta.url)),
    gitHttp: true,
    mcpOAuth: true,
    gitMaxPushBytes: 100 * 1024 * 1024,
    auditRetentionDays: 365,
    ai: { apiKey: null, defaultModel: "claude-opus-5-6" },
    mirror: MIRROR_OFF,
    mail: MAIL_OFF,
    branding: BRANDING_OFF,
    knowledgeContainer: KNOWLEDGE_CONTAINER_OFF,
    searchByMeaning: true,
    // An undeclared error code of a contract route answers 500.
    undeclaredErrors: "fail",
    publicDemo: null,
    // Only the quick start names its logins (C4V_QUICKSTART_LOGINS).
    quickStartLogins: null,
    ...overrides,
  };
}

export interface TestDatabase {
  readonly db: PgliteDatabase;
  readonly client: PGlite;
}

/**
 * Disposable in-process PostgreSQL (PGlite). Every database a test asks for holds the migrated
 * schema (test/database.setup.ts migrates once per run) and no rows; two in one test are two
 * instances.
 *
 * Booting PGlite from the migrated data directory costs CPU, more than most route tests themselves;
 * under a parallel full run that load made the git-heavy tests time out. The data directory
 * is kept small for it (test/database.setup.ts `TEST_DATABASE`: about 290 ms of CPU per boot
 * instead of 550 ms with PGlite's defaults, and several times that on a loaded machine).
 * So a database is not closed after the test: its app tables are emptied and the next test of the
 * file gets it. One the test closed itself is replaced by a new instance. The first instance boots
 * in `beforeAll`, so the first test does not pay for PGlite's start (WebAssembly compile) either.
 */
export function useTestDatabases(): TestDatabases {
  let migrated: Blob | undefined;
  const idle: PGlite[] = [];
  const used: PGlite[] = [];
  beforeAll(async () => {
    migrated = await openAsBlob(inject("migratedDatabase"));
    idle.push(await PGlite.create({ loadDataDir: migrated }));
  });
  const recycle = async (): Promise<void> => {
    for (const client of used.splice(0)) {
      if (client.closed) continue;
      await emptyTables(client);
      idle.push(client);
    }
  };
  afterEach(recycle);
  afterAll(async () => {
    await Promise.all(idle.splice(0).map((client) => client.close()));
  });
  const newDatabase = async (): Promise<TestDatabase> => {
    if (!migrated) throw new Error("useTestDatabases(): call inside a test or a hook");
    const client = idle.pop() ?? new PGlite({ loadDataDir: migrated });
    used.push(client);
    return { client, db: drizzle({ client }) };
  };
  return Object.assign(newDatabase, { recycle });
}

/** The databases of {@link useTestDatabases}: call it for one. */
export interface TestDatabases {
  (): Promise<TestDatabase>;
  /**
   * Empties the databases handed out so far and keeps them for the next call, as after each test:
   * for a `beforeAll` that used one (`useTestServer`'s `warm`).
   */
  recycle(): Promise<void>;
}

/**
 * A database migrated up to, not including, migration `tag` (`TEST_DATABASE.before` in
 * test/database.setup.ts), for a test of that migration: it boots from a saved data directory
 * instead of running initdb and the earlier migrations. Not reused: the caller closes it
 * (boot it in `beforeAll`: a boot takes seconds on a loaded machine).
 */
export async function databaseBefore(tag: MigrationBefore): Promise<TestDatabase> {
  const client = await PGlite.create({
    loadDataDir: await openAsBlob(inject("databasesBefore")[tag]),
  });
  return { client, db: drizzle({ client }) };
}

/**
 * A `users` row in a database of an old migration ({@link databaseBefore}), written with the
 * columns the table has had since the first migration; returns its id. `db.insert(users)` names
 * every column of today's table, so it fails before the migration of a later one
 * (`mail_paused`, migration 0034).
 */
export async function insertUserBefore(
  db: PgliteDatabase,
  user: {
    readonly id?: string;
    readonly provider: string;
    readonly subject: string;
    readonly displayName?: string;
    readonly lastLoginAt?: Date;
  },
): Promise<string> {
  const { rows } = await db.execute<{ id: string }>(
    sql`insert into users (id, provider, subject, display_name, last_login_at) values (coalesce(${user.id ?? null}::uuid, gen_random_uuid()), ${user.provider}, ${user.subject}, ${user.displayName ?? null}, ${user.lastLoginAt ?? null}) returning id`,
  );
  const [row] = rows;
  if (!row) throw new Error("insert returned no user");
  return row.id;
}

/**
 * An `interviews` row in a database of an old migration (from 0015 on), written with the columns
 * of migration 0015; returns its id. As {@link insertUserBefore}: today's table has
 * `mail_notifications` (migration 0034).
 */
export async function insertInterviewBefore(
  db: PgliteDatabase,
  interview: {
    readonly id?: string;
    readonly userId: string;
    readonly department: string;
    /** Default `invited`, the column's own. */
    readonly status?: string;
    readonly expiresAt: Date;
  },
): Promise<string> {
  const { rows } = await db.execute<{ id: string }>(
    sql`insert into interviews (id, user_id, department, status, expires_at) values (coalesce(${interview.id ?? null}::uuid, gen_random_uuid()), ${interview.userId}, ${interview.department}, ${interview.status ?? "invited"}, ${interview.expiresAt}) returning id`,
  );
  const [row] = rows;
  if (!row) throw new Error("insert returned no interview");
  return row.id;
}

/**
 * Deletes every row of the app tables (schema `public`; drizzle's migration journal has its own),
 * which restores what the migrations left: they create tables, no rows. For a database a file keeps
 * across its tests (a `beforeAll` one), which `useTestDatabases` empties only after the first.
 */
export async function emptyTables(client: PGlite): Promise<void> {
  const { rows } = await client.query<{ name: string }>(
    "select quote_ident(tablename) as name from pg_tables where schemaname = 'public' order by 1",
  );
  if (rows.length === 0) return;
  await client.exec(`truncate ${rows.map((row) => row.name).join(", ")} restart identity cascade`);
}

/**
 * The rows of every app table and where each identity sequence stands, as one SQL script for
 * {@link restoreTables}: for a state that every test of a file starts from, arranged once
 * in `beforeAll` through the real requests and restored into each test's own database, where
 * each test arranged it again before. Rows go through JSON (`json_agg`, then
 * `json_populate_recordset`), which keeps every column type the schema uses.
 */
export async function snapshotTables(client: PGlite): Promise<string> {
  const { rows: tables } = await client.query<{ name: string }>(
    "select quote_ident(tablename) as name from pg_tables where schemaname = 'public' order by 1",
  );
  const { rows: sequences } = await client.query<{ name: string; value: string }>(
    "select quote_ident(schemaname) || '.' || quote_ident(sequencename) as name, last_value::text as value from pg_sequences where schemaname = 'public' and last_value is not null order by 1",
  );
  const literal = (text: string) => `'${text.replaceAll("'", "''")}'`;
  // Replica mode skips the foreign-key checks, so the tables load in any order.
  const statements = ["set session_replication_role = replica"];
  if (tables.length > 0)
    statements.push(`truncate ${tables.map((t) => t.name).join(", ")} restart identity cascade`);
  for (const { name } of tables) {
    const { rows } = await client.query<{ rows: string | null }>(
      `select json_agg(t)::text as rows from ${name} t`,
    );
    const json = rows[0]?.rows;
    if (json)
      statements.push(
        `insert into ${name} overriding system value select * from json_populate_recordset(null::${name}, ${literal(json)})`,
      );
  }
  for (const { name, value } of sequences)
    statements.push(`select setval(${literal(name)}, ${BigInt(value)})`);
  statements.push("set session_replication_role = origin");
  return `${statements.join(";\n")};`;
}

/**
 * Replaces the rows of every app table with those of a {@link snapshotTables} script. Run it on a
 * test server's database after `app.ready()`, whose startup revokes the sessions of users from
 * unconfigured providers like `test` (those of `sessionFor`), and before the test's requests.
 */
export async function restoreTables(client: PGlite, snapshot: string): Promise<void> {
  await client.exec(snapshot);
}

export interface TestServer extends TestDatabase {
  readonly app: FastifyInstance;
  /**
   * The server's company repository (bare git): created on first use and removed after the test,
   * unless the test passed its own `config.repoPath`.
   */
  readonly repoPath: string;
  /** Every log line written so far (raw JSON). */
  readonly logs: string[];
}

export interface TestServerOptions {
  readonly config?: Partial<Config>;
  /** Reuse a database (e.g. to restart the server on the same data). */
  readonly database?: TestDatabase;
  /** Registers extra routes before the app is ready. */
  readonly routes?: (app: FastifyInstance) => void;
  /** Extra app dependencies (compile function, clocks, cache sizes, …). */
  readonly deps?: Omit<Partial<AppDependencies>, "db" | "logStream" | "scryptParams">;
  /**
   * Sign-ins reach the audit port (`login`, `login-failed`), as in production. Default
   * `false`: nearly every test logs in through the route, and the tests that count audit events
   * look at what happened after the sign-in. The sign-in tests turn it on.
   */
  readonly signInAudit?: boolean;
}

/** The audit port without the sign-in events (`TestServerOptions.signInAudit`). */
function withoutSignIns(recordAudit: RecordAudit): RecordAudit {
  return async (event, tx) => {
    if (event.type !== "login" && event.type !== "login-failed") await recordAudit(event, tx);
  };
}

/**
 * What `useTestServer` does once per file, in `beforeAll`, instead of in the file's first test.
 * Each step is a hook of its own, and each hook is built for vitest's default
 * 10 s, which every hook has, where a test has five (CLAUDE.md, "Hook timeout"). Under
 * load every step costs seconds.
 */
export interface UseTestServerOptions {
  /**
   * Build, ready and close one app on the file's first database, emptied again for the first test
   * (`useTestDatabases().recycle()`): the first app of a process runs its modules' code, compiles
   * every route's schemas and runs its startup work for the first time, about a second of CPU on
   * an idle machine and several on a loaded one; the next takes some milliseconds.
   */
  readonly warm?: boolean;
  /**
   * Warm the compiler the file's servers use, for a file whose tests compile, with one compile of a
   * one-file workspace ({@link WARM_UP_FILES}): the `CompilePool`'s worker loads the compiler from
   * the sources (about a second on an idle machine), and with `compileInProcess` the engine runs
   * its parser for the first time. With files, a second hook then compiles them (a large workspace
   * runs more of the compiler's code for the first time).
   */
  readonly compiles?: boolean | FileSet;
  /**
   * Compile and plan on the test's own thread (the engine's `compile` and `applyOperations`, which
   * the process has loaded already) instead of the file's `CompilePool`. Only for a file whose
   * pool warm-up does not fit a hook: a worker thread loads the whole compiler a second time from
   * the sources, and under a parallel full run that takes longer than a hook's 10 s
   * (test/commits.test.ts, test/mcp-propose.test.ts). The pool itself is tested in
   * test/compile-pool.test.ts and test/native-start.test.ts, and by every other file.
   */
  readonly compileInProcess?: boolean;
}

/**
 * A route handler that runs, as Fastify publishes it on the tracing channel
 * `fastify.request.handler`: `start` before the handler, then `end` when it returned, and when it
 * returned a promise (`async` set) `asyncEnd` once that settled and the reply was sent.
 */
interface HandlerRun {
  readonly request: { readonly server: object };
  readonly async?: boolean;
}

/** The route handlers running in this process (every test file runs in a process of its own). */
const runningHandlers = new Map<HandlerRun, { readonly done: Promise<void>; finish(): void }>();
const handlerChannels = tracingChannel("fastify.request.handler");
handlerChannels.start.subscribe((message) => {
  let finish = () => {};
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  runningHandlers.set(message as HandlerRun, { done, finish });
});
handlerChannels.end.subscribe((message) => {
  if (!(message as HandlerRun).async) settleHandler(message as HandlerRun);
});
handlerChannels.asyncEnd.subscribe((message) => settleHandler(message as HandlerRun));

function settleHandler(run: HandlerRun): void {
  runningHandlers.get(run)?.finish();
  runningHandlers.delete(run);
}

/**
 * Resolves once no route handler of `apps` runs any more (a request's `server` is its app or an
 * encapsulated instance of it, which Fastify derives from the app with `Object.create`). A test
 * that timed out left its request running: it went on writing to the repository and the database
 * that the after-hooks remove and empty for the next test, which then failed (`internal_error`). A
 * handler that started meanwhile (a request that was in its hooks) is waited for too.
 */
async function handlersSettled(apps: readonly FastifyInstance[]): Promise<void> {
  const ofApps = (run: HandlerRun) =>
    apps.some(
      (app) =>
        app === run.request.server || Object.prototype.isPrototypeOf.call(app, run.request.server),
    );
  for (;;) {
    const running = [...runningHandlers].filter(([run]) => ofApps(run));
    if (running.length === 0) return;
    await Promise.all(running.map(([, { done }]) => done));
  }
}

/** What `compiles` compiles first: a workspace config and one system (the parser's first run). */
const WARM_UP_FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/systems.c4v", 'system erp "ERP" {\n  category erp\n}\n'],
]);

/**
 * Builds apps on fresh test databases and closes them after each test. They compile and plan edit
 * operations in one worker thread per file (a `CompilePool`, started by the first compile or by
 * `compiles`, closed after the last test), unless a test passes its own `compile`,
 * `applyOperations` or `compilePool`: a pool per server would load the compiler into a new thread
 * for every test. The interview drafts, submissions and their recovery use that pool too (the
 * app's `interviewPool`), unless a test passes its own `interviewPool` or `compilePool`.
 * The git processes of a repository that a server opens or creates itself flush nothing to disk
 * (`gitRunner`: `unflushed()` of test/git-seed.ts), unless a test passes its own. A proposal list waits for all its merge
 * checks (`conflictWaitMs`), so that its answer does not depend on the machine's speed.
 */
export function useTestServer(hooks: UseTestServerOptions = {}): StartTestServer {
  const newDatabase = useTestDatabases();
  const apps: FastifyInstance[] = [];
  const repos = new Set<string>();
  const compilePool = new CompilePool({ size: 1 });
  afterAll(() => compilePool.close());
  const compiler = hooks.compileInProcess
    ? { compile, applyOperations }
    : { compile: compilePool.compile, applyOperations: compilePool.applyOperations };
  compiler.compile = answeringRepeats(compiler.compile);
  // Once per process, before the first test: buildApp needs the engine version, a hash of the
  // compiler sources.
  beforeAll(() => engineVersion());
  // A hook of its own: each has its own timeout.
  if (hooks.warm) {
    beforeAll(async () => {
      const { db } = await newDatabase();
      // Its ready hook opens (creates) the repository: one of its own, removed after.
      const repoPath = join(tmpdir(), `c4v-test-repo-${randomUUID()}`);
      const app = await buildApp(testConfig({ repoPath }), {
        ...compiler,
        db,
        gitRunner: unflushed(),
        scryptParams: FAST_SCRYPT,
        logStream: { write: () => {} },
      });
      try {
        await app.ready();
        await app.close();
      } finally {
        await removeRepository(repoPath);
      }
      await newDatabase.recycle();
    });
  }
  const { compiles } = hooks;
  if (compiles) {
    beforeAll(async () => {
      await compiler.compile(new Map(WARM_UP_FILES));
    });
  }
  if (compiles && compiles !== true) {
    // A hook of its own: the worker's start and this compile each get the whole hook timeout.
    beforeAll(async () => {
      await compiler.compile(compiles);
    });
  }
  const closeApps = async (): Promise<void> => {
    // A listening app's open connections end with it: a test that timed out with an HTTP client
    // still connected left `close` waiting until the hook's timeout. After a passing test
    // nothing is in flight. A closed app takes no new request; the handlers still running finish
    // before the repositories go and the database is emptied.
    const closing = apps.splice(0);
    await Promise.all(
      closing.map((app) => {
        const closed = app.close();
        app.server.closeAllConnections();
        return closed;
      }),
    );
    await handlersSettled(closing);
    const paths = [...repos];
    repos.clear();
    await Promise.all(paths.map(removeRepository));
  };
  // Registered after the database hooks, so it runs before them (vitest runs hooks as a stack).
  afterEach(closeApps);
  const recycle = async (): Promise<void> => {
    await closeApps();
    await newDatabase.recycle();
  };
  const startServer = async (options: TestServerOptions = {}): Promise<TestServer> => {
    const database = options.database ?? (await newDatabase());
    const logs: string[] = [];
    let repoPath = options.config?.repoPath;
    if (repoPath === undefined) {
      repoPath = join(tmpdir(), `c4v-test-repo-${randomUUID()}`);
      repos.add(repoPath);
    }
    const ownPool = options.deps?.compilePool !== undefined;
    const ownCompile = ownPool || options.deps?.compile !== undefined;
    const ownPlans = ownPool || options.deps?.applyOperations !== undefined;
    const ownInterviewPool = ownPool || options.deps?.interviewPool !== undefined;
    const app = await buildApp(testConfig({ ...options.config, repoPath }), {
      ...(ownCompile ? {} : { compile: compiler.compile }),
      ...(ownPlans ? {} : { applyOperations: compiler.applyOperations }),
      ...(ownPool
        ? {}
        : {
            compareDiagrams: hooks.compileInProcess
              ? compareDiagramPairs
              : compilePool.compareDiagrams,
            diagramNodes: hooks.compileInProcess ? diagramNodes : compilePool.diagramNodes,
            diagramBranches: hooks.compileInProcess ? diagramBranches : compilePool.diagramBranches,
          }),
      ...(ownInterviewPool ? {} : { interviewPool: compilePool }),
      readImport: async (file, limits) => readImportFile(file, limits),
      readWord: async (data, limits) => readWordWithCleanPictures(data, limits),
      gitRunner: unflushed(),
      conflictWaitMs: Number.POSITIVE_INFINITY,
      ...options.deps,
      ...(options.signInAudit
        ? {}
        : {
            recordAudit: withoutSignIns(options.deps?.recordAudit ?? databaseAudit(database.db)),
          }),
      db: database.db,
      scryptParams: FAST_SCRYPT,
      logStream: { write: (line) => void logs.push(line) },
    });
    apps.push(app);
    options.routes?.(app);
    return { ...database, app, logs, repoPath };
  };
  return Object.assign(startServer, { recycle, newDatabase: () => newDatabase() });
}

/** What {@link useTestServer} returns: call it for a server. */
export interface StartTestServer {
  (options?: TestServerOptions): Promise<TestServer>;
  /**
   * A database of the servers' own pool, for a test that needs one without a server, or one to
   * pass as `database`: a file that also calls `useTestDatabases()` boots, empties and closes a
   * second PGlite in its hooks.
   */
  newDatabase(): Promise<TestDatabase>;
  /**
   * Closes the apps started so far, removes their repositories and returns their databases to
   * the pool, emptied, as after each test: for a `beforeAll` that arranged a start state on a
   * server of its own. Without it, the arrangement keeps the file's pooled database until
   * the first test's `afterEach`, and that test boots another PGlite inside its own 5 s.
   */
  recycle(): Promise<void>;
}

/** Logs in as the local admin; returns the `Cookie` request header. */
export async function login(
  app: FastifyInstance,
  credentials: { username: string; password: string } = ADMIN,
): Promise<string> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: credentials,
  });
  expect(response.statusCode).toBe(200);
  const [cookie] = response.cookies;
  if (!cookie) throw new Error("login set no cookie");
  return `${cookie.name}=${cookie.value}`;
}

/** Creates a user (provider `test`) with the given direct grants; returns its id. */
export async function userWith(
  server: TestDatabase,
  grants: ReadonlyArray<{ role: Role; department?: string }>,
): Promise<string> {
  const [user] = await server.db
    .insert(users)
    .values({ provider: "test", subject: crypto.randomUUID() })
    .returning({ id: users.id });
  if (!user) throw new Error("insert returned no user");
  for (const grant of grants) {
    await server.db
      .insert(roleAssignments)
      .values({ userId: user.id, role: grant.role, department: grant.department ?? null });
  }
  return user.id;
}

/**
 * Creates a user with the given grants and a session for it, bypassing login; returns the
 * `Cookie` request header (signed like a real session cookie).
 */
export async function sessionFor(
  server: TestServer,
  grants: ReadonlyArray<{ role: Role; department?: string }>,
): Promise<{ cookie: string; userId: string }> {
  // Ready first: startup revokes sessions of users from unconfigured providers like `test`.
  await server.app.ready();
  const userId = await userWith(server, grants);
  const { token } = await createSession(server.db, { userId, ttlHours: 1 });
  return { cookie: `c4v_session=${server.app.signCookie(token)}`, userId };
}

export interface SharedRepository<T> {
  /** Pass as `config.repoPath`: the servers of the tests read it, they must not write to it. */
  readonly repoPath: string;
  /** What `seed` returned (e.g. its commit ids). */
  readonly seeded: T;
}

/**
 * One bare repository for the tests of a file that only read it: `seed` fills it before the
 * first test (through the workspace, or with `writeCommits(repoPath, …)` from test/git-seed.ts:
 * one git process), and it is removed after the last. Seeding a few branches and tags runs dozens of
 * git processes, which on a busy Windows machine took longer than a test's 5 s when each test
 * seeded its own. The seed's git processes flush nothing to disk (`unflushed`).
 */
export function useSharedRepository<T>(
  seed: (repository: GitWorkspace, repoPath: string) => Promise<T>,
): () => SharedRepository<T> {
  const repoPath = join(tmpdir(), `c4v-test-repo-${randomUUID()}`);
  let shared: SharedRepository<T> | undefined;
  beforeAll(async () => {
    const repository = await GitWorkspace.init(repoPath, { runner: unflushed() });
    shared = { repoPath, seeded: await seed(repository, repoPath) };
  });
  afterAll(() => removeRepository(repoPath));
  return () => {
    if (!shared) throw new Error("useSharedRepository(): call inside a test");
    return shared;
  };
}

export function removeRepository(path: string): Promise<void> {
  return rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
