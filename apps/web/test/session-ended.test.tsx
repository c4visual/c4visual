// A 401 means the session ended (`lib/query-client.ts`), but only for a request sent with the
// session the cache holds. A session read sent before the 401's request may still answer with
// the old user, and a request sent before the session was renewed may still answer 401 after
// it: neither may decide what the page shows.
import { screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { resetVisitorSessions } from "../src/lib/api";
import { apiCalls, currentPath, PUBLIC_DEMO, renderApp } from "./helpers";

beforeEach(() => resetVisitorSessions());
afterEach(() => vi.restoreAllMocks());

/**
 * Holds back the answer of the next request to `url`: the answer is made when the request is
 * sent (as the server would), and arrives when the returned function is called.
 */
function holdNext(url: string): () => void {
  const original = globalThis.fetch;
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let waiting = true;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const answer = await original(input, init);
    if (waiting && String(input) === url) {
      waiting = false;
      await held;
    }
    return answer;
  });
  return release;
}

test("a session read sent before a 401's request cannot leave the old user cached", async () => {
  const app = await renderApp({});
  await screen.findByRole("button", { name: /Angemeldet als/ });
  // An identity check goes out while the session is still alive; its answer is late.
  const release = holdNext("/api/v1/identity");
  void app.queryClient.refetchQueries({ queryKey: ["session"] });
  await waitFor(() =>
    expect(app.queryClient.getQueryState(["session"])?.fetchStatus).toBe("fetching"),
  );
  // Then the session ends, and a page request answers 401.
  app.endSession();
  await app.queryClient.refetchQueries({ queryKey: ["refs"] });

  release();
  await waitFor(() => expect(currentPath(app.router)).toBe("/login"));
  const state = app.queryClient.getQueryState(["session"]);
  expect(state?.status).toBe("error");
  expect(state?.data).toBeUndefined();
});

test("public demo: a page request whose 401 arrives after the renewal loads again", async () => {
  const app = await renderApp({ session: null, methods: PUBLIC_DEMO });
  app.endSession();
  // A page request goes out with the ended session; its 401 is late.
  const release = holdNext("/api/v1/refs");
  void app.queryClient.refetchQueries({ queryKey: ["refs"] });
  await waitFor(() =>
    expect(app.queryClient.getQueryState(["refs"])?.fetchStatus).toBe("fetching"),
  );
  // Meanwhile the session is renewed (another request's 401, the activity poll).
  await app.queryClient.resetQueries({ queryKey: ["session"] });
  expect(app.queryClient.getQueryState(["session"])?.status).toBe("success");

  release();
  await waitFor(() => {
    const refs = app.queryClient.getQueryState(["refs"]);
    expect(refs?.status).toBe("success");
    expect(refs?.fetchStatus).toBe("idle");
  });
  expect(
    apiCalls(app.fetchMock).filter((call) => call === "POST /api/v1/auth/demo-session"),
  ).toHaveLength(2);
  expect(currentPath(app.router)).toBe("/r/main/landscape");
});
