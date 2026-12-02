import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, test, vi } from "vitest";
import { INTERVIEW_TEST_KEY } from "./e2e.mjs";

const source = readFileSync(
  new URL("../apps/web/e2e/support/interview-provider-preload.mjs", import.meta.url),
  "utf8",
);
function preload(key = INTERVIEW_TEST_KEY) {
  const transport = vi.fn(async () => new Response("fictional"));
  const context = {
    URL,
    Request,
    Headers,
    process: { env: { ANTHROPIC_API_KEY: key, MOCK_ANTHROPIC_PORT: "4345" } },
    fetch: transport,
  };
  runInNewContext(source, context);
  return { transport, fetch: context.fetch };
}
test("test-only preload rewrites exactly the real SDK count/messages POST, retaining cancellation/body", async () => {
  const local = preload();
  const controller = new AbortController();
  for (const path of ["/v1/messages", "/v1/messages/count_tokens"]) {
    const init = {
      method: "POST",
      headers: { "x-api-key": INTERVIEW_TEST_KEY },
      body: '{"fixture":true}',
      signal: controller.signal,
      redirect: "error",
    };
    await local.fetch(`https://api.anthropic.com${path}`, init);
    expect(local.transport).toHaveBeenLastCalledWith(`http://127.0.0.1:4345${path}`, init);
  }
});
test.each([
  ["https://api.anthropic.com/v1/models", "POST", INTERVIEW_TEST_KEY],
  ["https://api.anthropic.com/v1/messages?other=1", "POST", INTERVIEW_TEST_KEY],
  ["http://api.anthropic.com/v1/messages", "POST", INTERVIEW_TEST_KEY],
  ["https://api.anthropic.com/v1/messages", "GET", INTERVIEW_TEST_KEY],
  ["https://api.anthropic.com/v1/messages", "POST", "unapproved-fictional-key"],
])("refuses unexpected provider target without remote fallback (%s, %s)", (url, method, key) => {
  const local = preload();
  expect(() => local.fetch(url, { method, headers: { "x-api-key": key } })).toThrow(/Refused/);
  expect(local.transport).not.toHaveBeenCalled();
});
test("no preload can start with an ambient/nonfictional key; unrelated OIDC fetch stays unchanged", async () => {
  expect(() => preload("unapproved-fictional-key")).toThrow(/configuration/);
  const local = preload();
  const url = "http://127.0.0.1:4343/realms/c4v/token";
  const init = { method: "POST", body: "oidc-fixture" };
  await local.fetch(url, init);
  expect(local.transport).toHaveBeenCalledExactlyOnceWith(url, init);
});
