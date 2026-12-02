// The `page` fixture of e2e/support/test.ts detaches the page's routes when a test ends.
// A test ends when its last assertion holds, not when the page is idle: a request the page sent
// late may still be inside its `page.route` handler, between `route.fetch()` and reading that
// answer's body. Closing the context disposes the answer, and without the release the handler's
// "Response has been disposed" would fail a test whose assertions all held
// (interview-invitations.spec.ts, the mutation 403: the page reloads the session twice, the test
// waits for the first answer).
import { expect, test } from "./support/test";

test("a route handler still at work when the test ends does not fail it", async ({ page }) => {
  let fetched = 0;
  const closed = new Promise<void>((resolve) => page.context().once("close", () => resolve()));
  await page.route("**/api/v1/identity", async (route) => {
    const response = await route.fetch();
    fetched += 1;
    // The slowest case, made certain: the body is read only after the context has closed.
    await closed;
    await route.fulfill({ response, json: await response.json() });
  });
  // The app asks for the session first; the handler holds that request to the end of the test.
  await page.goto("/");
  await expect.poll(() => fetched).toBeGreaterThan(0);
});
