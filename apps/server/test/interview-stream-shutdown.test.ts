import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { beforeEach, expect, test, vi } from "vitest";
import * as authGrants from "../src/auth/grants.ts";
import { agentFixture } from "./interview-agent-fixture.ts";
import {
  anthropicEvents,
  type ScriptedAnthropicRequest,
  sendAnthropicEvents,
} from "./scripted-anthropic.ts";

const latch = () => {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
let s: Awaited<ReturnType<typeof agentFixture>>, generated: number;
let script: (request: ScriptedAnthropicRequest, response: ServerResponse) => void | Promise<void>;
beforeEach(async () => {
  generated = 0;
  script = (_request, response) => sendAnthropicEvents(response, anthropicEvents());
  s = await agentFixture(async (request, response) => {
    if (request.path.endsWith("count_tokens")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ input_tokens: 100 }));
    } else {
      generated++;
      await script(request, response);
    }
  });
});
async function start(controller: AbortController) {
  const origin = await s.server.app.listen({ port: 0, host: "127.0.0.1" });
  return fetch(`${origin}/api/v1/interviews/${s.id}/turn`, {
    method: "POST",
    signal: controller.signal,
    headers: { cookie: s.owner.cookie, "content-type": "application/json", connection: "close" },
    body: JSON.stringify({
      writer: s.writer,
      revision: (await s.current()).revision,
      requestId: randomUUID(),
      locale: "en",
      text: "Our current answer",
    }),
  });
}
test("actual app.close aborts an active SSE controller before HTTP draining and physically closes the SDK request", async () => {
  const providerEntered = latch(),
    providerClosed = latch(),
    release = latch(),
    closeEntered = latch();
  let signal: AbortSignal | undefined;
  script = async (_request, response) => {
    response.once("close", providerClosed.resolve);
    sendAnthropicEvents(response, anthropicEvents({ terminal: false, messageStop: false }), false);
    providerEntered.resolve();
    await release.promise;
  };
  const actualTurn = s.server.app.interviewAgent.turn.bind(s.server.app.interviewAgent);
  const turn = vi.spyOn(s.server.app.interviewAgent, "turn").mockImplementation((input) => {
    signal = input.signal;
    return actualTurn(input);
  });
  const server = s.server.app.server,
    actualClose = server.close;
  const close = vi.spyOn(server, "close").mockImplementation(function (
    this: typeof server,
    ...args
  ) {
    closeEntered.resolve();
    return actualClose.apply(this, args);
  });
  const controller = new AbortController();
  let closing: Promise<void> | undefined;
  try {
    const response = await start(controller);
    const wire = response.text().then(
      (value) => value,
      () => "disconnected",
    );
    await providerEntered.promise;
    expect(signal?.aborted).toBe(false);
    closing = s.server.app.close();
    await closeEntered.promise; // Fastify's real preClose phase has finished before native server.close.
    expect(
      signal?.aborted,
      "SSE must be cancelled before HTTP server waits for active requests",
    ).toBe(true);
    await providerClosed.promise;
    release.resolve();
    await closing;
    expect(await wire).not.toContain('"outcome":"complete"');
    expect(generated).toBe(1);
    expect((await s.current()).activeTurnId).toBeNull();
  } finally {
    controller.abort();
    release.resolve();
    await closing;
    close.mockRestore();
    turn.mockRestore();
  }
});
test("an already authenticated request paused during real role SQL cannot enter generation after preClose", async () => {
  const authEntered = latch(),
    authRelease = latch(),
    sweepEntered = latch();
  const actualAuth = authGrants.loadAuthContext;
  const auth = vi.spyOn(authGrants, "loadAuthContext").mockImplementationOnce(async (...args) => {
    const value = await actualAuth(...args);
    authEntered.resolve();
    await authRelease.promise;
    return value;
  });
  // Ended together with the open interview turns. The server itself closes only once the requests are answered (#1060).
  const jobs = s.server.app.knowledgeJobs,
    actualEnd = jobs.close.bind(jobs);
  const sweep = vi.spyOn(jobs, "close").mockImplementation(() => {
    sweepEntered.resolve();
    actualEnd();
  });
  const controller = new AbortController();
  let closing: Promise<void> | undefined;
  try {
    const response = start(controller);
    void response.catch(() => {});
    await authEntered.promise;
    closing = s.server.app.close();
    await sweepEntered.promise;
    await new Promise((done) => setImmediate(done));
    authRelease.resolve();
    const ended = await response;
    const body = await ended.text();
    expect(ended.status, body).toBe(503);
    expect(body).not.toContain('"type":"started"');
    expect(s.provider.requests).toEqual([]);
    expect(generated).toBe(0);
    await closing;
  } finally {
    authRelease.resolve();
    controller.abort();
    await closing;
    sweep.mockRestore();
    auth.mockRestore();
  }
});
