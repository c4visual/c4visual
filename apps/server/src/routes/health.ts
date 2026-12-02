import { ROUTES as API, type CompilePoolStats } from "@c4visual/api-contract";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { Database } from "../db/client.ts";
import { ApiProblem } from "../errors.ts";
import { buildInfo } from "../version.ts";
import { addContractRoute } from "./descriptors.ts";

/**
 * How long the health check waits for the database's answer: below the 5 s of the
 * image's `HEALTHCHECK`, so a database that hangs is a 503 with a log line, not a timeout.
 */
export const HEALTH_DATABASE_TIMEOUT_MS = 4_000;

/**
 * `GET /api/v1/health`: 200 if the database and repository answer within
 * {@link HEALTH_DATABASE_TIMEOUT_MS}, else 503. Public. The Docker
 * healthcheck calls it every 30 seconds, so its request logs need level `warn`; a failure still
 * logs its error.
 */
export function registerHealthRoutes(
  app: FastifyInstance,
  deps: {
    readonly db: Database;
    readonly repository: () => Promise<void>;
    /** Same default deadline as the concurrent database probe. */
    readonly repositoryTimeoutMs?: number;
    readonly compilePoolStats?: () => CompilePoolStats;
    /** The wait for the database's answer (default {@link HEALTH_DATABASE_TIMEOUT_MS}). */
    readonly databaseTimeoutMs?: number;
  },
): void {
  addContractRoute(
    app,
    API.health,
    async (_input, request) => {
      const check = async (
        dependency: "database" | "repository",
        answer: Promise<unknown>,
        timeout: number,
      ) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          // Drizzle executes once; attach the handler even when the deadline wins.
          await Promise.race([
            answer,
            new Promise<never>((_, reject) => {
              timer = setTimeout(
                () =>
                  reject(new Error(`The ${dependency} did not answer the health check in time`)),
                timeout,
              );
            }),
          ]);
        } catch (error) {
          request.log.error({ err: error }, `health check: ${dependency} unavailable`);
          throw new ApiProblem(
            "service_unavailable",
            dependency === "database" ? "Database unavailable" : "Repository unavailable",
          );
        } finally {
          clearTimeout(timer);
        }
      };
      // Concurrent deadlines keep the whole response below Docker's 5 s HEALTHCHECK budget.
      await Promise.all([
        check(
          "database",
          Promise.resolve(deps.db.execute(sql`select 1`)),
          deps.databaseTimeoutMs ?? HEALTH_DATABASE_TIMEOUT_MS,
        ),
        check(
          "repository",
          deps.repository(),
          deps.repositoryTimeoutMs ?? HEALTH_DATABASE_TIMEOUT_MS,
        ),
      ]);
      return {
        status: "ok",
        repository: { status: "ok", writable: true },
        ...buildInfo(),
        ...(deps.compilePoolStats === undefined ? {} : { compilePool: deps.compilePoolStats() }),
      } as const;
    },
    { logLevel: "warn" },
  );
}
