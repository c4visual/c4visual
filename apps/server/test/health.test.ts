import { rename } from "node:fs/promises";
import { join } from "node:path";
import { GitWorkspace } from "@c4visual/workspace";
import { expect, test, vi } from "vitest";
import { buildInfo } from "../src/version.ts";
import { useTestServer } from "./helpers.ts";

const startServer = useTestServer();

/** The log entries (one JSON line each) of a test server. */
function entries(logs: readonly string[]): Array<Record<string, unknown>> {
  return logs.map((line) => JSON.parse(line) as Record<string, unknown>);
}

test("GET /api/v1/health answers 200 without a session", async () => {
  const { app } = await startServer();
  const response = await app.inject({ method: "GET", url: "/api/v1/health" });
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({
    status: "ok",
    ...buildInfo(),
    repository: { status: "ok", writable: true },
  });
});

test("GET /api/v1/health answers 503 when the database is gone", async () => {
  const { app, client } = await startServer();
  await app.ready();
  await client.close();
  const response = await app.inject({ method: "GET", url: "/api/v1/health" });
  expect(response.statusCode).toBe(503);
  expect(response.json()).toEqual({
    code: "service_unavailable",
    message: "Database unavailable",
  });
});

test("health checks leave no request logs; a failing one logs its error", async () => {
  const { app, client, logs } = await startServer();
  await app.inject({ method: "GET", url: "/api/v1/health" });
  await app.inject({ method: "GET", url: "/api/v1/auth/methods" });
  const requests = entries(logs).filter((entry) => entry.msg === "incoming request");
  expect(requests.map((entry) => (entry.req as { url: string }).url)).toEqual([
    "/api/v1/auth/methods",
  ]);

  await client.close();
  await app.inject({ method: "GET", url: "/api/v1/health" });
  expect(entries(logs)).toContainEqual(
    expect.objectContaining({ level: 50, msg: "health check: database unavailable" }),
  );
});

test("startup log names exactly the build exposed by public health", async () => {
  const { app, logs } = await startServer();
  await app.ready();
  expect(entries(logs)).toContainEqual(
    expect.objectContaining({ msg: "server ready", ...buildInfo() }),
  );
});

test("repository loss answers 503 with no paths in the public error and recovers without changing refs", async () => {
  const server = await startServer();
  await server.app.ready();
  const workspace = await GitWorkspace.open(server.repoPath);
  const beforeRefs = await workspace.listRefs(["refs/heads/", "refs/tags/", "refs/archive/"]);
  const objects = join(server.repoPath, "objects");
  const moved = `${objects}.offline`;
  await rename(objects, moved);
  try {
    const response = await server.app.inject("/api/v1/health");
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      code: "service_unavailable",
      message: "Repository unavailable",
    });
    expect(entries(server.logs)).toContainEqual(
      expect.objectContaining({ msg: "health check: repository unavailable", level: 50 }),
    );
  } finally {
    await rename(moved, objects);
  }
  expect((await server.app.inject("/api/v1/health")).statusCode).toBe(200);
  expect(await workspace.listRefs(["refs/heads/", "refs/tags/", "refs/archive/"])).toEqual(
    beforeRefs,
  );
});

test("public probes in a row open the repository with Git at most once", async () => {
  const server = await startServer();
  await server.app.ready();
  const open = vi.spyOn(GitWorkspace, "open");
  try {
    for (let call = 0; call < 3; call += 1) {
      expect((await server.app.inject("/api/v1/health")).statusCode).toBe(200);
    }
    expect(open.mock.calls.length).toBeLessThanOrEqual(1);
  } finally {
    open.mockRestore();
  }
});

test("concurrent public probes share a stalled repository check, time out and recover", async () => {
  const server = await startServer({ deps: { healthRepositoryTimeoutMs: 40 } });
  await server.app.ready();
  const workspace = await GitWorkspace.open(server.repoPath);
  let finish!: (workspace: GitWorkspace) => void;
  const held = new Promise<GitWorkspace>((resolve) => {
    finish = resolve;
  });
  const open = vi.spyOn(GitWorkspace, "open").mockReturnValue(held);
  try {
    const responses = await Promise.all(
      Array.from({ length: 3 }, () => server.app.inject("/api/v1/health")),
    );
    expect(responses.map(({ statusCode }) => statusCode)).toEqual([503, 503, 503]);
    expect(open).toHaveBeenCalledTimes(1);
    expect(responses.map((response) => response.json())).toEqual(
      Array(3).fill({ code: "service_unavailable", message: "Repository unavailable" }),
    );
    expect(entries(server.logs)).toContainEqual(
      expect.objectContaining({
        err: expect.objectContaining({
          message: "The repository did not answer the health check in time",
        }),
      }),
    );
    // Release the held process. Recovery uses an already-open real workspace so this deliberately
    // tiny test deadline measures the controlled stall, not the host's Git process startup time.
    open.mockResolvedValue(workspace);
    finish(workspace);
    expect((await server.app.inject("/api/v1/health")).statusCode).toBe(200);
  } finally {
    finish(workspace);
    open.mockRestore();
  }
});
