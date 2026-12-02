// Administration · KI-Assistent, "Verbindung prüfen": the admin-only, session-only route
// that makes one token-count request with the configured key, its answers, its rate limit and
// its audit row. The provider is the scripted local one (the real SDK over loopback HTTP).
import type { ServerResponse } from "node:http";
import {
  AI_CONNECTION_CHECK_INTERVAL_SECONDS,
  AI_CONNECTION_OUTCOMES,
  AiConnectionCheckResponse,
  AiSettingsResponse,
  ROUTES,
} from "@c4visual/api-contract";
import { afterEach, describe, expect, test } from "vitest";
import { InterviewAnthropic } from "../src/ai/interview-anthropic.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { auditEvents } from "../src/db/schema.ts";
import { login, sessionFor, useTestServer } from "./helpers.ts";
import { scriptedAnthropic } from "./scripted-anthropic.ts";

const startServer = useTestServer();
const url = ROUTES.checkAiConnection.path;
const KEY = "test-secret-never-expose";
const PRIVATE = "private upstream text";
const START = new Date("2026-11-14T10:00:00.000Z");
const payload = { model: "claude-new-model", effort: "high" };

const providers: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const provider of providers.splice(0)) await provider.close();
});

/** A server with the key and a scripted provider; `step()` moves its clock past the rate limit. */
async function withProvider(
  script: (response: ServerResponse, index: number) => void,
  options: { readonly timeoutMs?: number } = {},
) {
  let index = 0;
  const provider = await scriptedAnthropic((_request, response) => script(response, index++));
  providers.push(provider);
  let now = START;
  const server = await startServer({
    config: { ai: { apiKey: KEY, defaultModel: "claude-installation" } },
    deps: {
      now: () => now,
      interviewAnthropic: new InterviewAnthropic({
        apiKey: KEY,
        fetch: provider.fetch,
        ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      }),
    },
  });
  const cookie = await login(server.app);
  const check = async () => {
    const response = await server.app.inject({ method: "POST", url, headers: { cookie }, payload });
    expect(response.statusCode, response.body).toBe(200);
    return AiConnectionCheckResponse.parse(response.json());
  };
  return {
    server,
    provider,
    cookie,
    check,
    step(seconds = AI_CONNECTION_CHECK_INTERVAL_SECONDS) {
      now = new Date(now.getTime() + seconds * 1000);
      return now;
    },
  };
}
const counted = (response: ServerResponse) => {
  response.writeHead(200, { "content-type": "application/json" });
  response.end('{"input_tokens":12}');
};
const fail = (response: ServerResponse, status: number, type: string) => {
  response.writeHead(status, { "content-type": "application/json", "retry-after": "1" });
  response.end(JSON.stringify({ type: "error", error: { type, message: PRIVATE } }));
};

