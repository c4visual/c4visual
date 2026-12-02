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
let providerEntered = false;
let s: Awaited<ReturnType<typeof agentFixture>>;
beforeEach(async () => {
  providerEntered = false;
  s = await agentFixture(
    async (request, response) => {
      if (request.path.endsWith("count_tokens")) {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ input_tokens: 100 }));
      } else {
        providerEntered = true;
        sendAnthropicEvents(response, anthropicEvents());
      }
    },
    { withPeer: true },
  );
});
test("cross-server disable then re-enable during the final disclosure read cannot emit an invalidated turn's text", async () => {
  const entered = latch(),
    release = latch();
  let finalReads = 0;
  if (!s.peer) throw new Error("Missing independent app");
  const actualInterval = globalThis.setInterval;
  const intervals = vi
    .spyOn(globalThis, "setInterval")
    .mockImplementation((handler, delay, ...args) =>
      actualInterval(delay === 500 ? () => {} : handler, delay, ...args),
    );
  const actual = InterviewSessionStore.prototype.readForDisclosure;
  const read = vi
    .spyOn(InterviewSessionStore.prototype, "readForDisclosure")
    .mockImplementation(async function (this: InterviewSessionStore, ...args) {
      if (args[0] === s.id && providerEntered && ++finalReads === 1) {
        // The coordinator's assertLive reads `readLive`: the first disclosure read after
        // the provider call is the transport's real final SQL read (`readForDisclosure`).
        entered.resolve();
        await release.promise;
      }
      return actual.apply(this, args);
    });
  const controller = new AbortController();
  try {
    const origin = await s.server.app.listen({ host: "127.0.0.1", port: 0 });
    const response = await fetch(`${origin}/api/v1/interviews/${s.id}/turn`, {
      method: "POST",
      signal: controller.signal,
      headers: { cookie: s.owner.cookie, "content-type": "application/json" },
      body: JSON.stringify({
        writer: s.writer,
        requestId: randomUUID(),
        revision: (await s.current()).revision,
        locale: "en",
        text: "Our real department answer",
      }),
    });
    const body = response.text();
    await entered.promise;
    expect((await s.current()).activeTurnId).not.toBeNull();
    const disabled = await s.peer.app.inject({
      method: "PUT",
      url: "/api/v1/admin/ai",
      headers: { cookie: s.admin.cookie },
      payload: { ...s.settings, enabled: false },
    });
    expect(disabled.statusCode).toBe(200);
    expect((await s.current()).activeTurnId).toBeNull();
    const enabled = await s.peer.app.inject({
      method: "PUT",
      url: "/api/v1/admin/ai",
      headers: { cookie: s.admin.cookie },
      payload: s.settings,
    });
    expect(enabled.statusCode).toBe(200);
    release.resolve();
    const wire = await body;
    expect(wire).toContain('"type":"started"');
    expect(
      wire,
      "A later refusal cannot undo text already disclosed after durable turn invalidation",
    ).not.toContain('"type":"text"');
    expect(wire).not.toContain("Hello");
  } finally {
    release.resolve();
    controller.abort();
    read.mockRestore();
    intervals.mockRestore();
  }
});
