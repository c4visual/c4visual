import { randomUUID } from "node:crypto";
import { beforeEach, expect, test } from "vitest";
import { agentFixture } from "./interview-agent-fixture.ts";
import { anthropicEvents, sendAnthropicEvents } from "./scripted-anthropic.ts";

let s: Awaited<ReturnType<typeof agentFixture>>, generated: number;
beforeEach(async () => {
  generated = 0;
  s = await agentFixture(
    async (request, response) => {
      if (request.path.endsWith("count_tokens")) {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ input_tokens: 100 }));
      } else {
        generated++;
        sendAnthropicEvents(
          response,
          anthropicEvents({ terminal: false, messageStop: false }).slice(0, 2),
          false,
        );
      }
    },
    { providerTimeoutMs: 250 },
  );
});
test("the real SDK deadline yields a bounded resumable stopped event and releases the active turn", async () => {
  const origin = await s.server.app.listen({ host: "127.0.0.1", port: 0 });
  const response = await fetch(`${origin}/api/v1/interviews/${s.id}/turn`, {
    method: "POST",
    headers: { cookie: s.owner.cookie, "content-type": "application/json" },
    body: JSON.stringify({
      writer: s.writer,
      revision: (await s.current()).revision,
      requestId: randomUUID(),
      locale: "en",
      text: "Answer",
    }),
  });
  const wire = await response.text();
  expect(wire).toContain('"type":"started"');
  expect(wire).toContain('"outcome":"stopped"');
  expect(wire).toContain('"reason":"timeout"');
  expect(wire).not.toMatch(/fictional-local-test-only|stack|providerHistory/);
  expect(generated).toBe(1);
  expect((await s.current()).activeTurnId).toBeNull();
});
