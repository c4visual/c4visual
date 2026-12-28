import {
  buildInfoProblems,
  EndJobRequest,
  KNOWLEDGE_JOBS_PATHS,
  KNOWLEDGE_JOBS_PREFIX,
  KNOWLEDGE_TIMES,
  KnowledgeBatchParams,
  KnowledgeRefusal,
  KnowledgeVersion,
  ROUTES,
  readBuildInfo,
  SelfTestBatch,
  WaitForJobRequest,
} from "@c4visual/api-contract";
import { expect, test } from "vitest";

// What the knowledge container and the server say to each other (ADR-0053 §3): everything the container sends is foreign.

const HASH = "a".repeat(64);

test("one prefix holds every request of the container, and no route of the REST API", () => {
  for (const path of Object.values(KNOWLEDGE_JOBS_PATHS)) {
    expect(path.startsWith(`${KNOWLEDGE_JOBS_PREFIX}/`)).toBe(true);
  }
  for (const route of Object.values(ROUTES)) {
    expect(route.path.startsWith(KNOWLEDGE_JOBS_PREFIX), route.path).toBe(false);
  }
});

test("an unknown field, a free text and another form are refused", () => {
  expect(WaitForJobRequest.safeParse({ lane: "wiki" }).success).toBe(true);
  expect(EndJobRequest.safeParse({ outcome: "failed", reason: "error" }).success).toBe(true);
  expect(SelfTestBatch.safeParse({ answer: HASH, picture: null }).success).toBe(true);
  for (const [schema, body] of [
    [WaitForJobRequest, { lane: "third" }],
    [WaitForJobRequest, { lane: "wiki", more: 1 }],
    [EndJobRequest, { outcome: "failed", reason: "because of the file" }],
    [EndJobRequest, { outcome: "done", reason: "error" }],
    [SelfTestBatch, { answer: HASH, picture: "../x" }],
    [SelfTestBatch, { answer: HASH, picture: null, text: "x" }],
  ] as const) {
    expect(schema.safeParse(body).success, JSON.stringify(body)).toBe(false);
  }
});

test("a batch has a number from 1 on", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  expect(KnowledgeBatchParams.parse({ id, number: "7" })).toEqual({ id, number: 7 });
  for (const number of ["0", "-1", "1.5", "x", "1e99"]) {
    expect(KnowledgeBatchParams.safeParse({ id, number }).success, number).toBe(false);
  }
});

test("a version is short and plain, because it reaches the log and the page", () => {
  for (const version of ["0.6.3", "0.6.3-dev+1234567890ab", "0.6.3-dev+unknown"]) {
    expect(KnowledgeVersion.safeParse(version).success, version).toBe(true);
    expect(KnowledgeRefusal.safeParse({ refused: "version", server: version }).success).toBe(true);
  }
  for (const version of ["", "<b>", "0.6.3\n", "0 6", "1".repeat(65)]) {
    expect(KnowledgeVersion.safeParse(version).success, version).toBe(false);
  }
});

test("a lease outlives several renewals, and a waiting request ends before it", () => {
  expect(KNOWLEDGE_TIMES.lease).toBeGreaterThanOrEqual(3 * KNOWLEDGE_TIMES.renew);
  expect(KNOWLEDGE_TIMES.wait).toBeLessThan(KNOWLEDGE_TIMES.lease);
});

test("both sides read their build the same way: a release alone has the bare version", () => {
  const commit = "1234567890abcdef1234567890abcdef12345678";
  expect(readBuildInfo({ C4V_VERSION: "v1.2.3", C4V_COMMIT: commit }, "1.2.3").version).toBe(
    "1.2.3",
  );
  expect(readBuildInfo({ C4V_VERSION: "dev", C4V_COMMIT: commit }, "1.2.3").version).toBe(
    "1.2.3-dev+1234567890ab",
  );
  expect(buildInfoProblems({ C4V_VERSION: "1.2.4" }, "1.2.3")).toHaveLength(1);
});
