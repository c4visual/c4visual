import { randomUUID } from "node:crypto";
import { beforeEach, expect, test, vi } from "vitest";
import { InterviewSessionStore } from "../src/ai/session-store.ts";
import { agentFixture } from "./interview-agent-fixture.ts";
import { anthropicEvents, sendAnthropicEvents } from "./scripted-anthropic.ts";

const latch = () => {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
let s: Awaited<ReturnType<typeof agentFixture>>,
  entered: ReturnType<typeof latch>[],
  release: ReturnType<typeof latch>[];
beforeEach(async () => {
  entered = [latch(), latch()];
  release = [latch(), latch()];
  let index = 0;
  s = await agentFixture(async (request, response) => {
    if (request.path.endsWith("count_tokens")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ input_tokens: 100 }));
      return;
    }
    const at = index++,
      events = anthropicEvents();
    sendAnthropicEvents(response, events.slice(0, 3), false);
    entered[at]?.resolve();
    await release[at]?.promise;
    for (const value of events.slice(3))
      response.write(
        `event: ${(value as { type: string }).type}\ndata: ${JSON.stringify(value)}\n\n`,
      );
    response.end();
  });
});
test("disconnecting an older response while its cleanup is held cannot abort a newer taken-over turn", async () => {
  const cleanupEntered = latch(),
    cleanupRelease = latch();
  const controllers = [new AbortController(), new AbortController()];
  const inputs: { signal?: AbortSignal }[] = [];
  const actualTurn = s.server.app.interviewAgent.turn.bind(s.server.app.interviewAgent);
  const turn = vi.spyOn(s.server.app.interviewAgent, "turn").mockImplementation((input) => {
    inputs.push(input);
    return actualTurn(input);
  });
  let oldTurn: string | null = null;
  const actualFinish = InterviewSessionStore.prototype.finishTurn;
  const finish = vi
    .spyOn(InterviewSessionStore.prototype, "finishTurn")
    .mockImplementation(async function (this: InterviewSessionStore, ...args) {
      const value = await actualFinish.apply(this, args);
      if (args[0].turnId === oldTurn) {
        cleanupEntered.resolve();
        await cleanupRelease.promise;
      }
      return value;
    });
  try {
    const origin = await s.server.app.listen({ host: "127.0.0.1", port: 0 });
    const send = async (writer: typeof s.writer, controller: AbortController) =>
      fetch(`${origin}/api/v1/interviews/${s.id}/turn`, {
        method: "POST",
        signal: controller.signal,
        headers: { cookie: s.owner.cookie, "content-type": "application/json" },
        body: JSON.stringify({
          writer,
          revision: (await s.current()).revision,
          requestId: randomUUID(),
          locale: "en",
          text: "A real answer",
        }),
      });
    const firstController = controllers[0],
      secondController = controllers[1];
    if (!firstController || !secondController) throw new Error("Missing owned HTTP controllers");
    const first = await send(s.writer, firstController);
    const firstBody = first.text().catch(() => "disconnected");
    await entered[0]?.promise;
    oldTurn = (await s.current()).activeTurnId;
    expect(oldTurn).not.toBeNull();
    const acquired = await s.server.app.inject({
      method: "POST",
      url: `/api/v1/interviews/${s.id}/writer`,
      headers: { cookie: s.owner.cookie },
      payload: { takeover: true },
    });
    expect(acquired.statusCode).toBe(200);
    await cleanupEntered.promise; // Real old cleanup SQL has returned and holds no transaction.
    const second = await send(acquired.json().writer, secondController);
    const secondBody = second.text();
    await entered[1]?.promise;
    const newTurn = (await s.current()).activeTurnId;
    expect(newTurn).not.toBeNull();
    expect(newTurn).not.toBe(oldTurn);
    const oldConnection = inputs[0]?.signal;
    if (!oldConnection) throw new Error("Missing first connection signal");
    const physicallyClosed = new Promise<void>((resolve) => {
      oldConnection.addEventListener("abort", () => resolve(), { once: true });
    });
    expect(oldConnection.aborted).toBe(false); // Takeover aborted the coordinator, not its HTTP input controller.
    firstController.abort();
    await physicallyClosed;
    release[1]?.resolve();
    const wire = await secondBody;
    expect(wire).toContain('"outcome":"complete"');
    expect(wire).not.toContain('"outcome":"stopped"');
    expect((await s.current()).activeTurnId).toBeNull();
    cleanupRelease.resolve();
    release[0]?.resolve();
    await firstBody;
  } finally {
    for (const controller of controllers) controller.abort();
    for (const entry of release) entry.resolve();
    cleanupRelease.resolve();
    finish.mockRestore();
    turn.mockRestore();
  }
});
