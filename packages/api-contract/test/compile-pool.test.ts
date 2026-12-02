import { CompilePoolStats, HealthResponse } from "@c4visual/api-contract";
import { expect, test } from "vitest";

const idle = {
  capacity: 4,
  workers: 0,
  terminating: 0,
  interviewLimit: 8,
  running: { interactive: 0, interview: 0 },
  queued: { interactive: 0, interview: 0 },
  completed: 0,
  failed: 0,
  overloaded: 0,
  cancelled: 0,
  queueTimeouts: 0,
  executionTimeouts: 0,
  crashes: 0,
  latency: {
    started: 0,
    finished: 0,
    queueWaitMsTotal: 0,
    queueWaitMsMax: 0,
    executionMsTotal: 0,
    executionMsMax: 0,
  },
};
test("health supports optional aggregate compile stats without changing liveness", () => {
  expect(
    HealthResponse.parse({ status: "ok", version: "0.0.0-dev+unknown", commit: null }),
  ).toEqual({ status: "ok", version: "0.0.0-dev+unknown", commit: null });
  expect(
    HealthResponse.parse({
      status: "ok",
      version: "0.0.0-dev+unknown",
      commit: null,
      compilePool: idle,
    }),
  ).toEqual({
    status: "ok",
    version: "0.0.0-dev+unknown",
    commit: null,
    compilePool: idle,
  });
});
test("pool stats refuse content, session identifiers and invalid counts/durations", () => {
  for (const value of [
    { ...idle, sessionId: "private-session" },
    { ...idle, files: ["departments/private/private.c4v"] },
    { ...idle, queued: { ...idle.queued, sessions: [] } },
    { ...idle, completed: -1 },
    { ...idle, workers: 1.5 },
    { ...idle, latency: { ...idle.latency, executionMsMax: Infinity } },
    { ...idle, latency: { ...idle.latency, queueWaitMsTotal: -1 } },
  ])
    expect(CompilePoolStats.safeParse(value).success).toBe(false);
});
