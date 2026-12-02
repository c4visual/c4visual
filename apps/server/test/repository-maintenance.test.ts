// The repository's upkeep from the server: `git gc --auto` on a timer, the ref lock files
// a killed git left removed at startup, and a lock that stays in the way answered as 503
// "Repository unavailable" instead of a 409 "main moved; reload" that no reload ever fixes.

import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { GitWorkspace } from "@c4visual/workspace";
import { afterEach, describe, expect, test, vi } from "vitest";
import { removeStaleRepositoryLocks } from "../src/model/repository.ts";
import {
  REPOSITORY_MAINTENANCE_INTERVAL_MS,
  REPOSITORY_MAINTENANCE_START_DELAY_MS,
  scheduleRepositoryMaintenance,
} from "../src/model/repository-maintenance.ts";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

const startServer = useTestServer({ warm: true, compiles: true, compileInProcess: true });

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
};
const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE }]);

function recordingLog() {
  const lines: { level: "info" | "warn"; object: object; message: string }[] = [];
  return {
    lines,
    log: {
      info: (object: object, message: string) =>
        void lines.push({ level: "info", object, message }),
      warn: (object: object, message: string) =>
        void lines.push({ level: "warn", object, message }),
    },
  };
}

describe("scheduleRepositoryMaintenance", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("runs a minute after the start, then every hour, and logs only a run that packed", async () => {
    expect(REPOSITORY_MAINTENANCE_START_DELAY_MS).toBe(60_000);
    expect(REPOSITORY_MAINTENANCE_INTERVAL_MS).toBe(3_600_000);
    vi.useFakeTimers();
    const { lines, log } = recordingLog();
    const answers = [{ packed: false }, { packed: true }, { packed: false }];
    let runs = 0;
    const schedule = scheduleRepositoryMaintenance({
      maintain: async () => answers[runs++] ?? { packed: false },
      log,
    });
    schedule.start();
    schedule.start();
    await vi.advanceTimersByTimeAsync(REPOSITORY_MAINTENANCE_START_DELAY_MS - 1);
    expect(runs).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(runs).toBe(1);
    await vi.advanceTimersByTimeAsync(REPOSITORY_MAINTENANCE_INTERVAL_MS);
    expect(runs).toBe(2);
    await vi.advanceTimersByTimeAsync(REPOSITORY_MAINTENANCE_INTERVAL_MS);
    expect(runs).toBe(3);
    expect(lines).toEqual([
      { level: "info", object: { durationMs: expect.any(Number) }, message: "repository packed" },
    ]);

    await schedule.stop();
    await vi.advanceTimersByTimeAsync(3 * REPOSITORY_MAINTENANCE_INTERVAL_MS);
    expect(runs).toBe(3);
  });

  test("runs never overlap, a failure is a warning, and stop waits for the run in flight", async () => {
    const { lines, log } = recordingLog();
    let release: (() => void) | undefined;
    let runs = 0;
    const schedule = scheduleRepositoryMaintenance({
      maintain: async () => {
        runs++;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        throw new Error("gc failed");
      },
      log,
    });
    const first = schedule.run();
    expect(schedule.run()).toBe(first);
    expect(runs).toBe(1);
    let stopped = false;
    const stopping = schedule.stop().then(() => {
      stopped = true;
    });
    await Promise.resolve();
    expect(stopped).toBe(false);
    release?.();
    await stopping;
    expect(stopped).toBe(true);
    expect(lines).toMatchObject([{ level: "warn", message: "repository maintenance failed" }]);
    // Stopped before its first timer: nothing ran on its own.
    expect(runs).toBe(1);
  });
});

describe("the app", () => {
  test("starts the maintenance when ready and stops it with the app", async () => {
    const maintain = vi
      .spyOn(GitWorkspace.prototype, "maintain")
      .mockResolvedValue({ packed: true });
    try {
      const { repoPath, workspace } = await seeded().copy();
      const server = await startServer({
        config: { repoPath },
        deps: { workspace, repositoryMaintenance: { startDelayMs: 0, intervalMs: 3_600_000 } },
      });
      await server.app.ready();
      await vi.waitFor(() => expect(maintain).toHaveBeenCalledTimes(1));
      await vi.waitFor(() =>
        expect(server.logs.map((line) => JSON.parse(line).msg)).toContain("repository packed"),
      );
      await server.app.close();
      expect(maintain).toHaveBeenCalledTimes(1);
    } finally {
      maintain.mockRestore();
    }
  });

  test("by default no gc runs while a test server starts and answers", async () => {
    const maintain = vi.spyOn(GitWorkspace.prototype, "maintain");
    try {
      const server = await startServer();
      await server.app.ready();
      expect((await server.app.inject("/api/v1/health")).statusCode).toBe(200);
      expect(maintain).not.toHaveBeenCalled();
    } finally {
      maintain.mockRestore();
    }
  });
});

describe("a ref lock file a killed git left", () => {
  test(
    "a save answers 503 with the cause in the log, not 409 'moved'; the startup's cleanup removes the file, logs it, and saves work again",
    async () => {
      const { repoPath, workspace } = await seeded().copy();
      const main = seeded().commits[0] as string;
      const server = await startServer({ config: { repoPath }, deps: { workspace } });
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const save = () =>
        server.app.inject({
          method: "POST",
          url: "/api/v1/refs/main/commits",
          headers: { cookie },
          payload: {
            expectedParent: main,
            changes: {
              upsert: [
                {
                  path: "catalog/organization.c4v",
                  content: 'company muster "Muster AG" {\n}\n',
                },
              ],
              delete: [],
            },
            origin: "editor",
          },
        });
      await writeFile(join(repoPath, "refs", "heads", "main.lock"), "");

      const locked = await save();
      expect(locked.statusCode).toBe(503);
      expect(locked.json()).toEqual({
        code: "service_unavailable",
        message: "Repository unavailable",
      });
      const failure = server.logs
        .map(
          (line) => JSON.parse(line) as { level: number; msg: string; err?: { message: string } },
        )
        .find((entry) => entry.msg === "git failed");
      expect(failure?.level).toBe(50);
      expect(failure?.err?.message).toContain("main.lock");
      expect(await workspace.resolve("main")).toBe(main);

      // What main.ts runs before the server listens.
      const { lines, log } = recordingLog();
      expect(await removeStaleRepositoryLocks(workspace, log)).toEqual(["refs/heads/main.lock"]);
      expect(lines).toEqual([
        {
          level: "warn",
          object: { file: "refs/heads/main.lock" },
          message:
            "removed a git lock file a stopped git process left behind; ref updates work again",
        },
      ]);
      const saved = await save();
      expect(saved.statusCode).toBe(201);
      expect(await workspace.resolve("main")).toBe(saved.json().commit);
      // Nothing to remove: nothing logged.
      expect(await removeStaleRepositoryLocks(workspace, log)).toEqual([]);
      expect(lines).toHaveLength(1);
    },
    UPLOAD_TIMEOUT,
  );
});
