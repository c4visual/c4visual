/** Developer-only disposable runtime; not exported by the server or included in its bundles. */
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { FileSet, OrgKey } from "@c4visual/model";
import { type GitRunner, GitWorkspace } from "@c4visual/workspace";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../../app.ts";
import { createSession } from "../../auth/sessions.ts";
import {
  BRANDING_OFF,
  type Config,
  KNOWLEDGE_CONTAINER_OFF,
  MAIL_OFF,
  MIRROR_OFF,
} from "../../config.ts";
import { MIGRATIONS_FOLDER } from "../../db/migrate.ts";
import { aiBudgetCalls, interviewSessions, roleAssignments, users } from "../../db/schema.ts";
import { InterviewAnthropic } from "../interview-anthropic.ts";
import { InterviewWorkflowEvaluator } from "./interview-workflow.ts";
import type { PersonaOptions } from "./persona-options.ts";

export interface PersonaHttpResponse {
  readonly statusCode: number;
  readonly body: string;
}
export interface PersonaHttpRequest {
  readonly method: "GET" | "POST" | "PUT";
  readonly url: string;
  readonly cookie?: string;
  readonly payload?: object;
  readonly signal?: AbortSignal;
}
export type PersonaHttp = (request: PersonaHttpRequest) => Promise<PersonaHttpResponse>;
export interface PersonaProviderObservation {
  readonly model: string | null;
  readonly problem: string | null;
}
export async function createPersonaRuntime(input: {
  readonly apiKey: string;
  readonly settings: PersonaOptions;
  /** Only tests supply an already concrete SDK/local-HTTP instance; not a CLI endpoint option. */
  readonly anthropic?: InterviewAnthropic;
  readonly database?: PgliteDatabase;
  /** Only tests supply one: it starts the git processes of the disposable repository. */
  readonly gitRunner?: GitRunner;
}) {
  const root = await mkdtemp(join(tmpdir(), "c4visual-persona-eval-"));
  let database: PGlite | undefined, app: FastifyInstance | undefined;
  let restoreProvider = () => {};
  const removeOwnedRoot = async () => {
    const absolute = await realpath(root),
      parent = await realpath(tmpdir());
    if (dirname(absolute) !== parent || !basename(absolute).startsWith("c4visual-persona-eval-"))
      throw new Error("Refusing unsafe eval cleanup");
    await rm(absolute, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  try {
    database = input.database ? undefined : new PGlite();
    const db =
      input.database ??
      (database
        ? drizzle({ client: database })
        : (() => {
            throw new Error("Missing disposable database");
          })());
    if (database) await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
    const workspace = await GitWorkspace.init(
      join(root, "repo.git"),
      input.gitRunner ? { runner: input.gitRunner } : {},
    );
    const anthropic = input.anthropic ?? new InterviewAnthropic({ apiKey: input.apiKey });
    const observations: PersonaProviderObservation[] = [];
    const originalGenerate = anthropic.generate;
    anthropic.generate = async (...args: Parameters<InterviewAnthropic["generate"]>) => {
      const result = await originalGenerate.apply(anthropic, args);
      const model = result.message?.model;
      observations.push({
        model:
          typeof model === "string" && /^[a-zA-Z][a-zA-Z0-9._:-]{0,127}$/.test(model)
            ? model
            : null,
        problem: result.problem ?? null,
      });
      return result;
    };
    restoreProvider = () => {
      anthropic.generate = originalGenerate;
    };
    const config: Config = {
      host: "127.0.0.1",
      port: 0,
      publicUrl: "http://127.0.0.1",
      logLevel: "silent",
      trustProxy: [],
      databaseUrl: "postgres://unused@localhost/eval",
      session: { secret: randomBytes(32).toString("base64url"), ttlHours: 24 },
      localAdmin: null,
      localAccounts: { setting: "false", enabled: false },
      oidc: null,
      repoPath: join(root, "repo.git"),
      upload: { maxBytes: 20 * 1024 * 1024, maxFiles: 2000 },
      pictures: { maxBytes: 10 * 1024 * 1024, maxTotalBytes: 2000 * 1024 * 1024 },
      knowledge: {
        pages: 0,
        textBytes: 0,
        pictureBytes: 0,
        allPictureBytes: 0,
        fileBytes: 0,
        files: 200,
        zip: { files: 0, unpackedBytes: 0 },
        dictionaryBytes: 0,
        dictionaryColumns: 0,
      },
      compileWorkers: 1,
      compileWorkerMemoryMb: null,
      compileCache: { keepNewest: 100, maxAgeDays: 7 },
      webDir: join(root, "no-spa"),
      demoDir: join(root, "no-demo"),
      gitHttp: false,
      mcpOAuth: false,
      gitMaxPushBytes: 100 * 1024 * 1024,
      auditRetentionDays: 365,
      ai: { apiKey: input.apiKey, defaultModel: input.settings.model },
      mirror: MIRROR_OFF,
      mail: MAIL_OFF,
      branding: BRANDING_OFF,
      searchByMeaning: false,
      knowledgeContainer: KNOWLEDGE_CONTAINER_OFF,
      // A paid run is not cut short by an undeclared error code; it is logged.
      undeclaredErrors: "log",
      publicDemo: null,
      quickStartLogins: null,
    };
    const server = await buildApp(config, { db, workspace, interviewAnthropic: anthropic });
    app = server;
    await server.ready();
    const http: PersonaHttp = async (request) => {
      const response = await server.inject({
        method: request.method,
        url: request.url,
        ...(request.cookie ? { headers: { cookie: request.cookie } } : {}),
        ...(request.payload ? { payload: request.payload } : {}),
        ...(request.signal ? { signal: request.signal } : {}),
      });
      return { statusCode: response.statusCode, body: response.body };
    };
    const identity = async (administrator: boolean) => {
      const [row] = await db
        .insert(users)
        .values({ provider: "eval-fixture", subject: randomUUID(), lastLoginAt: new Date() })
        .returning({ id: users.id });
      if (!row) throw new Error("Eval identity creation failed");
      if (administrator) await db.insert(roleAssignments).values({ userId: row.id, role: "admin" });
      const session = await createSession(db, { userId: row.id, ttlHours: 24 });
      return { userId: row.id, cookie: `c4v_session=${server.signCookie(session.token)}` };
    };
    const admin = await identity(true);
    const evaluator = new InterviewWorkflowEvaluator({
      db,
      workspace,
      pool: server.interviewDrafts.options.pool,
      proposals: server.proposals,
      limits: config.upload,
    });
    const optionalSession = async (id: string) => {
      const [row] = await db
        .select()
        .from(interviewSessions)
        .where(eq(interviewSessions.interviewId, id));
      return row ?? null;
    };
    let closed = false;
    return {
      app: server,
      db,
      workspace,
      http,
      admin,
      identity,
      observations,
      evaluator,
      pool: server.interviewDrafts.options.pool,
      async installBase(files: FileSet) {
        const head = await workspace.resolve("main"),
          before = head ? await workspace.readFiles(head) : new Map<string, string>();
        const result = await workspace.commit({
          ref: "main",
          expectedParent: head,
          changes: { upsert: files, delete: [...before.keys()].filter((p) => !files.has(p)) },
          author: { name: "C4visual eval fixture", email: "eval@fixture.invalid" },
          message: "Controlled independent interview evaluation base",
        });
        if (result.status !== "committed") throw new Error("Eval fixture ref changed");
        return result.commit;
      },
      optionalSession,
      async session(id: string) {
        const row = await optionalSession(id);
        if (!row) throw new Error("Eval session missing");
        return row;
      },
      async chargedAndReserved(): Promise<bigint> {
        const calls = await db.select().from(aiBudgetCalls);
        return calls.reduce(
          (n, c) =>
            n + BigInt(c.chargedTokens) + (c.state === "reserved" ? BigInt(c.reservedTokens) : 0n),
          0n,
        );
      },
      async close() {
        if (closed) return;
        closed = true;
        try {
          await server.close();
        } finally {
          restoreProvider();
          try {
            await database?.close();
          } finally {
            await removeOwnedRoot();
          }
        }
      },
      bootstrap: "isolated_in_process_signed_fixture_identities" as const,
    };
  } catch (error) {
    restoreProvider();
    try {
      await app?.close();
    } finally {
      try {
        await database?.close();
      } finally {
        await removeOwnedRoot();
      }
    }
    throw error;
  }
}
export type PersonaRuntime = Awaited<ReturnType<typeof createPersonaRuntime>>;
export type PersonaTarget = OrgKey;
