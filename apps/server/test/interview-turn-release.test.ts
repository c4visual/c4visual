import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { InterviewSessionStore, TURN_RELEASE_ATTEMPTS } from "../src/ai/session-store.ts";
import { ApiProblem } from "../src/errors.ts";
import { agentFixture } from "./interview-agent-fixture.ts";
import { anthropicEvents, sendAnthropicEvents } from "./scripted-anthropic.ts";

// The release at the end of a turn's owner (#352): a `finishTurn` that fails on the storage is
// tried again, a fixed number of times, by the agent's turn and by a manual correction.
let s: Awaited<ReturnType<typeof agentFixture>>;
beforeEach(async () => {
  s = await agentFixture((request, response) => {
    if (request.path.endsWith("count_tokens")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ input_tokens: 100 }));
      return;
    }
    sendAnthropicEvents(response, anthropicEvents());
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

const unavailable = () =>
  new ApiProblem("service_unavailable", "Interview state storage is unavailable", {
    dependency: "interview_storage",
  });
const cleanupFailures = () =>
  s.server.logs.filter((line) => line.includes("Interview turn cleanup failed"));
const correction = async () =>
  s.server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${s.id}/draft`,
    headers: { cookie: s.owner.cookie },
    payload: {
      writer: s.writer,
      revision: (await s.current()).revision,
      requestId: randomUUID(),
      operations: [{ op: "addRole", department: "org:sales", id: "buyer", name: "Buyer" }],
    },
  });

test("a provider turn whose release fails once on the storage is released by the next attempt", async () => {
  const finish = vi
    .spyOn(InterviewSessionStore.prototype, "finishTurn")
    .mockRejectedValueOnce(unavailable());
  expect((await s.turn()).kind).toBe("complete");
  expect(finish).toHaveBeenCalledTimes(2);
  expect((await s.current()).activeTurnId).toBeNull();
  expect(cleanupFailures()).toEqual([]);
  // The interview goes on: the next answer starts its own turn.
  expect((await s.turn({ text: "And we check the credit limit" })).kind).toBe("complete");
});

test("a correction whose release fails once on the storage is released by the next attempt", async () => {
  const finish = vi
    .spyOn(InterviewSessionStore.prototype, "finishTurn")
    .mockRejectedValueOnce(unavailable());
  const response = await correction();
  expect(response.statusCode, response.body).toBe(200);
  expect(finish).toHaveBeenCalledTimes(2);
  expect((await s.current()).activeTurnId).toBeNull();
  expect(cleanupFailures()).toEqual([]);
});

test("a release that fails every time stops after the fixed attempts, is logged once and leaves the turn claimed", async () => {
  const finish = vi
    .spyOn(InterviewSessionStore.prototype, "finishTurn")
    .mockRejectedValue(unavailable());
  expect((await s.turn()).kind).toBe("complete");
  expect(finish).toHaveBeenCalledTimes(TURN_RELEASE_ATTEMPTS);
  expect((await s.current()).activeTurnId).not.toBeNull();
  const logged = cleanupFailures();
  expect(logged).toHaveLength(1);
  expect(logged.join("")).not.toContain("We take sales orders");
});