describe("Verbindung prüfen", () => {
  test("ok names the model in the form; the request is one token count with the configured key", async () => {
    const s = await withProvider(counted);
    expect(await s.check()).toEqual({
      outcome: "ok",
      model: "claude-new-model",
      checkedAt: START.toISOString(),
    });
    expect(s.provider.requests).toHaveLength(1);
    expect(s.provider.requests[0]).toMatchObject({
      path: "/v1/messages/count_tokens",
      body: { model: "claude-new-model", output_config: { effort: "high" } },
    });
    expect(s.provider.requests[0]?.headers["x-api-key"]).toBe(KEY);
    // The check changes nothing: not the saved model, no usage, no last failure.
    const settings = AiSettingsResponse.parse(
      (
        await s.server.app.inject({
          method: "GET",
          url: ROUTES.aiSettings.path,
          headers: { cookie: s.cookie },
        })
      ).json(),
    );
    expect(settings.settings.model).toBe("claude-installation");
    expect(settings.usage).toMatchObject({ consumedTokens: 0, reservedTokens: 0 });
    expect(settings.lastFailure).toBeNull();
  });

  test("every provider failure has its answer, after one request, without the provider's text", async () => {
    const statuses = [
      [401, "authentication_error", "key_refused"],
      [403, "permission_error", "key_refused"],
      [404, "not_found_error", "model_unavailable"],
      [400, "invalid_request_error", "request_rejected"],
      [429, "rate_limit_error", "rate_limited"],
      [529, "overloaded_error", "provider_unavailable"],
      [503, "api_error", "provider_unavailable"],
      [500, "api_error", "provider_unavailable"],
    ] as const;
    const s = await withProvider((response, index) => {
      const step = statuses[index];
      if (step) fail(response, step[0], step[1]);
      else response.destroy();
    });
    const answers: string[] = [];
    for (const [, , outcome] of [...statuses, [0, "", "network"] as const]) {
      const answer = await s.check();
      expect(answer).toEqual({ outcome, model: null, checkedAt: expect.any(String) });
      answers.push(JSON.stringify(answer));
      s.step();
    }
    // One request each: a rate limit or an overload is not retried by the check.
    expect(s.provider.requests).toHaveLength(statuses.length + 1);
    const audit = await s.server.db.select().from(auditEvents);
    expect(audit.map((row) => [row.type, row.details])).toEqual(
      [...statuses.map(([, , outcome]) => outcome), "network"].map((outcome) => [
        "ai-connection-check",
        { outcome },
      ]),
    );
    const everything = JSON.stringify([answers, audit, s.server.logs]);
    expect(everything).not.toContain(PRIVATE);
    expect(everything).not.toContain(KEY);
  });

  test("no answer in time is timeout", async () => {
    const s = await withProvider(() => {}, { timeoutMs: 150 });
    expect(await s.check()).toMatchObject({ outcome: "timeout", model: null });
  });

  test("without a key the answer is no_key: no provider request, no rate limit, audited", async () => {
    const server = await startServer();
    const cookie = await login(server.app);
    for (let press = 0; press < 2; press++) {
      const response = await server.app.inject({
        method: "POST",
        url,
        headers: { cookie },
        payload,
      });
      expect(response.statusCode).toBe(200);
      expect(AiConnectionCheckResponse.parse(response.json())).toMatchObject({
        outcome: "no_key",
        model: null,
      });
    }
    const audit = await server.db.select().from(auditEvents);
    expect(audit.map((row) => [row.type, row.details])).toEqual([
      ["ai-connection-check", { outcome: "no_key" }],
      ["ai-connection-check", { outcome: "no_key" }],
    ]);
  });

  test("one provider request per interval for the install; a throttled press is not audited", async () => {
    const s = await withProvider(counted);
    expect((await s.check()).outcome).toBe("ok");
    // Another admin, right away: the limit is the install's, not the person's.
    const other = await sessionFor(s.server, [{ role: "admin" }]);
    const second = await s.server.app.inject({
      method: "POST",
      url,
      headers: { cookie: other.cookie },
      payload,
    });
    expect(AiConnectionCheckResponse.parse(second.json())).toEqual({
      outcome: "throttled",
      model: null,
      checkedAt: START.toISOString(),
      retryAfterSeconds: AI_CONNECTION_CHECK_INTERVAL_SECONDS,
    });
    s.step(AI_CONNECTION_CHECK_INTERVAL_SECONDS - 3);
    expect(await s.check()).toMatchObject({ outcome: "throttled", retryAfterSeconds: 3 });
    expect(s.provider.requests).toHaveLength(1);
    s.step(3);
    expect((await s.check()).outcome).toBe("ok");
    expect(s.provider.requests).toHaveLength(2);
    const log = await s.server.app.inject({
      method: "GET",
      url: "/api/v1/admin/audit?kind=ai-settings",
      headers: { cookie: s.cookie },
    });
    expect(log.statusCode).toBe(200);
    expect(log.json().events).toHaveLength(2);
    expect(log.json().events[0]).toMatchObject({
      type: "ai-connection-check",
      actor: { id: expect.any(String) },
      token: null,
      transport: "rest",
      aiCheck: { outcome: "ok" },
    });
    expect(AI_CONNECTION_OUTCOMES).toContain("throttled");
  });

  test("admins only, a login session only, and only the model and the effort are taken", async () => {
    const s = await withProvider(counted);
    expect((await s.server.app.inject({ method: "POST", url, payload })).statusCode).toBe(401);
    for (const role of ["viewer", "keyuser", "expert"] as const) {
      const { cookie } = await sessionFor(s.server, [
        role === "keyuser" ? { role, department: "sales" } : { role },
      ]);
      const denied = await s.server.app.inject({
        method: "POST",
        url,
        headers: { cookie },
        payload,
      });
      expect(denied.statusCode, role).toBe(403);
    }
    const admin = await sessionFor(s.server, [{ role: "admin" }]);
    const token = await createApiToken(s.server.db, {
      userId: admin.userId,
      name: "admin-token",
      expiresInDays: 1,
      scopes: ["read", "propose", "commit"],
    });
    const byToken = await s.server.app.inject({
      method: "POST",
      url,
      headers: { cookie: admin.cookie, authorization: `Bearer ${token.token}` },
      payload,
    });
    expect(byToken.statusCode).toBe(403);
    expect(byToken.json().code).toBe("session_required");
    for (const body of [
      { ...payload, apiKey: "another-key" },
      { ...payload, model: "https://provider.example" },
      { model: payload.model },
      { ...payload, effort: "unbounded" },
    ]) {
      const refused = await s.server.app.inject({
        method: "POST",
        url,
        headers: { cookie: s.cookie },
        payload: body,
      });
      expect(refused.statusCode, JSON.stringify(body)).toBe(400);
    }
    expect(s.provider.requests).toHaveLength(0);
    expect(await s.server.db.select().from(auditEvents)).toEqual([]);
  });
});
